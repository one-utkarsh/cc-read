// Regex-based parser for credit card statements (PDF text or HTML email body).
// If the result is sparse (missing last4 OR < 3 transactions), the caller falls back to Gemini.

import { detectIssuerFromText, detectNetwork } from "@/lib/parser/issuer";
import { extractLast4 } from "@/lib/parser/amount";
import { parseFlexibleDate } from "@/lib/parser/dates";
import type { ParsedStatement, ParsedTransaction, TransactionType } from "@/lib/types";

export function parseStatementText(text: string): ParsedStatement | null {
  const issuer = detectIssuerFromText(text);
  const last4 = extractLast4(text);
  if (!issuer || !last4) return null;

  const network = detectNetwork(text);
  const totalDue = findLabelAmount(text, [
    "total amount due",
    "total dues",
    "amount due",
    "total payment due",
  ]);
  const minDue = findLabelAmount(text, [
    "minimum amount due",
    "minimum payment due",
    "min amount due",
  ]);
  const creditLimit = findLabelAmount(text, ["credit limit", "total credit limit"]);
  const availableCredit = findLabelAmount(text, [
    "available credit limit",
    "available credit",
  ]);
  const dueDate = findLabelDate(text, ["payment due date", "due date"]);
  const statementDate = findLabelDate(text, [
    "statement date",
    "statement generation date",
    "bill date",
  ]);

  const txns = extractTransactionLines(text);

  return {
    cardIssuer: issuer,
    last4,
    cardNetwork: network,
    statementDate: statementDate || undefined,
    totalDue: totalDue || undefined,
    minDue: minDue || undefined,
    creditLimit: creditLimit || undefined,
    availableCredit: availableCredit || undefined,
    dueDate: dueDate || undefined,
    transactions: txns,
  };
}

function findLabelAmount(text: string, labels: string[]): number | null {
  for (const label of labels) {
    const re = new RegExp(
      `${escape(label)}[\\s:.\\-]*?(?:rs\\.?|inr|₹)?\\s*([\\d,]+(?:\\.\\d{1,2})?)`,
      "i"
    );
    const m = re.exec(text);
    if (m) {
      const n = Number(m[1].replace(/,/g, ""));
      if (Number.isFinite(n)) return Math.round(n * 100);
    }
  }
  return null;
}

function findLabelDate(text: string, labels: string[]): Date | null {
  for (const label of labels) {
    const re = new RegExp(
      `${escape(label)}[\\s:.\\-]*([\\d]{1,2}[\\s/\\-][\\w]{3,9}[\\s/\\-][\\d]{2,4}|[\\d]{1,2}[/\\-][\\d]{1,2}[/\\-][\\d]{2,4})`,
      "i"
    );
    const m = re.exec(text);
    if (m) {
      const d = parseFlexibleDate(m[1]);
      if (d) return d;
    }
  }
  return null;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Look for lines like:
//   12/04/2026  AMAZON IN PURCHASE       1,234.56
//   12-Apr-26   AMZN MKTPLACE             1,234.56 Cr
function extractTransactionLines(text: string): ParsedTransaction[] {
  const out: ParsedTransaction[] = [];
  const lines = text.split(/\r?\n/);
  const lineRe =
    /^\s*(\d{1,2}[\/\-][\w]{3,9}[\/\-]\d{2,4}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\s+(.+?)\s+([\d,]+\.\d{2})\s*(cr|dr)?\s*$/i;

  for (const line of lines) {
    const m = lineRe.exec(line);
    if (!m) continue;
    const date = parseFlexibleDate(m[1]);
    if (!date) continue;
    const desc = m[2].replace(/\s+/g, " ").trim();
    if (desc.length < 2) continue;
    let amount = Math.round(Number(m[3].replace(/,/g, "")) * 100);
    if (!Number.isFinite(amount)) continue;
    const cr = (m[4] || "").toLowerCase() === "cr";
    let type: TransactionType = "PURCHASE";
    if (cr) {
      type = /payment\s*received|received\s*-?\s*thank/i.test(desc)
        ? "PAYMENT"
        : "REFUND";
      amount = -amount;
    }
    out.push({
      date,
      amount,
      description: desc,
      merchant: desc,
      type,
    });
  }
  return out;
}
