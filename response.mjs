// Scholi server module: server/utils/response.mjs
import crypto from "node:crypto";

export const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-request-id": crypto.randomUUID() } });
