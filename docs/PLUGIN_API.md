# API de Plugins do Yui (v1)

> Status: **Fases A–D concluídas**. Comandos, eventos, config por plugin, fachada
> completa do WhatsApp, migrations, hot reload, circuit breaker e admin completo
> funcionam de ponta a ponta. O plano detalhado (v1 + v2) está em
> [`PLUGIN_API.md`](PLUGIN_API.md) e
> [`PLUGIN_API.md`](PLUGIN_API.md).

## Import

```json
// package.json
"exports": {
  ".": "./src/start.js",
  "./plugin": "./src/plugin-api.js"
}
```

```js
import { definePlugin, PLUGIN_API_VERSION } from 'yui-ping-bot/plugin';
```

## `definePlugin(definition)`

Valida e congela a definição do plugin. Também é aceito exportar um objeto simples; `definePlugin` existe para validação e tipagem.

```js
export default definePlugin({
  async setup(ctx) {},       // obrigatório
  async start(ctx) {},       // opcional: conexão aberta
  async stop(ctx) {},        // opcional: unload/shutdown/reload
  validateConfig(config) {}, // opcional: retorna array de erros
});
```

| Hook | Quando roda |
| --- | --- |
| `setup` | Uma vez por carga/reload; registra comandos e eventos. |
| `start` | Quando a conexão abre (e após enable/reload com conexão aberta). |
| `stop` | No unload, reload, disable ou shutdown. |
| `validateConfig` | Depois das migrations e antes do `setup`; erro marca o plugin como `failed`. |

## Manifesto (`plugin.json`)

```json
{
  "id": "welcome",
  "name": "Boas-vindas",
  "version": "1.0.0",
  "apiVersion": 1,
  "description": "Boas-vindas e despedida por grupo.",
  "entry": "index.js",
  "timeoutMs": 10000,
  "capabilities": ["messages.send", "groups.read", "db", "config"],
  "defaultConfig": { "cooldownMs": 1000 },
  "configSchema": {
    "template": { "type": "string", "default": "Bem-vindo(a), {name}!" },
    "mode": { "type": "string", "choices": ["on", "off"], "default": "on" }
  }
}
```

Regras principais:

- `id`: `^[a-z0-9][a-z0-9-]{1,31}$`, igual ao nome da pasta.
- `apiVersion`: `1`.
- `entry`: relativo, sem `..`, terminando em `.js`/`.mjs`.
- `timeoutMs`: 1000–60000 (teto efetivo com `pluginTimeoutMs`).
- `capabilities`: declarativas (não bloqueiam acesso bruto): `messages.read`,
  `messages.send`, `groups.read`, `groups.manage`, `db`, `scheduler`, `config`,
  `events.emit`, `whatsapp.raw`.
- `defaultConfig`: objeto serializável em JSON.
- `configSchema`: `{ chave: { type, default, choices?, description?, secret? } }`.
  Tipos: `string | number | boolean`. `default` é obrigatório e deve estar em
  `choices` quando houver. Chaves reservadas: `get/all/set/reset/defaults/schema`.
  `defaultConfig` e `configSchema` são mesclados: o `default` do schema vence;
  valores do `defaultConfig` na mesma chave precisam respeitar tipo/choices.

## Contexto (`ctx`)

| Campo | Descrição |
| --- | --- |
| `ctx.id`, `ctx.version`, `ctx.dir` | Identidade do plugin. |
| `ctx.logger` | Logger prefixado `[plugin:<id>]`. |
| `ctx.config` | Store persistente: `get/chave`, `all()`, `set(chave, valor)`, `reset([chave])`, `defaults`, `schema`. |
| `ctx.db` | Banco compartilhado: `exec/prepare/{{prefix}}`, `transaction`, `kv`, `groupState`, `appliedMigrations()`. |
| `ctx.commands.register(def)` | Registra um comando. |
| `ctx.events.on(type, handler, opts)` | Assina eventos normalizados/raw. |
| `ctx.events.emit(type, payload)` | Emite evento custom para outros plugins. |
| `ctx.whatsapp.send(jid, content, opts)` | Envio genérico (texto ou objeto tipado). |
| `ctx.whatsapp.sendText/sendImage/sendVideo/sendAudio/sendDocument/sendSticker/sendPtv` | Atalhos de mídia. |
| `ctx.whatsapp.sendPoll/react/revoke/pin/unpin` | Enquetes, reações, apagar, fixar. |
| `ctx.whatsapp.markRead/typing/downloadMedia/getProfilePicture` | Leitura, digitando, mídia, foto. |
| `ctx.whatsapp.groups.*` | `metadata/isAdmin/create/add/remove/promote/demote/leave/setSubject/setDescription/inviteCode/revokeInvite/joinVia*`. |
| `ctx.whatsapp.raw` | `WaClient` completo (instável). |
| `ctx.whatsapp.on/once/off` | Assinaturas rastreadas no client bruto. |
| `ctx.scheduler.after/every/cancel` | Timers com limpeza automática. |
| `ctx.bot.name()` / `ctx.bot.ownerName()` / `ctx.bot.settings()` | Nomes e snapshot das settings (SQLite, ao vivo). |
| `ctx.host.list/get/self/reload/enable/disable` | Introspecção e gestão dos plugins. |
| `ctx.client` | `WaClient` bruto (mesmo que `ctx.whatsapp.raw`). |
| `ctx.ui` | helpers de texto: `bold/italic/code/bullets/title/plural/error/success/warn/hint`. |

