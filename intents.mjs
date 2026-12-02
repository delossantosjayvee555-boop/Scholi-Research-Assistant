// Scholi server module: server/services/rag/intents.mjs
import KB from "../../../public/knowledge_base.json";
import { STOP, SYN, norm } from "../../utils/text.mjs";
import { activeItems, openStatus } from "../knowledge/settings.mjs";

// ---- librarian answer cards (intents): matched by sample questions, like a reference interview
export const ISTOP = new Set("a an the of to is are was were be do does did i me my you your it its this that po ba ang ng na ay mga sa ko mo at and or".split(" "));
export function itokens(s) {
  return norm(s).split(/[^a-z0-9]+/).filter((w) => w && (w.length > 1 || /\d/.test(w)) && !ISTOP.has(w)).map((w) => { w = SYN[w] || w; return w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w; });
}
export const INTENTS = KB.intents || [];
export const BYID = Object.fromEntries(INTENTS.map((d) => [d.id, d]));
export let IDX = null;
export function intentIndex() {
  if (IDX) return IDX;
  const df = new Map();
  const rows = INTENTS.map((d) => {
    const samples = [...d.q, d.lab].map((x) => new Set(itokens(x))).filter((x) => x.size);
    const all = new Set(); samples.forEach((x) => x.forEach((t) => all.add(t)));
    all.forEach((t) => df.set(t, (df.get(t) || 0) + 1));
    return { d, samples };
  });
  const N = INTENTS.length;
  IDX = { rows, idf: (t) => Math.log(1 + N / (df.get(t) || 0.5)) };
  return IDX;
}
export function matchIntents(text) {
  const { rows, idf } = intentIndex();
  const q = new Set(itokens(text)); if (!q.size) return [];
  const qw = [...q].reduce((s, t) => s + idf(t), 0), out = [];
  for (const { d, samples } of rows) {
    let best = 0, bs = null;
    for (const sm of samples) {
      let inter = 0, sw = 0;
      for (const t of sm) { const w = idf(t); sw += w; if (q.has(t)) inter += w; }
      if (!inter) continue;
      const sc = Math.sqrt((inter / sw) * (inter / qw));
      if (sc > best) { best = sc; bs = sm; }
    }
    if (best > 0) out.push({ d, score: best, sample: bs });
  }
  out.sort((x, y) => y.score - x.score);
  return out.slice(0, 5);
}
// ---- spelling help: fix words that are not known (card words, titles, authors) when one known word is 1-2 edits away
export let VOC = null;
export function vocab() {
  if (VOC) return VOC;
  const f = new Map(); const bump = (t, n = 1) => f.set(t, (f.get(t) || 0) + n);
  for (const d of INTENTS) for (const x of [...d.q, d.lab, d.k || ""]) for (const t of itokens(x)) bump(t, 3);
  const cc = new Map();   // catalog words: counted lightly (37,000+ records) and only when seen twice, so one-off typos in records do not become "known" words
  for (const e of [...(KB.collection || []), ...(KB.teachers_reading_list || [])]) for (const t of itokens((e.t || "") + " " + (e.a || ""))) cc.set(t, (cc.get(t) || 0) + 1);
  for (const [t, n] of cc) if (n >= 2 || f.has(t)) bump(t, Math.min(n, 400) * 0.06);
  for (const w of STOP) bump(w, 1);
  VOC = { f, byLen: new Map() };
  for (const w of f.keys()) { const a = VOC.byLen.get(w.length) || []; a.push(w); VOC.byLen.set(w.length, a); }
  return VOC;
}
export function editDist(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? 0 : 1)));
      cur.push(v); if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
