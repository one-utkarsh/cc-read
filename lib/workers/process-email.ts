import { ObjectId } from "mongodb";
import { users, accounts, emailEntries } from "@/lib/db/mongo";
import { getGmailClient } from "@/lib/gmail/client";
import { getMessage } from "@/lib/gmail/fetch";
import { classifyEmail } from "@/lib/parser/classify";
import { extractLast4 } from "@/lib/parser/amount";
import {
  processOneStatementEmail,
  emptyProgress,
} from "@/lib/workers/discovery";
import { insertAlertTransaction } from "@/lib/workers/historical";
import { runCategorization } from "@/lib/workers/categorize";

// processOneEmail is the shared per-message pipeline used by the real-time
// push path. It routes a single Gmail message through the SAME multi-bank
// parsers the batch workers use:
//   - statement → discovery's processOneStatementEmail (PDF crack + parse + AI)
//   - alert     → match the card by last4, then historical's insert path
// Dedup is via cc_email_entries.processed, so re-processing a message (e.g. a
// push retried after a mid-way failure) is safe.
export async function processOneEmail(
  userId: string,
  messageId: string
): Promise<void> {
  const ee = await emailEntries();
  const existing = await ee.findOne({ userId, emailMessageId: messageId });
  if (existing?.processed) return;

  const u = await users();
  const user = await u.findOne({ _id: new ObjectId(userId) });
  if (!user?.gmail) return;

  const gmail = await getGmailClient(userId);
  const email = await getMessage(gmail, messageId);
  const cls = classifyEmail({ subject: email.subject, body: email.bodyText });

  // Record/refresh the audit entry (same shape the workers write).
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

  if (cls === "statement") {
    // Reuse the full discovery statement path (throwaway progress).
    await processOneStatementEmail(userId, user, messageId, emptyProgress());
    return;
  }

  if (
    cls === "transaction_alert" ||
    cls === "payment_alert" ||
    cls === "refund_alert"
  ) {
    // Real-time attribution: an alert attaches to an ALREADY-EXISTING card by
    // last4 (mirrors pfm's matchCardForAlert). No match → drop, don't create a
    // card from an alert.
    const last4 = extractLast4(`${email.subject}\n${email.bodyText}`);
    if (!last4) {
      console.log(`[realtime] alert msg=${messageId} has no last4 → no_matching_card`);
      await ee.updateOne(
        { userId, emailMessageId: messageId },
        { $set: { processed: true, processingError: "no_card" } }
      );
      return;
    }
    const a = await accounts();
    const card = await a.findOne({ userId, last4, isActive: true });
    if (!card) {
      console.log(
        `[realtime] alert msg=${messageId} last4=${last4} matches no confirmed card → no_matching_card`
      );
      await ee.updateOne(
        { userId, emailMessageId: messageId },
        { $set: { processed: true, processingError: "no_matching_card" } }
      );
      return;
    }
    const inserted = await insertAlertTransaction(
      userId,
      card._id!.toString(),
      messageId,
      email,
      cls
    );
    if (inserted > 0) {
      void runCategorization(userId);
    }
    return;
  }

  // irrelevant → mark done.
  await ee.updateOne(
    { userId, emailMessageId: messageId },
    { $set: { processed: true } }
  );
}
