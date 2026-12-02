// Scholi server module: server/middleware/auth.mjs
import crypto from "node:crypto";
import { ENV } from "../config/env.mjs";
import { json } from "../utils/response.mjs";
import { store } from "../services/database/store.mjs";
import { FAILS } from "./rate-limit.mjs";

// ---------------------------------------------------------------- admin auth
export async function adminOk(req, ip) {
  const pin = ENV("ADMIN_PIN", "");
  if (!pin) return { ok: false, status: 503, msg: "ADMIN_PIN is not set on the server." };
  const now = Date.now(); const f = (FAILS.get(ip) || []).filter((t) => now - t < 600000);
  if (f.length >= 5) return { ok: false, status: 429, msg: "Too many wrong PINs. Try again in 10 minutes." };
  const hour = new Date().toISOString().slice(0, 13); let gf = 0;   // site-wide lockout also stops attempts spread over many connections
  try { const v = await store("counters").get("pinfail-" + hour, { type: "json" }); gf = (v && v.n) || 0; } catch { /* ignore */ }
  if (gf >= 30) return { ok: false, status: 429, msg: "Too many wrong PINs on this site. Try again in an hour." };
  const given = String(req.headers.get("x-admin-pin") || "").slice(0, 100);
  const a = crypto.createHash("sha256").update(given).digest(), b = crypto.createHash("sha256").update(pin).digest();
  if (!crypto.timingSafeEqual(a, b)) { f.push(now); FAILS.set(ip, f); try { await store("counters").setJSON("pinfail-" + hour, { n: gf + 1 }); } catch { /* ignore */ } return { ok: false, status: 401, msg: "Wrong PIN." }; }
  return { ok: true };
}
