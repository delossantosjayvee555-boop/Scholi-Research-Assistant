// Scholi server module: server/services/ai/providers.mjs
import { ENV, MODEL, PROVIDER } from "../../config/env.mjs";

// ---------------------------------------------------------------- Claude call
export async function askClaude(system, messages) {
  const key = ENV("ANTHROPIC_API_KEY", "");
  if (!key) throw new Error("no_key");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: MODEL(), max_tokens: 700, temperature: 0.3, system, messages }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error("api_" + res.status);
  const data = await res.json();
  return (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
}
// OpenAI Responses API. Scholi sends only the passages it retrieved itself (so audience separation is enforced here, on the server),
// and asks OpenAI not to store the conversation.
export async function askOpenAI(system, messages) {
  const key = ENV("OPENAI_API_KEY", ""), model = ENV("OPENAI_MODEL", "");
  if (!key || !model) throw new Error("no_key");
  const res = await fetch("https://api.openai.com/v1/responses", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({ model, instructions: system, input: messages.map((m) => ({ role: m.role, content: m.content })), max_output_tokens: 700, store: false }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error("api_" + res.status);
  const data = await res.json();
  const parts = [];
  for (const o of data.output || []) if (o.type === "message") for (const c of o.content || []) if (c.type === "output_text" && c.text) parts.push(c.text);
  const text = (data.output_text || parts.join("")).trim();
  if (!text) throw new Error("empty");
  return text;
}
export const askModel = (system, messages) => (PROVIDER() === "openai" ? askOpenAI(system, messages) : askClaude(system, messages));
export function parseMarkers(text) {
  let noanswer = /\[\[NOANSWER\]\]/.test(text), suggest = null;
  const m = text.match(/\[\[SUGGEST\|([^|\]]{1,200})\|([^|\]]{0,120})\|(learner|teacher|parent)\]\]/i);
  if (m) suggest = { title: m[1].trim(), author: /^unknown$/i.test(m[2].trim()) ? "" : m[2].trim(), who: m[3].toLowerCase() };
  const reply = text.replace(/\[\[NOANSWER\]\]/g, "").replace(/\[\[SUGGEST[^\]]*\]\]/gi, "").trim();
  return { reply, noanswer, suggest };
}

