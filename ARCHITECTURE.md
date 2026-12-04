# Arquitetura do Yui

Bot de WhatsApp minimalista em Node.js (ESM) com [zapo-js](https://www.npmjs.com/package/zapo-js). Responde ao comando `!ping` com um cartão de saúde (implementado como plugin) e foi desenhado para manter processo e conexão vivos com o mínimo de intervenção.

## 1. Visão geral

O projeto tem duas superfícies principais:

- `src/start.js` — entrada do worker (o bot em si);
- `src/config.js` — configuração fixa, sem ambiente.

Todo o restante vive em `src/internal/`, organizado por domínio. Os contratos internos estão documentados em [`src/internal/README.md`](src/internal/README.md).

## 2. Topologia de processos

```
npm start
└─ supervisor  (src/internal/process/supervisor.js)
   ├─ spawn ──► worker  (src/start.js)
   │              ├─ heartbeat a cada 30s ──► supervisor (IPC)
   │              ├─ WhatsApp WebSocket (zapo-js)
   │              └─ SQLite de sessão (.auth/state.sqlite)
   │
   ├─ restart em crash: 0s, 1s, 2s, 5s, 10s, 30s
   ├─ 90s sem heartbeat ──► SIGKILL + restart
   └─ SIGINT/SIGTERM ──► repassa ao worker (SIGKILL após 15s)
```

- `npm run dev` roda o worker direto com `--watch` (sem supervisor).
- `npm run start:worker` roda o worker direto, sem supervisão (debug).

## 3. Estrutura de pastas

```
src/
├── start.js
├── config.js
└── internal/
    ├── whatsapp/   # cliente, guard, handler de mensagem, pairing
    ├── process/    # supervisor, política de restart, heartbeat
    └── shared/     # cli-args, pending-tasks, store-path, terminal-style
```

A regra é simples: `start.js`/`config.js` são o dia a dia; `internal/` é o motor e raramente precisa ser tocado.

## 4. Inicialização

1. O **supervisor** sobe e cria o worker com `node src/start.js` (stdio herdado + canal IPC). Argumentos como `--code` são repassados.
2. O **worker**:
   - `parseCliArgs(process.argv)` detecta `--code`;
   - lê `config` fixo de `src/config.js` (sem ambiente);
   - `createWhatsAppClient()` prepara o store, o `WaClient` e o connection guard;
   - registra os handlers de eventos;
   - inicia o **heartbeat**;
   - chama `bot.start()`.
3. `bot.start()` liga o **watchdog** do guard e chama `client.connect()`.
   - Com sessão salva, conecta e resolve.
   - No primeiro pareamento, a promise fica pendente até o pareamento concluir.

## 5. Pareamento

### QR Code (padrão)

```
auth_qr ──► renderiza QR no terminal
         └─ "✓ QR Code gerado — válido por 60s"

usuário escaneia
auth_paired ──► sessão salva no SQLite
connection: open
```

### Código de pareamento (`npm start -- --code`)

```
auth_qr (apenas sinal de prontidão; QR não é renderizado)
  └─► terminal pede o telefone (DDI + DDD)
        └─► client.auth.requestPairingCode(phone)
              └─► exibe ABCD-1234 e instruções
                    └─► usuário digita no celular
                          └─► auth_paired
```

`auth_pairing_required` com `forceManual: true` indica que um novo código é necessário; o bot reaproveita o telefone já digitado e solicita outro automaticamente.

## 6. Fluxo de uma mensagem

```
evento 'message'
  → safeHandler (erro não derruba o processo)
  → pendingTasks.isAccepting()? false durante shutdown → ignora
  → dispatcher do host registrado? não → ignora
  → isIncomingMessage: remoteJid? fromMe? status@broadcast? → ignora
  → parseCommandText(texto, prefixo atual): nome + tokens (aspas agrupam)
  → host.handleMessage:
       resolve o comando e checa plugin ativo, grupo, escopo,
       permissão (dono do SQLite), cooldown e argumentos → run(commandCtx)
       reply() cita a mensagem
  → promise rastreada em pendingTasks (shutdown aguarda)
```

O prefixo e o dono vêm da tabela `_settings` (`!config`), então valem em tempo de execução. Os comandos vêm de plugins em `plugins/<id>/`. O plugin `ping` responde com tempo online, memória e latência; os nomes diferenciam maiúsculas de minúsculas (`!PING` não resolve). Comandos administrativos (`!plugins`) são do host e restritos ao dono. Veja `docs/PLUGIN_API.md`.

### 6.1 Eventos

O host assina os eventos do `WaClient` (lista em `plugins/normalizer.js`) e distribui em duas camadas:

```
evento do zapo
  → events.emitRaw(name, payload)   // listeners nomeados + on('raw')
  → normalizeEvent(name, payload)   // message.received, group.participants.add...
  → events.emit(tipo, data)         // filtro por grupo + includeSelf
```

- Handlers rodam em sequência (prioridade desc) com timeout do `plugin.json`.
- Erro/timeout de um handler só gera log; não interrompe os demais nem o cliente.
- Eventos de grupo consultam `_plugin_group_state` antes da entrega.
- `ctx.whatsapp.on` assina o cliente bruto e é limpo no unload junto com o event bus.

## 7. Resiliência

### 7.1 Transporte (zapo-js)

Socket reconecta a cada **2s**, com **tentativas ilimitadas**; abertura com timeout configurável (padrão 20s). O zapo também trata atualização de versão e resume de sessão.

### 7.2 Connection guard

`client.connect()` é single-flight e vira no-op quando o `comms` já existe — por isso o guard faz **hard recycle**:

```
queda não terminal / falha de connect / watchdog
  → agenda com backoff exponencial + jitter (1s → 60s)
  → client.disconnect()
  → client.connect()
```

- **Single-flight**: nunca dois ciclos simultâneos.
- **Reset**: conexão aberta ou watchdog saudável zera tentativas.
- **Terminal**: logout, `client_disconnected` e códigos 401/405/406/516 não reconectam.

### 7.3 Watchdog

A cada **15s** consulta `client.getState()`:

- `registered && !connected` por **3 checagens** (~45s) → hard recycle;
- `connected` → zera contadores;
- `registered: false` (ainda pareando) → não interfere.

### 7.4 Supervisor + heartbeat

- Worker envia heartbeat via IPC a cada **30s**.
- **90s sem heartbeat** = event loop travado → `SIGKILL` + restart.
- Crash/exit inesperado → restart com espera **0, 1, 2, 5, 10, 30s** (reset após 5min estável).
- `SIGINT`/`SIGTERM` são repassados; se o worker não encerrar em **15s**, `SIGKILL`.

### 7.5 Fronteiras de erro

- `unhandledRejection` → shutdown gracioso (máx. 10s) + saída **1**.
- `uncaughtException` → log + saída **1** imediata.
- Handlers de evento isolados: erro em um handler não mata o bot.
- `stop()` é idempotente e nunca rejeita (drain 5s, disconnect 5s, store 5s).

### 7.6 Códigos de saída

| Código | Significado | Supervisor reinicia? |
| --- | --- | --- |
| `0` | Encerramento intencional | Não |
| `1` | Crash / erro fatal | Sim |
| `78` | Terminal (logout/ban) | Não |

## 8. Persistência e segurança

- Sessão em **SQLite** (`.auth/state.sqlite` por padrão), via `@zapo-js/store-sqlite`.
- Providers: `auth`, `signal`, `preKey`, `session`, `identity`, `senderKey`, `appState`, `privacyToken` → `sqlite`; mensagens, threads e contatos → `none`.
- Diretório `0700`, arquivo `0600`, sem truncar um SQLite existente.
- `.auth/`, `data/`, `*.sqlite` e `.tmp/` ficam no `.gitignore`.
- Logs nunca incluem credenciais ou conteúdo de sessão.
- Apenas **um processo por sessão/arquivo**.

## 9. Configuração

Infraestrutura fixa em `src/config.js` (sem leitura de ambiente):

| Valor | Padrão |
| --- | --- |
| `sessionId` | `yui` |
| `storePath` | `.auth/state.sqlite` |
| `logLevel` (zapo) | `error` |
| `reconnectBaseMs` / `reconnectMaxMs` | `1000` / `60000` |
| `healthCheckIntervalMs` / `healthCheckFailures` | `15000` / `5` |
| `connectTimeoutMs` | `20000` |
| `pluginsDir` / `pluginDbPath` | `plugins` / `data/yui.sqlite` |

Preferências de operação ficam no SQLite (`_settings`) e são editadas com `!config`:

| Chave | Padrão | Uso |
| --- | --- | --- |
| `command_prefix` | `!` | Prefixo lido a cada mensagem. |
| `owner_jids` | (vazio) | Dono; `!config claim` no privado grava JID + alt JID. |
| `owner_name` / `bot_name` | (vazio) / `Yui` | Nomes expostos em `ctx.bot`. |
| `unknown_command` | `ignore` | `ignore` ou `reply`. |

O host resolve as settings no boot e mantém um cache em memória; `!config` grava e recarrega na hora.

## 10. Testes

```bash
npm test
```

Cobrem regra do comando, parse CLI, config, pairing, store, drenagem, guard (backoff, terminal, watchdog, single-flight), heartbeat, supervisor (restart, sinais, heartbeat, exit codes) e shutdown com operação pendurada.

Todos os testes usam client/store falsos — nenhum conecta ao WhatsApp.

## 11. Limitações e não-objetivos

- Logout/banimento e códigos 401/405/406/516 são terminais: exigem repareamento.
- Algumas contas exigem passkey/WebAuthn no pareamento; não há bypass headless.
- Não há comandos extras, IA, mídia ou histórico de conversas.
- “Indestrutível” significa que o processo sempre volta e a conexão sempre tenta de novo; disponibilidade do lado do WhatsApp não é garantível.
- Não rode dois processos com a mesma sessão/arquivo.

## 12. Contribuindo

- Leia [`src/internal/README.md`](src/internal/README.md) antes de mexer no motor.
- Mudanças em pairing, shutdown, supervisor/heartbeat, códigos de saída ou formato do store: abra uma issue/discussão antes.
- Inclua testes cobrindo comportamento novo e caminhos de erro.
- Evite novas dependências; se forem necessárias, justifique no PR.
