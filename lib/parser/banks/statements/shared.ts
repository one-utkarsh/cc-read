import type { ParsedTransaction, TransactionType } from "@/lib/types";

// PDF text extraction garbles ₹ into different characters per bank font:
// HDFC → "C"/"c", ICICI → "Á"/"À"/backtick, Axis → preserved or omitted.
// Amount patterns accept any of these as the optional prefix. The LEADING \s*
// is essential: in the header block the label and value land on separate lines
// ("MINIMUM DUE\nC380.00"), so whitespace precedes the currency glyph.
export const PDF_AMT_PREFIX = "\\s*[CcÁÀRr₹\\`]?\\s*";
export const PDF_AMT_GROUP = "([\\d,]+\\.?\\d*)";
export const PDF_AMT = PDF_AMT_PREFIX + PDF_AMT_GROUP;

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

// DD/MM/YYYY — Indian convention.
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

export function parsePDFDate(s: string): Date | null {
  return parseNamedDate(s) || parseFullMonthDate(s) || parseDDMMYYYYDate(s);
}

export function extractLast4Generic(text: string): string {
  const patterns = [
    /\d{4}X{2,}(\d{4})/,
    /\d{4,}\*{2,}(\d{4})/,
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

export function detectNetwork(
  last4: string,
  issuer: string
): "VISA" | "MASTERCARD" | "RUPAY" | "AMEX" | "DINERS" | "UNKNOWN" {
  const i = issuer.toLowerCase();
  if (i.includes("amex") || i.includes("american express")) return "AMEX";
  void last4;
  return "UNKNOWN";
}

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
