// Scholi server module: server/services/live/live.mjs
// Live chat with the librarian over plain HTTP polling, so it runs on Vercel / Netlify (no WebSocket server needed). State lives in the store.
// Every key has ONE writer, so a visitor and the librarian typing at the same moment never overwrite each other:
//   r-<id> room info (visitor) | p-<id> visitor messages (visitor) | s-<id> librarian/system messages, taken, ended (librarian)
import crypto from "node:crypto";
import { store } from "../database/store.mjs";
const MAX_TEXT = 300, MAX_WAITING = 20, IDLE = 30 * 60 * 1000, GAP = 1100;
const S = () => store("live");
const rd = async (k) => { try { return await S().get(k, { type: "json" }); } catch { return null; } };
const wr = (k, v) => S().setJSON(k, v);
export const validId = (id) => /^[a-f0-9]{24}$/.test(String(id || ""));
export const scrub = (t) => String(t || "").replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email removed]").replace(/\+?\d[\d\s().-]{6,}\d/g, "[number removed]").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
async function drop(id) { for (const p of ["r-", "p-", "s-"]) { try { await S().delete(p + id); } catch { /* gone */ } } }
export async function queue(now = Date.now()) {
  let keys = []; try { keys = (await S().list()).blobs.map((b) => b.key).filter((k) => k.startsWith("r-")); } catch { return []; }
  const out = [];
  for (const k of keys) {
    const id = k.slice(2), [r, p, s] = await Promise.all([rd("r-" + id), rd("p-" + id), rd("s-" + id)]);
    if (!r) continue; const last = Math.max(r.created, ...((p && p.msgs) || []).map((m) => m.ts), ...((s && s.msgs) || []).map((m) => m.ts));
    if ((s && s.ended) || (p && p.ended) || now - last > IDLE) { await drop(id); continue; }
    out.push({ roomId: id, alias: r.alias, aud: r.aud, status: s && s.taken ? "active" : "waiting", since: r.created, last, preview: (((p && p.msgs) || []).slice(-1)[0] || {}).text || "" });
  }
  return out.sort((a, b) => a.since - b.since);
}
export async function join(aud, now = Date.now()) {
  const q = await queue(now); if (q.filter((x) => x.status === "waiting").length >= MAX_WAITING) return { error: "busy" };
  const id = crypto.randomBytes(12).toString("hex"), alias = "Reader " + (100 + crypto.randomInt(900));
  await wr("r-" + id, { id, alias, aud: ["learner", "teacher", "parent"].includes(aud) ? aud : "learner", created: now });
  await wr("p-" + id, { msgs: [], ended: false }); await wr("s-" + id, { msgs: [], taken: false, ended: "" });
  return { ok: true, roomId: id, alias };
}
export async function send(id, text, now = Date.now()) {
  const [r, p, s] = await Promise.all([rd("r-" + id), rd("p-" + id), rd("s-" + id)]); if (!r || !p || !s) return { error: "no_room" };
  if (s.ended || p.ended) return { error: "ended" };
  const t = scrub(text); if (!t) return { error: "empty" };
  const lastMsg = p.msgs.slice(-1)[0]; if (lastMsg && now - lastMsg.ts < GAP) return { error: "slow_down" };
  if (!s.taken && p.msgs.length >= 3) return { error: "wait_for_librarian" };
  p.msgs.push({ from: "patron", text: t, ts: now }); if (p.msgs.length > 80) p.msgs.shift(); await wr("p-" + id, p); return { ok: true };
}
export async function poll(id, since = 0, now = Date.now()) {
  const [r, p, s] = await Promise.all([rd("r-" + id), rd("p-" + id), rd("s-" + id)]); if (!r || !s) return { ended: true, by: "gone", msgs: [], next: since };
  const status = s.taken ? "active" : "waiting"; let position = 0;
  if (!s.taken) position = (await queue(now)).filter((x) => x.status === "waiting").findIndex((x) => x.roomId === id) + 1;
  const ended = !!(s.ended || (p && p.ended));
  return { status, position, ended, by: s.ended || (ended ? "visitor" : ""), msgs: s.msgs.slice(since), next: s.msgs.length };
}
export async function leave(id) { const p = await rd("p-" + id); if (!p) return { ok: true }; p.ended = true; await wr("p-" + id, p); return { ok: true }; }
// ---- librarian side
export async function take(id, now = Date.now()) {
  const [r, p, s] = await Promise.all([rd("r-" + id), rd("p-" + id), rd("s-" + id)]); if (!r || !s) return { error: "gone" };
  if (!s.taken) { s.taken = true; s.msgs.push({ from: "system", text: "The librarian has joined the chat.", ts: now }); await wr("s-" + id, s); }
  const history = [...((p && p.msgs) || []), ...s.msgs].sort((a, b) => a.ts - b.ts);
  return { ok: true, alias: r.alias, history, nextP: ((p && p.msgs) || []).length };
}
export async function staffPoll(id, sinceP = 0) {
  const [p, s] = await Promise.all([rd("p-" + id), rd("s-" + id)]); if (!p || !s) return { ended: true, msgs: [], next: sinceP };
  return { ended: !!(s.ended || p.ended), msgs: p.msgs.slice(sinceP), next: p.msgs.length };
}
export async function staffSend(id, text, now = Date.now()) {
  const s = await rd("s-" + id); if (!s) return { error: "gone" }; const t = String(text || "").replace(/\s+/g, " ").trim().slice(0, 600); if (!t) return { error: "empty" };
  s.taken = true; s.msgs.push({ from: "librarian", text: t, ts: now }); if (s.msgs.length > 120) s.msgs.shift(); await wr("s-" + id, s); return { ok: true };
}
export async function close(id) { const s = await rd("s-" + id); if (!s) return { ok: true }; s.ended = "librarian"; await wr("s-" + id, s); return { ok: true }; }
