// MCP server (Streamable HTTP, stateless). Use Authorization: Bearer bf_live_...; never put API keys in URLs.
const L = require('./_lib');

const STYLE = { type: 'string', enum: ['default', 'primary', 'success', 'danger'], description: 'Button color: default, primary (blue), success (green), danger (red)' };
const BOT = { type: 'string', description: '@username or id of the bot. Optional if the user has only one bot.' };
const BTN = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'Label, max 40 chars' },
    kind: { type: 'string', enum: ['text', 'url'], description: 'text = bot sends a reply, url = opens a link' },
    value: { type: 'string', description: 'The reply text, or the https:// link' },
    style: STYLE,
  },
  required: ['text', 'kind', 'value'],
};
const TOOLS = [
  { name: 'list_bots', description: 'List the Telegram bots hosted in this BotFactory account.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_bot', description: 'Read a bot: description, welcome (/start) message and buttons.', inputSchema: { type: 'object', properties: { bot: BOT } } },
  { name: 'set_description', description: 'Set the bot description (max 512 chars).', inputSchema: { type: 'object', properties: { bot: BOT, text: { type: 'string' } }, required: ['text'] } },
  { name: 'set_welcome', description: 'Set the welcome message sent on /start (max 1000 chars).', inputSchema: { type: 'object', properties: { bot: BOT, text: { type: 'string' } }, required: ['text'] } },
  { name: 'set_buttons', description: 'Replace ALL /start buttons. Rows of buttons (max 12 rows, 3 per row).', inputSchema: { type: 'object', properties: { bot: BOT, buttons: { type: 'array', items: { type: 'array', items: BTN } } }, required: ['buttons'] } },
  { name: 'add_button', description: 'Add one button to the bot.', inputSchema: { type: 'object', properties: { bot: BOT, text: BTN.properties.text, kind: BTN.properties.kind, value: BTN.properties.value, style: STYLE, same_row: { type: 'boolean', description: 'Put it beside the last button' } }, required: ['text', 'kind', 'value'] } },
  { name: 'delete_button', description: 'Delete a button by its label.', inputSchema: { type: 'object', properties: { bot: BOT, text: { type: 'string' } }, required: ['text'] } },
  { name: 'list_commands', description: 'List command names on one of the authenticated user’s own bots.', inputSchema: { type: 'object', properties: { bot: BOT } } },
  { name: 'get_command', description: 'Read the current TPY source of one command. Read before editing.', inputSchema: { type: 'object', properties: { bot: BOT, command: { type: 'string', description: 'Command name, e.g. /start or menu' } }, required: ['command'] } },
  { name: 'save_command', description: 'Create or update exactly one TPY command on the authenticated user’s own bot. No command deletion. TPY is sandboxed: no import, no local filesystem, no top-level return. Read existing code first.', inputSchema: { type: 'object', properties: { bot: BOT, command: { type: 'string' }, code: { type: 'string', description: 'Complete TPY source code for this one command.' }, expected_code: { type: 'string', description: 'Exact existing source returned by get_command, or empty string if creating a new command.' } }, required: ['command', 'code', 'expected_code'] } },
  { name: 'env_list', description: 'List environment variable NAMES for one of the authenticated user’s own hosted bots. Secret values are never returned.', inputSchema: { type: 'object', properties: { bot: BOT } } },
  { name: 'env_save', description: 'Create or update one environment variable in the selected hosted bot’s actual Telebot Creator .env command. Values are secret and never returned. The bot restarts after saving.', inputSchema: { type: 'object', properties: { bot: BOT, key: { type: 'string', description: 'Uppercase variable name, e.g. GEMINI_API_KEY' }, value: { type: 'string', description: 'Secret value; do not include it in user-visible output.' } }, required: ['key', 'value'] } },
  { name: 'env_delete', description: 'Delete one environment variable from the selected hosted bot’s actual .env command.', inputSchema: { type: 'object', properties: { bot: BOT, key: { type: 'string' } }, required: ['key'] } },
  { name: 'set_admin', description: 'Set the bot admin (numeric Telegram user id). Empty string removes it.', inputSchema: { type: 'object', properties: { bot: BOT, admin_id: { type: 'string' } }, required: ['admin_id'] } },
  { name: 'add_bot', description: 'Host a new bot using its BotFather token.', inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] } },
];

const rpcOk = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

module.exports = async (req, res) => {
  L.cors(res);
  if (req.method === 'OPTIONS') return L.send(res, 204, '');
  if (req.method === 'GET' || req.method === 'DELETE') return L.send(res, 405, { error: 'Use POST (MCP Streamable HTTP)' });
  if (req.method !== 'POST') return L.send(res, 405, { error: 'POST only' });

  const url = new URL(req.url, 'http://x');
  const auth = String(req.headers.authorization || '');
  const key = /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : '';
  let uid = null;
  try { uid = await L.uidFromApiKey(key); } catch (e) { return L.send(res, 502, rpcErr(null, -32000, 'Bot unreachable: ' + e.message)); }
  if (!uid) return L.send(res, 401, rpcErr(null, -32001, 'Invalid or revoked API key. Create a new one in the BotFactory Mini App → Profile.'), { 'WWW-Authenticate': 'Bearer resource_metadata="https://' + (req.headers['x-forwarded-host'] || req.headers.host) + '/.well-known/oauth-protected-resource"' });

  const msg = await L.readJson(req);
  const batch = Array.isArray(msg) ? msg : [msg];
  const out = [];
  for (const m of batch) {
    if (!m || m.id === undefined || m.id === null) continue; // notifications need no reply
    if (m.method === 'initialize') {
      out.push(rpcOk(m.id, { protocolVersion: (m.params && m.params.protocolVersion) || '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'BotFactory', version: '1.0.0' } }));
    } else if (m.method === 'ping') {
      out.push(rpcOk(m.id, {}));
    } else if (m.method === 'tools/list') {
      out.push(rpcOk(m.id, { tools: TOOLS }));
    } else if (m.method === 'tools/call') {
      const name = m.params && m.params.name, args = (m.params && m.params.arguments) || {};
      if (!L.ops[name]) { out.push(rpcErr(m.id, -32602, 'Unknown tool: ' + name)); continue; }
      try {
        const r = await L.ops[name](uid, args);
        out.push(rpcOk(m.id, { content: [{ type: 'text', text: JSON.stringify(r, null, 2) }] }));
      } catch (e) {
        out.push(rpcOk(m.id, { isError: true, content: [{ type: 'text', text: String(e.message || e) }] }));
      }
    } else if (m.method === 'resources/list') out.push(rpcOk(m.id, { resources: [] }));
    else if (m.method === 'prompts/list') out.push(rpcOk(m.id, { prompts: [] }));
    else out.push(rpcErr(m.id, -32601, 'Method not found'));
  }
  if (!out.length) return L.send(res, 202, '');
  return L.send(res, 200, Array.isArray(msg) ? out : out[0]);
};
