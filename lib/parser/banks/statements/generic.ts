// Generic / fallback PDF statement parser. Used when the issuer doesn't
// match any of the bank-specific parsers, or as an extra attempt before LLM.

import type { ParsedStatement } from "@/lib/types";
import { detectIssuerFromText } from "@/lib/parser/issuer";
import {
  PDF_AMT,
  parseIndianAmountToPaise,
  parseDDMMYYYYDate,
  parseNamedDate,
  parsePDFDate,
  extractLast4Generic,
  extractGenericCardName,
} from "./shared";

const NAMED_BILLING_RE =
  /(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*,?\s+\d{4})\s*[-–]\s*(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*,?\s+\d{4})/;
const DDMM_BILLING_RE =
  /(\d{2}\/\d{2}\/\d{4})\s*[-–]\s*(\d{2}\/\d{2}\/\d{4})/;

const TOTAL_DUE_RE = new RegExp(
  "total\\s*(?:amount\\s*)?due\\s*" + PDF_AMT,
  "i"
);
const MIN_DUE_RE = new RegExp("minimum\\s+due" + PDF_AMT, "i");
const CREDIT_LIMIT_RE = new RegExp(
  "(?:total\\s+)?credit\\s+limit\\s*(?:\\([^)]*\\))?\\s*" + PDF_AMT,
  "i"
);
const AVAIL_CREDIT_RE = new RegExp(
  "available\\s*credit\\s*(?:limit)?\\s*" + PDF_AMT,
  "i"
);
const DUE_DATE_RE =
  /(?:payment\s+)?due\s+date\s*[:.]?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}\s+\w+,?\s+\d{2,4})/i;

export function parseGenericStatement(text: string): ParsedStatement | null {
  let extracted = 0;
  let billingStart: Date | undefined;
  let billingEnd: Date | undefined;
  let statementDate: Date = new Date();
  let dueDate: Date | undefined;
  let totalDue: number | undefined;
  let minDue: number | undefined;
  let creditLimit: number | undefined;
  let availableCredit: number | undefined;

  const named = NAMED_BILLING_RE.exec(text);
  if (named) {
    const s = parseNamedDate(named[1]);
    const e = parseNamedDate(named[2]);
    if (s) {
      billingStart = s;
      statementDate = s;
      extracted++;
    }
    if (e) {
      billingEnd = e;
      extracted++;
    }
  } else {
    const ddmm = DDMM_BILLING_RE.exec(text);
    if (ddmm) {
      const s = parseDDMMYYYYDate(ddmm[1]);
      const e = parseDDMMYYYYDate(ddmm[2]);
      if (s) {
        billingStart = s;
        statementDate = s;
        extracted++;
      }
      if (e) {
        billingEnd = e;
        extracted++;
      }
    }
  }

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

  const cardName = extractGenericCardName(text);
  const last4 = extractLast4Generic(text);
  const issuer = detectIssuerFromText(text) || "Unknown Bank";

  // Transactions intentionally not parsed here — they come from alert emails.
  if (extracted === 0 && !last4) return null;
  if (!last4) return null;

  return {
    cardIssuer: issuer,
    last4,
    cardNetwork: "UNKNOWN",
    cardName,
    statementDate,
    billingStart,
    billingEnd,
    totalDue,
    minDue,
    creditLimit,
    availableCredit,
    dueDate,
    transactions: [],
  };
}
