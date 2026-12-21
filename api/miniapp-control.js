const L = require('./_lib');

module.exports = async (req, res) => {
  L.cors(res);
  if (req.method === 'OPTIONS') return L.send(res, 204, '');
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'POST only' });

  try {
    const me = L.authFrom(req, {});
    if (!me) return L.send(res, 401, { ok: false, error: 'Please verify with Telegram again.' });

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const botId = String(body.bot || '').trim();
    const action = String(body.action || '');
    if (!botId) return L.send(res, 400, { ok: false, error: 'Select a bot first.' });

    const bot = await L.resolveBot(me.uid, botId);
    if (action === 'get') {
      const state = await L.tbc('get_miniapp', me.uid, { bid: bot.id });
      return L.send(res, 200, {
        ok: true,
        url: state.url || '',
        active: !!state.active,
        short_name: state.short_name || '',
        bot: '@' + bot.username
      });
    }

    if (action === 'status') {
      if (typeof body.active !== 'boolean') return L.send(res, 400, { ok: false, error: 'Invalid Mini App status.' });
      const state = await L.tbc('set_miniapp_status', me.uid, { bid: bot.id, active: body.active });
      return L.send(res, 200, { ok: true, active: !!state.active });
    }

    if (action === 'short_name') {
      const shortName = String(body.short_name || '').trim();
      if (!/^[A-Za-z0-9_]{3,64}$/.test(shortName)) {
        return L.send(res, 400, { ok: false, error: 'Enter the exact registered Telegram short name (3–64 letters, numbers or underscores).' });
      }
      const state = await L.tbc('set_miniapp_short_name', me.uid, {
        bid: bot.id, short_name: shortName, registered: body.registered === true
      });
      return L.send(res, 200, { ok: true, short_name: state.short_name || shortName });
    }

    return L.send(res, 400, { ok: false, error: 'Unknown Mini App action.' });
  } catch (error) {
    console.error('[BotFactory Mini App control]', error);
    return L.send(res, 400, { ok: false, error: String(error && error.message || error).slice(0, 220) });
  }
};

module.exports.config = { api: { bodyParser: { sizeLimit: '16kb' } } };
