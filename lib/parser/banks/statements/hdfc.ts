import type { ParsedStatement } from "@/lib/types";
import {
  PDF_AMT,
  parseIndianAmountToPaise,
  parseNamedDate,
  extractLast4Generic,
} from "./shared";

const BILLING_PERIOD_RE =
  /(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*,?\s+\d{4})\s*[-–]\s*(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*,?\s+\d{4})/;

const DUE_DATE_RE = /due\s*date\s*(\d{1,2}\s+\w+,?\s+\d{4})/i;
const TOTAL_DUE_RE = new RegExp("total\\s*amount\\s*due\\s*" + PDF_AMT, "i");
const MIN_DUE_RE = new RegExp("minimum\\s+due" + PDF_AMT, "i");
const AVAIL_CREDIT_RE = new RegExp("available\\s*credit\\s*limit\\s*" + PDF_AMT, "i");
const TOTAL_LIMIT_RE = new RegExp(
  "total\\s*credit\\s*limit\\s*(?:\\([^)]*\\))?\\s*" + PDF_AMT,
  "i"
);

const CREDIT_LIMITS_BLOCK_RE =
  /TOTAL\s*CREDIT\s*LIMIT\s*(?:\([^)]*\))?\s*AVAILABLE\s*CREDIT\s*LIMIT\s*AVAILABLE\s*CASH\s*LIMIT\s*[CcRr₹]?\s*([\d,]+\.?\d*)\s*[CcRr₹]?\s*([\d,]+\.?\d*)\s*[CcRr₹]?\s*([\d,]+\.?\d*)/i;

// Masked card number: leading digits, a run of masking chars (X or *), then the
// real last4. HDFC masks vary in length (526873XXXXXX2691, 00361010XXXX2195),
// so the digit/mask runs are flexible.
const CARD_NUMBER_RE = /\d{4,}[X*]{2,}(\d{4})/;
// Anchored on the "Credit Card No." label so we read the last4 from THAT field
// specifically — not some other masked/long number elsewhere in the (often
// column-jumbled) extracted text. Allows any glue between label and value.
const CARD_NUMBER_LABELED_RE =
  /Credit\s*Card\s*No\.?[\s\S]{0,120}?\d{4,}[X*]{2,}(\d{4})/i;
const CARD_NAME_RE = /(.+?)\s+Credit\s+Card\s+Statement/i;

export function isHDFCStatement(text: string): boolean {
  // IDFC statements mention HDFC IFSC in payment-instructions footers — guard.
  const head = text.slice(0, 800);
  if (/\bIDFC\b/i.test(head)) return false;
  return /HDFC\s*Bank/i.test(head) || /hdfcbank\.(?:net|com)/i.test(head);
}

export function parseHDFCStatement(text: string): ParsedStatement | null {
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
    const start = parseNamedDate(billing[1]);
    const end = parseNamedDate(billing[2]);
    if (start) {
      billingStart = start;
      statementDate = start;
      extracted++;
    }
    if (end) {
      billingEnd = end;
      extracted++;
    }
  }

  const due = DUE_DATE_RE.exec(text);
  if (due) {
    const d = parseNamedDate(due[1]);
    if (d) {
      dueDate = d;
      extracted++;
    }
  }

  const total = TOTAL_DUE_RE.exec(text);
  if (total) {
    const v = parseIndianAmountToPaise(total[1]);
    if (v != null) {
      totalDue = v;
      extracted++;
    }
  }

  const min = MIN_DUE_RE.exec(text);
  if (min) {
    const v = parseIndianAmountToPaise(min[1]);
    if (v != null) {
      minDue = v;
      extracted++;
    }
  }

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
  if (creditLimit == null) {
    const m = TOTAL_LIMIT_RE.exec(text);
    if (m) creditLimit = parseIndianAmountToPaise(m[1]) || undefined;
  }
  if (availableCredit == null) {
    const m = AVAIL_CREDIT_RE.exec(text);
    if (m) availableCredit = parseIndianAmountToPaise(m[1]) || undefined;
  }

  const cn = CARD_NAME_RE.exec(text);
  if (cn) {
    let name = cn[1].trim();
    if (name.length <= 60 && !name.includes("\n")) {
      name = name.replace(/^HDFC\s+Bank\s*/i, "").trim();
      if (name) cardName = name;
    }
  }

  // Prefer the value tied to the "Credit Card No." label (correct even when the
  // extracted text is column-jumbled); fall back to the first masked number,
  // then the generic patterns.
  const labeled = CARD_NUMBER_LABELED_RE.exec(text);
  if (labeled) last4 = labeled[1];
  if (!last4) {
    const card = CARD_NUMBER_RE.exec(text);
    if (card) last4 = card[1];
  }
  if (!last4) last4 = extractLast4Generic(text);

  if (extracted === 0 && !last4) return null;
  if (!last4) return null;

  return {
    cardIssuer: "HDFC Bank",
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
