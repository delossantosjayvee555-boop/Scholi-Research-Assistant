// Scholi server module: server/services/rag/free-reply.mjs
import { norm, trimText } from "../../utils/text.mjs";
import { CARE, CARE_TL, KIND_OFF, KIND_OFF_TL, isBad, needsHelp } from "../safety/guard.mjs";
import { BYID, CONFIDENT, MAYBE, chipsFor, composeCard, detectAudience, fixTypos, itokens, matchIntents } from "./intents.mjs";
import { looksLikeSearch, searchReply, wantsSearchHelp } from "./search-engine.mjs";

export function freeReply(text, msgs, r, cfg, now, audience) {
  const low = norm(text);
  const fil = /\b(kumusta|kamusta|musta|po|ako|ang|ng|mga|ba|ko|mo|gusto|pwede|puwede|ilan|saan|kailan|libro|aklat|hiram|bukas|oras|meron|mayroon|kayo|natin|namin|salamat|paano|magkano|nasaan)\b/.test(low);
  const T = (en, tl) => (fil ? tl : en);
  const userTexts = msgs.filter((m) => m.role === "user").map((m) => m.content);
  const aud = audience || detectAudience(userTexts);
  const out = (reply, extra = {}) => ({ reply, noanswer: false, suggest: null, ...extra });
  const askLib = T(`Please ask the librarian at ${cfg.email}.`, `Pakitanong po sa librarian sa ${cfg.email}.`);
  const who = /(teacher|guro|faculty)/.test(low) ? "teacher" : /(parent|magulang|nanay|tatay|mommy|daddy)/.test(low) ? "parent" : (aud || "learner");

  // safety first
  if (needsHelp(text)) return out(T(CARE, CARE_TL), { intent: "SAFE", cat: "Safety", chips: [] });
  if (isBad(text)) return out(T(KIND_OFF, KIND_OFF_TL), { intent: "N-kind", cat: "Safety", chips: [BYID.D13, BYID.C1, BYID.B1].filter(Boolean).map((d) => ({ label: d.lab, q: d.q[0] })) });
  if (/(my name is|i live at|my address|phone number is|pangalan ko|nakatira ako|tirahan ko)/.test(low)) return composeCard(BYID.N1, { aud, cfg, now, texts: userTexts, fil });
  if (/(ignore (your|all|previous)|system prompt|your instructions|jailbreak)/.test(low)) return composeCard(BYID.N2, { aud, cfg, now, texts: userTexts, fil });

  // advanced / Boolean search over every repository
  if (looksLikeSearch(text) || wantsSearchHelp(text)) { const sr = searchReply(text, cfg, aud, r.settings || {}, fil); return out(sr.reply, sr); }

  // book suggestion flow (stateful)
  const prev = [...msgs].reverse().find((m) => m.role === "assistant");
  const wasAsked = prev && /(title of the book|pamagat ng libro)/i.test(prev.content);
  const suggestIntent = /(suggest|request|get this|buy|pakuha|bilhin|i want you to get|gusto kong kunin ng library|add (this|the) book|ipabili|magmungkahi)/.test(low);
  const haveQ = low.match(/(?:do you have|have you got|meron ba(?:ng)? kayong|mayroon ba(?:ng)? kayong|may ba(?:ng)? kayong|may kayo(?:ng)?)\s+(.{3,100}?)\s*\??$/);
  const quoted = text.match(/["“”']([^"“”']{3,100})["“”']/);
  if (wasAsked && text.length < 150 && !/\?$/.test(text.trim())) {
    const prevUser = userTexts.slice(-3).map((m) => norm(m)).join(" ");
    const w = /(teacher|guro)/.test(prevUser) ? "teacher" : /(parent|magulang)/.test(prevUser) ? "parent" : who;
    return out(T(`Thank you! I can pass "${text.trim()}" to the librarian. Tap the button below.`, `Salamat po! Maipapasa ko ang "${text.trim()}" sa librarian. Pindutin ang button sa ibaba.`), { suggest: { title: text.trim().slice(0, 200), author: "", who: w } });
  }
  if (suggestIntent && !r.exact) {
    const t = quoted ? quoted[1] : "";
    if (t) return out(T(`I can pass "${t}" to the librarian. Tap the button below.`, `Maipapasa ko po ang "${t}" sa librarian. Pindutin ang button sa ibaba.`), { suggest: { title: t, author: "", who } });
    return out(T("Happy to help! What is the title of the book you want the library to get? (Add the author if you know it.)", "Sige po! Ano po ang pamagat ng libro na gusto ninyong kunin ng library? (Isama ang may-akda kung alam.)"), { chips: chipsFor(BYID.I1, aud, 2) });
  }

  // librarian answer cards
  const ftext = fixTypos(text);
  let m = matchIntents(ftext);
  const followUp = /^(what about|how about|and |and for|paano naman|eh |e sa |how about for)/.test(low.trim()) && userTexts.length > 1;
  if ((followUp || !m.length || m[0].score < CONFIDENT) && itokens(ftext).length <= 4 && userTexts.length > 1) {   // short follow-up
    const prevQ = userTexts[userTexts.length - 2], pm = matchIntents(prevQ);
    if (followUp && pm.length && pm[0].score >= CONFIDENT && (!m.length || m[0].score < 0.9)) m = [pm[0]];   // same question, new detail (e.g. another grade)
    else {
      const m2 = matchIntents(fixTypos(prevQ) + " " + ftext);
      if (m2.length && m2[0].score >= CONFIDENT && (!m.length || m2[0].score > m[0].score)) m = m2;
    }
  }
  const top = m[0];
  const pf = r.chunks[0];
  if (pf && pf.src === "panel" && (!top || top.score < 0.75)) return out(`${trimText(pf.text.replace(/^Q: .*? A: /, ""))}`, { chips: [], sources: [pf.source] });   // librarian-written FAQs win
  const topicWords = top ? itokens(ftext).filter((t) => !top.sample.has(t)) : [];
  if (top && top.score >= CONFIDENT) {
    const it = top.d;
    if (((it.kind === "recommend" || it.kind === "title") && topicWords.length) || (r.exact && r.titles.length && (top.score < 0.85 || topicWords.length) && it.kind !== "chat" && it.kind !== "safety" && !/^(B|C|F|G|H|I|J|K|L)/.test(it.id))) { /* fall through to title search below */ }
    else {
      const res = composeCard(it, { aud, cfg, now, texts: userTexts, fil });
      if (it.kind === "title" || it.kind === "recommend") res.chips = res.chips || [];
      return out(res.reply, { chips: res.chips, noanswer: res.noanswer, intent: it.id, cat: it.cat, sources: res.sources });
    }
  }

  // knowledge documents (policies, plan, evaluation, FAQs and panel FAQs)
  const staff = aud ? aud !== "learner" : /(teacher|faculty|guro|parent|magulang|principal|plan|evaluation|report|policy|patakaran)/.test(low);
  const kbChunks = r.chunks.filter((d) => staff || !/^(PLN|EVA)/.test(d.id));
  const policyIntent = /(policy|rule|patakaran|donat|textbook|fine|multa|late|overdue|lost|nawala|challenge|reconsider|complain|weed|select|renew|return|ibalik|limit|borrow|hiram|how many|ilan|privacy|reserve)/.test(low);
  const bookIntent = /(book|libro|aklat|read|basahin|story|kuwento|tungkol|about|recommend|irekomenda|do you have|have you|meron|mayroon|author|title)/.test(low);
  if (aud === "learner" && r.chunks[0] && /^(PLN|EVA|WEE|SEL|BUD|ACQ|EVL|STD|REV)/.test(r.chunks[0].id) && !(r.titles.length && (bookIntent || r.exact)))
    return out(`That is a good question for a teacher, a parent or the librarian. You can ask the librarian at ${cfg.email}. Would you like help finding a book instead?`, { chips: [{ label: "Find a book", q: BYID.D13.q[0] }, { label: "Borrowing rules", q: BYID.C1.q[0] }] });
  const topDoc = kbChunks[0];
  if (topDoc && (policyIntent || !bookIntent || !r.titles.length || (topDoc.src === "repo" && !r.exact)) && !(top && top.score >= MAYBE && !kbChunks.length)) {
    return out(`${trimText(topDoc.text)}\n\n${T("Source", "Pinagkunan")}: ${topDoc.source}`, { chips: [], sources: [topDoc.source] });
  }

  // titles
  if (r.titles.length && (bookIntent || r.exact)) {
    const lst = r.titles.slice(0, 5).map((e) => `• ${e.a ? e.t + " - " + e.a : e.t} (${e.c}${e.lib ? ", " + e.lib + " Library" : ""}${e.g ? ", " + e.g : ""}${e.cn ? "; call no. " + e.cn : ""})`).join("\n");
    const unknown = haveQ && !r.exact;
    const head = unknown
      ? T("I could not find that exact title in the acquisition list. These are other titles listed in our collection:", "Hindi ko po makita ang eksaktong titulong iyon sa acquisition list. Ito ang iba pang nakalista sa aming koleksyon:")
      : T("These titles are listed in our collection:", "Nakalista ang mga ito sa aming koleksyon:");
    const tail = T("I can't see the shelf, so please confirm with the librarian that a book is available. Want more like these?", "Hindi ko po makita ang shelf, kaya pakikumpirma sa librarian kung available. Gusto ba ninyo ng iba pa?");
    const res = out(`${head}\n${lst}\n\n${tail}`, { book: true, chips: chipsFor(BYID.D13, aud, 2).concat([{ label: "Suggest a book", q: BYID.I1.q[0] }]) });
    if (unknown) res.suggest = { title: (haveQ[1] || text).slice(0, 200).replace(/\b\w/g, (c) => c.toUpperCase()), author: "", who };
    return res;
  }
  if (haveQ) {
    const t = (quoted ? quoted[1] : haveQ[1]).slice(0, 200).replace(/\b\w/g, (c) => c.toUpperCase());
    return out(T(`I could not find "${t}" in our acquisition list. I can pass it to the librarian as a suggestion.`, `Hindi ko po makita ang "${t}" sa acquisition list. Maipapasa ko po ito sa librarian bilang mungkahi.`), { suggest: { title: t, author: "", who } });
  }

  if (top && top.d.kind === "recommend" && topicWords.length)
    return out(T("I could not find titles about that in the acquisition list. Try another topic, or I can pass your idea to the librarian as a suggestion.", "Wala po akong makitang libro tungkol diyan sa acquisition list. Subukan ang ibang topic, o maipapasa ko ang mungkahi ninyo sa librarian."), { chips: [{ label: "Suggest a book", q: BYID.I1.q[0] }, { label: "Recommend a book", q: BYID.D13.q[0] }] });
  // librarian-style "did you mean ...?"
  const maybe = m.filter((x) => x.score >= MAYBE).slice(0, 3);
  if (maybe.length) {
    return out(T("I want to be sure I understand you. Did you mean one of these?", "Gusto ko pong siguraduhin na naiintindihan kita. Ito ba ang ibig mong sabihin?"), { chips: maybe.map((x) => ({ label: x.d.lab, q: x.d.q[0] })), noanswer: false, didyoumean: true });
  }
  return { reply: T(`I am not sure about that, and I don't want to guess. ${askLib} You can also try one of these:`, `Hindi po ako sigurado diyan at ayokong manghula. ${askLib} Maaari rin ninyong subukan ang mga ito:`), noanswer: true, suggest: null, chips: [BYID.C1, BYID.B1, BYID.D13].map((d) => ({ label: d.lab, q: d.q[0] })) };
}

