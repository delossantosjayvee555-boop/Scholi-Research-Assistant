// Scholi server module: server/services/knowledge/settings.mjs
import KB from "../../../public/knowledge_base.json";
import { json } from "../../utils/response.mjs";
import { store } from "../database/store.mjs";

export function manilaNow() {
  const d = new Date();
  const fmt = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(d);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", weekday: "short", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(d).map((p) => [p.type, p.value]));
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { text: fmt.format(d), iso, dow, min: (parseInt(parts.hour, 10) % 24) * 60 + parseInt(parts.minute, 10) };
}
export const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export function parseDays(str) {
  const t = String(str).toLowerCase(); const hits = [];
  DAYS.forEach((d, i) => { const m = t.match(new RegExp("\\b" + d.slice(0, 3) + "[a-z]*", "")); if (m) hits.push([m.index, i]); });
  hits.sort((a, b) => a[0] - b[0]);
  if (hits.length >= 2 && /(\bto\b|-|–|hanggang|thru|through)/.test(t.slice(hits[0][0], hits[1][0] + 3)) && !/,|&|\band\b/.test(t.slice(hits[0][0], hits[1][0]))) {
    const out = []; for (let i = hits[0][1]; ; i = (i + 1) % 7) { out.push(i); if (i === hits[1][1]) break; if (out.length > 7) break; } return out;
  }
  return hits.map((h) => h[1]);
}
export function parseTime(str) {
  const m = String(str).match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm|nn)?\s*(?:to|-|–|until|hanggang)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|nn)?/i);
  if (!m) return null;
  const cv = (h, mi, ap, other) => { h = +h; mi = +(mi || 0); ap = (ap || other || "").toLowerCase(); if (ap === "nn") { return 12 * 60 + mi; } if (ap === "pm" && h < 12) h += 12; if (ap === "am" && h === 12) h = 0; return h * 60 + mi; };
  const a = cv(m[1], m[2], m[3], m[6]), b = cv(m[4], m[5], m[6], m[3]);
  return b > a ? [a, b] : null;
}
export const clock = (mins) => { const h = Math.floor(mins / 60), m = mins % 60; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`; };
export function openStatus(cfg, now) {
  try {
    const sched = []; for (const h of cfg.hours || []) { const d = parseDays(h.days), t = parseTime(h.time); if (d.length && t) d.forEach((x) => sched.push({ day: x, a: t[0], b: t[1] })); }
    if (!sched.length) return null;
    if (activeItems(cfg.notices, now.iso).some((n) => /(closed|walang pasok|no classes|suspend|holiday|sarado)/i.test(n.text)))
      return { open: false, notice: true, text: "Please check the notice above: the library may be closed or on a different schedule today." };
    const cur = sched.filter((x) => x.day === now.dow);
    const hit = cur.find((x) => now.min >= x.a && now.min < x.b);
    if (hit) return { open: true, text: `Open now until ${clock(hit.b)}` };
    const later = cur.filter((x) => x.a > now.min).sort((x, y) => x.a - y.a)[0];
    if (later) return { open: false, text: `Closed now. Opens today at ${clock(later.a)}` };
    for (let k = 1; k <= 7; k++) { const dd = (now.dow + k) % 7; const nx = sched.filter((x) => x.day === dd).sort((x, y) => x.a - y.a)[0]; if (nx) return { open: false, text: `Closed now. Opens ${k === 1 ? "tomorrow" : DAYS[dd][0].toUpperCase() + DAYS[dd].slice(1)} at ${clock(nx.a)}` }; }
    return null;
  } catch { return null; }
}
export function activeItems(list, iso) {
  return (list || []).filter((n) => (!n.from || n.from <= iso) && (!n.until || n.until >= iso));
}
export function mergedConfig(settings) {
  const c = { ...KB.config };
  for (const k of ["hours", "location", "email", "phone", "links", "reservation_url", "pda_url", "catalog_url"]) if (settings[k] !== undefined && settings[k] !== "" && !(Array.isArray(settings[k]) && !settings[k].length)) c[k] = settings[k];
  c.announcements = settings.announcements || [];
  c.notices = settings.notices || [];
  return c;
}
// ---------------------------------------------------------------- settings
export async function loadSettings() {
  try { const v = await store("settings").get("current", { type: "json" }); return v || {}; } catch { return {}; }
}
export function cleanSettings(b) {
  const str = (v, n) => String(v == null ? "" : v).slice(0, n);
  const arr = (a, n) => (Array.isArray(a) ? a.slice(0, n) : []);
  const url = (v) => { v = str(v, 400).trim(); return /^https?:\/\//i.test(v) || v === "" ? v : ""; };
  return {
    announcements: arr(b.announcements, 20).map((x, i) => ({ id: str(x.id || "a" + i, 40), text: str(x.text, 400), from: str(x.from, 10), until: str(x.until, 10) })).filter((x) => x.text),
    notices: arr(b.notices, 20).map((x, i) => ({ id: str(x.id || "n" + i, 40), text: str(x.text, 400), from: str(x.from, 10), until: str(x.until, 10) })).filter((x) => x.text),
    hours: arr(b.hours, 10).map((x) => ({ days: str(x.days, 60), time: str(x.time, 60) })).filter((x) => x.days),
    location: str(b.location, 200), email: str(b.email, 120), phone: str(b.phone, 40),
    links: arr(b.links, 12).map((x) => ({ label: str(x.label, 100), url: url(x.url) })).filter((x) => x.label && x.url),
    reservation_url: url(b.reservation_url), pda_url: url(b.pda_url), catalog_url: url(b.catalog_url),
    faqs: arr(b.faqs, 200).map((x, i) => ({ id: str(x.id || "f" + i, 40), q: str(x.q, 300), a: str(x.a, 1500), tags: str(x.tags, 300) })).filter((x) => x.q && x.a),
    titles: arr(b.titles, 1000).map((x, i) => ({ id: str(x.id || "L" + i, 40), t: str(x.t, 200), a: str(x.a, 120), c: str(x.c, 60), g: str(x.g, 80), top: str(x.top, 200), note: str(x.note, 200), y: str(x.y, 4) })).filter((x) => x.t),
    removedTitleIds: arr(b.removedTitleIds, 2000).map((x) => str(x, 20)),
    updated: new Date().toISOString(),
  };
}
