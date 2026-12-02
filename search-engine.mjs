// Scholi server module: server/services/rag/search-engine.mjs
import { builtinAllowed, liveRetrievable } from "../repository/registry.mjs";
import KB from "../../../public/knowledge_base.json";
import { STOP, SYN, norm, tokens } from "../../utils/text.mjs";
import { BYID, INTENTS, editDist, fixTypos, vocab } from "./intents.mjs";

// ---------------------------------------------------------------- advanced search (Boolean, fields, phrases, wildcards, fuzzy, ranges) over every repository
export const FIELD_ALIAS = { title: "title", t: "title", author: "author", by: "author", section: "section", in: "section", collection: "section", year: "year", yr: "year", grade: "grade", level: "grade", topic: "topic", subject: "topic", area: "topic", type: "type", kind: "type", source: "source", text: "text", call: "call", callno: "call", cn: "call", isbn: "isbn", barcode: "barcode", accession: "barcode", bc: "barcode", publisher: "publisher", pub: "publisher", library: "section", lib: "section" };
export const TYPE_ALIAS = { card: "answer", cards: "answer", answer: "answer", answers: "answer", faq: "faq", faqs: "faq", policy: "policy", policies: "policy", rule: "policy", rules: "policy", plan: "plan", evaluation: "evaluation", report: "evaluation", book: "book", books: "book", title: "book", titles: "book", teacher: "teacher-book", teachers: "teacher-book", doc: "document", docs: "document", document: "document", documents: "document", file: "document", files: "document", "teacher-book": "teacher-book" };
export const FIELD_W = { title: 4, author: 3, topic: 2, section: 1.5, grade: 1.5, text: 1, source: 0.5, call: 2, isbn: 3, barcode: 4, publisher: 1 };
export const TYPE_LABEL = { document: "Library documents", book: "Books", "teacher-book": "Teachers' reading list", answer: "Librarian answers", policy: "Policies", faq: "FAQs", plan: "Collection plan", evaluation: "Evaluation report" };
export const STAFF_TYPES = new Set(["plan", "evaluation", "teacher-book"]);
export const normPad = (s) => " " + tokens(s, true).join(" ") + " ";

export function mkDoc(type, id, f, extra = {}) {
  const d = { type, id, f, ...extra };
  d.set = {}; d.pad = {}; d.any = new Set();
  for (const k of Object.keys(f)) { const v = String(f[k] == null ? "" : f[k]); d.set[k] = new Set(tokens(v, true)); d.pad[k] = normPad(v); d.set[k].forEach((t) => d.any.add(t)); }
  d.yr = parseInt(f.year || "0", 10) || 0;
  return d;
}
export let SIDX = null;
export function searchIndex() {
  if (SIDX) return SIDX;
  const docs = [];
  for (const d of INTENTS) docs.push(mkDoc("answer", d.id, { title: d.lab, text: [...d.q, d.a, d.kid || "", ...(d.steps || [])].join(" "), topic: d.cat, source: d.src || "", type: "answer" }, { aud: d.aud, ref: d }));
  const addDocs = (arr, type) => { for (const d of arr) docs.push(mkDoc(type === "kb" ? (d.id.startsWith("FAQ") ? "faq" : "policy") : type, d.id, { title: d.topic, text: d.text, topic: d.tags, source: d.source }, { aud: d.audience, ref: d })); };
  addDocs(KB.policies, "kb"); addDocs(KB.faqs, "kb"); addDocs(KB.plan, "plan"); addDocs(KB.evaluation, "evaluation");
  for (const e of KB.collection) docs.push(mkDoc("book", e.id, { title: e.t, author: e.a, section: `${e.c} ${e.sub || ""} ${e.lib || "GS"} library`, grade: e.g, topic: e.top, year: e.y, text: e.note, call: e.cn, isbn: e.isbn, barcode: (e.cp || []).map((c) => c[0]).join(" "), publisher: e.pub }, { ref: e }));
  for (const e of KB.teachers_reading_list) docs.push(mkDoc("teacher-book", e.id, { title: e.t, author: e.a, section: "Teachers reference professional", topic: `${e.area} ${e.top || ""}`, year: e.y }, { ref: e }));
  const df = new Map(); for (const d of docs) d.any.forEach((t) => df.set(t, (df.get(t) || 0) + 1));
  SIDX = { docs, df, N: docs.length };
  return SIDX;
}

