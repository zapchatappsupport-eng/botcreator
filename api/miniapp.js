const { get } = require('@vercel/blob');
const { Readable } = require('stream');
const L = require('./_lib');

const TYPES = {
  html:'text/html; charset=utf-8', htm:'text/html; charset=utf-8',
  css:'text/css; charset=utf-8', js:'text/javascript; charset=utf-8',
  mjs:'text/javascript; charset=utf-8', json:'application/json; charset=utf-8',
  svg:'image/svg+xml', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg',
  gif:'image/gif', webp:'image/webp', ico:'image/x-icon',
  woff:'font/woff', woff2:'font/woff2', ttf:'font/ttf', otf:'font/otf',
  mp4:'video/mp4', webm:'video/webm', mp3:'audio/mpeg',
  txt:'text/plain; charset=utf-8', xml:'text/xml; charset=utf-8'
};

module.exports = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end('Method not allowed');
  }

  try {
    const uid = String(req.query.uid || '');
    const bot = String(req.query.bot || '');
    const slug = String(req.query.slug || '');
    let file = String(req.query.path || 'index.html');

    if (!/^\d{5,20}$/.test(uid) || !/^\d{5,20}$/.test(bot) || !/^[a-f0-9]{14}$/.test(slug)) {
      return res.status(404).end('Mini App not found');
    }

    // Enforce the owner's active switch on every hosted file request.
    // Deactivation hides the Telegram menu button and blocks old direct URLs.
    const appState = await L.tbc('get_miniapp', uid, { bid: bot });
    if (!appState || appState.ok === false || !appState.active || !appState.url) {
      return res.status(404).end('Mini App is inactive');
    }

    file = file.replace(/\\/g, '/');
    const parts = file.split('/');
    if (!file || file.startsWith('/') || parts.some(part => !part || part === '.' || part === '..' || part.includes('\0'))) {
      return res.status(400).end('Invalid file path');
    }

    const pathname = 'miniapps/' + uid + '/' + bot + '/' + slug + '/' + parts.join('/');
    const blob = await get(pathname, { access: 'public' });
    if (!blob || blob.statusCode !== 200 || !blob.stream) {
      return res.status(404).end('Mini App file not found');
    }

    const ext = file.split('.').pop().toLowerCase();
    const contentType = TYPES[ext] || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // User-uploaded HTML is untrusted. Give it an opaque origin so it cannot
    // read BotFactory's same-origin storage or interact with the control panel.
    if (ext === 'html' || ext === 'htm') {
      res.setHeader('Content-Security-Policy', "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads");
      res.setHeader('Referrer-Policy', 'no-referrer');
    } else {
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    }
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    if (req.method === 'HEAD') return res.status(200).end();
    res.status(200);
    Readable.fromWeb(blob.stream).pipe(res);
  } catch (error) {
    console.error('[BotFactory Mini App serve]', error);
    if (!res.headersSent) res.status(404).end('Mini App file not found');
    else res.end();
  }
};

module.exports.config = { api: { bodyParser: false } };
