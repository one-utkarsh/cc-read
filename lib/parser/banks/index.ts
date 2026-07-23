import type { ParsedTransaction, TransactionType } from "@/lib/types";
import { parseAmountToPaise } from "@/lib/parser/amount";
import { parseFlexibleDate } from "@/lib/parser/dates";

export interface AlertParseInput {
  subject: string;
  body: string;
  receivedAt: Date;
  last4?: string;
}

export type AlertParser = (i: AlertParseInput) => ParsedTransaction | null;

// combineDateTime folds a captured "HH:MM" / "HH:MM:SS" into an existing date,
// so alerts that carry a time-of-day get the real time instead of midnight.
// Returns the date unchanged when the time is empty/unparseable.
function combineDateTime(date: Date, hhmmss: string | undefined): Date {
  const s = (hhmmss || "").trim();
  if (!s) return date;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) return date;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = m[3] ? Number(m[3]) : 0;
  if (h > 23 || min > 59 || sec > 59) return date;
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      h,
      min,
      sec
    )
  );
}

// HDFC's newer HTML alerts arrive with markdown-style *bold* markers after the
// HTML→text conversion, e.g. "towards *PYU*Swiggy Food* on *21 Apr, 2026 at
// 21:56:26*". Those wrapping asterisks broke the "towards <merchant> on <date>"
// match (the date was prefixed with '*'). We strip emphasis asterisks that sit
// against whitespace/line boundaries, while preserving mid-token separators
// like the "PYU*" / "RAZ*" merchant prefix (asterisk glued between letters).
function stripEmphasisMarkers(s: string): string {
  return s
    .replace(/(^|\s)\*+/g, "$1") // '*' after start/whitespace (opening bold)
    .replace(/\*+(?=\s|$)/gm, ""); // '*' before whitespace/end (closing bold)
}

export const HDFC: AlertParser = ({ subject, body, receivedAt }) => {
  const all = stripEmphasisMarkers(`${subject}\n${body}`);

  // Accept "is | has been | was debited" and an optional trailing "at HH:MM:SS"
  // (matches pfm's hdfcDebited).
  const mB =
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:is|has\s+been|was)\s+debited[\s\S]*?towards\s+([^\n]+?)\s+on\s+(\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{2,4})(?:\s+at\s+(\d{1,2}:\d{2}(?::\d{2})?))?/i.exec(
      all
    );
  if (mB) {
    const amount = Number(mB[1].replace(/,/g, "")) * 100;
    const merchant = cleanHDFCMerchant(mB[2]);
    let date = parseFlexibleDate(mB[3], receivedAt.getUTCFullYear()) || receivedAt;
    date = combineDateTime(date, mB[4]);
    return mkPurchase(amount, merchant, date);
  }

  const mA =
    /spent\s+(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+on\s+hdfc.*?(?:at|on)\s+([\w\s\-&'.]+?)\s+on\s+([\d/-]+)(?:\s+at\s+(\d{1,2}:\d{2}(?::\d{2})?))?/i.exec(
      all
    );
  if (mA) {
    const amount = Number(mA[1].replace(/,/g, "")) * 100;
    const merchant = cleanHDFCMerchant(mA[2]);
    let date = parseFlexibleDate(mA[3], receivedAt.getUTCFullYear()) || receivedAt;
    date = combineDateTime(date, mA[4]);
    return mkPurchase(amount, merchant, date);
  }

  // Common HDFC UPI/card alert: "Rs.277.00 ... at <MERCHANT> on <date>" where
  // <MERCHANT> runs up to " on <date>" / " Info:" / end. The earlier patterns
  // require specific verbs; this one keys on "at <merchant> on <date>" which is
  // the shape most spend alerts share, so fewer fall through to "Unknown".
  const mC =
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)[\s\S]*?\bat\s+([A-Za-z0-9][^\n]*?)\s+on\s+(\d{1,2}[\s/\-][A-Za-z0-9]{2,9}[\s/\-]\d{2,4})(?:\s+at\s+(\d{1,2}:\d{2}(?::\d{2})?))?/i.exec(
      all
    );
  if (mC) {
    const amount = Number(mC[1].replace(/,/g, "")) * 100;
    const merchant = cleanHDFCMerchant(mC[2]);
    let date = parseFlexibleDate(mC[3], receivedAt.getUTCFullYear()) || receivedAt;
    date = combineDateTime(date, mC[4]);
    return mkPurchase(amount, merchant, date);
  }

  return genericPurchaseFallback(all, receivedAt);
};