export function fixTypos(text) {
  const { f, byLen } = vocab();
  return String(text).replace(/[A-Za-zÀ-ÿ]{4,}/g, (word) => {
    let w = norm(word); w = SYN[w] || w; const base = w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w;
    if (f.has(w) || f.has(base)) return word;
    const max = base.length >= 8 ? 2 : 1; let best = null, bd = 9, bf = 0;
    for (let L = base.length - max; L <= base.length + max; L++) for (const c of byLen.get(L) || []) {
      if (c[0] !== base[0] && c[1] !== base[1]) continue;
      const d = editDist(base, c, max); if (d > max) continue;
      const fr = f.get(c); if (d < bd || (d === bd && fr > bf)) { best = c; bd = d; bf = fr; }
    }
    return best || word;
  });
}
export const CONFIDENT = 0.5;
export const MAYBE = 0.32;
export const TL_GRADE = { 1: "isang (1) libro", 2: "dalawang (2) libro", 3: "limang (5) libro", 4: "limang (5) libro", 5: "limang (5) libro", 6: "limang (5) libro" };
export function detectAudience(texts) {
  const t = norm(texts.join(" "));
  if (/\b(teacher|faculty|guro|coordinator|my class|my students|my subject|my section|for my class|ma'am)\b/.test(t) && !/\bmy teacher\b/.test(t)) return "teacher";
  if (/\b(parent|my child|my son|my daughter|anak ko|magulang|guardian|my kid)\b/.test(t)) return "parent";
  if (/\b(grade ?[1-6]|kinder|nursery|pupil|my teacher|i'm in|nasa grade)\b/.test(t)) return "learner";
  return null;
}
export function detectGrade(texts) {
  const t = norm(texts.join(" ")); const m = t.match(/grade ?([1-6])\b|\bg([1-6])\b|grade (one|two|three|four|five|six)\b/);
  if (m) return m[1] || m[2] || { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6" }[m[3]];
  if (/\b(kinder|kindergarten|nursery|preschool|pre-k)\b/.test(t)) return "k";
  return null;
}
export function fillCard(txt, cfg, now) {
  const hours = (cfg.hours || []).map((h) => `- ${h.days}: ${h.time}`).join("\n");
  const notices = activeItems(cfg.notices, now.iso).map((n) => n.text), anns = activeItems(cfg.announcements, now.iso).map((n) => n.text);
  const lines = [...notices.map((x) => "Notice: " + x), ...anns.map((x) => "Announcement: " + x)];
  return String(txt)
    .replace(/\{\{hours\}\}/g, hours).replace(/\{\{location\}\}/g, cfg.location || "").replace(/\{\{email\}\}/g, cfg.email || "")
    .replace(/\{\{notices\}\}/g, notices.length ? "\n\nNotice: " + notices.join(" / ") : "")
    .replace(/\{\{announce\}\}/g, lines.length ? lines.join("\n") + "\n\n" : "No announcements or closures right now.\n\n")
    .replace(/\{\{phoneline\}\}/g, cfg.phone ? ` Phone: ${cfg.phone}.` : " The library does not have a phone number listed.")
    .replace(/\{\{status\}\}/g, (() => { const st = openStatus(cfg, now); return st ? `${st.open ? "🟢" : "🔴"} ${st.text}\n\n` : ""; })())
    .replace(/\{\{reservation\}\}/g, cfg.reservation_url ? ` (${cfg.reservation_url})` : ` (ask the librarian at ${cfg.email} for the link if you do not have it)`);
}
export function chipsFor(it, aud, n = 4) {
  const out = [];
  for (const id of it.fu || []) {
    const t = BYID[id]; if (!t || id === it.id) continue;
    if (aud ? !t.aud.includes(aud) : (it.aud.includes("learner") && !t.aud.includes("learner"))) continue;
    out.push({ label: t.lab, q: t.q[0] });
    if (out.length >= n) break;
  }
  return out;
}
export function composeCard(it, ctx) {
  const { aud, cfg, now, texts } = ctx;
  if (aud === "learner" && !it.aud.includes("learner"))
    return { reply: `That is a good question for a teacher, a parent or the librarian. You can ask the librarian at ${cfg.email}. Would you like help finding a book instead?`, chips: [{ label: "Find a book", q: BYID.D13.q[0] }, { label: "Borrowing rules", q: BYID.C1.q[0] }], noanswer: false };
  const kid = !!it.kid && (aud === "learner" || (!aud && it.aud.includes("learner")));
  const tl = !!it.tl && ctx.fil;
  let text = fillCard(tl ? it.tl : kid ? it.kid : it.a, cfg, now);
  if (it.id === "C1" && tl) text = "Ilan ang pwede mong hiramin (sa isang pagkakataon): 📚\n- Grades 3 hanggang 6: limang (5) libro\n- Grade 2: dalawang (2) libro\n- Grade 1: isang (1) libro\nAnong grade ka na? Sasabihin ko ang eksaktong bilang!";
  if (it.id === "C1") {   // reference interview: use the grade if we already know it
    const g = detectGrade(texts);
    const per = { 1: "one (1) book", 2: "two (2) books", 3: "five (5) books", 4: "five (5) books", 5: "five (5) books", 6: "five (5) books" };
    if (g && g !== "k" && tl) text = `Para sa Grade ${g}, pwede kang humiram ng ${TL_GRADE[g]} sa isang pagkakataon. 📚\nGrades 3 hanggang 6: limang (5) libro\nGrade 2: dalawang (2) libro\nGrade 1: isang (1) libro`;
    else if (g && g !== "k") text = (kid ? `As a Grade ${g} pupil, you can borrow ${per[g]} at a time. 📚\n` : `For Grade ${g}, the limit is ${per[g]} at a time.\n`) + text.split("\n").filter((l) => !/^(What grade are you in|Here is how many)/.test(l)).join("\n");
    else if (g === "k") text = fillCard(kid ? BYID.C12.kid : BYID.C12.a, cfg, now);
  }
  if (it.steps && it.steps.length) text += "\n" + it.steps.map((x, i) => `${i + 1}. ${fillCard(x, cfg, now)}`).join("\n");
  if (!kid && !tl && it.src) text += `\n\nSource: ${it.src}`;
  return { reply: text, chips: chipsFor(it, aud), noanswer: !!it.gap, sources: !it.gap && it.src && !(kid || tl) ? [it.src] : [] };
}

