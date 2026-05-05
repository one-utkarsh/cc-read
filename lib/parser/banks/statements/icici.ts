// ICICI Bank credit card statement PDF parser.
//
// Layout cues:
//   - ₹ symbol comes through extracted text as "Á" or "À" or backtick.
//   - Two-date concatenation: "February 28, 2026March 18, 2026" — first is
//     statement date, second is payment due date (no separator!).
//   - Credit summary block: 4 amounts in a row after run-together labels:
//     "Credit Limit (Including cash)Available Credit (Including cash)Cash LimitAvailable Cash
//      Á3,50,000.00Á2,43,224.00Á35,000.00Á24,500.00"
//   - Card number: "5241XXXXXXXX7000"

import type { ParsedStatement } from "@/lib/types";
import {
  parseIndianAmountToPaise,
  parseFullMonthDate,
  extractLast4Generic,
} from "./shared";

const TWO_DATE_RE = /(\w+\s+\d{1,2},?\s+\d{4})(\w+\s+\d{1,2},?\s+\d{4})/;
const DUE_DATE_RE =
  /payment\s+due\s+date\s*[\n:]*\s*(\w+\s+\d{1,2},?\s+\d{4})/i;

const STMT_PERIOD_RE =
  /statement\s+period\s*[:\s]+(\w+\s+\d{1,2},?\s+\d{4})\s+(?:to|-|–)\s+(\w+\s+\d{1,2},?\s+\d{4})/i;

const ICICI_AMT = "[ÁÀ`CcRr₹]\\s*([\\d,]+\\.\\d{2})";

const CREDIT_LIMITS_BLOCK_RE = new RegExp(
  "credit\\s+limit\\s*\\(.*?\\)\\s*available\\s+credit\\s*\\(.*?\\)\\s*cash\\s+limit\\s*available\\s+cash\\s*" +
    ICICI_AMT +
    "\\s*" +
    ICICI_AMT +
    "\\s*" +
    ICICI_AMT +
    "\\s*" +
    ICICI_AMT,
  "i"
);

const CARD_NUMBER_RE = /(\d{4})X{2,}(\d{4})/;

export function isICICIStatement(text: string): boolean {
  const head = text.slice(0, 800);
  return /ICICI\s*Bank/i.test(head) || /icicibank\.com/i.test(head);
}

export function parseICICIStatement(text: string): ParsedStatement | null {
  let extracted = 0;
  let billingStart: Date | undefined;
  let billingEnd: Date | undefined;
  let statementDate: Date = new Date();
  let dueDate: Date | undefined;
  let totalDue: number | undefined;
  let minDue: number | undefined;
  let creditLimit: number | undefined;
  let availableCredit: number | undefined;
  let cardName: string | undefined;
  let last4 = "";

  // Statement period
  const period = STMT_PERIOD_RE.exec(text);
  if (period) {
    const s = parseFullMonthDate(period[1]);
    const e = parseFullMonthDate(period[2]);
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

  // Due date — explicit or two-date trick
  const explicit = DUE_DATE_RE.exec(text);
  if (explicit) {
    const d = parseFullMonthDate(explicit[1]);
    if (d) {
      dueDate = d;
      extracted++;
    }
  } else {
    const two = TWO_DATE_RE.exec(text);
    if (two) {
      const stmt = parseFullMonthDate(two[1]);
      const due = parseFullMonthDate(two[2]);
      if (stmt && !billingStart) {
        statementDate = stmt;
        billingStart = stmt;
        extracted++;
      }
      if (due) {
        dueDate = due;
        extracted++;
      }
    }
  }

  // Total due / min due — first two ₹-prefixed amounts in the document.
  const allAmounts = [...text.matchAll(new RegExp(ICICI_AMT, "g"))];
  if (allAmounts.length >= 2) {
    const a = parseIndianAmountToPaise(allAmounts[0][1]);
    const b = parseIndianAmountToPaise(allAmounts[1][1]);
    if (a != null && b != null) {
      totalDue = Math.max(a, b);
      minDue = Math.min(a, b);
      extracted += 2;
    }
  }

  // Credit limits block
  const block = CREDIT_LIMITS_BLOCK_RE.exec(text);
  if (block) {
    const tl = parseIndianAmountToPaise(block[1]);
    const ac = parseIndianAmountToPaise(block[2]);
    if (tl != null) {
      creditLimit = tl;
      extracted++;
    }
    if (ac != null) {
      availableCredit = ac;
      extracted++;
    }
  }

  // Card name
  const cnRe = /(?:Retail[_\s]+)?(\w[\w\s]*?)\s*(?:\n\s*)?CREDIT\s+CARD\s+STATEMENT/i;
  const cnMatch = cnRe.exec(text);
  if (cnMatch) {
    const n = cnMatch[1].trim();
    if (n && n.length <= 60 && !/icici/i.test(n)) cardName = n;
  }

  // Last 4
  const card = CARD_NUMBER_RE.exec(text);
  if (card) last4 = card[2];
  if (!last4) last4 = extractLast4Generic(text);

  // Transactions intentionally not parsed here — they come from alert emails.
  if (extracted === 0 && !last4) return null;
  if (!last4) return null;

  return {
    cardIssuer: "ICICI Bank",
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
