// Discovery worker:
// 1. Search Gmail for credit card statement emails over the last DISCOVERY_DAYS.
//    Tries 3 progressively-broader queries and stops once we find emails.
// 2. For each email, download PDF attachments and try to decrypt them.
// 3. Extract text, regex-parse for CARD METADATA only (issuer, last4, limits,
//    due, dates). Fall back to Gemini if regex didn't recognize the bank.
// 4. Upsert accounts + statements. Transactions are NOT extracted here —
//    they come from per-card alert emails in the historical worker.
// 5. Track progress on the user doc so the UI can show what's happening.

import { ObjectId } from "mongodb";
import {
  users,
  accounts,
  statements,
  emailEntries,
} from "@/lib/db/mongo";
import { getGmailClient } from "@/lib/gmail/client";
import {
  buildStatementWithAttachmentQuery,
  buildStatementBodyQuery,
  buildAllBankEmailsQuery,
} from "@/lib/gmail/search";
import {
  listMessageIds,
  getMessage,
  getAttachmentBytes,
} from "@/lib/gmail/fetch";
import {
  constructPasswordCandidates,
  constructBruteForceCandidates,
  constructDOBBruteForceCandidates,
} from "@/lib/pdf/passwords";
import { decryptAndExtract } from "@/lib/pdf/decrypt";
import {
  parseStatementByBank,
  isStatementComplete,
} from "@/lib/parser/banks/statements";
import { extractStatementWithGemini } from "@/lib/gemini/extract-statement";
import { isGeminiConfigured } from "@/lib/gemini/client";
import { cardIdentifier } from "@/lib/parser/issuer";
import { classifyEmail } from "@/lib/parser/classify";
import type {
  CreditCardAccount,
  CreditCardStatement,
  ParsedStatement,
  User,
} from "@/lib/types";

const DISCOVERY_DAYS = 35;
const MAX_DISCOVERY_EMAILS = 80;

interface Progress {
  emailsFound: number;
  emailsScanned: number;
  pdfsAttempted: number;
  pdfsDecrypted: number;
  cardsFound: number;
  currentStep: string;
}