## Comandos

```js
ctx.commands.register({
  name: 'welcome',
  aliases: ['bv'],
  description: 'Configura boas-vindas.',
  usage: '!welcome <on|off>',
  examples: ['!welcome on'],
  tutorial: 'Envie !welcome on para ativar. O bot passa a receber quem entra no grupo.',
  menu: 'grupo',                // submenu do !menu (default 'geral')
  scope: 'group',               // 'dm' | 'group' | 'both'
  permission: 'group_admin',    // 'everyone' | 'group_admin' | 'owner'
  cooldownMs: 3000,
  hidden: false,
  args: [
    { name: 'action', type: 'string', required: true, choices: ['on', 'off'] },
  ],
  async run({ args, reply }) {
    // ...
  },
});
```

- Prefixo atual (`!config set prefix`, default `!`).
- Conflito de nome/alias faz o plugin falhar ao carregar.
- `plugins`, `config`, `help`, `ajuda` e `menu` são nomes reservados do host.
- `!help <comando>` (ou `!ajuda <comando>`) mostra o tutorial passado pelo plugin
  (`tutorial`) mais `usage/examples/args`; `hidden` é invisível para não-donos.
- `!menu` mostra a vitrine por submenu; cada submenu vira um comando
  (`!menu<atalho>`, ex.: `!menuutils`) — veja a seção Menu.

## Menu

`!menu` mostra **um comando por submenu**, no visual clássico (cabeçalho com nome do bot e de quem chamou), sem contagem de comandos.

```text
╭┈⊰ 🌸 『 *Yui* 』
┊Olá, Ana!
╰─┈┈┈┈┈◜❁◞┈┈┈┈┈─╯

╭┈❁ *MENU PRINCIPAL*
┊
┊•.̇𖥨֗💖⭟!menudono
┊•.̇𖥨֗💖⭟!menuutils
╰─┈┈┈┈┈◜❁◞┈┈┈┈┈─╯
```

Cada submenu responde por várias formas: o atalho exibido (`!menuutils`), o nome completo (`!menuutilidades`) e prefixos (`!menuutil`, `!menuuti`). Todos abrem a mesma caixa.

Cada comando declara `menu: 'nome'` no registro (letras e números, até 24 caracteres; default `'geral'`). O host cria o comando do submenu automaticamente — o plugin não precisa registrar nada extra. Um submenu só aparece se tiver pelo menos um comando visível para quem chamou (`hidden` some para não-donos). `menu` e o prefixo `menu*` são reservados do host.

Submenus já criados: `geral`, `down`, `adm`, `bn`, `dono`, `memb`, `ferramentas`, `fig`, `alteradores`, `rpg`, `vip` e `utilidades`. Os que ainda não têm comandos **não aparecem no `!menu`**, mas já existem (`!menuadm`, `!menuferramentas`, ...) e recebem comandos de qualquer plugin que declare `menu: 'adm'`, etc. Dentro de um submenu o bot lista só os comandos (`!comando`), sem descrição; os detalhes ficam no `!help <comando>`.

O dono pode dar uma foto ou um vídeo ao menu: vale para o menu principal **e** para todos os submenus. A mídia é enviada com o texto na legenda; vídeo vai como GIF (`gifPlayback: true`). Se o envio falhar, cai no texto normal. Veja `!config set menu_media` abaixo.

## Config do plugin

```js
ctx.config.get('template');   // valor efetivo (override ?? default)
ctx.config.all();              // { ...efetivos }
ctx.config.set('mode', 'off'); // valida pelo schema e persiste em _plugin_config
ctx.config.reset('mode');      // volta ao default
ctx.config.reset();            // limpa todos os overrides
```

Dono edita pelo WhatsApp: `!plugins config <id> [chave] [valor|--reset]`.
Valores `secret: true` aparecem mascarados (`••••••`).

## Configuração do bot (`!config`)

| Comando | Quem pode | Efeito |
| --- | --- | --- |
| `!config` / `!config list` | dono | Mostra as preferências atuais (`(padrão)` marca defaults). |
| `!config get <chave>` | dono | Mostra um valor. |
| `!config set prefix ?` | dono | Troca o prefixo na hora. |
| `!config set owner ...` | dono | Não troca direto: o bot ensina a usar `transfer`. |
| `!config set bot_name Yui` | dono | Nome exposto em `ctx.bot.name()`. |
| `!config set owner_name Ana` | dono | Nome exposto em `ctx.bot.ownerName()`. |
| `!config set unknown_command reply` | dono | Responde a comandos inexistentes. |
| `!config set cooldown_notice reply` | dono | Avisa `⏳ Espere Xs` em cooldown. |
| `!config set menu_media` | dono | Define a foto/vídeo do menu: envie a mídia com essa legenda ou responda uma mídia com o comando. |
| `!config set menu_media remove` | dono | Remove a mídia do menu. |
| `!config unset/reset [chave]` | dono | Volta ao default (sem chave, tudo menos dono). |
| `!config whoami` | dono | Mostra seu JID/LID. |
| `!config transfer [nome ou número]` | dono | Cria um convite com código (vale 24h). |
| `!config transfer cancel` | dono | Cancela o convite pendente. |
| `!config claim [código]` | qualquer um, **só em DM** | Na primeira vez vira dono; com código confirma o convite. |
| `!config help [chave\|comando]` | dono | Tutorial de cada chave e comando. |

