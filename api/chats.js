// Authenticated BotFactory AI chat-history API.
// User identity always comes from verified Telegram initData or a signed BotFactory session.
const L = require('./_lib');

module.exports = async (req, res) => {
  L.cors(res);
  if (req.method === 'OPTIONS') return L.send(res, 204, '');
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'POST only' });

  try {
    const body = await L.readJson(req);
    const me = L.authFrom(req, body);
    if (!me) return L.send(res, 401, { ok: false, error: 'Please verify with Telegram again.' });

    const action = String(body.action || '');
    if (!['load', 'save', 'clear'].includes(action)) {
      return L.send(res, 400, { ok: false, error: 'Unknown chat action.' });
    }
    if (action === 'save') {
      if (!Array.isArray(body.chats) || body.chats.length > 80) return L.send(res, 400, { ok: false, error: 'Chat history must contain at most 80 chats.' });
      for (const chat of body.chats) {
        if (!chat || typeof chat.id !== 'string' || chat.id.length > 80 || typeof chat.t !== 'string' || chat.t.length > 100 || !Array.isArray(chat.l) || chat.l.length > 200 || !Array.isArray(chat.cv || []) || (chat.cv || []).length > 100) return L.send(res, 400, { ok: false, error: 'Invalid chat history.' });
        for (const message of chat.cv || []) if (!message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || message.content.length > 4000) return L.send(res, 400, { ok: false, error: 'Invalid conversation message.' });
      }
    }

    const workerUrl = L.env('CHAT_DB_WORKER_URL');
    const secret = L.env('CHAT_DB_API_SECRET');
    if (!workerUrl || !secret) {
      return L.send(res, 503, { ok: false, error: 'Chat storage is not configured yet.' });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const upstream = await fetch(workerUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + secret
        },
        body: JSON.stringify({ action, uid: me.uid, ...(action === 'save' ? { chats: body.chats } : {}) }),
        signal: controller.signal
      });
      let data;
      try { data = await upstream.json(); } catch { data = null; }
      if (!upstream.ok || !data || data.ok !== true) {
        console.error('[BotFactory chat storage]', upstream.status, data && data.error);
        return L.send(res, upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502,
          { ok: false, error: 'Chat storage request failed.' });
      }
      return L.send(res, 200, data);
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    const message = error && error.name === 'AbortError' ? 'Chat storage timed out.' : 'Chat storage is temporarily unavailable.';
    return L.send(res, 502, { ok: false, error: message });
  }
};