export async function runDiscovery(userId: string): Promise<void> {
  console.log(`[discovery] starting for user ${userId}`);
  const u = await users();
  const user = await u.findOne({ _id: new ObjectId(userId) });
  if (!user) return;

  if (!user.gmail) {
    await u.updateOne(
      { _id: new ObjectId(userId) },
      { $set: { discoveryStatus: "failed", discoveryError: "Gmail not connected" } }
    );
    return;
  }
  if (!user.firstName || !user.dob) {
    await u.updateOne(
      { _id: new ObjectId(userId) },
      { $set: { discoveryStatus: "needs_personal_info" } }
    );
    return;
  }

  const progress: Progress = {
    emailsFound: 0,
    emailsScanned: 0,
    pdfsAttempted: 0,
    pdfsDecrypted: 0,
    cardsFound: 0,
    currentStep: "searching Gmail",
  };

  const saveProgress = async () => {
    await u.updateOne(
      { _id: new ObjectId(userId) },
      { $set: { discoveryProgress: progress, updatedAt: new Date() } }
    );
  };

  await u.updateOne(
    { _id: new ObjectId(userId) },
    {
      $set: {
        discoveryStatus: "discovering",
        discoveryStartedAt: new Date(),
        discoveryProgress: progress,
      },
      $unset: { discoveryError: "" },
    }
  );

  try {
    const gmail = await getGmailClient(userId);

    // Try queries from most specific to broadest. Stop once we have emails.
    const allIds = new Set<string>();

    const tryQuery = async (label: string, q: string) => {
      console.log(`[discovery] query (${label}): ${q}`);
      const ids = await listMessageIds(gmail, q, MAX_DISCOVERY_EMAILS);
      console.log(`[discovery] ${label} returned ${ids.length} message ids`);
      ids.forEach((id) => allIds.add(id));
    };

    progress.currentStep = "searching for statement emails (with attachments)";
    await saveProgress();
    await tryQuery(
      "with-attachment",
      buildStatementWithAttachmentQuery(DISCOVERY_DAYS)
    );

    if (allIds.size < 5) {
      progress.currentStep = "searching for statement emails (no attachment filter)";
      await saveProgress();
      await tryQuery("body-only", buildStatementBodyQuery(DISCOVERY_DAYS));
    }

    if (allIds.size === 0) {
      // Last resort: any PDF attachment in the window. Classifier drops non-CC.
      progress.currentStep = "fallback: scanning all PDF attachments";
      await saveProgress();
      await tryQuery("any-pdf", buildAllBankEmailsQuery(DISCOVERY_DAYS));
    }

    progress.emailsFound = allIds.size;
    progress.currentStep =
      allIds.size > 0
        ? `found ${allIds.size} candidate emails — parsing now`
        : "no candidate emails found";
    await saveProgress();
    console.log(`[discovery] total unique candidate emails: ${allIds.size}`);

    for (const messageId of allIds) {
      try {
        await processOneStatementEmail(userId, user, messageId, progress);
      } catch (e) {
        console.error(`[discovery] message ${messageId} failed`, e);
      }
      progress.emailsScanned++;
      if (progress.emailsScanned % 3 === 0) await saveProgress();
    }

    const accCount = await (await accounts()).countDocuments({
      userId,
      isActive: true,
    });
    progress.cardsFound = accCount;
    progress.currentStep =
      accCount > 0
        ? `discovered ${accCount} card${accCount === 1 ? "" : "s"}`
        : "no cards found";
    await u.updateOne(
      { _id: new ObjectId(userId) },
      {
        $set: {
          discoveryStatus: accCount > 0 ? "completed" : "no_accounts_found",
          discoveryCompletedAt: new Date(),
          discoveryProgress: progress,
        },
      }
    );
    console.log(`[discovery] done. ${accCount} cards.`, progress);
  } catch (e) {
    console.error("[discovery] failed", e);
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

async function processOneStatementEmail(
  userId: string,
  user: User,
  messageId: string,
  progress: Progress
): Promise<void> {
  const ee = await emailEntries();
  const existing = await ee.findOne({ userId, emailMessageId: messageId });
  if (existing?.processed) return;

  const gmail = await getGmailClient(userId);
  const email = await getMessage(gmail, messageId);

  console.log(
    `[discovery] processing email "${email.subject.slice(0, 60)}" from ${email.from}, attachments=${email.attachments.length}`
  );

  // Cheap classifier — drop non-credit-card emails before downloading PDFs.
  // (We searched broadly by subject; not every match is a credit card.)
  const cls = classifyEmail({ subject: email.subject, body: email.bodyText });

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
        processed: false,
      },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true }
  );

  if (cls !== "statement") {
    console.log(`[discovery] skip — classified as ${cls}`);
    await ee.updateOne(
      { userId, emailMessageId: messageId },
      { $set: { processed: true } }
    );
    return;
  }

  let parsed: ParsedStatement | null = null;
  let isDecrypted = false;
  let sourceType: CreditCardStatement["sourceType"] = "email_body";

  for (const att of email.attachments) {
    if (!att.mimeType.toLowerCase().includes("pdf")) continue;
    progress.pdfsAttempted++;
    const bytes = await getAttachmentBytes(gmail, messageId, att.id);
    console.log(`[discovery] decrypting ${att.filename} (${bytes.length} bytes)`);

    // Filename often contains the card last4 / customer-id digits. Use them
    // as a prefix hint to narrow the 6-digit brute force from 1M to ~10k.
    const filenameDigits = (att.filename || "").replace(/\D/g, "");
    const prefix6 = filenameDigits.length >= 2 ? filenameDigits.slice(-2) : "";

    const candidates = [
      ...constructPasswordCandidates({
        firstName: user.firstName,
        lastName: user.lastName,
        dob: user.dob,
        filename: att.filename,
      }),
      ...constructBruteForceCandidates(
        { firstName: user.firstName, lastName: user.lastName, dob: user.dob },
        "",
        500
      ),
      // Last-resort DOB-only fallbacks. Only fire if everything above missed.
      // 4-digit tail: ~1500 attempts.
      ...constructDOBBruteForceCandidates(
        { firstName: user.firstName, lastName: user.lastName, dob: user.dob },
        { tailLength: 4, maxAttempts: 1500 }
      ),
      // 6-digit tail: capped at 500 with a 2-digit filename prefix hint.
      ...constructDOBBruteForceCandidates(
        { firstName: user.firstName, lastName: user.lastName, dob: user.dob },
        { tailLength: 6, maxAttempts: 500, prefixDigits: prefix6 }
      ),
    ];

    const dec = await decryptAndExtract(bytes, candidates);
    console.log(
      `[discovery] decrypt result: textLen=${dec.text.length}, isDecrypted=${dec.isDecrypted}, pwd=${dec.passwordUsed || "none"}`
    );
    if (!dec.text) continue;
    progress.pdfsDecrypted++;
    isDecrypted = dec.isDecrypted;
    sourceType = "pdf";

    // Tier 1 — bank-specific regex parser (HDFC, ICICI, Axis, SBI, generic).
    const bankAttempt = parseStatementByBank(dec.text);
    parsed = bankAttempt.parsed;
    console.log(
      `[discovery] regex parser: tried=${bankAttempt.issuer}, ` +
        `parsed=${parsed ? `${parsed.cardIssuer} ****${parsed.last4} (totalDue=${parsed.totalDue}, limit=${parsed.creditLimit})` : "null"}`
    );

    // Tier 2 — Gemini fallback ONLY if regex couldn't extract card metadata
    // (unknown bank or layout) AND Gemini is configured.
    if (!isStatementComplete(parsed) && isGeminiConfigured()) {
      console.log("[discovery] result is sparse — trying Gemini fallback");
      // Pass the successful decryption password + its schema to Gemini.
      // The schema reveals where the card last4 sits inside the password,
      // so the LLM doesn't have to guess from masked PDF text.
      const schema = inferPasswordSchema(dec.passwordUsed);
      const g = await extractStatementWithGemini(
        dec.text,
        dec.passwordUsed && schema
          ? { password: dec.passwordUsed, schema }
          : undefined
      );
      if (g && (!parsed || g.last4)) {
        parsed = g;
      }
    } else if (!isStatementComplete(parsed)) {
      console.log("[discovery] result sparse but Gemini not configured — keeping regex result");
    }

    if (parsed?.last4) {
      console.log(
        `[discovery] final parse: ${parsed.cardIssuer} ****${parsed.last4}`
      );
      break;
    }
  }

  // Email-body fallback when no PDF or PDFs all failed.
  if (!parsed) {
    const bodyText = email.bodyText || email.snippet || "";
    if (bodyText.length > 200) {
      const bodyAttempt = parseStatementByBank(bodyText);
      parsed = bodyAttempt.parsed;
      if (!isStatementComplete(parsed) && isGeminiConfigured()) {
        const g = await extractStatementWithGemini(bodyText);
        if (g && (!parsed || g.last4)) {
          parsed = g;
        }
      }
    }
  }

  if (!parsed || !parsed.last4) {
    console.log(`[discovery] no usable data extracted from message ${messageId}`);
    await ee.updateOne(
      { userId, emailMessageId: messageId },
      { $set: { processed: true, processingError: "no_data" } }
    );
    return;
  }

  const a = await accounts();
  const existingAcc = await a.findOne({
    userId,
    cardIssuer: parsed.cardIssuer,
    last4: parsed.last4,
  });
  const now = new Date();
  let accountId: string;
  if (existingAcc) {
    accountId = existingAcc._id!.toString();
    await a.updateOne(
      { _id: existingAcc._id },
      {
        $set: {
          cardNetwork: parsed.cardNetwork || existingAcc.cardNetwork,
          cardName: parsed.cardName ?? existingAcc.cardName,
          creditLimit: parsed.creditLimit ?? existingAcc.creditLimit,
          availableCredit: parsed.availableCredit ?? existingAcc.availableCredit,
          outstandingDue: parsed.totalDue ?? existingAcc.outstandingDue,
          minPaymentDue: parsed.minDue ?? existingAcc.minPaymentDue,
          paymentDueDate: parsed.dueDate ?? existingAcc.paymentDueDate,
          updatedAt: now,
        },
      }
    );
  } else {
    const insertResult = await a.insertOne({
      userId,
      cardIssuer: parsed.cardIssuer,
      last4: parsed.last4,
      cardNetwork: parsed.cardNetwork,
      cardName: parsed.cardName,
      creditLimit: parsed.creditLimit,
      availableCredit: parsed.availableCredit,
      outstandingDue: parsed.totalDue,
      minPaymentDue: parsed.minDue,
      paymentDueDate: parsed.dueDate,
      currency: "INR",
      isConfirmed: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    } satisfies CreditCardAccount);
    accountId = insertResult.insertedId.toString();
    progress.cardsFound++;
  }

  // Save statement metadata only — transactions come from alert emails later.
  const s = await statements();
  await s.updateOne(
    { userId, emailMessageId: messageId },
    {
      $set: {
        userId,
        accountId,
        emailMessageId: messageId,
        cardIdentifier: cardIdentifier(parsed.cardIssuer, parsed.last4),
        billingStartDate: parsed.billingStart,
        billingEndDate: parsed.billingEnd,
        statementDate: parsed.statementDate || email.date,
        totalDue: parsed.totalDue,
        minDue: parsed.minDue,
        creditLimit: parsed.creditLimit,
        availableCredit: parsed.availableCredit,
        dueDate: parsed.dueDate,
        sourceType,
        isDecrypted,
      },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true }
  );

  await ee.updateOne(
    { userId, emailMessageId: messageId },
    {
      $set: {
        processed: true,
        cardIdentifier: cardIdentifier(parsed.cardIssuer, parsed.last4),
      },
    }
  );

}

// Best-effort: identify which password schema produced the working password,
// purely from its shape. We hand the schema name to Gemini so it can extract
// the card last4 from the password without guessing from PDF text. If we can't
// confidently identify the schema, return null and Gemini falls back to text.
//
// TODO: replace with explicit tagging at candidate creation time (return
// {password, schema} from lib/pdf/passwords.ts instead of strings).
function inferPasswordSchema(pwd: string | undefined): string | null {
  if (!pwd) return null;
  // DDMMYYYY + 4-digit tail = 12 digits. Used by SBI / DOB-fallback path.
  if (/^\d{12}$/.test(pwd)) return "DDMMYYYY + last4-of-card";
  // DDMMYY + 4-digit tail = 10 digits. Also DOB-fallback path.
  if (/^\d{10}$/.test(pwd)) return "DDMMYY + last4-of-card";
  // 4 uppercase letters + 4 digits = Amex-style FNAME4 + last4.
  if (/^[A-Z]{4}\d{4}$/.test(pwd)) return "FNAME4-upper + last4-of-card";
  return null;
}
