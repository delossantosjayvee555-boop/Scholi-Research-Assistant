import { builtinAllowed, builtinAudience, liveRetrievable } from "../repository/registry.mjs";
// Scholi server module: server/services/knowledge/retrieval.mjs
import KB from "../../../public/knowledge_base.json";
import { norm, qTokens, tokens } from "../../utils/text.mjs";

// ---------------------------------------------------------------- knowledge index
export const COLLECTION_NAMES = { "Easy Books": "easy picture", Fiction: "fiction story", Filipiniana: "filipiniana filipino", General: "general nonfiction", Reference: "reference", "Scholastic Reading Center": "scholastic reading center src leveled lexile", "Teachers' Reference": "teachers reference professional", Textbooks: "textbook textbooks worktext", Pamphlets: "pamphlet pamphlets", "AVR Materials & Equipment": "avr audio visual equipment materials", "JHS Library": "jhs junior high school", "SHS Library": "shs senior high school", Archives: "archives school archives" };
let KBDOCS = null, REPODOCS = { key: "", docs: [] };
const mk = (d, src) => ({ ...d, src, tagSet: new Set(tokens(d.tags + " " + d.topic)), textSet: new Set(tokens(d.text)) });
// Documents available to this reader. aud: learner | teacher | parent | null. Built-in documents honour librarian overrides;
// documents added in the repository are used only when APPROVED, never when RESTRICTED, and STAFF documents only for teachers/parents.
export function buildIndex(settings, aud = null) {
  if (!KBDOCS) KBDOCS = [...KB.policies, ...KB.plan, ...KB.evaluation, ...KB.faqs].map((d) => mk(d, "kb"));
  const repo = settings._repo || null;
  const docs = [];
  for (const d of KBDOCS) {
    if (!builtinAllowed(d.id, repo, aud)) continue;
    const au = builtinAudience(d, repo);
    if (aud === "learner" && !au.includes("learner")) continue;
    docs.push(au === d.audience ? d : { ...d, audience: au });
  }
  if (repo) {
    const key = repo.updated || "";
    if (REPODOCS.key !== key) REPODOCS = { key, docs: liveRetrievable(repo).map((d) => mk(d, "repo")) };
    for (const d of REPODOCS.docs) { if (d.access === "STAFF" && aud !== "teacher" && aud !== "parent") continue; docs.push(d); }
  }
  for (const f of settings.faqs || [])
    docs.push(mk({ id: f.id || "L-" + docs.length, topic: "faq", audience: ["learner", "teacher", "parent"], tags: f.tags || f.q, text: `Q: ${f.q} A: ${f.a}`, source: "Librarian panel (FAQ)" }, "panel"));
  return docs;
}
export function scoreDoc(d, q) {
  let s = 0;
  for (const t of q) { if (d.tagSet.has(t)) s += 3; if (d.textSet.has(t)) s += 1; }
  return s;
}
export function titleLine(e, listName) {
  const bits = [e.a ? `${e.t} - ${e.a}` : e.t];
  if (listName === "teachers") bits.push(`Teachers' list: ${e.area}`); else bits.push(e.c + (e.sub && e.sub !== e.c ? ` (${e.sub})` : ""));
  if (e.cn && listName !== "teachers") bits.push(`call no. ${e.cn}`);
  if (e.g) bits.push(e.g);
  if (e.lx) bits.push(`Lexile ${e.lx}`);
  if (e.y) bits.push(`published ${e.y}`);
  if (e.top) bits.push(`topics: ${e.top}`);
  if (e.note) bits.push(e.note);
  return bits.join(" | ");
}
const TCACHE = new WeakMap();   // token sets per catalog record (37,000+ records: tokenise once, not on every question)
function tsets(e) {
  let c = TCACHE.get(e);
  if (!c) { c = { tt: new Set(tokens(e.t)), at: new Set(tokens(e.a || "")), tp: new Set(tokens((e.top || "") + " " + (e.g || ""))), ct: new Set(tokens((COLLECTION_NAMES[e.c] || "") + " " + (e.sub || "") + " " + (e.area || ""))) }; TCACHE.set(e, c); }
  return c;
}
export function searchTitles(list, q, opts = {}) {
  if (!q.length) return [];
  const scored = [];
  for (const e of list) {
    const { tt, at, tp, ct } = tsets(e);
    let s = 0, hits = 0;
    for (const t of q) {
      if (tt.has(t)) { s += 4; hits++; } else if (at.has(t)) { s += 3; hits++; } else if (tp.has(t)) { s += 2; hits++; } else if (ct.has(t)) { s += opts.areaHits ? 3 : 1; if (opts.areaHits) hits++; }
    }
    if (!hits) continue;
    if (opts.easy && e.c === "Easy Books") s += 2;
    if (!e.lib) s += 1.5;   // the GS Library's own books come first
    if (opts.g6 && /Grade 6/.test(e.g || "")) s += 2;
    const yr = parseInt(e.y || "0", 10); if (yr >= 2017) s += 0.5;
    scored.push([s, e]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, opts.limit || 10).map((x) => x[1]);
}
export function sampleTitles(list, seed, n) {
  const pools = ["Easy Books", "Fiction", "Filipiniana", "General"], out = [];
  let h = 0; for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  for (const p of pools) {
    const pool = list.filter((e) => e.c === p && parseInt(e.y || "0", 10) >= 2017);
    for (let i = 0; i < n && pool.length; i++) out.push(pool[(h + i * 7919) % pool.length]);
  }
  return out;
}
export const TEACHER_WORDS = new Set(["teacher", "faculty", "professional", "reading", "list", "area", "curriculum", "cle", "epp", "araling", "panlipunan", "science", "mathematics", "math", "english", "filipino", "robotics", "computer", "education", "teaching", "pedagogy"]);

export function retrieve(userText, history, settings, aud = null) {
  const recent = history.filter((m) => m.role === "user").slice(-2).map((m) => m.content).join(" ");
  const q = qTokens(userText);
  const qctx = qTokens(recent);
  const docs = buildIndex(settings, aud);
  const df = new Map(); for (const d of docs) for (const t of d.textSet) df.set(t, (df.get(t) || 0) + 1);
  const rare = (d) => q.reduce((s, t) => s + (d.textSet.has(t) && (df.get(t) || 0) <= 2 && t.length > 3 ? 3 : 0), 0);   // a rare word (e.g. "zebra") beats common words like "teacher"
  const scored = docs.map((d) => [scoreDoc(d, q) + rare(d) + 0.3 * scoreDoc(d, qctx), d]).filter((x) => x[0] >= 2).sort((a, b) => b[0] - a[0]);
  const chunks = scored.slice(0, 6).map((x) => x[1]);
  // titles
  const removed = new Set(settings.removedTitleIds || []);
  const panelTitles = (settings.titles || []).map((t) => ({ ...t, c: t.c || "Librarian panel" }));
  const base = KB.collection.filter((e) => !removed.has(e.id));
  const panelKeys = new Set(panelTitles.map((t) => norm(t.t)));
  const lowered = norm(userText);
  const wantsOtherLib = /\b(jhs|shs|junior high|senior high|high school|archives)\b/.test(lowered);
  // Grade-school readers are shown GS Library titles (JHS/SHS records stay in the catalog for teachers, staff and the librarian panel)
  const catBase = aud === "learner" && !wantsOtherLib ? base.filter((e) => !e.lib) : base;
  const colList = [...panelTitles, ...catBase.filter((e) => !panelKeys.has(norm(e.t)))];
  const easy = /\b(kinder|nursery|preschool|grade ?[12]\b|grade (one|two)|first grade|second grade)/.test(lowered);
  const g6 = /\bgrade ?6\b|\bgrade six\b|sixth/.test(lowered);
  const wantsTeachers = q.some((t) => TEACHER_WORDS.has(t)) && /(teacher|faculty|professional|reading list|guro)/.test(lowered);
  let titles = searchTitles(colList, q, { easy, g6, limit: 10 });
  let tlist = [];
  if (wantsTeachers || (!titles.length && /teacher|faculty|guro/.test(lowered))) tlist = searchTitles(KB.teachers_reading_list.map((e) => ({ ...e, c: "Teachers' list" })), q.filter((t) => !["teacher", "faculty", "reading", "list", "professional", "area"].includes(t)).concat(q.filter((t) => ["cle", "epp", "english", "science", "mathematics", "robotics", "computer", "filipino"].includes(t))), { limit: 10, areaHits: true });
  const asksRecommend = /(recommend|suggest|good book|something to read|what should i read|what to read|irekomenda|maganda|gusto kong basahin|book for|books for|libro)/.test(lowered);
  if (!titles.length && asksRecommend && !wantsTeachers) titles = sampleTitles(colList, userText, 2);
  const exact = titles.length > 0 && q.length > 0 && q.length <= 5 && titles.some((e) => { const bag = new Set(tokens(e.t + " " + (e.a || ""))); return q.every((t) => bag.has(t)) && q.length >= Math.ceil(tokens(e.t).length * 0.3); });   // with 37,000+ records a couple of common words can sit inside a long title: the question must cover a fair part of the title
  return { chunks, titles, tlist, exact, topics: [...new Set([...chunks.map((c) => c.topic), ...(titles.length ? ["book search"] : []), ...(tlist.length ? ["teachers reading list"] : [])])] };
}
