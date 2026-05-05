// Per-bank transaction alert parsers.
// Each parser receives the raw email body (text, lower-cased separately as needed)
// and the email "received" date (Date), and returns either a ParsedTransaction or null.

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

export const HDFC: AlertParser = ({ subject, body, receivedAt }) => {
  // HDFC has at least two transaction-alert shapes:
  //
  // Shape A (legacy "spent on"):
  //   "You've spent Rs.1,234.56 on HDFC Bank Credit Card xx1234 at AMAZON on 12-04-2026"
  //
  // Shape B (newer "debited from / towards"; common on co-branded cards):
  //   "Rs.141.00 is debited from your HDFC Bank Credit Card ending 2691
  //    towards PYU*Swiggy Food on 14 Apr, 2026 at 22:13:27."
  //
  // We try B first (more specific), then A, then generic fallback.
  const all = `${subject}\n${body}`;

  // Shape B
  const mB =
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+is\s+debited[\s\S]*?towards\s+([^\n]+?)\s+on\s+(\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{2,4})/i.exec(
      all
    );
  if (mB) {
    const amount = Number(mB[1].replace(/,/g, "")) * 100;
    const merchant = cleanHDFCMerchant(mB[2]);
    const date = parseFlexibleDate(mB[3], receivedAt.getUTCFullYear()) || receivedAt;
    return mkPurchase(amount, merchant, date);
  }

  // Shape A
  const mA =
    /spent\s+(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+on\s+hdfc.*?(?:at|on)\s+([\w\s\-&'.]+?)\s+on\s+([\d/-]+)/i.exec(
      all
    );
  if (mA) {
    const amount = Number(mA[1].replace(/,/g, "")) * 100;
    const merchant = cleanHDFCMerchant(mA[2]);
    const date = parseFlexibleDate(mA[3], receivedAt.getUTCFullYear()) || receivedAt;
    return mkPurchase(amount, merchant, date);
  }

  return genericPurchaseFallback(all, receivedAt);
};

// Strip payment-processor prefixes like "PYU*", "PAYU*", "IND*", "BIL*",
// "RZP*" that show up before the merchant name on co-branded cards.
function cleanHDFCMerchant(s: string): string {
  return s
    .replace(/^(?:PYU|PAYU|RZP|BIL|IND|TLG|MPS|UPI|BIH)\s*\*\s*/i, "")
    .trim();
}

export const ICICI: AlertParser = ({ subject, body, receivedAt }) => {
  // "Transaction alert for your ICICI Bank Credit Card xx1234. Rs.1,234.56 spent on 12-Apr-2026 at AMAZON."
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
  // "Thanks for using your Axis Bank Credit Card xx1234 for INR 1,234.56 at AMAZON on 12/04/2026."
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
  // "Rs.1,234.56 spent on your SBI Credit Card ending 1234 at AMAZON on 12-Apr-26"
  const all = `${subject}\n${body}`;
  const m = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+spent.*?at\s+([\w\s\-&'.]+?)\s+on\s+([\d\w/-]+)/i.exec(all);
  if (m) {
    const amount = Number(m[1].replace(/,/g, "")) * 100;
    const merchant = m[2].trim();
    const date = parseFlexibleDate(m[3], receivedAt.getUTCFullYear()) || receivedAt;
    return mkPurchase(amount, merchant, date);
  }
  return genericPurchaseFallback(all, receivedAt);
};

export const KOTAK: AlertParser = ({ subject, body, receivedAt }) => {
  // "Your Kotak Credit Card xx1234 was used for Rs.1,234.56 at AMAZON on 12-Apr-2026"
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
  // "A charge of INR 1,234.56 was made on your American Express Card. Merchant: AMAZON"
  const all = `${subject}\n${body}`;
  const m = /(?:charge|spent).*?(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?).*?merchant[:\s]+([\w\s\-&'.]+?)(?:\.|,|\n)/i.exec(all);
  if (m) {
    const amount = Number(m[1].replace(/,/g, "")) * 100;
    const merchant = m[2].trim();
    return mkPurchase(amount, merchant, receivedAt);
  }
  return genericPurchaseFallback(all, receivedAt);
};

// IDFC FIRST Bank typical alert:
//   "INR 125.00 spent on your IDFC FIRST BANK Credit Card ending XX5712
//    at MA0IOD6WB on 24 APR 2026. Available Limit: INR 223490.79."
//
// Notes:
// - Currency precedes amount: "INR 125.00".
// - Merchant can be anything — sometimes a clean name ("AMAZON"), sometimes
//   a raw MID code ("MA0IOD6WB"). We capture whatever sits between "at" and
//   "on <date>".
// - Date format is "DD MMM YYYY" (uppercase month).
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
};

// Fallback: try to find amount + merchant + date in any unrecognized format.
function genericPurchaseFallback(
  body: string,
  receivedAt: Date
): ParsedTransaction | null {
  const amount = parseAmountToPaise(body);
  if (!amount) return null;

  // Best-effort merchant: "at <X> on" pattern
  const m =
    /\bat\s+([A-Za-z][\w\s\-&'.]+?)\s+(?:on|dated|@)/i.exec(body) ||
    /merchant[:\s]+([A-Za-z][\w\s\-&'.]+?)(?:\.|,|\n)/i.exec(body);
  const merchant = m ? m[1].trim() : "Unknown";

  // Date: try to find a date in the body, else fall back to email date
  const dm = /\bon\s+(\d{1,2}[\s/\-][\w]{3,9}[\s/\-]\d{2,4})/i.exec(body) ||
             /\bon\s+(\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4})/i.exec(body);
  const date = (dm && parseFlexibleDate(dm[1], receivedAt.getUTCFullYear())) || receivedAt;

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
