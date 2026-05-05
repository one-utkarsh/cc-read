import { detectIssuerFromSender, detectIssuerFromText } from "@/lib/parser/issuer";
import { extractLast4 } from "@/lib/parser/amount";
import { PARSERS } from "@/lib/parser/banks";
import type { ParsedTransaction, TransactionType } from "@/lib/types";
import { parseAmountToPaise } from "@/lib/parser/amount";
import { parseFlexibleDate } from "@/lib/parser/dates";

export interface AlertParseResult {
  txn: ParsedTransaction | null;
  issuer: string | null;
  last4: string | null;
}

export function parseTransactionAlert(opts: {
  from: string;
  subject: string;
  body: string;
  receivedAt: Date;
}): AlertParseResult {
  const issuer =
    detectIssuerFromSender(opts.from) || detectIssuerFromText(`${opts.subject}\n${opts.body}`);
  const last4 = extractLast4(`${opts.subject}\n${opts.body}`);

  const parser = issuer ? PARSERS[issuer] : null;
  if (parser) {
    const txn = parser({
      subject: opts.subject,
      body: opts.body,
      receivedAt: opts.receivedAt,
      last4: last4 || undefined,
    });
    if (txn) return { txn, issuer, last4 };
  }

  // Generic fallback
  const all = `${opts.subject}\n${opts.body}`;
  const amt = parseAmountToPaise(all);
  if (!amt) return { txn: null, issuer, last4 };

  const dm = /\bon\s+(\d{1,2}[\s/\-][\w]{3,9}[\s/\-]\d{2,4})/i.exec(all) ||
             /\bon\s+(\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4})/i.exec(all);
  const date = (dm && parseFlexibleDate(dm[1], opts.receivedAt.getUTCFullYear())) || opts.receivedAt;
  const mm =
    /\bat\s+([A-Za-z][\w\s\-&'.]+?)\s+(?:on|dated|@)/i.exec(all) ||
    /merchant[:\s]+([A-Za-z][\w\s\-&'.]+?)(?:\.|,|\n)/i.exec(all);
  const merchant = mm ? mm[1].trim() : "Unknown";
  let type: TransactionType = "PURCHASE";
  const lower = all.toLowerCase();
  if (lower.includes("payment received") || lower.includes("payment of")) type = "PAYMENT";
  if (lower.includes("refund") || lower.includes("reversal")) type = "REFUND";

  return {
    issuer,
    last4,
    txn: {
      amount: type === "PAYMENT" || type === "REFUND" ? -amt : amt,
      merchant,
      description: merchant,
      date,
      type,
    },
  };
}
