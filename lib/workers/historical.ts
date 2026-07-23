import { ObjectId } from "mongodb";
import {
  users,
  accounts,
  transactions,
  emailEntries,
} from "@/lib/db/mongo";
import { getGmailClient } from "@/lib/gmail/client";
import { buildAlertSearchQuery } from "@/lib/gmail/search";
import { listMessageIds, getMessage, type FetchedEmail } from "@/lib/gmail/fetch";
import { classifyEmail } from "@/lib/parser/classify";
import { parseTransactionAlert } from "@/lib/parser/alerts";
import { runCategorization } from "@/lib/workers/categorize";
import type {
  CreditCardAccount,
  CreditCardTransaction,
  EmailType,
} from "@/lib/types";
import type { gmail_v1 } from "googleapis";

export const HISTORICAL_DAYS = 180;
const MAX_PER_CARD = 500;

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

    // Categorize the freshly-inserted transactions (fire-and-forget, same
    // inline pattern the workers already use).
    if (totalNew > 0) {
      void runCategorization(userId);
    }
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

// Refetch: wipe existing transactions for ONE card and re-run the alert
// search. Owns cc_accounts.refetchStatus (running → succeeded|failed); the
// HTTP route starts this without awaiting and the UI polls for progress.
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
    const t = await transactions();
    const delTxn = await t.deleteMany({ userId, accountId });
    console.log(`[historical] deleted ${delTxn.deletedCount} existing transactions`);

    // Clear non-statement entries only — statement emails are owned by the
    // discovery worker.
    const ee = await emailEntries();
    const delEntries = await ee.deleteMany({
      userId,
      classification: { $in: ["transaction_alert", "payment_alert", "refund_alert"] },
    });
    console.log(`[historical] cleared ${delEntries.deletedCount} alert email entries`);

    const gmail = await getGmailClient(userId);
    const inserted = await syncOneCard(gmail, userId, card);
    console.log(`[historical] refetch complete — inserted ${inserted} transactions`);

    if (inserted > 0) {
      void runCategorization(userId);
    }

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
  if (existing?.processed) return 0;

  const gmail = await getGmailClient(userId);
  const email = await getMessage(gmail, messageId);

  const cls = classifyEmail({
    subject: email.subject,
    body: email.bodyText,
  });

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
    // Statements are handled by discovery; only alerts processed here.
    await ee.updateOne(
      { userId, emailMessageId: messageId },
      { $set: { processed: true } }
    );
    return 0;
  }

  return insertAlertTransaction(userId, accountId, messageId, email, cls);
}

// insertAlertTransaction parses an already-fetched alert email and inserts the
// transaction under accountId. Exported so the real-time pipeline reuses the
// exact alert path (parse → direction/type → dedup by internalId) after it has
// matched the card by last4. Marks the email event processed either way.
export async function insertAlertTransaction(
  userId: string,
  accountId: string,
  messageId: string,
  email: FetchedEmail,
  cls: EmailType
): Promise<number> {
  const ee = await emailEntries();

  const result = parseTransactionAlert({
    from: email.from,
    subject: email.subject,
    body: email.bodyText,
    receivedAt: email.date,
  });

  if (!result.txn) {
    // Say WHY the alert yielded no transaction, so the log is a running to-do
    // list of formats/signals the regex missed (mirrors pfm's drop reasons).
    const reason = !result.last4
      ? "no_card"
      : !result.issuer
        ? "no_issuer"
        : "parse_failed";
    console.log(
      `[historical] alert unparsed msg=${messageId} from=${email.from} ` +
        `subj="${email.subject.slice(0, 60)}" issuer=${result.issuer ?? "?"} ` +
        `last4=${result.last4 ?? "?"} reason=${reason}`
    );
    await ee.updateOne(
      { userId, emailMessageId: messageId },
      { $set: { processed: true, processingError: reason } }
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

  // Upsert (not insert-or-skip) so a re-sync HEALS rows written by an older
  // parser — e.g. a merchant that used to come out "Unknown" now refreshes to
  // the real name. The parsed fields (amount, date, merchant, ...) are always
  // refreshed; identity + createdAt are set only on first insert.
  const existing = await t.findOne({ internalId });
  const parsedChanged =
    !existing ||
    existing.merchant !== result.txn.merchant ||
    existing.amount !== amount ||
    existing.transactionDate?.getTime() !== result.txn.date.getTime();

  const set: Record<string, unknown> = {
    userId,
    accountId,
    amount,
    transactionDate: result.txn.date,
    description: result.txn.description,
    merchant: result.txn.merchant,
    transactionType: type,
    source: "email_alert",
    emailMessageId: messageId,
    updatedAt: now,
  };
  // Re-categorize on the next pass ONLY when the parse changed and the user
  // hasn't manually tagged it — $unset categorySource so the untagged scan
  // ({ categorySource: { $exists: false } }) picks it up again. A user override
  // (preserveTag) is never disturbed.
  const update: Record<string, unknown> = {
    $set: set,
    $setOnInsert: { internalId, preserveTag: false, createdAt: now },
  };
  if (parsedChanged && !existing?.preserveTag) {
    set.category = "Untagged";
    update.$unset = { categorySource: "", aiMerchant: "", aiReason: "" };
  }

  await t.updateOne({ internalId }, update, { upsert: true });
  await ee.updateOne(
    { userId, emailMessageId: messageId },
    { $set: { processed: true } }
  );
  return existing ? 0 : 1;
}
