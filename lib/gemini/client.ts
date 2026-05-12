import { GoogleGenerativeAI, type GenerativeModel } from "@google/generative-ai";

let cached: GoogleGenerativeAI | null = null;

// Skip Gemini calls until this timestamp after a 429.
let cooldownUntil = 0;

export function isGeminiConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

export function isGeminiCoolingDown(): boolean {
  return Date.now() < cooldownUntil;
}

export function tripGeminiCooldown(ms = 5 * 60 * 1000) {
  cooldownUntil = Math.max(cooldownUntil, Date.now() + ms);
}

export function isQuotaError(e: unknown): boolean {
  if (!e) return false;
  const msg = e instanceof Error ? e.message : String(e);
  if (typeof (e as { status?: number }).status === "number" && (e as { status: number }).status === 429) {
    return true;
  }
  return /429|too many requests|quota|rate ?limit/i.test(msg);
}

export function getGemini(): GoogleGenerativeAI | null {
  if (cached) return cached;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  cached = new GoogleGenerativeAI(apiKey);
  return cached;
}

// Models that 429 instantly or return malformed JSON on AI-Studio free-tier
// keys as of 2026-05. We silently swap to SAFE_DEFAULT_MODEL.
const BLOCKED_MODELS = new Set([
  "gemini-2.0-flash",
  "gemini-2.0-flash-001",
  "gemini-2.0-flash-lite",
  "gemini-2.0-flash-lite-001",
  "gemini-2.5-pro",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemma-3-27b-it",
  "gemma-4-26b-a4b-it",
  "gemma-4-31b-it",
]);

const SAFE_DEFAULT_MODEL = "gemini-2.5-flash";

let warnedSwap = false;

export function getModel(modelName?: string): GenerativeModel | null {
  const g = getGemini();
  if (!g) return null;

  const requested = (
    modelName ||
    process.env.GEMINI_MODEL ||
    SAFE_DEFAULT_MODEL
  ).trim();

  let name = requested;
  if (BLOCKED_MODELS.has(requested)) {
    if (!warnedSwap) {
      console.warn(
        `[gemini] requested model "${requested}" has free_tier_limit=0 on AI Studio keys — using "${SAFE_DEFAULT_MODEL}" instead`
      );
      warnedSwap = true;
    }
    name = SAFE_DEFAULT_MODEL;
  } else if (!warnedSwap) {
    console.log(`[gemini] using model "${name}"`);
    warnedSwap = true;
  }

  // Gemma models don't support responseMimeType: "application/json".
  const isGemma = /^gemma/i.test(name);

  return g.getGenerativeModel({
    model: name,
    generationConfig: isGemma
      ? { temperature: 0.1 }
      : { responseMimeType: "application/json", temperature: 0.1 },
  });
}
