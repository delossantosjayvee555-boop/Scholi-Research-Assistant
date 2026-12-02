// Scholi server module: server/services/ai/botpress.mjs
// Optional bridge to a Botpress Cloud bot through the Botpress Chat API (endpoints from botpress/botpress: packages/chat-api).
// Used only when a Chat API URL is set (env BOTPRESS_CHAT_URL, or the librarian panel in the standalone page) and Scholi has no answer of its own.
import { ENV } from "../../config/env.mjs";
export const bpUrl = () => {
  let v = "";
  try { if (typeof localStorage !== "undefined") v = localStorage.getItem("scholi:botpress") || ""; } catch { /* no storage */ }
  v = (v || ENV("BOTPRESS_CHAT_URL", "")).trim().replace(/\/+$/, "");
  return /^https:\/\/[^\s]+$/.test(v) ? v : "";
};
async function call(base, path, { method = "GET", key, body, ms = 8000 } = {}) {
  const ac = new AbortController(); const to = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(base + path, { method, signal: ac.signal, headers: { "content-type": "application/json", ...(key ? { "x-user-key": key } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) throw new Error("Botpress " + res.status);
    return await res.json();
  } finally { clearTimeout(to); }
}
/** Sends one message to the Botpress bot and waits (up to ~12 s) for its text reply. Returns "" when there is none. */
export async function askBotpress(text, base = bpUrl()) {
  if (!base) return "";
  const u = await call(base, "/users", { method: "POST", body: {} });
  const key = u.key, me = u.user && u.user.id;
  const c = await call(base, "/conversations", { method: "POST", key, body: {} });
  const cid = c.conversation && c.conversation.id;
  await call(base, "/messages", { method: "POST", key, body: { conversationId: cid, payload: { type: "text", text: String(text).slice(0, 500) } } });
  const t0 = Date.now(); let last = "";
  while (Date.now() - t0 < 12000) {
    await new Promise((r) => setTimeout(r, 900));
    const m = await call(base, `/conversations/${encodeURIComponent(cid)}/messages`, { key });
    const bot = (m.messages || []).filter((x) => x.userId !== me && x.payload && (x.payload.text || x.payload.markdown));
    const out = bot.map((x) => x.payload.text || x.payload.markdown).reverse().join("\n\n");
    if (out && out === last) return out;   // reply has stopped growing
    last = out;
  }
  return last;
}
