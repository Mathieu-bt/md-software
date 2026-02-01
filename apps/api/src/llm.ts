export const GEMINI_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3-pro-preview",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
] as const;

export type GeminiModel = (typeof GEMINI_MODELS)[number];

export function getGeminiModelName() {
  return process.env.GEMINI_MODEL || "gemini-3-flash-preview";
}

export function getGeminiApiVersion() {
  return process.env.GEMINI_API_VERSION || "v1beta";
}

export function getGeminiBaseUrl() {
  return process.env.GEMINI_BASE_URL || undefined;
}

export function isAllowedGeminiModel(model: string): model is GeminiModel {
  return (GEMINI_MODELS as readonly string[]).includes(model);
}
