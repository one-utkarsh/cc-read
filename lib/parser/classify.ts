import type { EmailType } from "@/lib/types";

// Hints that the email is a *credit-card* statement specifically (not a bank
// account statement, brokerage statement, etc.). When we drop the sender
// filter, this is what keeps unrelated "statement" emails out.
// Keep in sync with STATEMENT_SUBJECT_HINTS in lib/gmail/search.ts —
// if Gmail search picks up an email by a phrase, the classifier must also
// recognize it, otherwise discovery silently drops real statements.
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

// Body hints that confirm a statement-shaped email is for a credit card.
// At least one must appear in the body.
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

// "Hard" negatives — substring anywhere drops the email. These never appear
// inside legitimate txn alerts.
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

// "Soft" negatives — patterns we used to hard-reject but which actually appear
// inside legitimate boilerplate footers. We only reject if the SUBJECT clearly
// indicates the email is *about* this thing (e.g. "Card Blocked Successfully")
// rather than just mentioning it in passing.
//
// Real-world examples that hit each pattern but are NOT what we want to drop:
//   "block your card"  → footer "to block your card SMS CCBLOCK..."
//   "welcome"          → marketing greeting in the footer
//   "otp"              → SBI/HDFC "Safe Banking Tip" footer warns users to
//                        never share their OTP — but this is on every real
//                        txn alert. Only drop if the SUBJECT is about an OTP.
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
  // Soft negatives: only reject if the SUBJECT is about this thing, not just
  // a body footer (banks routinely add "to block your card SMS..." footers
  // to genuine transaction alerts).
  for (const n of SOFT_NEGATIVE_SUBJECT_HINTS) {
    if (subj.includes(n)) return "irrelevant";
  }

  // Statement: subject hint + a body hint specific to credit cards.
  // (Subject alone isn't enough since "monthly statement" can be a bank account
  // statement, brokerage statement, etc.)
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
  // Transaction alert: must have an amount AND a card-ending reference
  const hasAmount = /(?:rs\.?|inr|₹)\s?[\d,]+(?:\.\d{1,2})?/i.test(all);
  const hasCardRef = /(?:card ending|xx\d{4}|ending\s+\d{4}|x{2,}\d{4})/i.test(all);
  if (hasAmount && hasCardRef && TXN_ALERT_HINTS.some((h) => all.includes(h))) {
    return "transaction_alert";
  }
  return "irrelevant";
}
