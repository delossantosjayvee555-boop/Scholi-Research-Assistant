// Document repository / registry: every knowledge document has an audience (access), an approval status and a version.
// Built-in documents (policy, plan, evaluation, FAQs) come from the knowledge base; librarians add or import more.
// Scholi only retrieves documents that are APPROVED and not RESTRICTED. A new version never replaces the live one until approved.
import crypto from "node:crypto";
import KB from "../../../public/knowledge_base.json";
import { store } from "../database/store.mjs";
import { tokens } from "../../utils/text.mjs";

export const CATEGORIES = ["01_LIBRARY_POLICIES", "02_LIBRARY_COLLECTIONS", "03_LIBRARY_SERVICES", "04_INFORMATION_LITERACY", "05_LIBRARY_INSTRUCTION_PROGRAM", "06_RESEARCH_AND_REFERENCE_GUIDES", "07_FAQ", "08_PUBLIC_ANNOUNCEMENTS", "09_COLLECTION_DEVELOPMENT", "99_ARCHIVED_DOCUMENTS"];
export const ACCESS = ["PUBLIC", "STAFF", "RESTRICTED"];   // PUBLIC: everyone incl. learners. STAFF: teachers and parents (adult wording), never learners. RESTRICTED: never used by Scholi.
export const STATUS = ["DRAFT", "APPROVED", "ARCHIVED"];
const MAX_DOCS = 300, MAX_DOC_CHARS = 120000, MAX_TOTAL_CHARS = 2500000, CHUNK = 800;

// ---- storage (one JSON record; cached briefly so retrieval stays fast)
let CACHE = { at: 0, repo: null };
const empty = () => ({ docs: [], overrides: {}, updated: "" });
export async function loadRepo(force = false) {
  if (!force && CACHE.repo && Date.now() - CACHE.at < 30000) return CACHE.repo;
  let r = null; try { r = await store("repository").get("current", { type: "json" }); } catch { /* none yet */ }
  CACHE = { at: Date.now(), repo: r && Array.isArray(r.docs) ? r : empty() };
  return CACHE.repo;
}
export async function saveRepo(repo) {
  repo.updated = new Date().toISOString();
  const total = repo.docs.reduce((s, d) => s + d.chunks.reduce((a, c) => a + c.text.length, 0) * 2, 0);
  if (repo.docs.length > MAX_DOCS) throw new Error("Too many documents (limit " + MAX_DOCS + ").");
  if (total > MAX_TOTAL_CHARS) throw new Error("The repository is full. Archive or delete documents first.");
  await store("repository").setJSON("current", repo);
  CACHE = { at: Date.now(), repo };
}
export async function audit(action, target, detail = "") {
  try { await store("audit").setJSON(`${new Date().toISOString()}-${crypto.randomBytes(3).toString("hex")}`, { ts: new Date().toISOString(), actor: "librarian-panel", action, target: String(target).slice(0, 120), detail: String(detail).slice(0, 200) }); } catch { /* auditing must not break the action */ }
}

