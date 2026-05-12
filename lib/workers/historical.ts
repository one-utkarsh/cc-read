// Historical fetch:
// For each confirmed card, search the last HISTORICAL_DAYS of email for
// transaction alerts (and payment/refund alerts). Parse, dedupe, store.
//
// Two entry points:
//   runHistorical(userId)           — onboarding flow, processes every confirmed card
//   runHistoricalForCard(userId,id) — refetch button, processes ONE card

import { ObjectId } from "mongodb";
import {
  users,
  accounts,
  transactions,
  emailEntries,
} from "@/lib/db/mongo";
import { getGmailClient } from "@/lib/gmail/client";
import { buildAlertSearchQuery } from "@/lib/gmail/search";
import { listMessageIds, getMessage } from "@/lib/gmail/fetch";
import { classifyEmail } from "@/lib/parser/classify";
import { parseTransactionAlert } from "@/lib/parser/alerts";
import type {
  CreditCardAccount,
  CreditCardTransaction,
} from "@/lib/types";
import type { gmail_v1 } from "googleapis";

export const HISTORICAL_DAYS = 180;
const MAX_PER_CARD = 500;

/** Onboarding entry point — runs after user confirms card selection. */
export async function runHistorical(userId: string): Promise<void> {
  const u = await users();
  await u.updateOne(
    { _id: new ObjectId(userId) },
    { $set: { discoveryStatus: "syncing_transactions", updatedAt: new Date() } }
  );

  try {
    const a = await accounts();
    const cards = await a
      .find({ userId, isActive: true, isConfirmed: true })
      .toArray();

    if (cards.length === 0) {
      await u.updateOne(
        { _id: new ObjectId(userId) },
        { $set: { discoveryStatus: "no_accounts_found" } }
      );
      return;
    }

    const gmail = await getGmailClient(userId);

    let totalNew = 0;
    for (const card of cards) {
      totalNew += await syncOneCard(gmail, userId, card);
    }

    await u.updateOne(
      { _id: new ObjectId(userId) },
      {
        $set: {
          discoveryStatus: "ready",
          totalTransactionsSynced: totalNew,
          updatedAt: new Date(),
        },
      }
    );
  } catch (e) {
    console.error("[historical] failed", e);
    await u.updateOne(
      { _id: new ObjectId(userId) },
      {
        $set: {
          discoveryStatus: "failed",
          discoveryError: e instanceof Error ? e.message : String(e),
        },
      }
    );
  }
}

/**
 * Refetch entry point — wipes existing transactions for ONE card, then
 * re-runs the alert search for the same window. Idempotent.
 *
 * Owns the cc_accounts.refetchStatus state machine:
 *   running → (succeeded | failed). The HTTP route starts this without
 *   awaiting; the UI polls /api/transactions/refetch/status to see progress.
 *
 * Returns the number of transactions inserted (also persisted as
 * refetchInserted on the account doc).
 */
export async function runHistoricalForCard(
  userId: string,
  accountId: string
): Promise<number> {
  const a = await accounts();
  const card = await a.findOne({
    _id: new ObjectId(accountId),
    userId,
    isActive: true,
  });
  if (!card) {
    throw new Error("card not found or not owned by user");
  }
  console.log(
    `[historical] REFETCH: ${card.cardIssuer} ****${card.last4} (accountId=${accountId})`
  );

  // Mark running. Don't fail the whole job if this update fails — the worker
  // can still proceed; the UI just won't see progress.
  await a.updateOne(
    { _id: card._id },
    {
      $set: {
        refetchStatus: "running",
        refetchStartedAt: new Date(),
        updatedAt: new Date(),
      },
      $unset: { refetchError: "", refetchFinishedAt: "", refetchInserted: "" },
    }
  );

  try {
    // 1. Clear existing transactions for this card.
    const t = await transactions();
    const delTxn = await t.deleteMany({ userId, accountId });
    console.log(`[historical] deleted ${delTxn.deletedCount} existing transactions`);

    // 2. Clear processed-flag on alert email entries for this card so we
    //    re-parse them. We only clear non-statement entries — statement emails
    //    are owned by the discovery worker and shouldn't be re-processed here.
    const ee = await emailEntries();
    const delEntries = await ee.deleteMany({
      userId,
      classification: { $in: ["transaction_alert", "payment_alert", "refund_alert"] },
    });
    console.log(`[historical] cleared ${delEntries.deletedCount} alert email entries`);

    // 3. Re-run the per-card sync.
    const gmail = await getGmailClient(userId);
    const inserted = await syncOneCard(gmail, userId, card);
    console.log(`[historical] refetch complete — inserted ${inserted} transactions`);

    await a.updateOne(
      { _id: card._id },
      {
        $set: {
          refetchStatus: "succeeded",
          refetchFinishedAt: new Date(),
          refetchInserted: inserted,
          updatedAt: new Date(),
        },
      }
    );
    return inserted;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[historical] refetch failed", e);
    await a.updateOne(
      { _id: card._id },
      {
        $set: {
          refetchStatus: "failed",
          refetchFinishedAt: new Date(),
          refetchError: msg,
          updatedAt: new Date(),
        },
      }
    );
    throw e;
  }
}