function cleanHDFCMerchant(s: string): string {
  return s
    .replace(/^(?:PYU|PAYU|RZP|BIL|IND|TLG|MPS|UPI|BIH)\s*\*\s*/i, "")
    .trim();
}

export const ICICI: AlertParser = ({ subject, body, receivedAt }) => {
  const all = `${subject}\n${body}`;
  const m = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:spent|debited|charged).*?on\s+([\d\s\w/-]+?)\s+at\s+([\w\s\-&'.]+?)(?:\.|,|\n)/i.exec(all);
  if (m) {
    const amount = Number(m[1].replace(/,/g, "")) * 100;
    const date = parseFlexibleDate(m[2], receivedAt.getUTCFullYear()) || receivedAt;
    const merchant = m[3].trim();
    return mkPurchase(amount, merchant, date);
  }
  return genericPurchaseFallback(all, receivedAt);
};

export const AXIS: AlertParser = ({ subject, body, receivedAt }) => {
  const all = `${subject}\n${body}`;
  const m = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:at|on)\s+([\w\s\-&'.]+?)\s+(?:on|dated)\s+([\d/-]+)/i.exec(all);
  if (m) {
    const amount = Number(m[1].replace(/,/g, "")) * 100;
    const merchant = m[2].trim();
    const date = parseFlexibleDate(m[3], receivedAt.getUTCFullYear()) || receivedAt;
    return mkPurchase(amount, merchant, date);
  }
  return genericPurchaseFallback(all, receivedAt);
};

export const SBI: AlertParser = ({ subject, body, receivedAt }) => {
  const all = `${subject}\n${body}`;

  // Body is hard-wrapped between "Card" and "ending", so the gap between
  // "spent" and "at" must cross newlines — hence [\s\S]*? not .*?
  const mA =
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)[\s\S]*?spent[\s\S]*?at\s+([^\n.]+?)\s+on\s+(\d{1,2}[\s/\-][\w]{1,9}[\s/\-]\d{2,4})/i.exec(
      all
    );
  if (mA) {
    const amount = Number(mA[1].replace(/,/g, "")) * 100;
    const merchant = cleanSBIMerchant(mA[2]);
    const date = parseFlexibleDate(mA[3], receivedAt.getUTCFullYear()) || receivedAt;
    return mkPurchase(amount, merchant, date);
  }

  const mC =
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)[\s\S]*?spent[\s\S]*?on\s+(\d{1,2}[\s/\-][\w]{1,9}[\s/\-]\d{2,4})\s+at\s+([^\n.]+?)(?:\.|,|\n)/i.exec(
      all
    );
  if (mC) {
    const amount = Number(mC[1].replace(/,/g, "")) * 100;
    const date = parseFlexibleDate(mC[2], receivedAt.getUTCFullYear()) || receivedAt;
    const merchant = cleanSBIMerchant(mC[3]);
    return mkPurchase(amount, merchant, date);
  }

  return genericPurchaseFallback(all, receivedAt);
};

function cleanSBIMerchant(s: string): string {
  return s
    .replace(/^(?:RAZ|PYU|PAYU|BIL|IND|TLG|MPS|UPI|BIH)\s*\*\s*/i, "")
    .trim();
}