export function lexQuery(q) {
  const out = []; const re = /\s*(\(|\)|[A-Za-z]+:(?:"[^"]*"|\S+)|"[^"]*"|\S+)/g; let m;
  while ((m = re.exec(q))) {
    let w = m[1];
    if (w.length > 1 && w[0] === "(" ) { out.push("("); w = w.slice(1); }
    while (w.length > 1 && w.endsWith(")") && !/\(/.test(w)) { out.push({ w: w.slice(0, -1) }); w = ")"; break; }
    if (w === "(" || w === ")") out.push(w); else out.push({ w });
  }
  return out;
}
export function parseQuery(q) {
  q = String(q).replace(/([A-Za-z]+):\(([^()]*)\)/g, (m, f, inner) => "(" + inner.trim().split(/\s+/).map((w) => (/^(AND|OR|NOT|&&|\|\||\||!)$/.test(w) ? w : f + ":" + w)).join(" ") + ")");
  const toks = lexQuery(q); let i = 0; const errs = [];
  const peek = () => toks[i];
  const isOp = (t, o) => t && typeof t === "object" && (t.w === o || (o === "AND" && t.w === "&&") || (o === "OR" && (t.w === "||" || t.w === "|")) || (o === "NOT" && (t.w === "!")));
  function atom() {
    const t = peek(); if (t === undefined) return null; i++;
    if (t === "(") { const e = orExpr(); if (peek() === ")") i++; else errs.push("missing closing bracket"); return e; }
    if (t === ")") { errs.push("extra closing bracket"); return null; }
    let w = t.w, must = false, neg = false;
    if (w[0] === "+" && w.length > 1) { must = true; w = w.slice(1); }
    if (w[0] === "-" && w.length > 1 && !/^-\d/.test(w)) { neg = true; w = w.slice(1); }
    let field = null; const fm = w.match(/^([A-Za-z]+):(.+)$/);
    if (fm && FIELD_ALIAS[fm[1].toLowerCase()]) { field = FIELD_ALIAS[fm[1].toLowerCase()]; w = fm[2]; } else if (fm) { w = fm[2]; }
    let node;
    if (/^".*"$/.test(w) && w.length > 2) node = { k: "phrase", v: normPad(w.slice(1, -1)), raw: w.slice(1, -1), field };
    else {
      w = w.replace(/^"|"$/g, "");
      let m;
      if (field === "year" && (m = w.match(/^(\d{4})\.\.(\d{4})$/) || w.match(/^(\d{4})-(\d{4})$/))) node = { k: "range", lo: +m[1], hi: +m[2], field, raw: w };
      else if (field === "year" && (m = w.match(/^(>=|<=|>|<)(\d{4})$/))) node = { k: "range", lo: m[1][0] === ">" ? (m[1] === ">" ? +m[2] + 1 : +m[2]) : 0, hi: m[1][0] === "<" ? (m[1] === "<" ? +m[2] - 1 : +m[2]) : 9999, field, raw: w };
      else if (field === "type") node = { k: "type", v: TYPE_ALIAS[norm(w)] || norm(w), raw: w, field };
      else if (/[*?]/.test(w)) node = { k: "wild", re: new RegExp("^" + norm(w).replace(/[^a-z0-9*?]/g, "").replace(/\*/g, "[a-z0-9]*").replace(/\?/g, "[a-z0-9]") + "$"), raw: w, field };
      else if (w.endsWith("~") && w.length > 3) node = { k: "fuzzy", v: SYN[norm(w.slice(0, -1))] || norm(w.slice(0, -1)), raw: w, field };
      else { const parts = tokens(w, true).map((x) => SYN[x] || x); if (!parts.length) return { k: "neutral" }; node = parts.length === 1 ? { k: "word", v: parts[0], raw: w, field, stop: STOP.has(parts[0]) } : { k: "and", a: parts.map((p) => ({ k: "word", v: p, raw: p, field, stop: STOP.has(p) })) }; }
    }
    node.must = must;
    return neg ? { k: "not", a: node } : node;
  }
  function notExpr() { const t = peek(); if (isOp(t, "NOT")) { i++; const e = notExpr(); return e ? { k: "not", a: e } : null; } return atom(); }
  function andExpr() {
    const parts = []; let e = notExpr(); if (e) parts.push(e);
    for (;;) { const t = peek(); if (t === undefined || t === ")" || isOp(t, "OR")) break; if (isOp(t, "AND")) i++; e = notExpr(); if (e) parts.push(e); else if (peek() === undefined) break; }
    return parts.length === 1 ? parts[0] : { k: "and", a: parts };
  }
  function orExpr() { const parts = [andExpr()]; while (isOp(peek(), "OR")) { i++; parts.push(andExpr()); } return parts.length === 1 ? parts[0] : { k: "or", a: parts }; }
  let tree = orExpr(); while (i < toks.length) { if (peek() === ")") { errs.push("extra closing bracket"); i++; } else { const rest = orExpr(); tree = { k: "and", a: [tree, rest] }; } }
  return { tree, errs };
}
export function hasPositive(n) { if (!n) return false; if (n.k === "not" || n.k === "neutral") return false; if (n.k === "and" || n.k === "or") return n.a.some(hasPositive); return !(n.k === "word" && n.stop); }
export function collectTerms(n, out = []) { if (!n) return out; if (n.k === "not") return out; if (n.a) { n.a.forEach((x) => collectTerms(x, out)); return out; } if (n.raw && !n.stop) out.push(n); return out; }

export function evalNode(n, d, S) {
  switch (n.k) {
    case "neutral": return null;
    case "and": { let sum = 0, any = false; for (const c of n.a) { const v = evalNode(c, d, S); if (v === null) continue; if (v === 0) return 0; sum += v; any = true; } return any ? sum : null; }
    case "or": { let sum = 0, any = false, seen = false; for (const c of n.a) { const v = evalNode(c, d, S); if (v === null) continue; seen = true; if (v > 0) { sum += v; any = true; } } return any ? sum : seen ? 0 : null; }
    case "not": { const v = evalNode(n.a, d, S); return v === null ? null : v > 0 ? 0 : 0.0001; }
    case "type": return d.type === n.v || (n.v === "faq" && d.type === "faq") ? 1 : 0;
    case "range": return d.yr && d.yr >= n.lo && d.yr <= n.hi ? 1 : 0;
    default: {
      if (n.k === "word" && n.stop && !n.field) return null;
      const idf = (t) => Math.log(1 + S.N / (S.df.get(t) || 1));
      const fields = n.field ? [n.field] : Object.keys(FIELD_W); let score = 0;
      if (n.k === "fuzzy" && !n.cand) { const { byLen } = vocab(); const mx = n.v.length >= 6 ? 2 : 1; n.cand = [n.v]; for (let L = n.v.length - mx; L <= n.v.length + mx; L++) for (const c of byLen.get(L) || []) if (c !== n.v && editDist(n.v, c, mx) <= mx) n.cand.push(c); }
      const cand = n.cand;
      for (const f of fields) {
        const set = d.set[f]; if (!set) continue; const w = FIELD_W[f] || 1; let hit = 0;
        if (n.k === "word") { if (set.has(n.v)) hit = idf(n.v); }
        else if (n.k === "phrase") { if (d.pad[f].includes(n.v)) hit = 1.6 * n.v.trim().split(" ").reduce((s, t) => s + idf(t), 0); }
        else if (n.k === "wild") { for (const t of set) if (n.re.test(t)) { hit = 1.5; break; } }
        else if (n.k === "fuzzy") { for (const c of cand) if (set.has(c)) { hit = idf(c) * 0.8; break; } }
        if (hit) score += w * hit;
      }
      return score;
    }
  }
}
export function describe(n) {
  if (!n) return "";
  switch (n.k) { case "and": return "(" + n.a.map(describe).filter(Boolean).join(" AND ") + ")"; case "or": return "(" + n.a.map(describe).join(" OR ") + ")"; case "not": return "NOT " + describe(n.a); case "neutral": return ""; case "range": return `year ${n.lo}-${n.hi === 9999 ? "now" : n.hi}`; case "type": return `type=${n.v}`; default: return (n.field ? n.field + ":" : "") + (n.k === "phrase" ? `"${n.raw}"` : n.raw); }
}
export function snippetOf(d, terms) {
  const text = String(d.f.text || ""); if (!text) return "";
  const low = norm(text); let at = -1;
  for (const t of terms) { const w = norm(t.raw || "").replace(/[*?~"]/g, ""); if (w.length > 2) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; } }
  const s = Math.max(0, (at < 0 ? 0 : at) - 60); const sn = text.slice(s, s + 220).replace(/\s+/g, " ").trim();
  return (s > 0 ? "… " : "") + sn + (s + 220 < text.length ? " …" : "");
}
export let PIDX = { key: "", docs: [] };
export function panelDocs(settings) {
  const key = String(settings.updated || "") + "|" + String((settings._repo && settings._repo.updated) || "") + "|" + (settings.titles || []).length + "|" + (settings.faqs || []).length;
  if (PIDX.key === key) return PIDX.docs;
  const docs = [];
  for (const t of settings.titles || []) docs.push(mkDoc("book", t.id, { title: t.t, author: t.a, section: t.c || "Librarian panel", grade: t.g, topic: t.top, year: t.y, text: t.note }, { ref: { ...t, c: t.c || "Librarian panel" } }));
  for (const f of settings.faqs || []) docs.push(mkDoc("faq", f.id, { title: f.q, text: f.a, topic: f.tags, source: "Librarian panel (FAQ)" }, { ref: f, aud: ["learner", "teacher", "parent"] }));
  for (const c of liveRetrievable(settings._repo)) docs.push(mkDoc("document", c.id, { title: c.title, text: c.text, section: c.section, topic: c.category, source: c.source }, { ref: c, aud: c.audience, repoAccess: c.access }));
  PIDX = { key, docs }; return docs;
}
export function advancedSearch(query, opts = {}) {
  const { scope = "all", aud = null, limit = 8, settings = {} } = opts;
  query = String(query || "").trim().slice(0, 300);
  if (!query) return { ok: false, error: "empty", total: 0, groups: [] };
  const S = searchIndex(); const { tree, errs } = parseQuery(query);
  if (!tree || !hasPositive(tree)) return { ok: false, error: "no_terms", query, total: 0, groups: [], tips: ["Add at least one search word (a NOT search needs something to search for first)."] };
  const removed = new Set(settings.removedTitleIds || []); const panelKeys = new Set((settings.titles || []).map((t) => norm(t.t)));
  const scopeTypes = { books: ["book"], docs: ["policy", "faq", "plan", "evaluation", "answer", "document"], teachers: ["teacher-book"], answers: ["answer", "faq", "policy", "document"], all: null }[scope] || null;
  const learner = aud === "learner";
  const run = (tr) => {
    const hits = [];
    for (const d of [...S.docs, ...panelDocs(settings)]) {
      if (scopeTypes && !scopeTypes.includes(d.type)) continue;
      if (d.repoAccess === "STAFF" && !["teacher", "parent", "staff"].includes(aud)) continue;
      if (["policy", "faq", "plan", "evaluation"].includes(d.type) && !builtinAllowed(d.id, settings._repo, aud === "staff" ? "admin-all" : aud)) continue;
      if (learner && (STAFF_TYPES.has(d.type) || (d.aud && !d.aud.includes("learner")))) continue;
      if (learner && d.type === "book" && d.ref && d.ref.lib) continue;   // JHS/SHS/archives records are for teachers and staff
      if (d.type === "book" && (removed.has(d.id) || (d.id && String(d.id).startsWith("C") && panelKeys.has(norm(d.f.title))))) continue;
      const v = evalNode(tr, d, S); if (v && v > 0) hits.push({ d, score: v + (d.yr >= 2017 ? 0.2 : 0) + (d.type === "book" && d.ref && !d.ref.lib ? 0.4 : 0) });
    }
    hits.sort((a, b) => b.score - a.score || b.d.yr - a.d.yr); return hits;
  };
  let hits = run(tree), corrected = null;
  if (!hits.length) { const fixed = fixTypos(query); if (fixed !== query) { const p2 = parseQuery(fixed); if (p2.tree && hasPositive(p2.tree)) { const h2 = run(p2.tree); if (h2.length) { hits = h2; corrected = fixed; } } } }
  const terms = collectTerms(tree); const facets = {}; hits.forEach((h) => (facets[h.d.type] = (facets[h.d.type] || 0) + 1));
  const order = ["answer", "faq", "policy", "document", "book", "teacher-book", "plan", "evaluation"];
  const groups = order.filter((t) => facets[t]).map((t) => ({
    type: t, label: TYPE_LABEL[t], count: facets[t],
    items: hits.filter((h) => h.d.type === t).slice(0, limit).map((h) => {
      const f = h.d.f;
      if (t === "book" || t === "teacher-book") return { id: h.d.id, title: f.title, author: f.author || "", meta: [t === "book" ? (h.d.ref.c + (h.d.ref.sub && h.d.ref.sub !== h.d.ref.c ? ` (${h.d.ref.sub})` : "")) : `Teachers' list: ${h.d.ref.area}`, t === "book" && h.d.ref.lib ? h.d.ref.lib + " Library" : "", f.grade, f.year, t === "book" && h.d.ref.cn ? "call no. " + h.d.ref.cn : "", t === "book" && h.d.ref.n > 1 ? h.d.ref.n + " copies" : ""].filter(Boolean).join(" | "), ...(t === "book" ? { call: h.d.ref.cn || "", copies: h.d.ref.n || 1, isbn: h.d.ref.isbn || "", publisher: h.d.ref.pub || "", lib: h.d.ref.lib || "GS", barcode: (h.d.ref.cp || []).map((c) => c[0]).join(" ") } : {}) };
      if (t === "document") return { id: h.d.id, title: f.title + (f.section ? " §" + f.section : ""), snippet: snippetOf(h.d, terms), source: "", doc_id: h.d.ref.docId };
      return { id: h.d.id, title: t === "answer" || t === "faq" ? f.title : String(f.source || f.title).replace(/\s*§.*$/, "") + (f.source && /§/.test(f.source) ? " " + f.source.match(/§.*$/)[0] : ""), snippet: snippetOf(h.d, terms), source: t === "answer" || t === "faq" ? (f.source || "") : "", card: t === "answer" ? h.d.id : "" };
    }),
  }));
  return { ok: true, query, parsed: describe(tree), warnings: errs, corrected, total: hits.length, facets, groups, scope };
}
export const SEARCH_HELP_EN = `**Advanced search** - search the books, answers, policies and reading lists.
- Put **search:** first, then your words.
- **AND**, **OR**, **NOT** (capital letters) and brackets: search: dinosaur AND (science OR story) NOT cartoon
- **"exact phrase"**: search: "reading program"
- **Fields**: title:  author:  section:  topic:  grade:  year:  type:   e.g. search: author:rowling OR author:dahl
- **Years**: search: year:2020..2024 section:filipiniana
- **Wildcards** *: search: magic* ; **spelling-tolerant** ~: search: dinosor~
- **Limit to**: type:book, type:policy, type:faq, type:answer, type:teacher (for staff: plan, evaluation)`;
export const SEARCH_HELP_TL = `**Advanced search** - maghanap sa mga libro, sagot, patakaran at reading list.
- Simulan sa **search:** at sundan ng mga salita.
- Gamitin ang **AND**, **OR**, **NOT** (malalaking letra) at panaklong: search: hayop AND (kuwento OR science)
- **"eksaktong parirala"**, mga field tulad ng title: author: section: topic: grade: year: type:
- Halimbawa: search: year:2020..2024 section:filipiniana`;
export const looksLikeSearch = (t) => {
  const s = String(t);
  if (/^\s*(advanced\s+)?(search|hanap|find)\s*[:=]\s*\S/i.test(s)) return true;
  if (/\b(title|author|section|topic|subject|grade|year|type|area):\S/i.test(s)) return true;
  if (/[a-z]/.test(s) && /\S\s+(AND|OR|NOT)\s+\S/.test(s)) return true;
  return false;
};
export const wantsSearchHelp = (t) => /^\s*((advanced\s+)?search(\s+help)?|boolean( search)?( help)?|search help|how (do i|to|can i) (use )?(the )?(advanced )?search|paano (gamitin ang |mag)?\s*(advanced )?search)\s*[?.!:]*\s*$/i.test(String(t));
export function searchReply(text, cfg, aud, settings, fil) {
  if (wantsSearchHelp(text) || /^\s*(advanced\s+)?(search|hanap|find)\s*[:=]\s*$/i.test(text)) return { reply: fil ? SEARCH_HELP_TL : SEARCH_HELP_EN, chips: SEARCH_EXAMPLES.map((q) => ({ label: q.replace(/^search:\s*/, ""), q })), noanswer: false, intent: "SEARCH-HELP", cat: "Advanced search" };
  const q = text.replace(/^\s*(advanced\s+)?(search|hanap|find)\s*[:=]\s*/i, "");
  const scope = /\btype:(book|books|title|titles)\b/i.test(q) ? "all" : "all";
  const res = advancedSearch(q, { scope, aud, limit: 5, settings });
  const lib = `Please ask the librarian at ${cfg.email}.`;
  if (!res.ok) return { reply: (res.tips && res.tips[0]) || "Please type what you want to search for, for example: search: dinosaur AND science", chips: [{ label: "Search help", q: "search help" }], noanswer: false, intent: "SEARCH", cat: "Advanced search" };
  if (!res.total) return { reply: `I found nothing for: ${res.parsed}.\nTry fewer words, use OR, a wildcard (magic*) or a spelling-tolerant word (dinosor~).\n${lib}`, chips: [{ label: "Search help", q: "search help" }, { label: "Suggest a book", q: BYID.I1.q[0] }], noanswer: true, intent: "SEARCH", cat: "Advanced search" };
  const lines = [`🔎 ${res.total} result${res.total === 1 ? "" : "s"} for: ${res.parsed}${res.corrected ? ` (spelling fixed: ${res.corrected})` : ""}`];
  for (const g of res.groups) {
    lines.push(`**${g.label} (${g.count})**`);
    for (const it of g.items.slice(0, g.type === "book" || g.type === "teacher-book" ? 5 : 3)) {
      if (g.type === "book" || g.type === "teacher-book") lines.push(`- ${it.title}${it.author ? " - " + it.author : ""} (${it.meta})`);
      else lines.push(`- ${it.title}: ${it.snippet.slice(0, 170)}${it.source ? " [" + it.source.slice(0, 60) + "]" : ""}`);
    }
  }
  if (res.facets.book || res.facets["teacher-book"]) lines.push("Books are listed in our collection. I can't see the shelf, so please confirm availability with the librarian.");
  if (res.warnings && res.warnings.length) lines.push("Note: " + res.warnings.join("; ") + ".");
  lines.push("Narrow it down with AND, NOT, \"phrases\", title:, author:, year:2020..2024 or type:book.");
  return { reply: lines.join("\n"), chips: [{ label: "Search help", q: "search help" }], noanswer: false, intent: "SEARCH", cat: "Advanced search" };
}
export const SEARCH_EXAMPLES = ["search: dinosaur AND (science OR story)", "search: author:dahl OR author:rowling", "search: \"reading program\" type:policy", "search: year:2020..2024 section:filipiniana", "search: magic* NOT fiction"];
