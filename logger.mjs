// Scholi server module: server/services/audit/logger.mjs
import crypto from "node:crypto";
import { store } from "../database/store.mjs";

export async function logQ(rec) {
  try { await store("logs").setJSON(`${new Date().toISOString()}-${crypto.randomBytes(3).toString("hex")}`, rec); } catch { /* logging must never break chat */ }
}
