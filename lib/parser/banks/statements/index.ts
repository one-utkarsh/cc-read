import type { ParsedStatement } from "@/lib/types";
import { isHDFCStatement, parseHDFCStatement } from "./hdfc";
import { isICICIStatement, parseICICIStatement } from "./icici";
import { isAxisStatement, parseAxisStatement } from "./axis";
import { isSBIStatement, parseSBIStatement } from "./sbi";
import { parseGenericStatement } from "./generic";

export interface BankParseAttempt {
  issuer: string;
  parsed: ParsedStatement | null;
}

// Try parsers in order; a non-null result wins. If a fingerprint matches but
// the parser returns null, fall through to the next bank rather than failing —
// this protects against the IDFC-mentions-HDFC-IFSC type misdetection.
export function parseStatementByBank(text: string): BankParseAttempt {
  const tried: string[] = [];

  if (isHDFCStatement(text)) {
    tried.push("HDFC");
    const r = parseHDFCStatement(text);
    if (r) return { issuer: "HDFC Bank", parsed: r };
  }
  if (isICICIStatement(text)) {
    tried.push("ICICI");
    const r = parseICICIStatement(text);
    if (r) return { issuer: "ICICI Bank", parsed: r };
  }
  if (isAxisStatement(text)) {
    tried.push("Axis");
    const r = parseAxisStatement(text);
    if (r) return { issuer: "Axis Bank", parsed: r };
  }
  if (isSBIStatement(text)) {
    tried.push("SBI");
    const r = parseSBIStatement(text);
    if (r) return { issuer: "SBI Card", parsed: r };
  }

  const g = parseGenericStatement(text);
  return { issuer: tried.join("/") || "Unknown", parsed: g };
}

// Used to decide whether to fall through to the Gemini fallback.
export function isStatementComplete(s: ParsedStatement | null): boolean {
  if (!s) return false;
  if (!s.last4) return false;
  if (!s.cardIssuer || s.cardIssuer === "Unknown Bank") return false;
  if (s.totalDue == null) return false;
  if (s.creditLimit == null) return false;
  if (s.minDue == null) return false;
  if (s.dueDate == null) return false;
  return true;
}

// Lists exactly which required fields are missing, so logs can say WHY we fell
// through to the Gemini fallback (mirrors pfm's MissingFields). Keep the checks
// in sync with isStatementComplete above.
export function missingStatementFields(s: ParsedStatement | null): string[] {
  if (!s) return ["all"];
  const miss: string[] = [];
  if (!s.last4) miss.push("last4");
  if (!s.cardIssuer || s.cardIssuer === "Unknown Bank") miss.push("issuer");
  if (s.totalDue == null) miss.push("total_due");
  if (s.minDue == null) miss.push("min_due");
  if (s.creditLimit == null) miss.push("credit_limit");
  if (s.dueDate == null) miss.push("due_date");
  return miss;
}
