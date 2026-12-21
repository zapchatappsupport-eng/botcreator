// Cloudflare Worker: private API for BotFactory AI chat history.
// Bind the D1 database as "DB" and set CHAT_API_SECRET as a Worker secret.
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function cleanChats(value) {
  if (!Array.isArray(value) || value.length > 80) throw new Error("too many chats");
  return value.map(c => {
    if (!c || typeof c.id !== "string" || c.id.length > 80 || typeof c.t !== "string" || c.t.length > 100 || !Array.isArray(c.l) || c.l.length > 200 || !Array.isArray(c.cv || []) || (c.cv || []).length > 100) throw new Error("invalid chat");
    const cv=(c.cv||[]).map(m=>{if(!m||!["user","assistant"].includes(m.role)||typeof m.content!=="string"||m.content.length>4000)throw new Error("invalid conversation message");return {role:m.role,content:m.content}});
    const l=c.l.map(m=>{if(!m||!["me","ai"].includes(m.c))throw new Error("invalid display message");const x={c:m.c};if(typeof m.r==="string")x.r=m.r.slice(0,4000);else if(typeof m.t==="string")x.t=m.t.slice(0,4000);else throw new Error("invalid display text");if(m.e)x.e=1;return x});
    return {id:c.id,t:c.t,pin:c.pin?1:0,auto:c.auto?1:0,ts:Number(c.ts)||Date.now(),l,cv};
  });
}
export default {
  async fetch(request, env) {
    if (request.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
    if (!env.DB) return json({ ok: false, error: "D1 binding DB is missing" }, 503);
    if (!env.CHAT_API_SECRET) return json({ ok: false, error: "Worker secret is not configured" }, 503);
    const auth = request.headers.get("authorization") || "";
    if (!safeEqual(auth, "Bearer " + env.CHAT_API_SECRET)) return json({ ok: false, error: "Unauthorized" }, 401);
    const size = Number(request.headers.get("content-length") || 0);
    if (size > 500000) return json({ ok: false, error: "Request too large" }, 413);
    let body;
    try {
      const raw = await request.text();
      if (raw.length > 500000) return json({ ok: false, error: "Request too large" }, 413);
      body = JSON.parse(raw || "{}");
    } catch { return json({ ok: false, error: "Invalid JSON" }, 400); }
    const uid = String(body.uid || "");
    if (!/^\d{3,15}$/.test(uid)) return json({ ok: false, error: "Invalid user" }, 400);
    const action = String(body.action || "");
    try {
      if (action === "load") {
        const row = await env.DB.prepare(
          "SELECT messages_json, updated_at FROM ai_conversations WHERE telegram_user_id = ?"
        ).bind(uid).first();
        let chats = [];
        if (row && row.messages_json) {
          try { chats = cleanChats(JSON.parse(row.messages_json)); } catch { chats = []; }
        }
        return json({ ok: true, chats, updatedAt: row ? row.updated_at : null });
      }
      if (action === "save") {
        const chats = cleanChats(body.chats);
        await env.DB.prepare(
          "INSERT INTO ai_conversations (telegram_user_id, messages_json, updated_at) VALUES (?, ?, ?) " +
          "ON CONFLICT(telegram_user_id) DO UPDATE SET messages_json = excluded.messages_json, updated_at = excluded.updated_at"
        ).bind(uid, JSON.stringify(chats), Date.now()).run();
        return json({ ok: true, saved: chats.length });
      }
      if (action === "clear") {
        await env.DB.prepare("DELETE FROM ai_conversations WHERE telegram_user_id = ?").bind(uid).run();
        return json({ ok: true });
      }
      return json({ ok: false, error: "Unknown action" }, 400);
    } catch (error) {
      return json({ ok: false, error: "Database operation failed" }, 500);
    }
  }
};
