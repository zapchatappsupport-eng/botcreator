// Authenticated proxy for a bot's Telegram profile photo. The bot token stays server-side.
const L = require('./_lib');

module.exports = async (req, res) => {
  L.cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'POST only' });
  try {
    const body = await L.readJson(req);
    const me = L.authFrom(req, body);
    if (!me) return L.send(res, 401, { ok: false, error: 'Please verify with Telegram again.' });
    const bid = String(body.bid || '');
    if (!/^\d{1,20}$/.test(bid)) return L.send(res, 400, { ok: false, error: 'Invalid bot.' });
    const saved = await L.tbc('get_bot_photo_token', me.uid, { bid });
    const token = String(saved.token || '');
    if (!token || token.length > 120 || !token.includes(':')) return L.send(res, 404, { ok: false, error: 'Bot photo is not available yet.' });
    const meRes = await fetch('https://api.telegram.org/bot' + token + '/getMe');
    const botMe = await meRes.json();
    if (!botMe.ok || !botMe.result || !botMe.result.id) return L.send(res, 502, { ok: false, error: 'Telegram bot profile lookup failed.' });
    const photosRes = await fetch('https://api.telegram.org/bot' + token + '/getUserProfilePhotos?user_id=' + encodeURIComponent(botMe.result.id) + '&limit=1');
    const photos = await photosRes.json();
    if (!photos.ok || !photos.result || !photos.result.photos || !photos.result.photos.length) return L.send(res, 404, { ok: false, error: 'This bot has no profile photo.' });
    const sizes = photos.result.photos[0], best = sizes[sizes.length - 1];
    const fileRes = await fetch('https://api.telegram.org/bot' + token + '/getFile?file_id=' + encodeURIComponent(best.file_id));
    const file = await fileRes.json();
    if (!file.ok || !file.result || !file.result.file_path) return L.send(res, 502, { ok: false, error: 'Telegram bot photo could not be retrieved.' });
    const imageRes = await fetch('https://api.telegram.org/file/bot' + token + '/' + file.result.file_path);
    if (!imageRes.ok) return L.send(res, 502, { ok: false, error: 'Telegram bot photo download failed.' });
    const bytes = Buffer.from(await imageRes.arrayBuffer());
    if (!bytes.length || bytes.length > 5 * 1024 * 1024) return L.send(res, 502, { ok: false, error: 'Telegram bot photo size is invalid.' });
    res.statusCode = 200;
    res.setHeader('Content-Type', imageRes.headers.get('content-type') || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end(bytes);
  } catch (e) {
    return L.send(res, 404, { ok: false, error: 'Bot profile photo is not available for this bot yet.' });
  }
};
