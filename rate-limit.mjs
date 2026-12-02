// Scholi server module: server/middleware/rate-limit.mjs
import { DAILY, PER_HOUR, PER_MIN } from "../config/env.mjs";
import { json } from "../utils/response.mjs";
import { store } from "../services/database/store.mjs";

// ---------------------------------------------------------------- rate limiting (in memory per warm instance + daily counter in Blobs)
export const HITS = new Map();
export const FAILS = new Map();
export function ipOf(req, ctx) { return (ctx && ctx.ip) || (req.headers.get("x-nf-client-connection-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown"); }
export function limited(ip, bucket = "chat", perMin = PER_MIN(), perHour = PER_HOUR()) {
  const key = bucket + "|" + ip;
  const now = Date.now(); const arr = (HITS.get(key) || []).filter((t) => now - t < 3600000);
  const lastMin = arr.filter((t) => now - t < 60000).length;
  if (lastMin >= perMin || arr.length >= perHour) { HITS.set(key, arr); return true; }
  arr.push(now); HITS.set(key, arr);
  if (HITS.size > 5000) for (const k of HITS.keys()) { HITS.delete(k); if (HITS.size < 2500) break; }
  return false;
}
export async function overDailyLimit() {
  const day = new Date().toISOString().slice(0, 10); const s = store("counters");
  let n = 0; try { const v = await s.get("day-" + day, { type: "json" }); n = (v && v.n) || 0; } catch { /* first call of the day */ }
  if (n >= DAILY()) return true;
  try { await s.setJSON("day-" + day, { n: n + 1 }); } catch { /* best effort */ }
  return false;
}
