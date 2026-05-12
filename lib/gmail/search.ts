// Sender-agnostic, subject-driven queries — Indian banks send statements
// from too many domains to allowlist; subjects are much more consistent.
// Keep STATEMENT_SUBJECT_HINTS in sync with lib/parser/classify.ts.
const STATEMENT_SUBJECT_HINTS: string[] = [
  "credit card statement",
  "card statement",
  "credit card bill",
  "card bill",
  "e-statement",
  "estatement",
  "statement of account",
  "monthly statement",
  "statement is ready",
  "statement is generated",
  "statement is now available",
];

function subjectAnyOf(hints: string[]): string {
  return `(${hints.map((k) => `subject:${quote(k)}`).join(" OR ")})`;
}

function quote(s: string): string {
  return /[^A-Za-z0-9]/.test(s) ? `"${s}"` : s;
}

export function buildStatementWithAttachmentQuery(daysBack: number): string {
  return `${subjectAnyOf(STATEMENT_SUBJECT_HINTS)} has:attachment newer_than:${daysBack}d`;
}

export function buildStatementBodyQuery(daysBack: number): string {
  return `${subjectAnyOf(STATEMENT_SUBJECT_HINTS)} newer_than:${daysBack}d`;
}

// Broadest fallback — relies on classifier to drop non-statement PDFs.
export function buildAllPdfAttachmentsQuery(daysBack: number): string {
  return `has:attachment filename:pdf newer_than:${daysBack}d`;
}

// No subject filter — banks use wildly varied alert subjects ("Debit Alert",
// "Spend Alert", etc). We OR every common last4-mask variant and let the
// classifier+parser filter out non-alerts.
//
// Gmail tokenizes on whitespace+punctuation but NOT on letter/digit boundaries,
// so "5712" alone does NOT match "XX5712" — every mask variant must be listed.
export function buildAlertSearchQuery(last4: string, daysBack: number): string {
  const variants = cardLast4Variants(last4);
  const orList = variants.map(quote).join(" OR ");
  return `(${orList}) newer_than:${daysBack}d`;
}

export function buildAlertBroadSearchQuery(
  last4: string,
  daysBack: number
): string {
  return buildAlertSearchQuery(last4, daysBack);
}

function cardLast4Variants(last4: string): string[] {
  const d = last4.replace(/\D/g, "").slice(-4);
  if (d.length !== 4) return [];
  return [
    d,
    `XX${d}`,
    `XXX${d}`,
    `XXXX${d}`,
    `*${d}`,
    `**${d}`,
    `***${d}`,
    `****${d}`,
    `ending ${d}`,
    `ending in ${d}`,
    `ending with ${d}`,
    `ending XX${d}`,
    `ending xx${d}`,
  ];
}

export { buildStatementWithAttachmentQuery as buildStatementSearchQuery };
export { buildStatementBodyQuery as buildAllStatementBodyQuery };
export { buildAllPdfAttachmentsQuery as buildAllBankEmailsQuery };
