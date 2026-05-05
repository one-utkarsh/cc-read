import {
  getModel,
  isGeminiCoolingDown,
  tripGeminiCooldown,
  isQuotaError,
} from "./client";
import type { ParsedStatement } from "@/lib/types";

const PROMPT = `You are an expert at parsing Indian credit card statement PDFs.
Extract ONLY the card metadata — do NOT list any transactions.
Return a JSON object with this exact shape:
{
  "cardIssuer": string,            // e.g. "HDFC Bank", "ICICI Bank", "Axis Bank", "SBI Card", "Kotak Mahindra Bank", "American Express", "IDFC First Bank", "AU Small Finance Bank"
  "last4": string,                 // 4-digit last 4 of card number, e.g. "1234"
  "cardNetwork": "VISA"|"MASTERCARD"|"RUPAY"|"AMEX"|"DINERS"|"UNKNOWN",
  "cardName": string|null,         // product name if visible — e.g. "Regalia", "Amazon Pay", "Magnus", "FIRST Select"
  "statementDate": string|null,    // ISO date YYYY-MM-DD
  "billingStart": string|null,     // ISO date YYYY-MM-DD
  "billingEnd": string|null,       // ISO date YYYY-MM-DD
  "totalDue": number|null,         // in paise (rupees * 100)
  "minDue": number|null,           // in paise
  "creditLimit": number|null,      // in paise
  "availableCredit": number|null,  // in paise
  "dueDate": string|null           // ISO date YYYY-MM-DD
}

Rules:
- Convert rupee amounts to paise (multiply by 100, no decimals).
- If a value is missing, use null (do not guess).
- Do not output a transactions array — those are handled elsewhere.

PDF TEXT:
"""
{TEXT}
"""

Return only the JSON object, no markdown, no explanation.`;

export async function extractStatementWithGemini(
  pdfText: string
): Promise<ParsedStatement | null> {
  const model = getModel();
  if (!model) {
    console.warn("[gemini.extract] skipped — GEMINI_API_KEY not set");
    return null;
  }
  if (isGeminiCoolingDown()) {
    console.warn("[gemini.extract] skipped — quota cooldown active");
    return null;
  }
  const text = pdfText.length > 80_000 ? pdfText.slice(0, 80_000) : pdfText;
  const prompt = PROMPT.replace("{TEXT}", text);

  try {
    const res = await model.generateContent(prompt);
    const raw = res.response.text();
    const parsed = safeParseJson(raw);
    if (!parsed) return null;
    return normalize(parsed);
  } catch (e) {
    if (isQuotaError(e)) {
      tripGeminiCooldown();
      console.warn("[gemini.extract] hit 429 — entering 5-min cooldown");
    } else {
      console.error("[gemini.extract] failed", e instanceof Error ? e.message : e);
    }
    return null;
  }
}

function safeParseJson(s: string): Record<string, unknown> | null {
  try {
    return JSON.parse(s);
  } catch {
    const m = /\{[\s\S]*\}/.exec(s);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
}

function normalize(o: Record<string, unknown>): ParsedStatement | null {
  const last4 = String(o.last4 || "").replace(/\D/g, "").slice(-4);
  const cardIssuer = String(o.cardIssuer || "").trim();
  if (!cardIssuer || !last4 || last4.length !== 4) return null;

  return {
    cardIssuer,
    last4,
    cardNetwork:
      (String(o.cardNetwork || "UNKNOWN").toUpperCase() as ParsedStatement["cardNetwork"]) ||
      "UNKNOWN",
    cardName: (o.cardName as string | null) || undefined,
    statementDate: parseDate(o.statementDate),
    billingStart: parseDate(o.billingStart),
    billingEnd: parseDate(o.billingEnd),
    totalDue: numOrUndef(o.totalDue),
    minDue: numOrUndef(o.minDue),
    creditLimit: numOrUndef(o.creditLimit),
    availableCredit: numOrUndef(o.availableCredit),
    dueDate: parseDate(o.dueDate),
    transactions: [], // not extracted at discovery; pulled from alert emails.
  };
}

function parseDate(v: unknown): Date | undefined {
  if (!v || typeof v !== "string") return undefined;
  const d = new Date(v);
  return isNaN(d.getTime()) ? undefined : d;
}
function numOrUndef(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : undefined;
}
