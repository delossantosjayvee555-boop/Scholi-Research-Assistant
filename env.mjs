// Scholi server module: server/config/env.mjs


export const ENV = (k, d) => (typeof process !== "undefined" && process.env[k]) || d;
export const MODEL = () => ENV("SCHOLI_MODEL", "claude-sonnet-5-5");
export const MAX_CHARS = () => parseInt(ENV("MAX_MESSAGE_CHARS", "500"), 10);
export const PER_MIN = () => parseInt(ENV("RATE_PER_MIN", "20"), 10);
export const PER_HOUR = () => parseInt(ENV("RATE_PER_HOUR", "300"), 10);
export const DAILY = () => parseInt(ENV("DAILY_LIMIT", "2000"), 10);
export const MAX_TURNS = 8;
export const OPENAI_READY = () => !!(ENV("OPENAI_API_KEY", "") && ENV("OPENAI_MODEL", ""));   // the model name is never hard-coded
export const CLAUDE_READY = () => !!ENV("ANTHROPIC_API_KEY", "");
// AI_PROVIDER = free | openai | anthropic (default: whichever key is present; openai first, as in the blueprint)
export const PROVIDER = () => {
  const forced = ENV("AI_PROVIDER", "").toLowerCase();
  if (ENV("SCHOLI_MODE", "").toLowerCase() === "free" || forced === "free") return "free";
  if (forced === "openai") return OPENAI_READY() ? "openai" : "free";
  if (forced === "anthropic") return CLAUDE_READY() ? "anthropic" : "free";
  return OPENAI_READY() ? "openai" : CLAUDE_READY() ? "anthropic" : "free";
};
export const FREE_MODE = () => PROVIDER() === "free";
