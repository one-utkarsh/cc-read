import { GoogleGenerativeAI, type GenerativeModel } from "@google/generative-ai";

let cached: GoogleGenerativeAI | null = null;

// When we hit a 429, skip Gemini calls until this timestamp.
// Avoids spamming the API + console for the rest of the discovery run.
let cooldownUntil = 0;

export function isGeminiConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

export function isGeminiCoolingDown(): boolean {
  return Date.now() < cooldownUntil;
}

/** Set a back-off window after a 429. Default 5 min. */
export function tripGeminiCooldown(ms = 5 * 60 * 1000) {
  cooldownUntil = Math.max(cooldownUntil, Date.now() + ms);
}

/** Detect a 429 / quota error from the Gemini SDK without depending on its types. */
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

// Models that 429 instantly on AI-Studio free-tier keys today.
// gemini-2.5-flash works fine on free tier as of 2026-05.
// gemma-3/gemma-4 are flaky (500 errors) — use Gemini for structured extraction.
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

  // Override broken/zero-quota models with the safe default. This protects
  // against stale .env.local values that point at gemini-2.x (which currently
  // have limit=0 for free-tier keys).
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

  // Gemma models don't support responseMimeType: "application/json" and
  // tend to return planning notes instead of clean JSON. Tested 2026-05.
  const isGemma = /^gemma/i.test(name);

  return g.getGenerativeModel({
    model: name,
    generationConfig: isGemma
      ? { temperature: 0.1 }
      : { responseMimeType: "application/json", temperature: 0.1 },
  });
}
