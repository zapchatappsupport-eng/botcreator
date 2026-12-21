// Shared helpers: Telegram initData check, signed calls to the bot (TBC webhook), codes, API keys.
const crypto = require('crypto');

const env = (k, d = '') => (process.env[k] || d).trim();
const hmac = (key, data, enc = 'hex') => crypto.createHmac('sha256', key).update(data).digest(enc);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const b64u = (s) => Buffer.from(s).toString('base64url');

function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const k of Object.keys(headers)) res.setHeader(k, headers[k]);
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-init-data, x-session, mcp-session-id, mcp-protocol-version');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
}
async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = typeof req.body === 'string' ? req.body : '';
  if (!raw) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    raw = Buffer.concat(chunks).toString('utf8');
  }
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

// ---- Telegram Mini App initData validation ----
function verifyInitData(initData, maxAgeSec = 86400) {
  const token = env('BOT_TOKEN');
  if (!token || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dcs = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const calc = crypto.createHmac('sha256', secret).update(dcs).digest('hex');
  const a = Buffer.from(calc), b = Buffer.from(hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const age = Math.floor(Date.now() / 1000) - Number(params.get('auth_date') || 0);
  if (!(age >= 0 && age <= maxAgeSec)) return null;
  try {
    const user = JSON.parse(params.get('user') || '{}');
    if (!user.id) return null;
    return { uid: String(user.id), user };
  } catch { return null; }
}

// ---- Browser / app sessions (issued after "Verify in Telegram"), 7 days ----
const sessKey = () => 'session:' + env('MINI_SECRET');
function signSession(obj) { const b = b64u(JSON.stringify(obj)); return b + '.' + hmac(sessKey(), b); }
function readSession(t) {
  if (!env('MINI_SECRET')) return null;
  const [b, s] = String(t || '').split('.');
  if (!b || !s) return null;
  const expected = hmac(sessKey(), b);
  const actual = Buffer.from(s);
  const wanted = Buffer.from(expected);
  if (actual.length !== wanted.length || !crypto.timingSafeEqual(actual, wanted)) return null;
  try { const o = JSON.parse(Buffer.from(b, 'base64url').toString('utf8')); return o.exp > Date.now() && o.uid ? o : null; } catch { return null; }
}
// Who is calling? Telegram Mini App (signed initData) or a verified browser/app session.
function authFrom(req, body) {
  const t = verifyInitData(req.headers['x-init-data'] || (body && body.initData));
  if (t) return { uid: t.uid, user: t.user, via: 'telegram' };
  const s = readSession(req.headers['x-session']);
  if (s) return { uid: String(s.uid), user: s.user || { id: s.uid }, via: 'session' };
  return null;
}
const htmlEsc = (x) => String(x || '').replace(/[&<>"]/g, '').slice(0, 80);
function clientInfo(req) {
  const ua = String(req.headers['user-agent'] || '');
  const ip = String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || '').split(',')[0].trim();
  let br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Unknown browser';
  if (/; wv\)|WebView/.test(ua)) br = 'BotFactory app';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown device';
  const d = new Date();
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const when = `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
  return { when, device: htmlEsc(`${br} · ${os}`), ip: htmlEsc(ip || 'unknown') };
}

// ---- Signed call to the bot's "miniapi" webhook ----
async function tbc(action, uid, payload = {}) {
  const url = env('TBC_WEBHOOK_URL'), secret = env('MINI_SECRET');
  if (!url || !secret) throw new Error('Server is missing TBC_WEBHOOK_URL or MINI_SECRET');
  const body = JSON.stringify({ uid: String(uid), action, payload });
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-sig': hmac(secret, body) },
    body,
  });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = null; }
  if (!j) throw new Error('Bot did not answer correctly (' + r.status + ')');
  const d = j.result && typeof j.result === 'object' && 'ok' in j.result ? j.result : j;
  if (d.ok === false) throw new Error(d.error || 'Bot refused the request');
  return d;
}

// ---- Website login codes (signed, 10 minutes) ----
const loginKey = () => 'login:' + env('MINI_SECRET');
function newLoginCode() {
  if (!env('MINI_SECRET')) throw new Error('Server is missing MINI_SECRET');
  const t = Math.floor(Date.now() / 1000).toString(36);
  const r = crypto.randomBytes(6).toString('hex');
  const sig = hmac(loginKey(), t + r).slice(0, 8);
  return t + r + sig; // 6-7 + 12 + 8 chars, letters/digits only
}
function checkLoginCode(code, maxAgeSec = 600) {
  if (!env('MINI_SECRET')) return false;
  code = String(code || '');
  if (!/^[a-z0-9]{24,32}$/.test(code)) return false;
  const sig = code.slice(-8), body = code.slice(0, -8);
  const expected = Buffer.from(hmac(loginKey(), body).slice(0, 8));
  const actual = Buffer.from(sig);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return false;
  const t = parseInt(body.slice(0, body.length - 12), 36);
  const age = Math.floor(Date.now() / 1000) - t;
  return Number.isFinite(t) && age >= 0 && age <= maxAgeSec;
}

// ---- API keys: bf_live_<uid>_<40 random>; only the SHA-256 is stored in the bot ----
function newApiKey(uid) {
  const A = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let o = '';
  while (o.length < 40) for (const x of crypto.randomBytes(64)) if (x < 248 && o.length < 40) o += A[x % 62];
  return `bf_live_${uid}_${o}`;
}
async function uidFromApiKey(key) {
  const m = /^bf_live_(\d{3,15})_([A-Za-z0-9]{40})$/.exec(String(key || '').trim());
  if (!m) return null;
  const r = await tbc('key_check', m[1], { hash: sha256(key.trim()) });
  return r.valid ? m[1] : null;
}

// ---- Bot operations (used by the Mini App, the AI tab and the MCP server) ----
const STYLES = ['default', 'primary', 'success', 'danger'];
function cleanButtons(rows) {
  if (!Array.isArray(rows)) throw new Error('buttons must be a list of rows');
  const out = [];
  for (const row of rows) {
    const r = Array.isArray(row) ? row : [row];
    const o = [];
    for (const b of r) {
      if (!b || typeof b !== 'object') continue;
      const text = String(b.text || '').trim();
      const kind = b.kind === 'url' ? 'url' : 'text';
      let value = String(b.value || '').trim();
      const style = STYLES.includes(b.style) ? b.style : 'default';
      if (!text) continue;
      if (kind === 'url' && !/^(https?|tg):\/\//i.test(value)) value = 'https://' + value;
      o.push({ text: text.slice(0, 40), kind, value: value.slice(0, 1000), style });
    }
    for (let i = 0; i < o.length; i += 3) out.push(o.slice(i, i + 3));
  }
  return out.slice(0, 12);
}
async function resolveBot(uid, ref) {
  const { bots } = await tbc('bots', uid);
  if (!bots.length) throw new Error('You have no bots yet. Add one first.');
  const q = String(ref || '').trim().replace(/^@/, '').toLowerCase();
  if (!q) { if (bots.length === 1) return bots[0]; throw new Error('Say which bot: ' + bots.map(b => '@' + b.username).join(', ')); }
  const b = bots.find(x => x.id === q || x.username.toLowerCase() === q);
  if (!b) throw new Error('Bot not found: ' + ref);
  return b;
}
const ops = {
  async list_commands(uid, a) {
    const b = await resolveBot(uid, a.bot);
    const r = await tbc('list_commands', uid, { bid: b.id });
    return { bot: b.username, commands: r.commands || [] };
  },
  async get_command(uid, a) {
    const b = await resolveBot(uid, a.bot);
    const command = String(a.command || '').trim();
    if (!command || command.length > 64) throw new Error('Command name must be 1-64 characters.');
    // TBC command triggers may be stored with or without the Telegram slash.
    // Try both exact forms so /start and start resolve to the same source.
    const plain = command.replace(/^\/+/, '');
    const candidates = [...new Set([command, plain, '/' + plain])];
    let lastError = null;
    for (const trigger of candidates) {
      try {
        const r = await tbc('get_command', uid, { bid: b.id, command: trigger });
        const source = String(r.code || '');
        if (source.trim()) return { bot: b.username, command: trigger, code: source };
        lastError = new Error('Command source was empty or could not be read.');
      } catch (error) {
        lastError = error;
        if (!/Command not found or could not be read/i.test(String(error && error.message || error))) throw error;
      }
    }
    throw new Error('Command source not found or unreadable. Checked "' + command + '" with and without a leading slash.');
  },
  async save_command(uid, a) {
    const b = await resolveBot(uid, a.bot);
    const command = String(a.command || '').trim();
    const code = String(a.code || '');
    if (!command || command.length > 64 || /[\r\n\x00]/.test(command)) throw new Error('Command name must be 1-64 characters on one line.');
    if (command.toLowerCase() === 'miniapi' || command === '.env') throw new Error('This internal command is protected.');
    if (!code.trim()) throw new Error('Command code cannot be empty.');
    if (Buffer.byteLength(code, 'utf8') > 256 * 1024) throw new Error('Command code exceeds TBC 256 KB limit.');
    const r = await tbc('save_command', uid, { bid: b.id, command, code, expected_code: String(a.expected_code || '') });
    return { ok: true, bot: b.username, command, operation: r.operation || 'saved', platform: r.result || r };
  },
  async env_list(uid, a) {
    const b = await resolveBot(uid, a.bot);
    const r = await tbc('env_list', uid, { bid: b.username });
    return { ok: true, bot: b.username, variables: r.variables || [] };
  },
  async env_save(uid, a) {
    const b = await resolveBot(uid, a.bot);
    const key = String(a.key || '').trim();
    const value = String(a.value ?? '');
    if (!/^[A-Z][A-Z0-9_]{0,79}$/.test(key)) throw new Error('Variable name must use A-Z, 0-9 and underscores.');
    if (Buffer.byteLength(value, 'utf8') > 8192) throw new Error('Value exceeds 8192 bytes.');
    const r = await tbc('env_save', uid, { bid: b.username, key, value });
    return { ok: true, bot: b.username, key: r.key || key, verified: !!r.verified };
  },
  async env_delete(uid, a) {
    const b = await resolveBot(uid, a.bot);
    const key = String(a.key || '').trim();
    if (!/^[A-Z][A-Z0-9_]{0,79}$/.test(key)) throw new Error('Invalid variable name.');
    const r = await tbc('env_delete', uid, { bid: b.username, key });
    return { ok: true, bot: b.username, key, verified: !!r.verified };
  },
  async list_bots(uid) { return (await tbc('bots', uid)).bots; },
  async get_bot(uid, a) { const b = await resolveBot(uid, a.bot); const d = (await tbc('get', uid, { bid: b.id })).data; return { id: b.id, username: b.username, ...d }; },
  async set_description(uid, a) { const b = await resolveBot(uid, a.bot); await tbc('set_desc', uid, { bid: b.id, text: String(a.text || '') }); return { ok: true, bot: b.username }; },
  async set_welcome(uid, a) { const b = await resolveBot(uid, a.bot); await tbc('set_welcome', uid, { bid: b.id, text: String(a.text || '') }); return { ok: true, bot: b.username }; },
  async set_buttons(uid, a) { const b = await resolveBot(uid, a.bot); await tbc('set_buttons', uid, { bid: b.id, buttons: cleanButtons(a.buttons) }); return { ok: true, bot: b.username }; },
  async add_button(uid, a) {
    const b = await resolveBot(uid, a.bot);
    const cur = (await tbc('get', uid, { bid: b.id })).data.buttons || [];
    const nb = { text: a.text, kind: a.kind, value: a.value, style: a.style };
    if (a.same_row && cur.length && cur[cur.length - 1].length < 3) cur[cur.length - 1].push(nb); else cur.push([nb]);
    await tbc('set_buttons', uid, { bid: b.id, buttons: cleanButtons(cur) });
    return { ok: true, bot: b.username };
  },
  async delete_button(uid, a) {
    const b = await resolveBot(uid, a.bot);
    const cur = (await tbc('get', uid, { bid: b.id })).data.buttons || [];
    const t = String(a.text || '').trim().toLowerCase();
    const next = cur.map(r => r.filter(x => String(x.text).trim().toLowerCase() !== t)).filter(r => r.length);
    await tbc('set_buttons', uid, { bid: b.id, buttons: cleanButtons(next) });
    return { ok: true, bot: b.username };
  },
  async set_admin(uid, a) { const b = await resolveBot(uid, a.bot); await tbc('set_admin', uid, { bid: b.id, admin_id: String(a.admin_id || '') }); return { ok: true, bot: b.username }; },
  async add_bot(uid, a) { const r = await tbc('add_bot', uid, { token: String(a.token || '') }); return { ok: true, id: r.id, username: r.username }; },
};

module.exports = { env, hmac, sha256, b64u, send, cors, readJson, verifyInitData, signSession, readSession, authFrom, clientInfo, tbc, newLoginCode, checkLoginCode, newApiKey, uidFromApiKey, cleanButtons, resolveBot, ops };