/**
 * Search Gmail for alerts mentioning this card's last4 over the last
 * HISTORICAL_DAYS. Query ORs together every common card-masking pattern
 * banks use (XX1234, ****1234, "ending 1234", etc.). Subject filter was
 * removed — too many banks use unusual subjects ("Debit Alert", "Spend
 * Alert") that we'd miss. Classifier downstream filters out non-alerts.
 */
async function syncOneCard(
  gmail: gmail_v1.Gmail,
  userId: string,
  card: CreditCardAccount
): Promise<number> {
  console.log(
    `[historical] searching alerts for ${card.cardIssuer} ****${card.last4}`
  );

  const q = buildAlertSearchQuery(card.last4, HISTORICAL_DAYS);
  console.log(`[historical] query: ${q}`);
  const idSet = new Set<string>(await listMessageIds(gmail, q, MAX_PER_CARD));
  console.log(`[historical] query returned ${idSet.size} ids`);

  let inserted = 0;
  for (const messageId of idSet) {
    try {
      inserted += await processOneEmail(userId, card._id!.toString(), messageId);
    } catch (e) {
      console.error(`[historical] msg ${messageId} failed`, e);
    }
  }
  return inserted;
}

async function processOneEmail(
  userId: string,
  accountId: string,
  messageId: string
): Promise<number> {
  const ee = await emailEntries();
  const existing = await ee.findOne({ userId, emailMessageId: messageId });
  if (existing?.processed) {
    console.log(
      `[historical] msg ${messageId} — already processed (classification=${existing.classification}, error=${existing.processingError || "none"}) — skipping`
    );
    return 0;
  }

  const gmail = await getGmailClient(userId);
  const email = await getMessage(gmail, messageId);

  console.log(
    `[historical] msg ${messageId} — fetched: subject="${email.subject.slice(0, 80)}" from="${email.from}" bodyLen=${email.bodyText.length}`
  );

  const cls = classifyEmail({
    subject: email.subject,
    body: email.bodyText,
  });
  console.log(`[historical] msg ${messageId} — classified as: ${cls}`);

  await ee.updateOne(
    { userId, emailMessageId: messageId },
    {
      $set: {
        userId,
        emailMessageId: messageId,
        subject: email.subject,
        from: email.from,
        receivedAt: email.date,
        classification: cls,
      },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true }
  );

  if (cls === "irrelevant" || cls === "statement") {
    // Statements are handled by discovery. Alerts only here.
    console.log(
      `[historical] msg ${messageId} — dropped (${cls}). Body preview: ${email.bodyText.replace(/\s+/g, " ").slice(0, 200)}`
    );
    await ee.updateOne(
      { userId, emailMessageId: messageId },
      { $set: { processed: true } }
    );
    return 0;
  }

  const result = parseTransactionAlert({
    from: email.from,
    subject: email.subject,
    body: email.bodyText,
    receivedAt: email.date,
  });
  console.log(
    `[historical] msg ${messageId} — parser result: issuer=${result.issuer}, last4=${result.last4}, txn=${
      result.txn
        ? `{amount=${result.txn.amount}, merchant="${result.txn.merchant}", date=${result.txn.date.toISOString().slice(0, 10)}, type=${result.txn.type}}`
        : "null"
    }`
  );

  if (!result.txn) {
    console.log(
      `[historical] msg ${messageId} — PARSE FAILED. Body preview: ${email.bodyText.replace(/\s+/g, " ").slice(0, 400)}`
    );
    await ee.updateOne(
      { userId, emailMessageId: messageId },
      { $set: { processed: true, processingError: "parse_failed" } }
    );
    return 0;
  }

  let amount = result.txn.amount;
  let type = result.txn.type;
  if (cls === "payment_alert") {
    type = "PAYMENT";
    amount = -Math.abs(amount);
  } else if (cls === "refund_alert") {
    type = "REFUND";
    amount = -Math.abs(amount);
  }

  const t = await transactions();
  const internalId = `alert_${messageId}`;
  const now = new Date();
  try {
    await t.insertOne({
      internalId,
      userId,
      accountId,
      amount,
      transactionDate: result.txn.date,
      description: result.txn.description,
      merchant: result.txn.merchant,
      transactionType: type,
      category: "Untagged",
      preserveTag: false,
      emailMessageId: messageId,
      source: "email_alert",
      createdAt: now,
      updatedAt: now,
    } satisfies CreditCardTransaction);
    console.log(
      `[historical] msg ${messageId} — INSERTED txn ${internalId} (amount=${amount}, merchant="${result.txn.merchant}", type=${type})`
    );
    await ee.updateOne(
      { userId, emailMessageId: messageId },
      { $set: { processed: true } }
    );
    return 1;
  } catch (e) {
    console.warn(
      `[historical] msg ${messageId} — insert failed (likely duplicate internalId=${internalId}): ${e instanceof Error ? e.message : String(e)}`
    );
    await ee.updateOne(
      { userId, emailMessageId: messageId },
      { $set: { processed: true } }
    );
    return 0;
  }
}
