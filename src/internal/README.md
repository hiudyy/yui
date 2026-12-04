# `internal/` — implementação do Yui

Esta pasta contém o motor do bot. A superfície pública do projeto é:

- `src/start.js` — entrada do worker;
- `src/config.js` — configuração fixa, sem ambiente.

O conteúdo de `internal/` **não tem garantia de estabilidade** e pode mudar entre versões. Você não precisa mexer aqui para usar o bot; se for contribuir, leia os contratos abaixo e rode os testes antes de abrir um PR.

## Mapa dos módulos

| Caminho | Responsabilidade |
| --- | --- |
| `whatsapp/client.js` | Orquestra zapo-js, store, guard e handlers; expõe `start`/`stop`. |
| `whatsapp/connection-guard.js` | Backoff exponencial com jitter, hard recycle e watchdog. |
| `whatsapp/message-text.js` | Extrai texto e filtra mensagens recebidas. |
| `whatsapp/pairing-code.js` | Prompt do telefone, `requestPairingCode` e exibição do código. |
| `process/supervisor.js` | Entrada do `npm start`: spawn, restart, heartbeat e sinais. |
| `process/supervisor-policy.js` | Decisões puras de restart e cálculo de delay. |
| `process/heartbeat.js` | Heartbeat do worker para o supervisor via IPC. |
| `shared/cli-args.js` | Parse do argumento `--code`. |
| `shared/pending-tasks.js` | Drenagem de respostas pendentes no shutdown. |
| `shared/store-path.js` | Permissões seguras do SQLite. |
| `shared/terminal-style.js` | Estilo ANSI com fallback para TTY. |
| `shared/logger.js` | Logger com níveis e prefixo. |
| `plugins/host.js` | Ciclo de vida dos plugins e dispatch de comandos. |
| `plugins/loader.js` | Descoberta e importação dos plugins. |
| `plugins/manifest.js` | Validação do `plugin.json`. |
| `plugins/context.js` | Construção do `ctx` entregue aos plugins. |
| `plugins/commands.js` | Registry de comandos (conflitos e nomes reservados). |
| `plugins/command-parser.js` | Prefixo, tokenização e binding de argumentos. |
| `plugins/permissions.js` | Níveis owner / group_admin / everyone. |
| `plugins/database.js` | Banco compartilhado e namespace por plugin. |
| `plugins/events.js` | Event bus compartilhado rastreado por plugin, com timeout por handler. |
| `plugins/normalizer.js` | Lista de eventos do zapo + normalização para eventos Yui. |
| `plugins/timeout.js` | `runWithTimeout` usado por hooks, comandos e eventos. |
| `plugins/scheduler.js` | Timers rastreados por plugin. |
| `plugins/whatsapp.js` | Fachada do cliente WhatsApp (envio, grupos, listeners). |
| `plugins/admin.js` | Comandos `!plugins`, `!config` e `!help` (textos em `ui.js`). |
| `plugins/help.js` | `!help`/`!ajuda`: tutorial pontual de comando específico. |
| `plugins/menu.js` | `!menu`: um comando por submenu, com atalhos (`!menuutils`) e nome completo; envia a mídia configurada. |
| `plugins/menu-media.js` | Detecção da foto/vídeo (própria ou citada), limite de 16 MB e metadados. |
| `plugins/ui.js` | Estilo compartilhado (+ `ctx.ui`). |
| `plugins/plugin-config.js` | Config por plugin (`_plugin_config` + schema). |
| `plugins/migrations.js` | Runner de `migrations/*.sql`. |
| `plugins/watcher.js` | Hot reload (`pluginWatch`). |
| `plugins/errors.js` | Circuit breaker (5 falhas → `paused`). |
| `plugins/settings.js` | Preferências no SQLite (`_settings`), validação e claim do dono. |

## Contratos que não podem quebrar

1. **Reconexão passa pelo guard.** `client.connect()` é single-flight e vira no-op quando o `comms` já existe. Não chame `connect()` solto para “consertar” conexão; use `connection-guard`.
2. **Pairing por código.** No modo `--code`, `auth_qr` é apenas sinal de prontidão — o handler não renderiza QR. `auth_pairing_required` com `forceManual` re-solicita o código reutilizando o telefone já informado.
3. **Shutdown idempotente e limitado.** `stop()` nunca rejeita e usa timeouts: drain 5s, disconnect 5s, store 5s. `guard.stop()` vem primeiro.
4. **Códigos de saída.** `0` = intencional; `1` = crash/erro fatal (supervisor reinicia); `78` = terminal/logout (supervisor **não** reinicia).
5. **Heartbeat é contrato.** O worker envia heartbeat a cada 30s; 90s sem sinal = `SIGKILL` + restart. Não bloqueie o event loop com operação síncrona longa.
6. **Segurança.** Nunca logue credenciais ou conteúdo de sessão. O store guarda apenas o necessário (sem mensagens, threads ou contatos) e usa permissões `0700`/`0600`.
7. **Configuração explícita.** `config.js` é estático (sem ambiente) e os módulos internos recebem opções por parâmetro. Preferências de operação ficam no SQLite (`_settings`) e são lidas via `settings.js`; a mídia do menu fica em `_menu_media` (BLOB).
8. **Estilo.** Funções pequenas, dependências injetadas, erros com `cause` quando fizer sentido e constantes nomeadas em vez de números mágicos.
9. **Host de plugins.** O `client` só encaminha mensagens recebidas para o dispatcher registrado (`setMessageDispatcher`); quem resolve comandos é o `plugins/host.js`. No shutdown, o cliente é parado primeiro (drena tarefas e desconecta) e o host depois (roda `stop()` dos plugins e fecha o banco). O host não pode quebrar guard, watchdog, heartbeat nem os códigos de saída.

## Como validar mudanças

```bash
npm test
```

- Os testes espelham esta pasta em `test/internal/`.
- Mudanças em guard/supervisor exigem testes determinísticos com timers injetados.
- Nenhum teste conecta ao WhatsApp; use o harness de plugins e clients falsos.

## Antes de abrir um PR

- Mudanças em pairing, shutdown, supervisor/heartbeat, códigos de saída ou formato do store: **abra uma issue/discussão antes**.
- Inclua testes cobrindo o comportamento novo e os caminhos de erro.
- Evite novas dependências; se forem necessárias, justifique no PR.