// ---- chunking: split by headings / blank lines, keep the section name for citations
export function chunkText(text) {
  const lines = String(text).replace(/\r/g, "").split("\n"); const out = []; let section = "", buf = "";
  const flush = () => { const t = buf.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim(); if (t.length > 20) out.push({ section, text: t }); buf = ""; };
  for (const ln of lines) {
    const h = ln.match(/^\s{0,3}(#{1,4})\s+(.+)$/) || (ln.trim().length < 70 && /^(section|part|chapter|article|policy|procedure)\s+[\w.-]+/i.test(ln.trim()) ? [0, 0, ln.trim()] : null);
    if (h) { flush(); section = String(h[2]).replace(/[#*]+/g, "").trim().slice(0, 80); continue; }
    if (!ln.trim()) { if (buf.length >= CHUNK * 0.6) flush(); else buf += "\n"; continue; }
    if (buf.length + ln.length > CHUNK) flush();
    buf += (buf && !buf.endsWith("\n") ? " " : "") + ln.trim();
    if (buf.length > CHUNK * 1.5) flush();
  }
  flush();
  return out.map((c, i) => ({ id: String(i + 1), section: c.section, text: c.text }));
}
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, n);

// ---- built-in documents (read-only content; status/access can be overridden)
export function builtinMeta(d) {
  const kind = d.id.startsWith("PLN") ? "plan" : d.id.startsWith("EVA") ? "evaluation" : d.id.startsWith("FAQ") ? "faq" : "policy";
  const learner = (d.audience || []).includes("learner");
  return { id: d.id, title: `${d.topic} - ${String(d.source).split(" §")[0]}`, category: kind === "faq" ? "07_FAQ" : kind === "policy" ? "01_LIBRARY_POLICIES" : "09_COLLECTION_DEVELOPMENT", access: learner ? "PUBLIC" : "STAFF", approval_status: "APPROVED", version: "built-in", builtin: true, kind, source: d.source, section: (String(d.source).match(/§.*$/) || [""])[0], chunks: 1 };
}
export function builtinList() { return [...KB.policies, ...KB.faqs, ...KB.plan, ...KB.evaluation].map(builtinMeta); }
export function effectiveBuiltin(meta, repo) {
  const o = (repo && repo.overrides && repo.overrides[meta.id]) || {};
  return { ...meta, approval_status: o.approval_status || meta.approval_status, access: o.access || meta.access, overridden: !!(o.approval_status || o.access) };
}
// Is this built-in knowledge document usable by this reader? (aud: learner | teacher | parent | staff(admin) | null)
export function builtinAllowed(id, repo, aud) {
  const o = repo && repo.overrides && repo.overrides[id]; if (!o) return true;
  if ((o.approval_status && o.approval_status !== "APPROVED") || o.access === "RESTRICTED") return aud === "admin-all";
  if (o.access === "STAFF" && aud === "learner") return false;
  return true;
}
export function builtinAudience(d, repo) {
  const o = repo && repo.overrides && repo.overrides[d.id]; if (!o || !o.access) return d.audience;
  return o.access === "PUBLIC" ? ["learner", "teacher", "parent"] : ["teacher", "parent"];
}

// ---- custom documents
export function liveChunks(doc) { return doc.live && doc.live.access !== "RESTRICTED" && doc.approval_status !== "ARCHIVED" ? doc.live : null; }
export function audienceFor(access) { return access === "PUBLIC" ? ["learner", "teacher", "parent"] : ["teacher", "parent"]; }
export function liveRetrievable(repo) {   // chunks shaped like knowledge documents for retrieval and search
  const out = [];
  for (const doc of (repo && repo.docs) || []) {
    const lv = liveChunks(doc); if (!lv) continue;
    for (const c of lv.chunks) out.push({ id: `R:${doc.id}:${c.id}`, docId: doc.id, topic: lv.category, audience: audienceFor(lv.access), access: lv.access, tags: `${lv.title} ${c.section}`, text: c.text, section: c.section, title: lv.title, source: `${lv.title}${c.section ? " §" + c.section : ""} (v${lv.version})`, category: lv.category });
  }
  return out;
}
export function summarize(repo) {
  const custom = ((repo && repo.docs) || []).map((d) => ({ id: d.id, title: d.title, category: d.category, access: d.access, approval_status: d.approval_status, version: d.version, language: d.language, effective_date: d.effective_date, source_type: d.source.type, drive_file_id: d.source.drive_file_id || "", chunks: d.chunks.length, chars: d.chunks.reduce((a, c) => a + c.text.length, 0), live_version: d.live ? d.live.version : null, has_pending: !!d.live && d.live.checksum !== d.checksum, indexed_at: d.indexed_at || "", verified: d.verified === undefined ? null : d.verified, updated: d.updated, builtin: false }));
  return [...custom, ...builtinList().map((m) => effectiveBuiltin(m, repo))];
}
export function upsertDoc(repo, input) {
  const title = clean(input.title, 160).trim(); const text = clean(input.text, MAX_DOC_CHARS);
  if (!title) throw new Error("Please give the document a title.");
  if (text.trim().length < 40) throw new Error("The document text is too short.");
  const category = CATEGORIES.includes(input.category) ? input.category : "03_LIBRARY_SERVICES";
  const access = ACCESS.includes(input.access) ? input.access : "RESTRICTED";   // never public by default
  const chunks = chunkText(text); if (!chunks.length) throw new Error("No readable text found.");
  const checksum = sha(text); const now = new Date().toISOString();
  const dfid = clean(input.drive_file_id, 120);
  let doc = repo.docs.find((d) => (dfid && d.source.drive_file_id === dfid) || (!dfid && d.title.toLowerCase() === title.toLowerCase()));
  if (doc && doc.checksum === checksum) {   // same text: only the label/audience may have changed
    let meta = false;
    if (input.category && CATEGORIES.includes(input.category) && doc.category !== input.category) { doc.category = category; if (doc.live) doc.live.category = category; meta = true; }
    if (input.access && ACCESS.includes(input.access) && doc.access !== input.access) { setAccess(doc, access); meta = true; }
    if (meta) doc.updated = now;
    return { doc, changed: false, meta };
  }
  if (doc) { doc.version += 1; doc.title = title; doc.category = category; doc.access = access; }
  else { doc = { id: "D" + crypto.randomBytes(4).toString("hex"), title, category, access, version: 1, approval_status: "DRAFT", live: null, created: now, source: {} }; repo.docs.push(doc); }
  Object.assign(doc, { language: clean(input.language, 20) || "en", effective_date: clean(input.effective_date, 10), checksum, chunks, updated: now, verified: undefined });
  doc.source = { type: dfid ? "drive" : "manual", drive_file_id: dfid, modified: clean(input.modified, 40) };
  if (doc.approval_status === "ARCHIVED") doc.approval_status = "DRAFT";
  else if (doc.live) doc.approval_status = "DRAFT";   // the old approved version keeps serving until the new one is approved
  return { doc, changed: true };
}
export function approveDoc(doc) {
  if (doc.access === "RESTRICTED") throw new Error("Choose who may see this document (Public or Staff) before approving it.");
  doc.live = { version: doc.version, title: doc.title, category: doc.category, access: doc.access, checksum: doc.checksum, chunks: doc.chunks };
  doc.approval_status = "APPROVED"; doc.approved_by = "Librarian panel"; doc.approved_at = new Date().toISOString(); doc.indexed_at = doc.approved_at;
}
export function archiveDoc(doc) { doc.approval_status = "ARCHIVED"; doc.live = null; }
export function setAccess(doc, access) { doc.access = access; if (doc.live) doc.live.access = access; }   // takes effect immediately (RESTRICTED removes it from retrieval)
export const firstPhrase = (doc) => tokens(doc.chunks[0].text, true).filter((t) => t.length > 2).slice(0, 4).join(" ");