`!config set <chave>` sem valor mostra a ajuda da chave. As preferências ficam na
tabela `_settings` de `data/yui.sqlite`. A mídia do menu fica na tabela
`_menu_media` (BLOB + metadados, limite de 16 MB) para não pesar nas configurações.
`!config claim` grava o JID principal e o alternativo (LID).

## Comandos do host

```
!help|ajuda <comando>            público; tutorial do comando; hidden só p/ dono
!menu                            público; um comando por submenu (sem contagem)
!plugins list|ls                   lista com estado e contadores
!plugins status|info|st <id>       detalhes + último erro
!plugins commands|cmds [id]        comandos registrados
!plugins config|cfg <id> [chave] [valor|--reset]
!plugins enable|disable <id>
!plugins reload <id>|all
!plugins group <id> on|off         (dentro do grupo)
!plugins group list [id]
!plugins help [opção]            tutorial de cada opção
!config|list                     preferências atuais
!config get|set|unset|reset      ver, mudar e restaurar
!config set menu_media           foto/vídeo do menu (envie ou responda a mídia)
!config whoami|transfer|claim
!config help [chave|comando]     tutorial de cada opção
```

Todos owner-only. Sem dono, `!plugins` orienta `!config claim`.

## Eventos

```js
ctx.events.on('group.participants.add', async ({ groupJid, participants }, { fromSelf }) => {
  // ...
}, { priority: 100, filter: (event) => event.groupJid === '1203...@g.us' });

ctx.events.on('message.received', async (event) => {
  // { text, kind, chat: { jid, isGroup }, sender: { jid, displayName }, isGroup, fromMe }
});

ctx.events.on('raw', ({ name, payload }) => {
  // qualquer evento do zapo-js
}, { includeSelf: true });

// Emitir para outros plugins:
await ctx.events.emit('psp:meu-plugin:pronto', { ok: true });

// Reagir a mudanças de preferência:
ctx.events.on('bot.settings.changed', async ({ settings }) => { /* ... */ });
```

- `raw` entrega `{ name, payload }` de todos os eventos do `WaClientEventMap` (38).
- `pluginDebugEvents` acrescenta os 11 eventos `debug_*` (fixo em `src/config.js`).
- Opções: `priority` (desc), `filter(payload)`, `includeSelf` (default `false`).
- Execução sequencial; erro/timeout de um handler não afeta os outros (e conta no circuit breaker).
- Timeout efetivo: menor entre `timeoutMs` do `plugin.json` (default 10s) e `pluginTimeoutMs` (10s).
- Falhas consecutivas (comandos + eventos): 5 → plugin `paused` por 5 min, retoma sozinho.
- Estado por grupo: normalizados só chegam se o plugin estiver habilitado no grupo (`!plugins group`); `raw` sempre entrega.

Eventos normalizados: `message.received`, `message.sent`, `message.receipt`, `presence.update`, `chatstate.update`, `call.received`, `group.participants.add/remove/promote/demote/invite`, `group.updated`, `group.created/deleted`, `connection.open/close`, `history.sync`, `offline.resume`. Payloads completos em `docs/PLUGIN_API.md` §8.2.

## Banco de dados

```js
ctx.db.exec('CREATE TABLE IF NOT EXISTS {{prefix}}settings (...)');
ctx.db.kv.set('group:123', { welcomeEnabled: true });
ctx.db.groupState.set('120363...@g.us', false);
ctx.db.appliedMigrations(); // ['001_counts.sql']
```

- Banco único: `data/yui.sqlite` (WAL, tabelas `p_<id>_*`).
- Migrations automáticas: `plugins/<id>/migrations/*.sql` (ordenadas, transacionadas, `{{prefix}}` expandido, idempotentes via `_plugin_migrations`).
- `ctx.db.raw` permite SQL sem substituição (modelo confiável).

## Acesso bruto

```js
ctx.whatsapp.raw.message.send(jid, { type: 'text', text: 'oi' });
ctx.client.group.addParticipants(groupJid, [jid]);
```

O client bruto dá acesso completo. A fachada é conveniência, não limite. **Instalar um plugin é confiar no código dele.**

## Plugins de exemplo

- `ping`: `!ping` → cartão com tempo online, memória e tempo de resposta (cooldown configurável via `!plugins config ping cooldownMs 2000`).

## Versionamento

- `PLUGIN_API_VERSION = 1`.
- Mudanças incompatíveis sobem para `2`.
- `ctx.whatsapp.raw` / `ctx.client` são explicitamente instáveis; a fachada é estável dentro da versão da API.
