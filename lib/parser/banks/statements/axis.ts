// Axis Bank credit card statement PDF parser.
//
// Layout cues:
//   - Billing period: "12/10/2025 - 10/11/2025" (DD/MM/YYYY)
//   - Due date: stand-alone DD/MM/YYYY immediately after billing period
//   - Amounts: "24,881.36   Dr" / "498.00   Dr"
//   - Card: "533467******1285" (6+4 with asterisks)
//   - Credit limits: 3 amounts on consecutive lines after card number line.

import type { ParsedStatement } from "@/lib/types";
import {
  parseIndianAmountToPaise,
  parseDDMMYYYYDate,
  extractLast4Generic,
} from "./shared";

const BILLING_PERIOD_RE = /(\d{2}\/\d{2}\/\d{4})\s*[-–]\s*(\d{2}\/\d{2}\/\d{4})/;
const DUE_DATE_RE =
  /\d{2}\/\d{2}\/\d{4}\s*[-–]\s*\d{2}\/\d{2}\/\d{4}\s*\n\s*(\d{2}\/\d{2}\/\d{4})/;
const AMT_DR_RE = /([\d,]+\.\d{2})\s+Dr/g;
const CARD_NUMBER_RE = /\d{4,6}\*{2,}(\d{4})/;
const CREDIT_LIMITS_BLOCK_RE =
  /\d{4,6}\*{2,}\d{4}\s*\n\s*([\d,]+\.\d{2})\s*\n\s*([\d,]+\.\d{2})\s*\n\s*([\d,]+\.\d{2})/;

export function isAxisStatement(text: string): boolean {
  const head = text.slice(0, 800);
  return /Axis\s*Bank/i.test(head) || /axisbank\.com/i.test(head);
}

export function parseAxisStatement(text: string): ParsedStatement | null {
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

  const billing = BILLING_PERIOD_RE.exec(text);
  if (billing) {
    const s = parseDDMMYYYYDate(billing[1]);
    const e = parseDDMMYYYYDate(billing[2]);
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

  const due = DUE_DATE_RE.exec(text);
  if (due) {
    const d = parseDDMMYYYYDate(due[1]);
    if (d) {
      dueDate = d;
      extracted++;
    }
  }

  // First two "<amount> Dr" mentions are total due + min due
  const drMatches = [...text.matchAll(AMT_DR_RE)];
  if (drMatches.length >= 2) {
    const a = parseIndianAmountToPaise(drMatches[0][1]);
    const b = parseIndianAmountToPaise(drMatches[1][1]);
    if (a != null && b != null) {
      totalDue = Math.max(a, b);
      minDue = Math.min(a, b);
      extracted += 2;
    }
  }

  const limits = CREDIT_LIMITS_BLOCK_RE.exec(text);
  if (limits) {
    const tl = parseIndianAmountToPaise(limits[1]);
    const ac = parseIndianAmountToPaise(limits[2]);
    if (tl != null) {
      creditLimit = tl;
      extracted++;
    }
    if (ac != null) {
      availableCredit = ac;
      extracted++;
    }
  }

  const cn = /(.+?)\s+Credit\s+Card\s+Statement/i.exec(text);
  if (cn) {
    let name = cn[1].trim();
    if (name.length <= 60 && !name.includes("\n")) {
      name = name.replace(/\s*Axis\s+Bank\s*/i, " ").trim();
      if (name) cardName = name;
    }
  }

  const card = CARD_NUMBER_RE.exec(text);
  if (card) last4 = card[1];
  if (!last4) last4 = extractLast4Generic(text);

  // Transactions intentionally not parsed here — they come from alert emails.
  if (extracted === 0 && !last4) return null;
  if (!last4) return null;

  return {
    cardIssuer: "Axis Bank",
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
