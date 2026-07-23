import { transactions, categoryRules } from "@/lib/db/mongo";
import {
  categorizeTransactions,
  type CategorizeInput,
  type CategorizeRule,
} from "@/lib/gemini/categorize-transactions";
import type { CreditCardTransaction, CategoryRule } from "@/lib/types";

const BATCH = 25;
const MAX_DEPTH = 20;

// Guards against two categorization chains running for the same user at once
// (POC-light substitute for pfm's distributed lock).
const inFlight = new Set<string>();

// normalizeMerchant is the rule match key: lowercase, strip common payment
// prefixes/refs, collapse whitespace. Shared with the override route so a rule
// saved from merchant "PYU*Swiggy Food" matches a later "Swiggy Food" txn.
export function normalizeMerchant(m: string | undefined | null): string {
  if (!m) return "";
  return m
    .toLowerCase()
    .replace(/^(pyu|upi|pos|ach|neft|imps|nach)[*\-\s]+/i, "")
    .replace(/[*#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// runCategorization categorizes a user's uncategorized transactions: a no-AI
// rule pre-pass first, then Gemini for the rest, recursing while batches stay
// full. Fire-and-forget from the sync workers; never throws.
export async function runCategorization(
  userId: string,
  depth = 0
): Promise<number> {
  if (depth === 0 && inFlight.has(userId)) {
    console.log(`[categorize] already running for user ${userId}, skipping`);
    return 0;
  }
  if (depth > MAX_DEPTH) {
    console.warn(`[categorize] max depth reached for user ${userId}`);
    return 0;
  }
  if (depth === 0) inFlight.add(userId);

  try {
    const t = await transactions();
    // Uncategorized = never assigned a categorySource. preserveTag (user
    // override) is always left alone.
    // Uncategorized = categorySource never set. (We never write it as null, so
    // $exists:false is sufficient.)
    const batch = await t
      .find({
        userId,
        preserveTag: { $ne: true },
        categorySource: { $exists: false },
      })
      .limit(BATCH)
      .toArray();

    if (batch.length === 0) {
      console.log(`[categorize] nothing to categorize for user ${userId}`);
      return 0;
    }

    const rules = await loadRules(userId);
    const ruleByKey = new Map(rules.map((r) => [r.merchantKey, r]));

    let applied = 0;
    const forAI: CreditCardTransaction[] = [];

    // --- rule pre-pass (no AI) ---
    for (const txn of batch) {
      const rule = ruleByKey.get(normalizeMerchant(txn.merchant));
      if (rule) {
        await t.updateOne(
          { _id: txn._id },
          {
            $set: {
              category: rule.category,
              categorySource: "rule",
              updatedAt: new Date(),
            },
          }
        );
        applied++;
      } else {
        forAI.push(txn);
      }
    }

    // --- AI pass for the rest ---
    if (forAI.length > 0) {
      const aiRules: CategorizeRule[] = rules.map((r) => ({
        merchant: r.merchant,
        category: r.category,
      }));
      const inputs: CategorizeInput[] = forAI.map((txn) => ({
        id: txn._id!.toString(),
        description: txn.description,
        amount: txn.amount / 100,
        existingMerchant: txn.merchant,
        type: txn.transactionType,
      }));
      const results = await categorizeTransactions(inputs, aiRules);
      const byId = new Map(results.map((r) => [r.id, r]));
      for (const txn of forAI) {
        const r = byId.get(txn._id!.toString());
        if (!r) continue; // left uncategorized → retried on a later pass
        await t.updateOne(
          { _id: txn._id },
          {
            $set: {
              category: r.category,
              categorySource: "ai",
              aiMerchant: r.merchant,
              aiReason: r.reason,
              updatedAt: new Date(),
            },
          }
        );
        applied++;
      }
    }

    console.log(
      `[categorize] user ${userId} depth ${depth}: applied ${applied}/${batch.length}`
    );

    // Recurse while the batch was full (more likely remaining). Only progress
    // if we actually applied something this pass — otherwise AI is down and we
    // stop to avoid a hot loop.
    if (batch.length >= BATCH && applied > 0) {
      return applied + (await runCategorization(userId, depth + 1));
    }
    return applied;
  } catch (e) {
    console.error(`[categorize] failed for user ${userId}`, e);
    return 0;
  } finally {
    if (depth === 0) inFlight.delete(userId);
  }
}

async function loadRules(userId: string): Promise<CategoryRule[]> {
  const c = await categoryRules();
  return c.find({ userId }).toArray();
}
