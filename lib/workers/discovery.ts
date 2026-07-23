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
  missingStatementFields,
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

export interface Progress {
  emailsFound: number;
  emailsScanned: number;
  pdfsAttempted: number;
  pdfsDecrypted: number;
  cardsFound: number;
  currentStep: string;
}

// A throwaway Progress for callers (real-time) that don't surface discovery
// progress to the UI.
export function emptyProgress(): Progress {
  return {
    emailsFound: 0,
    emailsScanned: 0,
    pdfsAttempted: 0,
    pdfsDecrypted: 0,
    cardsFound: 0,
    currentStep: "realtime",
  };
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

    // Queries widen from most-specific (subject + attachment) to broadest
    // (any PDF in window); classifier later drops non-CC matches.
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

// Exported so the real-time pipeline (lib/workers/process-email.ts) can reuse
// the exact multi-bank statement path instead of duplicating it. Discovery
// passes a live Progress; real-time passes a throwaway one.
export async function processOneStatementEmail(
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

  // Drop non-credit-card emails before downloading PDFs.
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
  // Tracks whether we saw a password-protected PDF that we couldn't crack.
  // If we did, the email-body fallback below is suppressed — that body is
  // marketing/footer text and feeding it to the LLM hallucinates cards.
  let sawProtectedPdf = false;

  for (const att of email.attachments) {
    if (!att.mimeType.toLowerCase().includes("pdf")) continue;
    progress.pdfsAttempted++;
    const bytes = await getAttachmentBytes(gmail, messageId, att.id);
    console.log(`[discovery] decrypting ${att.filename} (${bytes.length} bytes)`);

    // Filename often contains card last4 / customer-id digits. Pass the last
    // 2 as a prefix hint to narrow the 6-digit brute force from 1M to ~10k.
    // Skip the hint when the filename looks like a YYYYMMDD statement date —
    // those digits are unrelated to the card number.
    const filenameDigits = (att.filename || "").replace(/\D/g, "");
    const looksLikeDate = /^20\d{6}$/.test(filenameDigits);
    const prefix6 =
      !looksLikeDate && filenameDigits.length >= 2
        ? filenameDigits.slice(-2)
        : "";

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
      ...constructDOBBruteForceCandidates(
        { firstName: user.firstName, lastName: user.lastName, dob: user.dob },
        { tailLength: 4, maxAttempts: 1500 }
      ),
      // HSBC TravelOne: DDMMYY + last 6 digits of card (1M space per DOB base).
      // Without a filename hint that's the full 1M; with a 2-digit hint ~10k.
      // We emit the full space and let decrypt's MAX_ATTEMPTS/TIMEOUT govern.
      ...constructDOBBruteForceCandidates(
        { firstName: user.firstName, lastName: user.lastName, dob: user.dob },
        { tailLength: 6, maxAttempts: prefix6 ? 20000 : 1_000_000, prefixDigits: prefix6 }
      ),
    ];

    const dec = await decryptAndExtract(bytes, candidates);
    console.log(
      `[discovery] decrypt result: textLen=${dec.text.length}, isDecrypted=${dec.isDecrypted}, protected=${dec.wasPasswordProtected}, pwd=${dec.passwordUsed || "none"}, schema=${dec.passwordSchema || "n/a"}`
    );
    // Real statements are always password-protected. Unencrypted PDFs in a
    // statement email are MITC / marketing / T&C boilerplate — skip them so
    // the LLM doesn't hallucinate a card from terms-and-conditions text.
    if (!dec.wasPasswordProtected) {
      console.log(`[discovery] skip — ${att.filename} is not password-protected`);
      continue;
    }
    sawProtectedPdf = true;
    if (!dec.text) continue;
    progress.pdfsDecrypted++;
    isDecrypted = dec.isDecrypted;
    sourceType = "pdf";

    const bankAttempt = parseStatementByBank(dec.text);
    parsed = bankAttempt.parsed;
    console.log(
      `[discovery] regex parser: tried=${bankAttempt.issuer}, ` +
        `parsed=${parsed ? `${parsed.cardIssuer} ****${parsed.last4} (totalDue=${parsed.totalDue}, limit=${parsed.creditLimit})` : "null"}`
    );

    if (!isStatementComplete(parsed)) {
      const missing = missingStatementFields(parsed).join(",");
      console.log(
        `[discovery] statement incomplete msg=${messageId} last4=${parsed?.last4 ?? "?"} ` +
          `missing=[${missing}] → ${isGeminiConfigured() ? "AI fallback" : "AI disabled, keeping regex"}`
      );
    }
    if (!isStatementComplete(parsed) && isGeminiConfigured()) {
      // Schema reveals where last4 lives inside the cracked password so the
      // LLM doesn't have to guess it from the masked PDF text.
      const g = await extractStatementWithGemini(
        dec.text,
        dec.passwordUsed && dec.passwordSchema
          ? { password: dec.passwordUsed, schema: dec.passwordSchema }
          : undefined
      );
      if (g && (!parsed || g.last4)) {
        parsed = g;
      }
    }

    if (parsed?.last4) {
      console.log(
        `[discovery] final parse: ${parsed.cardIssuer} ****${parsed.last4}`
      );
      break;
    }
  }

  // Body fallback is for HTML-only statement emails (no PDF). If we found a
  // password-protected PDF but couldn't crack it, the body is marketing
  // boilerplate — running it through Gemini hallucinates card records.
  if (!parsed && !sawProtectedPdf) {
    const bodyText = email.bodyText || email.snippet || "";
    if (bodyText.length > 200) {
      const bodyAttempt = parseStatementByBank(bodyText);
      parsed = bodyAttempt.parsed;
      if (!isStatementComplete(parsed)) {
        const missing = missingStatementFields(parsed).join(",");
        console.log(
          `[discovery] body statement incomplete msg=${messageId} last4=${parsed?.last4 ?? "?"} ` +
            `missing=[${missing}] → ${isGeminiConfigured() ? "AI fallback" : "AI disabled, keeping regex"}`
        );
      }
      if (!isStatementComplete(parsed) && isGeminiConfigured()) {
        const g = await extractStatementWithGemini(bodyText);
        if (g && (!parsed || g.last4)) {
          parsed = g;
        }
      }
    }
  }

  if (!parsed || !parsed.last4) {
    if (sawProtectedPdf) {
      console.log(
        `[discovery] found password-protected statement PDF but could not crack it for message ${messageId} — needs card last digits from user`
      );
    } else {
      console.log(`[discovery] no usable data extracted from message ${messageId}`);
    }
    await ee.updateOne(
      { userId, emailMessageId: messageId },
      {
        $set: {
          processed: true,
          processingError: sawProtectedPdf ? "decrypt_failed" : "no_data",
        },
      }
    );
    return;
  }

  const a = await accounts();
  // Primary match: same user + same issuer + same last4 (the unique index key).
  let existingAcc = await a.findOne({
    userId,
    cardIssuer: parsed.cardIssuer,
    last4: parsed.last4,
  });
  // Fallback: same user + same last4, regardless of issuer-string variant.
  // Two statements for the same physical card can yield slightly different
  // issuer strings ("SBI Card" vs "SBI Cards" from different parser tiers) —
  // never spawn a second account when the card is clearly the same.
  if (!existingAcc) {
    existingAcc = await a.findOne({
      userId,
      last4: parsed.last4,
      isActive: true,
    });
    if (existingAcc) {
      console.log(
        `[discovery] reusing existing account ${existingAcc._id} for last4=${parsed.last4} ` +
          `(stored issuer="${existingAcc.cardIssuer}", parsed issuer="${parsed.cardIssuer}")`
      );
    }
  }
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
        rewardType: parsed.rewardType,
        rewardAmount: parsed.rewardAmount,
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

