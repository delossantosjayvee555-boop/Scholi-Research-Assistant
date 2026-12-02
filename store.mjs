// Scholi server module: server/services/database/store.mjs
import { getStore } from "@netlify/blobs";
import { ENV } from "../../config/env.mjs";
import { json } from "../../utils/response.mjs";

// ---------------------------------------------------------------- storage (Netlify Blobs; memory when run locally)
export const MEM = new Map();
export function memStore(name) {
  const m = (MEM.get(name) || MEM.set(name, new Map()).get(name));
  return {
    async get(k, o) { const v = m.get(k); return v === undefined ? null : (o && o.type === "json" ? JSON.parse(v) : v); },
    async setJSON(k, v) { m.set(k, JSON.stringify(v)); },
    async set(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
    async list() { return { blobs: [...m.keys()].map((key) => ({ key })) }; },
  };
}
// Redis over HTTPS (Upstash, from the Vercel Marketplace: UPSTASH_REDIS_REST_URL/TOKEN or KV_REST_API_URL/TOKEN). Needs no extra package.
const REDIS_URL = () => ENV("UPSTASH_REDIS_REST_URL", "") || ENV("KV_REST_API_URL", "");
const REDIS_TOKEN = () => ENV("UPSTASH_REDIS_REST_TOKEN", "") || ENV("KV_REST_API_TOKEN", "");
async function rcmd(args) {
  const res = await fetch(REDIS_URL(), { method: "POST", headers: { authorization: "Bearer " + REDIS_TOKEN(), "content-type": "application/json" }, body: JSON.stringify(args) });
  const j = await res.json(); if (!res.ok || j.error) throw new Error("redis: " + (j.error || res.status)); return j.result;
}
export function redisStore(name) {
  const P = `scholi:${name}:`;
  return {
    async get(k, o) { const v = await rcmd(["GET", P + k]); return v === null ? null : (o && o.type === "json" ? JSON.parse(v) : v); },
    async setJSON(k, v) { await rcmd(["SET", P + k, JSON.stringify(v)]); },
    async set(k, v) { await rcmd(["SET", P + k, String(v)]); },
    async delete(k) { await rcmd(["DEL", P + k]); },
    async list() { const keys = []; let cur = "0"; do { const r = await rcmd(["SCAN", cur, "MATCH", P + "*", "COUNT", "500"]); cur = r[0]; for (const k of r[1]) keys.push({ key: k.slice(P.length) }); } while (cur !== "0" && keys.length < 20000); return { blobs: keys }; },
  };
}
export const persistent = () => !!(ENV("NETLIFY", "") || ENV("NETLIFY_BLOBS_CONTEXT", "") || (REDIS_URL() && REDIS_TOKEN()));
export function store(name) {
  if (REDIS_URL() && REDIS_TOKEN()) return redisStore(name);
  if (ENV("NETLIFY", "") || ENV("NETLIFY_BLOBS_CONTEXT", "")) return getStore(name); // production: any error is real, do not hide it
  return memStore(name);
}
