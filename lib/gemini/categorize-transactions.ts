import {
  getModel,
  isGeminiCoolingDown,
  tripGeminiCooldown,
  isQuotaError,
} from "./client";
import { CC_CATEGORIES } from "@/lib/categories";

// One transaction handed to the model for categorization.
export interface CategorizeInput {
  id: string;
  description: string;
  amount: number; // rupees (negative = credit/payment/refund)
  existingMerchant?: string;
  type: string; // PURCHASE | PAYMENT | REFUND | ...
}

// A user-taught rule injected as highest-priority guidance.
export interface CategorizeRule {
  merchant: string;
  category: string;
}

export interface CategorizeResult {
  id: string;
  category: string; // guaranteed ∈ CC_CATEGORIES
  merchant?: string;
  reason?: string;
}

const CATEGORY_SET = new Set(CC_CATEGORIES);

// Mirrors pfm's createCategorizationPrompts (src/external/bedrock/client.go),
// adapted to this POC: a single closed category set (CC_CATEGORIES) and one
// Gemini call. User rules are injected first, as highest priority.
function buildPrompt(txns: CategorizeInput[], rules: CategorizeRule[]): string {
  let p = `You are an expert at categorizing Indian credit card transactions.
Assign each transaction EXACTLY ONE category from this list — never invent a category:
${CC_CATEGORIES.map((c) => `- ${c}`).join("\n")}

`;

  if (rules.length > 0) {
    p += `HIGHEST PRIORITY — User's saved category rules.
Match by MERCHANT/PAYEE NAME (ignore reference numbers, timestamps, prefixes like
"PYU*" or "UPI-"). These rules OVERRIDE your own analysis:
${rules
  .map((r) => `- Merchant "${r.merchant}" → ${r.category}`)
  .join("\n")}

`;
  }

  p += `Instructions:
1. Analyze the description, merchant, amount, and type holistically.
2. For "merchant": clean up the raw description into a readable name
   (e.g. "Amazon" not "AMZN*MKT", "Swiggy" not "PYU*Swiggy Food"). Leave empty
   if no merchant can be identified.
3. "reason": a SHORT tag (3-5 words) explaining the choice, e.g. "food delivery
   order", "utility bill payment", "salary/refund credit".
4. If no category fits, use "Other".
5. Copy the "id" of each input transaction EXACTLY into the output.

CRITICAL OUTPUT FORMAT:
Respond with ONLY a valid JSON array — no markdown, no code fences, no prose.
Each element: {"id": string, "category": string, "merchant": string, "reason": string}

TRANSACTIONS:
${JSON.stringify(
  txns.map((t) => ({
    id: t.id,
    description: t.description,
    amount: t.amount,
    existing_merchant: t.existingMerchant || "",
    transaction_type: t.type,
  })),
  null,
  0
)}
`;
  return p;
}

// categorizeTransactions sends one batch to Gemini and maps results back.
// Returns [] when Gemini is unavailable/cooling-down/errors so the caller can
// leave the batch untagged and retry later (never throws for AI failures).
export async function categorizeTransactions(
  txns: CategorizeInput[],
  rules: CategorizeRule[] = []
): Promise<CategorizeResult[]> {
  if (txns.length === 0) return [];
  const model = getModel();
  if (!model) {
    console.warn("[gemini.categorize] skipped — GEMINI_API_KEY not set");
    return [];
  }
  if (isGeminiCoolingDown()) {
    console.warn("[gemini.categorize] skipped — quota cooldown active");
    return [];
  }

  const prompt = buildPrompt(txns, rules);
  try {
    const res = await model.generateContent(prompt);
    const arr = safeParseArray(res.response.text());
    if (!arr) return [];
    const out: CategorizeResult[] = [];
    for (const r of arr) {
      const id = String((r as Record<string, unknown>).id || "");
      if (!id) continue;
      let category = String((r as Record<string, unknown>).category || "").trim();
      if (!CATEGORY_SET.has(category)) category = "Other";
      const merchant = String((r as Record<string, unknown>).merchant || "").trim();
      const reason = String((r as Record<string, unknown>).reason || "").trim();
      out.push({
        id,
        category,
        merchant: merchant || undefined,
        reason: reason || undefined,
      });
    }
    return out;
  } catch (e) {
    if (isQuotaError(e)) {
      tripGeminiCooldown();
      console.warn("[gemini.categorize] hit 429 — entering 5-min cooldown");
    } else {
      console.error(
        "[gemini.categorize] failed",
        e instanceof Error ? e.message : e
      );
    }
    return [];
  }
}

function safeParseArray(s: string): unknown[] | null {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : null;
  } catch {
    const m = /\[[\s\S]*\]/.exec(s);
    if (!m) return null;
    try {
      const v = JSON.parse(m[0]);
      return Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  }
}
