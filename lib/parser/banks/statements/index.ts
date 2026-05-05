// Statement parser router. Detects the issuer from text content, then
// delegates to the per-bank parser. Falls back to a generic parser.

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

/**
 * Try every parser that recognizes the text. Returns the first non-null result.
 * Each parser is independent — if HDFC returns null, we try ICICI, Axis, SBI,
 * then generic. This way a misdetected issuer doesn't lose the data.
 */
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

  // No bank fingerprint matched (or all matched parsers returned null).
  // Try the generic parser as last regex-only attempt before LLM fallback.
  const g = parseGenericStatement(text);
  return { issuer: tried.join("/") || "Unknown", parsed: g };
}

/**
 * Decide if the regex result has the FULL card metadata. If anything is
 * missing, the worker falls through to Gemini.
 *
 * "Complete" means ALL of these are present:
 *   - last4
 *   - a recognized issuer (not "Unknown Bank")
 *   - totalDue
 *   - creditLimit
 *   - minDue
 *   - dueDate
 *
 * If even one is missing → Gemini fallback fires.
 *
 * Statements never carry transactions here — those come from alert emails.
 */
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
