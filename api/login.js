// "Verify with Telegram" for ANY website or app. No OTP, no Google.
//   POST { op:"create", ret:"https://yoursite.com/" }  -> { code, link }       (button flow: open link in Telegram)
//   POST { op:"request_id", code, tg_id }              -> { ok }               (ID flow: bot sends "Yes, it's me / Deny")
//   POST { op:"status", code }                         -> { status:"pending"|"approved"|"denied"|"expired", user, token }
//   POST { op:"verify", token }                        -> { ok, user }         (call this from your own server)
const L = require('./_lib');

module.exports = async (req, res) => {
  L.cors(res);
  if (req.method === 'OPTIONS') return L.send(res, 204, '');
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'POST only' });
  try {
    const b = await L.readJson(req);

    if (b.op === 'create') {
      const code = L.newLoginCode();
      const ret = String(b.ret || '').slice(0, 300);
      if (ret && !/^https?:\/\//i.test(ret)) return L.send(res, 400, { ok: false, error: 'ret must be an http(s) URL' });
      const retFull = ret ? ret + (ret.includes('?') ? '&' : '?') + 'bf_code=' + code : '';
      await L.tbc('login_create', '0', { code, ret: retFull });
      const bot = L.env('BOT_USERNAME', 'factoryserver_bot').replace(/^@/, '');
      return L.send(res, 200, { ok: true, code, link: `https://t.me/${bot}?start=login_${code}`, bot });
    }

    if (b.op === 'request_id') {
      if (!L.checkLoginCode(b.code)) return L.send(res, 200, { ok: false, error: 'This request expired. Please try again.' });
      const tg = String(b.tg_id || '').trim();
      if (!/^\d{5,15}$/.test(tg)) return L.send(res, 200, { ok: false, error: 'Enter your numeric Telegram ID (digits only).' });
      const info = L.clientInfo(req);
      let website = 'BotFactory';
      try {
        const siteInfo = await L.tbc('login_info', '0', { code: b.code });
        if (siteInfo.ret) website = new URL(siteInfo.ret).hostname || website;
      } catch {}
      await L.tbc('login_request', '0', { code: b.code, tg_id: tg, when: info.when, device: info.device, ip: info.ip, website });
      return L.send(res, 200, { ok: true });
    }

    if (b.op === 'status') {
      if (!L.checkLoginCode(b.code, 900)) return L.send(res, 200, { ok: true, status: 'expired' });
      const r = await L.tbc('login_state', '0', { code: b.code });
      if (r.state === 'denied') {
        await L.tbc('login_take', '0', { code: b.code });
        return L.send(res, 200, { ok: true, status: 'denied' });
      }
      if (r.state !== 'approved' || !r.uid) return L.send(res, 200, { ok: true, status: 'pending' });
      // Consume the approval record once so the same login code cannot mint
      // multiple long-lived browser sessions.
      const approved = await L.tbc('login_take', '0', { code: b.code });
      if (!approved.uid) return L.send(res, 200, { ok: true, status: 'expired' });
      const uid = String(approved.uid);
      const u = approved.user || {};
      const user = { id: Number(uid) || uid, first_name: u.first_name || '', last_name: u.last_name || '', username: u.username || '', photo_url: u.photo_url || '' };
      const token = L.signSession({ uid, user, exp: Date.now() + 7 * 24 * 3600 * 1000 });
      return L.send(res, 200, { ok: true, status: 'approved', user, token });
    }

    if (b.op === 'verify') {
      const o = L.readSession(b.token);
      return L.send(res, 200, o ? { ok: true, user: o.user } : { ok: false, error: 'Invalid or expired token' });
    }
    return L.send(res, 400, { ok: false, error: 'Unknown op' });
  } catch (e) {
    return L.send(res, 200, { ok: false, error: String(e.message || e).slice(0, 300) });
  }
};
