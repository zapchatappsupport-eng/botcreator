// OAuth 2.1 (PKCE) for the MCP link, so people only paste  https://YOUR-SITE/mcp  into an AI app.
// The AI app then opens a page here where you paste your BotFactory API key once. The key itself is the access token.
const crypto = require('crypto');
const L = require('./_lib');

const base = () => 'https://botfactorytelegram.vercel.app'; // Canonical origin; do not trust an incoming Host header.
const aesKey = () => crypto.createHash('sha256').update('oauth:' + L.env('MINI_SECRET')).digest();
const enc = (obj) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', aesKey(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
};
const dec = (s) => {
  try {
    const b = Buffer.from(String(s), 'base64url'), d = crypto.createDecipheriv('aes-256-gcm', aesKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch { return null; }
};
const signClient = (ru) => { const b = L.b64u(JSON.stringify({ ru })); return b + '.' + L.hmac('client:' + L.env('MINI_SECRET'), b).slice(0, 32); };
const readClient = (id) => {
  const [b, s] = String(id || '').split('.');
  if (!b || !s || L.hmac('client:' + L.env('MINI_SECRET'), b).slice(0, 32) !== s) return null;
  try { return JSON.parse(Buffer.from(b, 'base64url').toString('utf8')).ru; } catch { return null; }
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function readForm(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = typeof req.body === 'string' ? req.body : '';
  if (!raw) { const ch = []; for await (const c of req) ch.push(c); raw = Buffer.concat(ch).toString('utf8'); }
  const ct = String(req.headers['content-type'] || '');
  if (ct.includes('json')) { try { return JSON.parse(raw); } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(raw));
}

function page(res, p, error) {
  const hid = ['client_id', 'redirect_uri', 'state', 'code_challenge'].map((k) => `<input type="hidden" name="${k}" value="${esc(p[k] || '')}">`).join('');
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect BotFactory</title>
<style>:root{color-scheme:dark light}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#f5f5f7;font-family:system-ui,sans-serif}
.c{width:min(92%,380px);padding:26px;border-radius:20px;background:#17181c;border:1px solid #2a2c32}
h1{font-size:22px;margin:0 0 6px}p{color:#9a9ca3;font-size:14px;line-height:1.5;margin:0 0 16px}
input[type=password],input[type=text]{width:100%;box-sizing:border-box;padding:14px;border-radius:12px;border:1px solid #2a2c32;background:#0f1013;color:#fff;font-size:14px}
button{width:100%;height:50px;margin-top:14px;border:0;border-radius:12px;background:#fff;color:#000;font-weight:700;font-size:15px}
.e{color:#ff5a5f;font-size:13px;margin-top:10px;min-height:18px}</style></head><body><form class="c" method="POST" action="/authorize">
<h1>Connect BotFactory</h1><p>Paste your BotFactory API key to let this AI app manage your bots. Get it in the Mini App: Profile → API key.</p>
${hid}<input type="password" name="key" placeholder="bf_live_..." autocomplete="off" autocapitalize="off" spellcheck="false" required>
<div class="e">${esc(error || '')}</div><button type="submit">Connect</button></form></body></html>`);
}

module.exports = async (req, res) => {
  L.cors(res);
  if (req.method === 'OPTIONS') return L.send(res, 204, '');
  const url = new URL(req.url, 'http://x');
  const r = url.searchParams.get('r');
  const B = base();

  if (r === 'prm') return L.send(res, 200, { resource: B + '/mcp', authorization_servers: [B], bearer_methods_supported: ['header'] });
  if (r === 'meta') return L.send(res, 200, {
    issuer: B, authorization_endpoint: B + '/authorize', token_endpoint: B + '/token', registration_endpoint: B + '/register',
    response_types_supported: ['code'], grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
  });
  if (r === 'register' && req.method === 'POST') {
    const b = await L.readJson(req);
    const ru = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String).slice(0, 10) : [];
    if (!ru.length) return L.send(res, 400, { error: 'invalid_redirect_uri' });
    return L.send(res, 201, { client_id: signClient(ru), client_name: b.client_name || 'AI app', redirect_uris: ru, grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none' });
  }

  if (r === 'authorize') {
    const p = req.method === 'POST' ? await readForm(req) : Object.fromEntries(url.searchParams);
    const ru = readClient(p.client_id);
    if (!ru || !ru.includes(p.redirect_uri)) return L.send(res, 400, { error: 'invalid_client or redirect_uri' });
    if (!p.code_challenge) return L.send(res, 400, { error: 'PKCE code_challenge required' });
    if (req.method !== 'POST') return page(res, p);
    let uid = null;
    try { uid = await L.uidFromApiKey(String(p.key || '').trim()); } catch { return page(res, p, 'Could not reach your bot. Try again in a minute.'); }
    if (!uid) return page(res, p, 'That key is not valid or was revoked.');
    const code = enc({ k: String(p.key).trim(), ch: p.code_challenge, ru: p.redirect_uri, exp: Date.now() + 5 * 60 * 1000 });
    const to = new URL(p.redirect_uri);
    to.searchParams.set('code', code);
    if (p.state) to.searchParams.set('state', p.state);
    res.statusCode = 302; res.setHeader('Location', to.toString()); res.setHeader('Cache-Control', 'no-store'); return res.end();
  }

  if (r === 'token' && req.method === 'POST') {
    const b = await readForm(req);
    const d = dec(b.code);
    if (b.grant_type !== 'authorization_code' || !d || d.exp < Date.now() || d.ru !== b.redirect_uri) return L.send(res, 400, { error: 'invalid_grant' });
    const ch = crypto.createHash('sha256').update(String(b.code_verifier || '')).digest('base64url');
    if (ch !== d.ch) return L.send(res, 400, { error: 'invalid_grant', error_description: 'PKCE check failed' });
    return L.send(res, 200, { access_token: d.k, token_type: 'Bearer', expires_in: 31536000 });
  }
  return L.send(res, 404, { error: 'not_found' });
};
