// Scholi server module: server/utils/text.mjs


// ---------------------------------------------------------------- text helpers
export const STOP = new Set(("a an the and or of to in on at for is are was were be been do does did can could would should will you your i me my we our us it its this that these those with from by as if so not no yes " +
  "what which who whom how when where why please pls po ba ang ng sa na at ay mga ako ko mo ka ikaw siya kami tayo namin natin nila ito iyan iyon yung yong may mayroon meron ba lang din rin naman nga pa po opo hindi oo " +
  "have has had get got any some there here about tell show give want need like looking find book books libro").split(" "));
export const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export function tokens(s, keepStop = false) {
  return norm(s).split(/[^a-z0-9]+/).filter((w) => w && w.length > 1 && (keepStop || !STOP.has(w))).map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}
export const SYN = { hiram: "borrow", hiramin: "borrow", multa: "fine", bayad: "fine", oras: "hours", bukas: "open", sarado: "closed", donasyon: "donation", regalo: "donation", dinosaurs: "dinosaur", libreri: "library", aklatan: "library", mungkahi: "suggest" };
export function qTokens(s) { return [...new Set(tokens(s).map((t) => SYN[t] || t))]; }
export function scrub(t) {
  return String(t || "").replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]").replace(/\+?\d[\d\s().-]{6,}\d/g, "[number]").replace(/\s+/g, " ").trim().slice(0, 300);
}
export function trimText(t, max = 650) {
  t = String(t).replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max); const i = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "));
  return (i > 200 ? cut.slice(0, i + 1) : cut.replace(/\s+\S*$/, "")) + " ...";
}
