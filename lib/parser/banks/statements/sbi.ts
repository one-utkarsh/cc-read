// SBI Card credit card statement PDF parser.

import type { ParsedStatement } from "@/lib/types";
import {
  PDF_AMT,
  parseIndianAmountToPaise,
  parsePDFDate,
  extractLast4Generic,
  extractGenericCardName,
} from "./shared";

const TOTAL_DUE_RE = new RegExp(
  "total\\s*amount\\s*due\\s*" + PDF_AMT,
  "i"
);
const MIN_DUE_RE = new RegExp("minimum\\s+amount\\s+due\\s*" + PDF_AMT, "i");
const CREDIT_LIMIT_RE = new RegExp(
  "credit\\s+limit\\s*(?:\\([^)]*\\))?\\s*" + PDF_AMT,
  "i"
);
const AVAIL_CREDIT_RE = new RegExp(
  "available\\s+credit\\s+limit\\s*" + PDF_AMT,
  "i"
);
const DUE_DATE_RE =
  /payment\s+due\s+date\s*[:\s]*\s*(\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4}|\d{1,2}\s+\w+,?\s+\d{2,4})/i;

export function isSBIStatement(text: string): boolean {
  const head = text.slice(0, 800);
  return /SBI\s*Card/i.test(head) || /sbicard\.com/i.test(head);
}

export function parseSBIStatement(text: string): ParsedStatement | null {
  let extracted = 0;
  const statementDate: Date = new Date();
  let dueDate: Date | undefined;
  let totalDue: number | undefined;
  let minDue: number | undefined;
  let creditLimit: number | undefined;
  let availableCredit: number | undefined;
  let cardName: string | undefined;

  const total = TOTAL_DUE_RE.exec(text);
  if (total) {
    totalDue = parseIndianAmountToPaise(total[1]) || undefined;
    if (totalDue != null) extracted++;
  }
  const min = MIN_DUE_RE.exec(text);
  if (min) {
    minDue = parseIndianAmountToPaise(min[1]) || undefined;
    if (minDue != null) extracted++;
  }
  const limit = CREDIT_LIMIT_RE.exec(text);
  if (limit) {
    creditLimit = parseIndianAmountToPaise(limit[1]) || undefined;
    if (creditLimit != null) extracted++;
  }
  const avail = AVAIL_CREDIT_RE.exec(text);
  if (avail) {
    availableCredit = parseIndianAmountToPaise(avail[1]) || undefined;
    if (availableCredit != null) extracted++;
  }
  const due = DUE_DATE_RE.exec(text);
  if (due) {
    const d = parsePDFDate(due[1]);
    if (d) {
      dueDate = d;
      extracted++;
    }
  }

  cardName = extractGenericCardName(text);
  const last4 = extractLast4Generic(text);

  // Transactions intentionally not parsed here — they come from alert emails.
  if (extracted === 0 && !last4) return null;
  if (!last4) return null;

  return {
    cardIssuer: "SBI Card",
    last4,
    cardNetwork: "UNKNOWN",
    cardName,
    statementDate,
    totalDue,
    minDue,
    creditLimit,
    availableCredit,
    dueDate,
    transactions: [],
  };
}
