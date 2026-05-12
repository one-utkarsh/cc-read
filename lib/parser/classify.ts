import type { EmailType } from "@/lib/types";

// Keep in sync with STATEMENT_SUBJECT_HINTS in lib/gmail/search.ts — if Gmail
// matches a phrase the classifier doesn't recognize, real statements are
// silently dropped at the classifier stage.
const STATEMENT_SUBJECT_HINTS = [
  "credit card statement",
  "card statement",
  "credit card bill",
  "card bill",
  "e-statement",
  "estatement",
  "monthly statement",
  "statement of account",
  "statement is ready",
  "statement is generated",
  "statement is now available",
];

// At least one must appear in the body — guards against bank account /
// brokerage statements that share subject phrasing with credit card statements.
const STATEMENT_BODY_CC_HINTS = [
  "credit card",
  "card ending",
  "card number ending",
  "minimum amount due",
  "total amount due",
  "payment due date",
  "credit limit",
];

const TXN_ALERT_HINTS = [
  "spent on",
  "spent at",
  "transaction alert",
  "txn of",
  "purchase of",
  "txn alert",
  "transaction on",
  "you have used",
  "has been done on",
  "has been used at",
  "card ending",
];

const PAYMENT_HINTS = [
  "payment received",
  "payment of",
  "thank you for the payment",
  "payment credit",
];

const REFUND_HINTS = ["refund", "reversal", "credited back"];

// Hard negatives — substring anywhere drops the email. Only put things here
// that NEVER appear inside legitimate txn alerts (even in footer boilerplate).
const NEGATIVE_HINTS = [
  "kyc",
  "welcome aboard",
  "auto pay setup",
  "auto-debit setup",
  "due reminder",
  "payment due reminder",
  "emi conversion",
  "fuel surcharge waiver",
  "reward points balance",
  "loyalty",
  "limit increase",
];

// Soft negatives — patterns that appear in real txn-alert footers (SBI/HDFC
// safety tips, "to block your card SMS…" instructions) so we only reject when
// the SUBJECT is about the thing, not when it's mentioned in passing in the body.
const SOFT_NEGATIVE_SUBJECT_HINTS = [
  "block your card",
  "card blocked",
  "card has been blocked",
  "welcome to",
  "otp",
  "verification code",
  "one-time password",
  "one time password",
];

export function classifyEmail(opts: {
  subject: string;
  body: string;
  last4?: string;
}): EmailType {
  const subj = (opts.subject || "").toLowerCase();
  const body = (opts.body || "").toLowerCase().slice(0, 4000);
  const all = `${subj}\n${body}`;

  for (const n of NEGATIVE_HINTS) {
    if (all.includes(n)) return "irrelevant";
  }
  for (const n of SOFT_NEGATIVE_SUBJECT_HINTS) {
    if (subj.includes(n)) return "irrelevant";
  }

  const hasStatementSubject = STATEMENT_SUBJECT_HINTS.some((h) => subj.includes(h));
  if (hasStatementSubject) {
    const hasCcHint = STATEMENT_BODY_CC_HINTS.some((h) => body.includes(h));
    if (hasCcHint) return "statement";
  }

  if (PAYMENT_HINTS.some((h) => all.includes(h))) {
    return "payment_alert";
  }
  if (REFUND_HINTS.some((h) => all.includes(h))) {
    return "refund_alert";
  }
  const hasAmount = /(?:rs\.?|inr|₹)\s?[\d,]+(?:\.\d{1,2})?/i.test(all);
  const hasCardRef = /(?:card ending|xx\d{4}|ending\s+\d{4}|x{2,}\d{4})/i.test(all);
  if (hasAmount && hasCardRef && TXN_ALERT_HINTS.some((h) => all.includes(h))) {
    return "transaction_alert";
  }
  return "irrelevant";
}