export const KOTAK: AlertParser = ({ subject, body, receivedAt }) => {
  const all = `${subject}\n${body}`;
  const m = /(?:used|spent).*?(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+at\s+([\w\s\-&'.]+?)\s+on\s+([\d\w/-]+)/i.exec(all);
  if (m) {
    const amount = Number(m[1].replace(/,/g, "")) * 100;
    const merchant = m[2].trim();
    const date = parseFlexibleDate(m[3], receivedAt.getUTCFullYear()) || receivedAt;
    return mkPurchase(amount, merchant, date);
  }
  return genericPurchaseFallback(all, receivedAt);
};

export const AMEX: AlertParser = ({ subject, body, receivedAt }) => {
  const all = `${subject}\n${body}`;
  const m = /(?:charge|spent).*?(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?).*?merchant[:\s]+([\w\s\-&'.]+?)(?:\.|,|\n)/i.exec(all);
  if (m) {
    const amount = Number(m[1].replace(/,/g, "")) * 100;
    const merchant = m[2].trim();
    return mkPurchase(amount, merchant, receivedAt);
  }
  return genericPurchaseFallback(all, receivedAt);
};

// HSBC body shape:
//   "your Credit card no ending with 8899,has been used for INR 1958.00
//    for payment to PAY*EAZYDINER PRIVATE on 11 Apr 2026 at 17:11."
//
// Currency precedes amount (INR), merchant comes after "for payment to",
// date is "DD MMM YYYY". Merchant often has a "PAY*" aggregator prefix.
export const HSBC: AlertParser = ({ subject, body, receivedAt }) => {
  const all = `${subject}\n${body}`;
  const m =
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)[\s\S]*?for\s+payment\s+to\s+([^\n]+?)\s+on\s+(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4})/i.exec(
      all
    );
  if (m) {
    const amount = Number(m[1].replace(/,/g, "")) * 100;
    const merchant = cleanHSBCMerchant(m[2]);
    const date =
      parseFlexibleDate(m[3], receivedAt.getUTCFullYear()) || receivedAt;
    return mkPurchase(amount, merchant, date);
  }
  return genericPurchaseFallback(all, receivedAt);
};

function cleanHSBCMerchant(s: string): string {
  return s
    .replace(/^(?:PAY|PYU|PAYU|RZP|BIL|IND|TLG|MPS|UPI|BIH)\s*\*\s*/i, "")
    .trim();
}

// Bank of Baroda (BOBCARD) body shape:
//   "your BOBCARD **3275 for a transaction of INR 1,399.00 at zeptonow
//    on 27-04-2026."
//
// Amount precedes merchant ("at <X>"), date is "DD-MM-YYYY".
export const BOBCARD: AlertParser = ({ subject, body, receivedAt }) => {
  const all = `${subject}\n${body}`;
  const m =
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)[\s\S]*?at\s+([^\n]+?)\s+on\s+(\d{1,2}[\s/\-][\w]{1,9}[\s/\-]\d{2,4})/i.exec(
      all
    );
  if (m) {
    const amount = Number(m[1].replace(/,/g, "")) * 100;
    const merchant = m[2].trim();
    const date =
      parseFlexibleDate(m[3], receivedAt.getUTCFullYear()) || receivedAt;
    return mkPurchase(amount, merchant, date);
  }
  return genericPurchaseFallback(all, receivedAt);
};

export const IDFC: AlertParser = ({ subject, body, receivedAt }) => {
  const all = `${subject}\n${body}`;
  const m =
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+spent\s+on\s+your\s+idfc[\s\S]*?at\s+([^\n]+?)\s+on\s+(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4})/i.exec(
      all
    );
  if (m) {
    const amount = Number(m[1].replace(/,/g, "")) * 100;
    const merchant = m[2].trim();
    const date =
      parseFlexibleDate(m[3], receivedAt.getUTCFullYear()) || receivedAt;
    return mkPurchase(amount, merchant, date);
  }
  return genericPurchaseFallback(all, receivedAt);
};

export const PARSERS: Record<string, AlertParser> = {
  "HDFC Bank": HDFC,
  "ICICI Bank": ICICI,
  "Axis Bank": AXIS,
  "SBI Card": SBI,
  "Kotak Mahindra Bank": KOTAK,
  "American Express": AMEX,
  "IDFC First Bank": IDFC,
  "HSBC": HSBC,
  "BOBCARD": BOBCARD,
};

function genericPurchaseFallback(
  body: string,
  receivedAt: Date
): ParsedTransaction | null {
  const amount = parseAmountToPaise(body);
  if (!amount) return null;

  const m =
    /\bat\s+([A-Za-z][\w\s\-&'.]+?)\s+(?:on|dated|@)/i.exec(body) ||
    /merchant[:\s]+([A-Za-z][\w\s\-&'.]+?)(?:\.|,|\n)/i.exec(body);
  const merchant = m ? m[1].trim() : "Unknown";

  const dm = /\bon\s+(\d{1,2}[\s/\-][\w]{3,9}[\s/\-]\d{2,4})/i.exec(body) ||
             /\bon\s+(\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4})/i.exec(body);
  let date = (dm && parseFlexibleDate(dm[1], receivedAt.getUTCFullYear())) || receivedAt;

  // Capture a standalone "at HH:MM(:SS)" anywhere in the alert (matches pfm's
  // genTimeRe) so the fallback also records the real time-of-day.
  const tm = /\bat\s+(\d{1,2}:\d{2}(?::\d{2})?)/i.exec(body);
  if (tm) date = combineDateTime(date, tm[1]);

  return mkPurchase(amount, merchant, date);
}

function mkPurchase(amount: number, merchant: string, date: Date): ParsedTransaction {
  return {
    amount,
    merchant: cleanMerchant(merchant),
    description: cleanMerchant(merchant),
    date,
    type: "PURCHASE" satisfies TransactionType,
  };
}

function cleanMerchant(s: string): string {
  return s
    .replace(/\s+/g, " ")
    .replace(/[*_]+/g, " ")
    .replace(/\s+(?:in|on|at)\s*$/i, "")
    .trim();
}
