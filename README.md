# Yui — Bot WhatsApp com plugins

Bot Node.js usando [`zapo-js`](https://www.npmjs.com/package/zapo-js). Ele conecta ao WhatsApp por QR Code ou código de pareamento e carrega **plugins** locais da pasta `plugins/`. O comando `!ping` é o plugin de exemplo.

## Documentação

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — visão geral, topologia de processos, fluxos, resiliência e contratos.
- [`src/internal/README.md`](src/internal/README.md) — mapa dos módulos internos e invariantes que não podem quebrar.
- [`docs/PLUGIN_API.md`](docs/PLUGIN_API.md) — plano do sistema de plugins (base v1).
- [`docs/PLUGIN_API.md`](docs/PLUGIN_API.md) — evolução v2 (config por plugin, API completa, admin).
- [`docs/PLUGIN_API.md`](docs/PLUGIN_API.md) — referência da API de plugins.
- [`docs/PLUGIN_API.md`](docs/PLUGIN_API.md) — referência da API de plugins.

## Requisitos

- Node.js `>=22.13.0` (necessário para o SQLite nativo via `node:sqlite`).
- Conta do WhatsApp e celular para parear o dispositivo.
- Terminal com suporte a caracteres Unicode para exibir o QR Code.

## Instalação

```bash
npm install
```

Não há `.env`: a infraestrutura é fixa em `src/config.js` e as preferências do bot (prefixo, dono, nomes) ficam no SQLite.

## Execução

### Via QR Code (padrão)

```bash
npm start
```

Na primeira execução:

1. Um QR Code aparecerá no terminal.
2. No celular, abra **WhatsApp → Aparelhos conectados → Conectar um aparelho**.
3. Escaneie o QR Code.
4. Envie `!config claim` **no privado** para definir você como dono.
5. Envie `!ping` para o número conectado.

### Via código de pareamento

```bash
npm start -- --code
```

Na primeira execução:

1. O terminal pedirá o número de telefone (com código do país, ex: `5511999999999`).
2. Um código de 8 dígitos será exibido no terminal (ex: `ABCD-1234`).
3. No celular, abra **WhatsApp → Aparelhos conectados → Conectar com número de telefone**.
4. Digite o código exibido quando solicitado.
5. Envie `!config claim` **no privado** para definir você como dono.
6. Envie `!ping` para o número conectado.

Resposta esperada (valores variam):

```text
• *Online há:* 3m 12s
• *Memória:* 48.3 MB
• *Tempo de resposta:* 0.102s
```

Para reiniciar automaticamente durante o desenvolvimento:

```bash
npm run dev
```

## Comandos e plugins

Os comandos vêm de plugins em `plugins/<id>/`. Cada plugin tem um `plugin.json` (manifesto) e um arquivo de entrada que registra comandos e eventos.

O plugin `ping` de exemplo responde a `!ping` com um cartão de saúde do bot (tempo online, memória e tempo de resposta):

- O prefixo padrão é `!` e pode ser trocado com `!config set prefix ?`.
- Nomes de comando diferenciam maiúsculas de minúsculas: `!PING` não responde.
- `!ping` funciona em DM e em grupos; a resposta cita a mensagem.
- O plugin define `cooldownMs` (padrão `1000`): pings repetidos no intervalo são ignorados.
- Mensagens do próprio número e eventos de status são ignorados.
- Comandos administrativos (`!plugins`, `!config`) são restritos ao dono. Na primeira execução, envie `!config claim` **no privado** para definir o dono.
- `!help <comando>` (ou `!ajuda <comando>`) mostra o tutorial do comando; `!menu` mostra um comando por submenu (`!menuutils`, `!menudono`, ...) e aceita foto/vídeo configurada (menu e submenus); `!plugins` gerencia plugins (`list/status/commands/config/enable/disable/reload/group`); `!config` edita prefixo, dono, nomes, avisos e a mídia do menu.

Além de comandos, plugins recebem eventos normalizados (`message.received`, `group.participants.add`, `connection.open`, ...), emitem eventos próprios (`ctx.events.emit`) e têm acesso bruto a todos os eventos do zapo-js via `ctx.events.on('raw')`.

Plugins de exemplo: `ping` (`!ping` → cartão com saúde do bot).

Veja [`docs/PLUGIN_API.md`](docs/PLUGIN_API.md) para escrever seus próprios plugins.

## Configuração

Infraestrutura (fixa em `src/config.js`, sem ambiente):

| Valor | Padrão | Descrição |
| --- | --- | --- |
| `sessionId` | `yui` | Identificador estável da sessão. |
| `storePath` | `.auth/state.sqlite` | Banco de credenciais. |
| `logLevel` | `error` | Nível do zapo-js; só erros de conexão. |
| `reconnectBaseMs` / `reconnectMaxMs` | `1000` / `60000` | Backoff de reconexão. |
| `healthCheckIntervalMs` / `healthCheckFailures` | `15000` / `5` | Watchdog. |
| `connectTimeoutMs` | `20000` | Timeout de abertura do socket. |
| `pluginsDir` | `plugins` | Pasta local de plugins. |
| `pluginDbPath` | `data/yui.sqlite` | Banco compartilhado (também guarda as preferências). |
| `pluginTimeoutMs` | `10000` | Teto de timeout de handlers. |
| `pluginsStrict` | `false` | Falha de plugin impede o boot. |
| `pluginWatch` | `false` | Hot reload em dev: recarrega o plugin ao salvar (`npm run dev` liga). |
| `pluginDebugEvents` | `false` | Repassa os 11 eventos `debug_*` aos plugins. |

Preferências do bot (SQLite, tabela `_settings`, editáveis com `!config`):

| Chave | Padrão | Descrição |
| --- | --- | --- |
| `prefix` | `!` | Prefixo de comandos; vale na mensagem seguinte. |
| `owner` | (vazio) | Dono do bot; definido com `!config claim` no privado ou `!config set owner <jid>`. |
| `owner_name` | (vazio) | Nome do dono, exposto em `ctx.bot.ownerName()`. |
| `bot_name` | `Yui` | Nome do bot, exposto em `ctx.bot.name()`. |
| `unknown_command` | `ignore` | `ignore` ou `reply` para comandos inexistentes. |
| `cooldown_notice` | `ignore` | `ignore` ou `reply` (`⏳ Espere Xs`) em cooldown. |

A mídia do menu fica na tabela `_menu_media` (BLOB + metadados, limite de 16 MB),
não em `_settings`. Defina enviando uma foto/vídeo com a legenda
`!config set menu_media` ou respondendo uma mídia com esse comando; remova com
`!config unset menu_media`. Vídeo é enviado como GIF.

```text
!config                  # mostra a configuração
!config claim            # define você como dono (só no privado, uma vez)
!config set prefix ?
!config set owner 5511999999999
!config set bot_name Yui
!config set menu_media   # envie/responda a foto ou vídeo com esta legenda
!config unset menu_media
!config unset bot_name
```

Caminhos relativos são resolvidos a partir do diretório de execução.

## Persistência e segurança

- A sessão é salva em SQLite para não precisar parear novamente a cada reinício.
- O arquivo de sessão contém credenciais sensíveis. Não o compartilhe nem o adicione ao Git.
- O diretório do store é restrito a `0700` e o arquivo SQLite a `0600`; use um diretório dedicado para o store.
- `.auth/`, `data/`, `*.sqlite` e `node_modules/` já estão no `.gitignore`.
- Mensagens, threads e contatos não são arquivados no store.
- Execute somente um processo por `sessionId` e arquivo de sessão.
- O encerramento com `SIGINT`/`SIGTERM` aguarda até 5 segundos pelas respostas pendentes e usa `disconnect()`, preservando a sessão.
- Para forçar um novo pareamento, encerre o bot e remova `.auth/state.sqlite`.

## Resiliência e auto-restart

A conexão é protegida em quatro camadas:

1. **Transporte (zapo-js)**: o socket reconecta sozinho a cada 2s, sem limite de tentativas, com timeout de abertura fixo em 20s.
2. **Guardião de conexão**: em quedas não terminais, faz `disconnect()` + `connect()` (hard recycle) com backoff exponencial e jitter de 1s a 60s.
3. **Watchdog**: a cada `HEALTH_CHECK_INTERVAL_MS`, verifica `connected`/`registered`; após `HEALTH_CHECK_FAILURES` falhas consecutivas, força a reciclagem.
4. **Supervisor de processo**: `npm start` inicia um supervisor que reexecuta o worker se ele cair, com espera de 0s, 1s, 2s, 5s, 10s e 30s. O worker envia heartbeat a cada 30s via IPC; se ficar 90s sem heartbeat (event loop travado), o supervisor envia `SIGKILL` e reinicia.

### Comportamento em falhas

| Situação | Ação |
| --- | --- |
| Queda temporária de rede | Reconexão automática (transporte) e hard recycle se necessário |
| `connect()` falha | Retry com backoff + jitter |
| Socket aberto porém sem estado consistente | Watchdog recicla após as checagens configuradas |
| Processo vivo mas travado (sem heartbeat) | Supervisor envia `SIGKILL` e reinicia o worker |
| Exceção não capturada | Worker sai com código 1; supervisor reinicia |
| `unhandledRejection` | Shutdown gracioso (até 10s) e saída 1; supervisor reinicia |
| Logout, banimento ou 401/405/406/516 | Terminal: aviso e saída 78; supervisor **não** reinicia |

`SIGINT`/`SIGTERM` são repassados ao worker; se ele não encerrar em 15s, o supervisor envia `SIGKILL`.

Para rodar sem supervisor (debug): `npm run start:worker`.
Para desenvolvimento com hot reload: `npm run dev`.

## Testes

```bash
npm test
```

Os testes cobrem:

- Parser de comandos: prefixo, aspas, aliases, choices, argumentos `rest`.
- Registry de comandos: conflitos, nomes reservados e metadados.
- Manifesto: id, semver, `apiVersion`, entry seguro e capabilities.
- Loader: descoberta, importação e erros por plugin.
- Host: ciclo de vida, conflito de comando, escopo, cooldown, circuit breaker, reload e `!plugins`/`!help`/`!config`.
- Eventos: repasse bruto, normalização, filtro por grupo, `includeSelf` e timeout por handler.
- Permissões: owner, group_admin (fail closed) e everyone.
- Banco: namespace `{{prefix}}`, KV, estado por grupo e transações.
- Event bus: prioridade, filtros, `raw`, timeout por plugin e isolamento de erros.
- Configuração fixa + preferências no SQLite (`_settings`) e `!config`.
- Backoff com jitter, hard recycle, watchdog, eventos terminais e single-flight.
- Política de restart do supervisor (códigos, delays e execução estável).
- Heartbeat worker ↔ supervisor e detecção de processo travado.
- Fronteiras de erro, shutdown à prova de falha e drenagem de mensagens pendentes.
- Permissões seguras do store sem truncar arquivos existentes.

## Estrutura

`start.js` e `config.js` são os arquivos do dia a dia. Tudo que raramente precisa ser tocado vive em `internal/`, organizado por domínio — pensado para leitura e contribuição em projeto open source.

```text
src/
├── start.js                          # Entrada do worker (config, client, host, heartbeat)
├── config.js                         # Configuração fixa (sem ambiente)
├── plugin-api.js                     # Superfície pública (definePlugin, tipos)
├── internal/
│   ├── README.md                     # Contratos e mapa da implementação
│   ├── whatsapp/
│   │   ├── client.js                 # zapo-js, store, guard e dispatcher de mensagens
│   │   ├── connection-guard.js       # Backoff + jitter, watchdog e hard recycle
│   │   ├── message-text.js           # Extrator de texto e filtro de mensagens
│   │   └── pairing-code.js           # Prompt do telefone e código
│   ├── plugins/
│   │   ├── host.js                   # Ciclo de vida e dispatch de comandos
│   │   ├── loader.js                 # Descoberta e importação de plugins
│   │   ├── manifest.js               # Validação do plugin.json
│   │   ├── context.js                # Construção do ctx do plugin
│   │   ├── commands.js               # Registry de comandos
│   │   ├── command-parser.js         # Prefixo, tokenização e argumentos
│   │   ├── permissions.js            # owner / group_admin / everyone
│   │   ├── database.js               # Banco compartilhado + namespace
│   │   ├── events.js                 # Event bus compartilhado
│   │   ├── normalizer.js             # Eventos do zapo → eventos Yui
│   │   ├── timeout.js                # runWithTimeout de handlers
│   │   ├── scheduler.js              # Timers rastreados por plugin
│   │   ├── whatsapp.js               # Fachada do cliente WhatsApp
│   │   ├── admin.js                  # Comandos !plugins e !config
│   │   ├── help.js                   # !help/!ajuda (tutorial de comando)
│   │   ├── menu.js                   # !menu (um comando por submenu, com atalhos)
│   │   ├── ui.js                     # Estilo compartilhado (+ ctx.ui)
│   │   ├── plugin-config.js          # Config por plugin (_plugin_config)
│   │   ├── migrations.js             # Runner de migrations
│   │   ├── watcher.js                # Hot reload (pluginWatch)
│   │   ├── errors.js                 # Circuit breaker
│   │   └── settings.js               # Preferências no SQLite (_settings)
│   ├── process/
│   │   ├── supervisor.js             # Entrada do supervisor de processo
│   │   ├── supervisor-policy.js      # Política de restart (códigos e delays)
│   │   └── heartbeat.js              # Heartbeat do worker para o supervisor
│   └── shared/
│       ├── cli-args.js               # Parse do argumento --code
│       ├── logger.js                 # Logger com níveis e prefixo
│       ├── pending-tasks.js          # Drenagem de respostas no shutdown
│       ├── store-path.js             # Permissões seguras do SQLite
│       └── terminal-style.js         # Estilo ANSI com fallback para TTY
plugins/
└── ping/                             # !ping → cartão de saúde
test/
├── config.test.js
├── plugin-api.test.js
└── internal/
    ├── whatsapp/
    │   ├── client.test.js
    │   ├── connection-guard.test.js
    │   ├── message-text.test.js
    │   └── pairing-code.test.js
    ├── plugins/
    │   ├── host.test.js
    │   ├── loader.test.js
    │   ├── manifest.test.js
    │   ├── context.test.js
    │   ├── commands.test.js
    │   ├── command-parser.test.js
    │   ├── permissions.test.js
    │   ├── database.test.js
    │   ├── database-namespace.test.js
    │   ├── events.test.js
    │   ├── scheduler.test.js
    │   ├── whatsapp.test.js
    │   └── admin.test.js
    ├── process/
    │   ├── supervisor.test.js
    │   ├── supervisor-policy.test.js
    │   └── heartbeat.test.js
    └── shared/
        ├── cli-args.test.js
        ├── logger.test.js
        ├── pending-tasks.test.js
        └── store-path.test.js
```

## Limitações

- Projeto independente, não afiliado ou endossado pelo WhatsApp.
- O zapo-js já reconecta o socket nativamente; este bot adiciona hard recycle, watchdog e supervisor de processo.
- Logout, banimento ou códigos 401/405/406/516 são terminais: não há reconexão automática; é preciso reparear.
- Nenhum sistema garante disponibilidade do lado do WhatsApp; o objetivo aqui é o processo sempre voltar e a conexão sempre tentar de novo.
- Algumas contas podem exigir passkey/WebAuthn durante o pareamento; não há bypass headless.
- Este bot não implementa IA nem histórico de conversas; novas funções entram como plugins.
- O sistema de plugins cobre comandos, eventos, config por plugin (`_plugin_config`), migrations, hot reload, circuit breaker e fachada completa do WhatsApp (texto, mídia, enquetes, reações, grupos).
