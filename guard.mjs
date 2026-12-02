// Scholi server module: server/services/safety/guard.mjs
import { norm } from "../../utils/text.mjs";

// ---------------------------------------------------------------- request safety helpers
export async function readJSON(req, max = 20000) {
  try {
    const len = parseInt(req.headers.get("content-length") || "0", 10);
    if (len > max) return { err: 413 };
    const raw = await req.text();
    if (raw.length > max) return { err: 413 };
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return { err: 400 };
    return { v };
  } catch { return { err: 400 }; }
}
export const BAD_RE = /\b(fuck\w*|shit\w*|bitch\w*|asshole|bastard|dick|pussy|slut|whore|porn\w*|sex|sexy|nude|naked|putang\w*|puta|tangina\w*|gago|gaga|ulol|tarantado|punyeta|pakyu|pakshet|bwisit|lintik|hayop ka|bobo|tanga|inutil|kantot\w*|jakol|titi|puke|pekpek)\b/;
export const HELP_RE = /(kill myself|want to die|wanna die|suicid|hurt myself|harm myself|end my life|cut myself|gusto kong mamatay|papatayin ko (na )?ang sarili|saktan ang sarili|magpakamatay|bullied|bini?bully|binubully|nambu?bully|bully me|hits me|hit me|beats me|sinasaktan (ako|niya ako)|binubugbog|inaabuso|abused me|touched me|hinipuan|i am scared at home|natatakot ako sa bahay|nobody likes me)/;
export const isBad = (t) => BAD_RE.test(norm(t));
export const needsHelp = (t) => HELP_RE.test(norm(t));
export const KIND_OFF = "Let's keep our chat kind and respectful. 😊 I'm a library helper, so I can help with books, borrowing, library hours and reservations. What would you like to know?";
export const KIND_OFF_TL = "Panatilihin po nating magalang ang usapan. 😊 Library helper po ako, kaya makakatulong ako sa mga libro, paghiram, oras ng library at reservation. Ano po ang gusto ninyong malaman?";
export const CARE = "I'm sorry you feel this way. 💛 I'm only a library chatbot, so I can't help with this the way a person can. Please tell your teacher, the school guidance counselor, or a grown-up you trust **right now**. You deserve to be safe and heard.";
export const CARE_TL = "Pasensya na at ganyan ang nararamdaman mo. 💛 Library chatbot lang po ako, kaya hindi kita matutulungan dito gaya ng isang tao. Pakisabi agad sa iyong teacher, sa guidance counselor ng school, o sa nakatatandang pinagkakatiwalaan mo. Karapat-dapat kang maging ligtas at pakinggan.";
