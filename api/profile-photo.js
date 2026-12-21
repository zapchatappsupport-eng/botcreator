// Serve the signed-in Telegram user's profile photo without exposing the bot token.
const L = require('./_lib');

module.exports = async (req, res) => {
  L.cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'POST only' });
  try {
    const me = L.authFrom(req, {});
    if (!me || !me.uid) return L.send(res, 401, { ok: false, error: 'Please verify with Telegram again.' });
    const token = process.env.BOT_TOKEN;
    if (!token) return L.send(res, 503, { ok: false, error: 'Profile photo service is not configured.' });
    const photosRes = await fetch('https://api.telegram.org/bot' + token + '/getUserProfilePhotos?user_id=' + encodeURIComponent(me.uid) + '&limit=1');
    const photos = await photosRes.json();
    if (!photos.ok || !photos.result || !photos.result.photos || !photos.result.photos.length) return L.send(res, 404, { ok: false, error: 'No Telegram profile photo is available.' });
    const sizes = photos.result.photos[0];
    const best = sizes[sizes.length - 1];
    const fileRes = await fetch('https://api.telegram.org/bot' + token + '/getFile?file_id=' + encodeURIComponent(best.file_id));
    const file = await fileRes.json();
    if (!file.ok || !file.result || !file.result.file_path) return L.send(res, 502, { ok: false, error: 'Telegram photo could not be retrieved.' });
    const imageRes = await fetch('https://api.telegram.org/file/bot' + token + '/' + file.result.file_path);
    if (!imageRes.ok) return L.send(res, 502, { ok: false, error: 'Telegram photo download failed.' });
    const bytes = Buffer.from(await imageRes.arrayBuffer());
    if (!bytes.length || bytes.length > 5 * 1024 * 1024) return L.send(res, 502, { ok: false, error: 'Telegram photo size is invalid.' });
    res.statusCode = 200;
    res.setHeader('Content-Type', imageRes.headers.get('content-type') || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end(bytes);
  } catch (e) {
    return L.send(res, 502, { ok: false, error: 'Could not load Telegram profile photo.' });
  }
};
