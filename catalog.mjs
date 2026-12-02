// Scholi server module: server/services/knowledge/catalog.mjs
// Catalog / bibliographic records built from the Accession Record masterfile (see build/build_catalog.py).
// Record: id, t, a, c (collection), sub (circulation type), cat (shelf category), cn (call number), y, pub, isbn, n (copies), av, st[5], lib, g, lx, top,
//         cp = copies: [barcode, copy suffix, status code, date acquired, description, price]
import KB from "../../../public/knowledge_base.json";
import { norm, tokens, SYN } from "../../utils/text.mjs";
import { fixTypos } from "../rag/intents.mjs";

export const LIB_NAME = { GS: "GS Library", JHS: "JHS Library", SHS: "SHS Library", ARCH: "School Archives" };
export const STATUS = ["Available", "Checked out", "Lost", "In processing", "Out for repair"];
export const libOf = (e) => e.lib || "GS";
export const asOf = () => (KB.meta && KB.meta.catalog_asof) || "";
export const asOfText = () => { const d = asOf(); if (!d) return "the latest accession record"; try { return new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }); } catch { return d; } };
const callOf = (e, c) => (c[1] ? `${e.cn} ${c[1]}` : e.cn);
export const copiesOf = (e, staff = false) => (e.cp || []).map((c) => ({ barcode: c[0], call: callOf(e, c), status: STATUS[c[2]] || "Available", acquired: c[3] || "", note: c[4] || "", ...(staff ? { price: c[5] === "" ? null : c[5] } : {}) }));
let BC = null;
function barcodeMap() { if (BC) return BC; BC = new Map(); for (const e of KB.collection) for (const c of e.cp || []) if (c[0]) BC.set(c[0].toUpperCase(), [e, c]); return BC; }
const BARCODE_RE = /^(?:(?:barcode|accession(?:\s*(?:no|number|#))?|acc\.?\s*no\.?|copy)\s*[:#]?\s*)?((?:EL|SUEL|ELAVE|JHS|SHS|GS|SRC|FM|ARC)[-\s]?\d{2,7})\s*[?.!]*$/i;
export function findByBarcode(text) {
  const m = String(text).trim().match(BARCODE_RE); if (!m) return null;
  const code = m[1].replace(/[-\s]/g, "").toUpperCase(); const hit = barcodeMap().get(code);
  return { code, rec: hit ? hit[0] : null, copy: hit ? hit[1] : null };
}
export function copiesLine(e) {
  const n = e.n || 1; let s = `${n} cop${n === 1 ? "y" : "ies"} listed`;
  if (e.st) { const [, out, lost, proc, rep] = e.st; const bits = []; if (out) bits.push(`${out} checked out`); if (lost) bits.push(`${lost} lost`); if (proc) bits.push(`${proc} in processing`); if (rep) bits.push(`${rep} for repair`); if (bits.length) s += ` (${bits.join(", ")} on ${asOfText()})`; }
  return s;
}
export function recordCard(e, { staff = false, copy = null } = {}) {
  const lines = [`**${e.t}**${e.a ? " - " + e.a : ""}`];
  lines.push(`${e.c}${e.sub && e.sub !== e.c ? " (" + e.sub + ")" : ""} | ${LIB_NAME[libOf(e)]}`);
  lines.push(`Call number: ${copy ? callOf(e, copy) : e.cn}`);
  const pub = [e.pub, e.y].filter(Boolean).join(", "); if (pub) lines.push(`Published: ${pub}`);
  if (e.isbn) lines.push(`ISBN: ${e.isbn}`);
  if (e.lx) lines.push(`Lexile: ${e.lx}`);
  lines.push(copiesLine(e));
  if (copy && staff) lines.push(`This copy: ${copy[0]} - ${STATUS[copy[2]]} - acquired ${copy[3] || "n/a"}`);
  return lines.join("\n");
}
export function catalogStats() {
  const by = {}; let copies = 0, av = 0;
  for (const e of KB.collection) { const o = by[e.c] || (by[e.c] = { titles: 0, copies: 0 }); o.titles++; o.copies += e.n || 0; copies += e.n || 0; av += e.av || 0; }
  return { asof: asOf(), titles: KB.collection.length, copies, available_in_record: av, by_collection: by, source: (KB.meta && KB.meta.catalog_source) || "" };
}
export function lookupCatalog(q, limit = 20) {
  const s = norm(q); if (s.length < 2) return [];
  const out = [];
  for (const e of KB.collection) { const hay = norm(`${e.t} ${e.a || ""} ${e.cn || ""} ${e.isbn || ""} ${e.pub || ""} ${(e.cp || []).map((c) => c[0]).join(" ")}`); if (hay.includes(s)) { out.push(e); if (out.length >= limit) break; } }
  return out;
}

// ---------------------------------------------------------------- catalog search (single words, titles, authors, topics, call numbers)
const CACHE = new WeakMap();
function sets(e) {
  let c = CACHE.get(e);
  if (!c) { const tl = tokens(e.t, true); c = { tl, tt: new Set(tl), at: new Set(tokens(e.a || "", true)), tp: new Set(tokens((e.top || "") + " " + (e.g || "") + " " + (e.sub || "") + " " + (e.c || ""))), pb: new Set(tokens(e.pub || "")), nt: norm(e.t).replace(/[^a-z0-9]+/g, " ").trim(), cnl: norm(e.cn || "") }; CACHE.set(e, c); }
  return c;
}
const SKIP = new Set(["grade", "gr", "level", "kinder", "nursery", "preschool", "libro", "aklat", "kuwento", "tungkol", "recommend", "suggest", "pls", "please", "po", "naman", "gusto", "ko", "ng", "mga", "sa", "na", "ang", "many", "good", "nice", "new", "any", "topic", "title", "author", "story", "stories"]);
export function queryTerms(q) {
  const fixed = fixTypos(String(q || ""));
  return [...new Set(tokens(fixed).map((t) => SYN[t] || t).filter((t) => !SKIP.has(t) && !/^\d$/.test(t)))];
}
const looksCall = (q) => /^(?:GS|F|FIC|NF|E|R|B|SRC|REF|FIL|PAM|TXT|[A-Z]{1,3}-[A-Z]{1,5})\s+[A-Za-z]?\d/i.test(q.trim()) || /^\d{3}(?:\.\d+)?$/.test(q.trim());
/** opts: lib ("GS"|"JHS"|"SHS"|"ARCH"|"all"), coll, avail, from, to, sort ("relevance"|"newest"|"title"|"year"), page, size, aud */
export function searchCatalog(q, opts = {}) {
  const { coll = "", avail = false, sort = "relevance", page = 1, size = 12, aud = "learner" } = opts;
  let lib = opts.lib || "GS"; if (aud === "learner") lib = "GS";
  const raw = String(q || "").trim().slice(0, 200); const terms = queryTerms(raw); const callQ = raw && looksCall(raw) ? norm(raw) : "";
  const qn = norm(raw).replace(/[^a-z0-9]+/g, " ").trim(); const n = terms.length;
  const scored = [];
  for (const e of KB.collection) {
    if (lib !== "all" && libOf(e) !== lib) continue;
    let s = 0;
    if (!raw) s = 1;
    else if (callQ) { const c = sets(e).cnl; if (c.startsWith(callQ)) s = 8; else if (c.includes(callQ)) s = 4; if (!s) continue; }
    else {
      if (!n) continue;
      const k = sets(e); let hits = 0;
      for (const t of terms) {
        let w = 0;
        if (k.at.has(t)) w = 4.6; else if (k.tt.has(t)) w = 4; else if (k.tp.has(t)) w = 2; else if (k.pb.has(t)) w = 1;
        else if (t.length >= 4) { for (const x of k.tt) if (x.startsWith(t) || (t.length >= 5 && t.startsWith(x) && x.length >= 4)) { w = 2.5; break; } if (!w) for (const x of k.at) if (x.startsWith(t)) { w = 2; break; } }
        if (w) { s += w; hits++; }
      }
      if (!hits || hits < (opts.strict ? n : Math.ceil(n * 0.6))) continue;
      if (hits === n) s += 5 + n;
      if (n === 1 && k.at.has(terms[0])) s += 4;   // one word that is an author's name: that author's books come first
      if (k.nt === qn) s += 30; else if (k.nt.startsWith(qn)) s += 8; else if (qn.length > 3 && k.nt.includes(qn)) s += 4;
    }
    if (libOf(e) === "GS") s += 0.5;
    scored.push([s, e]);
  }
  const facets = { coll: {}, lib: {} };
  for (const [, e] of scored) { facets.coll[e.c] = (facets.coll[e.c] || 0) + 1; facets.lib[libOf(e)] = (facets.lib[libOf(e)] || 0) + 1; }
  let list = scored;
  if (coll) list = list.filter(([, e]) => e.c === coll);
  if (avail) list = list.filter(([, e]) => (e.av || 0) > 0);
  const fy = parseInt(opts.from || "0", 10) || 0, ty = parseInt(opts.to || "0", 10) || 0;
  if (fy || ty) list = list.filter(([, e]) => { const y = parseInt(e.y || "0", 10); return y && (!fy || y >= fy) && (!ty || y <= ty); });
  const yr = (e) => parseInt(e.y || "0", 10) || 0;
  if (sort === "title") list.sort((a, b) => a[1].t.localeCompare(b[1].t));
  else if (sort === "newest") list.sort((a, b) => (b[1].ay || 0) - (a[1].ay || 0) || yr(b[1]) - yr(a[1]) || b[0] - a[0]);
  else if (sort === "year") list.sort((a, b) => yr(b[1]) - yr(a[1]) || b[0] - a[0]);
  else list.sort((a, b) => b[0] - a[0] || yr(b[1]) - yr(a[1]));
  const pg = Math.max(1, page | 0), sz = Math.min(40, Math.max(1, size | 0));
  const items = list.slice((pg - 1) * sz, pg * sz).map(([, e]) => slim(e));
  return { q: raw, terms, total: list.length, page: pg, size: sz, pages: Math.max(1, Math.ceil(list.length / sz)), items, facets, lib, asof: asOfText() };
}
export function slim(e) {
  return { id: e.id, t: e.t, a: e.a || "", c: e.c, sub: e.sub || "", lib: libOf(e), cn: e.cn || "", y: e.y || "", pub: e.pub || "", isbn: e.isbn || "", n: e.n || 1, av: e.av == null ? e.n : e.av, g: e.g || "", lx: e.lx || "" };
}
export function recordDetail(id, staff = false) {
  const e = KB.collection.find((x) => x.id === id); if (!e) return null;
  return { ...slim(e), cat: e.cat || "", top: e.top || "", st: e.st || [e.n, 0, 0, 0, 0], libName: LIB_NAME[libOf(e)], copies: copiesOf(e, staff), asof: asOfText(), statusNote: `Copy status is taken from the accession record of ${asOfText()}. Please confirm with the librarian before you come.` };
}
export function booksPayload(q, opts = {}) {
  const r = searchCatalog(q, { size: 8, ...opts }); if (!r.total) return null;
  return { q: r.q, total: r.total, items: r.items, facets: r.facets.coll, asof: r.asof, lib: r.lib };
}
