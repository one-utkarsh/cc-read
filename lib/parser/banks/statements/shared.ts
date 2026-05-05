// Shared helpers used by every bank's statement parser.
//
// Why the weird characters in regexes? PDF text extraction garbles the rupee
// symbol ₹ into different characters depending on the font/encoder used:
//   - HDFC PDFs: ₹ shows up as "C" or "c"
//   - ICICI PDFs: ₹ shows up as "Á" / "À" / backtick
//   - Axis PDFs: ₹ is usually preserved or omitted
// So our amount patterns accept any of these as the optional prefix.

import type { ParsedTransaction, TransactionType } from "@/lib/types";

/** Optional rupee-prefix character class. Order matters — backtick last. */
export const PDF_AMT_PREFIX = "[CcÁÀRr₹\\`]?\\s*";

/** Capture group for an Indian-format amount, e.g. 1,23,456.78 */
export const PDF_AMT_GROUP = "([\\d,]+\\.?\\d*)";

/** Combined: optional prefix + amount group. */
export const PDF_AMT = PDF_AMT_PREFIX + PDF_AMT_GROUP;

/** Convert "1,23,456.78" → 12345678 paise. */
export function parseIndianAmountToPaise(s: string): number | null {
  if (!s) return null;
  const cleaned = s.replace(/,/g, "").trim();
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

const MONTHS_LOWER: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

/** Parse "12 Apr 2026", "12 April, 2026", "12-Apr-2026", "12/Apr/2026". */
export function parseNamedDate(s: string): Date | null {
  if (!s) return null;
  const m = /(\d{1,2})[\s/\-,]+([A-Za-z]{3,9})[\s/\-,]+(\d{2,4})/.exec(s.trim());
  if (!m) return null;
  const day = parseInt(m[1], 10);
  const mon = MONTHS_LOWER[m[2].toLowerCase()];
  let year = parseInt(m[3], 10);
  if (year < 100) year += 2000;
  if (mon == null) return null;
  return new Date(Date.UTC(year, mon, day));
}

/** Parse "April 12, 2026", "April 12 2026". */
export function parseFullMonthDate(s: string): Date | null {
  if (!s) return null;
  const m = /([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/.exec(s.trim());
  if (!m) return null;
  const mon = MONTHS_LOWER[m[1].toLowerCase()];
  const day = parseInt(m[2], 10);
  const year = parseInt(m[3], 10);
  if (mon == null) return null;
  return new Date(Date.UTC(year, mon, day));
}

/** Parse "12/04/2026", "12-04-2026" (DD/MM/YYYY — Indian convention). */
export function parseDDMMYYYYDate(s: string): Date | null {
  if (!s) return null;
  const m = /(\d{1,2})[/\-](\d{1,2})[/\-](\d{2,4})/.exec(s.trim());
  if (!m) return null;
  const day = parseInt(m[1], 10);
  const mon = parseInt(m[2], 10) - 1;
  let year = parseInt(m[3], 10);
  if (year < 100) year += 2000;
  if (day < 1 || day > 31 || mon < 0 || mon > 11) return null;
  return new Date(Date.UTC(year, mon, day));
}

/** Try every flexible date format. */
export function parsePDFDate(s: string): Date | null {
  return parseNamedDate(s) || parseFullMonthDate(s) || parseDDMMYYYYDate(s);
}

/** Generic last-4 extractor used as fallback by all parsers. */
export function extractLast4Generic(text: string): string {
  const patterns = [
    /\d{4}X{2,}(\d{4})/, // ICICI: 5241XXXXXXXX7000
    /\d{4,}\*{2,}(\d{4})/, // Axis: 533467******1285
    /\d{4,}X{2,}\d{4}.*?(\d{4})/i,
    /card\s+ending\s+(?:in\s+)?(\d{4})/i,
    /ending\s+(?:in\s+|with\s+)?(\d{4})/i,
    /xx\s*(\d{4})/i,
  ];
  for (const p of patterns) {
    const m = p.exec(text);
    if (m) return m[1];
  }
  return "";
}

/** Detect card network from text + issuer hint. */
export function detectNetwork(
  last4: string,
  issuer: string
): "VISA" | "MASTERCARD" | "RUPAY" | "AMEX" | "DINERS" | "UNKNOWN" {
  const i = issuer.toLowerCase();
  if (i.includes("amex") || i.includes("american express")) return "AMEX";
  // First-digit heuristic on Indian cards:
  //   3 → AMEX/Diners
  //   4 → Visa
  //   5 / 2221-2720 → Mastercard
  //   6 → Rupay
  if (last4 && /^\d{4}$/.test(last4)) {
    const first = last4.charAt(0);
    // We don't actually know the *first* digit of the card from last4 — so this
    // is a no-op. Keep as UNKNOWN unless the issuer name itself tells us.
    void first;
  }
  return "UNKNOWN";
}

/**
 * Common PDF transaction line shape:
 *   12/04/2026  AMAZON IN PURCHASE       1,234.56
 *   12-Apr-26   AMZN MKTPLACE             1,234.56 Cr
 */
export const PDF_TXN_LINE_RE =
  /(\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4}|\d{1,2}[\s/\-][A-Za-z]{3,9}[\s/\-]\d{2,4})\s+(.+?)\s+([\d,]+\.\d{2})\s*(?:(Cr|Dr|CR|DR|cr|dr))?\s*$/;

export function extractPDFTransactions(
  text: string,
  fallbackDate: Date
): ParsedTransaction[] {
  const out: ParsedTransaction[] = [];
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = PDF_TXN_LINE_RE.exec(line);
    if (!m) continue;
    const date = parsePDFDate(m[1]) || fallbackDate;
    const description = m[2].replace(/\s+/g, " ").trim();
    if (description.length < 2) continue;
    let amount = parseIndianAmountToPaise(m[3]);
    if (amount == null) continue;
    const cr = (m[4] || "").toLowerCase() === "cr";
    let type: TransactionType = "PURCHASE";
    if (cr) {
      type = /payment\s*received|received\s*-?\s*thank/i.test(description)
        ? "PAYMENT"
        : "REFUND";
      amount = -amount;
    }
    out.push({
      date,
      amount,
      description,
      merchant: description,
      type,
    });
  }
  return out;
}

/** Card-name extractor: "<X> Credit Card Statement" → "<X>" minus bank prefix. */
export function extractGenericCardName(text: string): string | undefined {
  const m = /(.+?)\s+Credit\s+Card\s+Statement/i.exec(text);
  if (!m) return undefined;
  let name = m[1].trim();
  if (!name || name.length > 60 || name.includes("\n")) return undefined;
  name = name
    .replace(/^(?:HDFC|ICICI|Axis|SBI|Kotak|IndusInd|Yes|RBL|IDFC\s+First)\s+(?:Bank\s*)?/i, "")
    .trim();
  return name || undefined;
}
