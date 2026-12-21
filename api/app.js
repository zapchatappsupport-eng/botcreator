// Mini App backend: every call is verified with Telegram's signed initData.
const L = require('./_lib');

const PASS = new Set(['bots', 'select', 'get', 'set_desc', 'set_welcome', 'set_buttons', 'set_admin', 'add_bot', 'remove_bot', 'env_list', 'env_save', 'env_delete']);

module.exports = async (req, res) => {
  L.cors(res);
  if (req.method === 'OPTIONS') return L.send(res, 204, '');
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'POST only' });
  try {
    const body = await L.readJson(req);
    const me = L.authFrom(req, body);
    if (!me) return L.send(res, 401, { ok: false, error: 'Please verify with Telegram again.' });
    const action = String(body.action || '');
    const p = body.payload && typeof body.payload === 'object' ? body.payload : {};

    if (['env_list', 'env_save', 'env_delete'].includes(action)) return L.send(res, 200, await L.ops[action](me.uid, p));
    if (PASS.has(action)) return L.send(res, 200, await L.tbc(action, me.uid, p));

    if (action === 'key_info') {
      const r = await L.tbc('key_get', me.uid);
      return L.send(res, 200, { ok: true, meta: r.meta || null });
    }
    if (action === 'key_rotate') {
      const key = L.newApiKey(me.uid);
      const at = Date.now();
      await L.tbc('key_set', me.uid, { hash: L.sha256(key), l4: key.slice(-4), at });
      return L.send(res, 200, { ok: true, key, meta: { l4: key.slice(-4), at } });
    }
    if ((action === 'login_info' || action === 'login_approve') && me.via !== 'telegram') return L.send(res, 403, { ok: false, error: 'Open this link inside Telegram.' });
    if (action === 'login_info') {
      if (!L.checkLoginCode(p.code)) return L.send(res, 400, { ok: false, error: 'This login link expired. Go back to the website and try again.' });
      const r = await L.tbc('login_info', me.uid, { code: p.code });
      return L.send(res, 200, { ok: true, ret: r.ret || '' });
    }
    if (action === 'login_approve') {
      if (!L.checkLoginCode(p.code)) return L.send(res, 400, { ok: false, error: 'This login link expired. Go back to the website and try again.' });
      const u = me.user;
      await L.tbc('login_approve', me.uid, {
        code: p.code,
        user: { id: u.id, first_name: u.first_name || '', last_name: u.last_name || '', username: u.username || '', photo_url: u.photo_url || '' },
        exp: Date.now() + 5 * 60 * 1000,
      });
      const r = await L.tbc('login_info', me.uid, { code: p.code });
      return L.send(res, 200, { ok: true, ret: r.ret || '' });
    }
    return L.send(res, 400, { ok: false, error: 'Unknown action' });
  } catch (e) {
    return L.send(res, 200, { ok: false, error: String(e.message || e).slice(0, 300) });
  }
};
