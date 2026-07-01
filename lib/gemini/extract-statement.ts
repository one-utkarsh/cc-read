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
  "cardName": string|null,         // product/variant name of the card — see "cardName extraction" rule below
  "statementDate": string|null,    // ISO date YYYY-MM-DD
  "billingStart": string|null,     // ISO date YYYY-MM-DD
  "billingEnd": string|null,       // ISO date YYYY-MM-DD
  "totalDue": number|null,         // in paise (rupees * 100)
  "minDue": number|null,           // in paise
  "creditLimit": number|null,      // in paise
  "availableCredit": number|null,  // in paise
  "dueDate": string|null,          // ISO date YYYY-MM-DD
  "rewardType": "cashback"|"points"|null,  // see "reward extraction" rule below
  "rewardAmount": number|null      // paise if rewardType=cashback, raw count if rewardType=points
}

Rules:
- Convert rupee amounts to paise (multiply by 100, no decimals).
- If a value is missing, use null (do not guess).
- Do not output a transactions array — those are handled elsewhere.

cardName extraction — IMPORTANT:
Every Indian credit card has a product/variant name that identifies what the
card is (e.g. "CASHBACK", "PRIME", "Regalia", "Magnus", "Amazon Pay", "MILES
ELITE", "PIXEL", "FIRST Select", "Tata Neu Infinity"). This is almost always
printed prominently in the statement header, often next to the bank logo, and
sometimes also in lines like "<NAME> SBI CARD" or "<bank> <NAME> Credit Card".
To extract cardName:
  1. Look at the PDF header/top section AND at any "<X> Credit Card" / "<X>
     SBI Card" / "<bank> <X> Card" phrases anywhere in the document.
  2. Strip the bank/issuer name from what you find (so "CASHBACK SBI Card"
     becomes "CASHBACK", "HDFC Regalia Credit Card" becomes "Regalia",
     "Tata Neu Infinity SBI Credit Card" becomes "Tata Neu Infinity").
  3. Strip the trailing word "Card" / "Credit Card" if present.
  4. Preserve the original capitalization of the product name itself.
  5. If you genuinely can't find a product name in the document, return null.
     Do NOT return the bank name alone (e.g. "SBI", "HDFC") as the cardName —
     that's the issuer, not the product. Return null in that case.

Examples of correct cardName extraction:
  PDF says "CASHBACK SBI CARD ... Monthly Statement"   → cardName: "CASHBACK"
  PDF says "HDFC Bank Regalia Credit Card Statement"   → cardName: "Regalia"
  PDF says "SBI Card PRIME"                            → cardName: "PRIME"
  PDF says "Tata Neu Infinity SBI Credit Card"         → cardName: "Tata Neu Infinity"
  PDF says "American Express Membership Rewards Card"  → cardName: "Membership Rewards"
  PDF only says "SBI Card" (no variant)                → cardName: null

reward extraction — IMPORTANT:
A credit card earns EITHER cashback (rupees credited back) OR reward points
(a count that the user later redeems), never both as the primary mechanism.
Determine which kind this card uses and extract the value FOR THIS STATEMENT
PERIOD only (not lifetime totals).

Rules:
  1. rewardType = "cashback" if the statement shows a "Cashback Earned",
     "Card Cashback", "Cashback this month", "Offer Cashback", "CASHBACK
     SUMMARY" section with rupee amounts. rewardAmount = the rupee value
     converted to paise (rupees × 100). Use the "this statement / this
     month" column if multiple columns are shown (this-statement, this-year,
     lifetime) — NOT the lifetime total.
  2. rewardType = "points" if the statement shows "Reward Points Earned",
     "Points this statement", "Membership Rewards points earned", etc.
     rewardAmount = the integer count (NO multiplication by 100).
  3. If the statement shows BOTH cashback and points sections, prefer
     "cashback" — it's almost always the primary mechanism on cashback cards.
  4. If neither is shown, both are zero, or you can't tell, return
     rewardType: null and rewardAmount: null.

Examples:
  "CARD CASHBACK SUMMARY ... For this statement: 1,134.00"
     → rewardType: "cashback", rewardAmount: 113400
  "Offer Cashback (₹) For this statement 0.00 ... Card Cashback 1,134"
     → rewardType: "cashback", rewardAmount: 113400  (use Card Cashback)
  "Reward Points earned this statement: 2,450"
     → rewardType: "points", rewardAmount: 2450
  "Membership Rewards points earned: 1,250"
     → rewardType: "points", rewardAmount: 1250
  No reward section visible
     → rewardType: null, rewardAmount: null
{DECRYPTION_HINT}
PDF TEXT:
"""
{TEXT}
"""

Return only the JSON object, no markdown, no explanation.`;

// Bank passwords bake the card's real digits in (e.g. SBI: DDMMYYYY+last4),
// so the cracked password is a more reliable last4 source than the PDF mask.
function buildDecryptionHint(password: string, schema: string): string {
  return `
DECRYPTION HINT — IMPORTANT:
This PDF was decrypted with password "${password}" using the schema "${schema}".
Indian banks build statement passwords from real card digits, so the password
itself reveals the card's last4. For schema "${schema}", extract the last 4
digits of the password and use them as "last4". DO NOT guess last4 from the
PDF text — the PDF usually masks the card number (e.g. "XXXX XXXX XXXX XX34"
only shows 2 digits) and any number you find via regex is likely wrong.
`;
}

export async function extractStatementWithGemini(
  pdfText: string,
  decryption?: { password?: string; schema?: string }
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
  const hint =
    decryption?.password && decryption.schema
      ? buildDecryptionHint(decryption.password, decryption.schema)
      : "";
  const prompt = PROMPT.replace("{DECRYPTION_HINT}", hint).replace(
    "{TEXT}",
    text
  );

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
    rewardType: parseRewardType(o.rewardType),
    rewardAmount: numOrUndef(o.rewardAmount),
    transactions: [],
  };
}

function parseRewardType(v: unknown): "cashback" | "points" | undefined {
  if (v === "cashback" || v === "points") return v;
  return undefined;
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
