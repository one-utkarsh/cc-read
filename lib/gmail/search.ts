// Gmail search queries — subject-driven, sender-agnostic.
//
// Why subject-only:
//   Banks send statements from a long tail of domains and addresses
//   (alerts@hdfcbank.net, emailstatements@hdfcbank.net, noreply@hdfc…,
//    creditcards@icicibank.com, etc.) which is a maintenance pit. Subjects,
//   on the other hand, almost always include the literal word "statement"
//   or "credit card bill". So we search by subject and decide what's a
//   real credit card statement at parse time.
//
// Gmail-search semantics that matter here:
//   - `OR` must be UPPERCASE
//   - AND is implicit between terms
//   - Group OR alternatives with parentheses
//   - `subject:foo` is a substring match against the subject header
//   - `subject:"foo bar"` is a phrase match (in order)
//   - `newer_than:30d` is timezone-safe, unlike `after:YYYY/MM/DD`

// Subject hints we expect to see on credit card statement emails.
// The first 4 are common to virtually every Indian bank.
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
  // Quote anything that contains spaces or non-alphanumeric chars (e.g.
  // asterisks in "*5712"). Bare alphanumeric tokens don't need quoting.
  return /[^A-Za-z0-9]/.test(s) ? `"${s}"` : s;
}

// PRIMARY: any email whose subject mentions a statement, with an attachment.
// 99% of bank statements come as a password-protected PDF.
export function buildStatementWithAttachmentQuery(daysBack: number): string {
  return `${subjectAnyOf(STATEMENT_SUBJECT_HINTS)} has:attachment newer_than:${daysBack}d`;
}

// SECONDARY: any email whose subject mentions a statement (no attachment filter).
// Catches HTML-only statements + emails where the PDF is sent as a non-standard
// attachment (some smaller banks).
export function buildStatementBodyQuery(daysBack: number): string {
  return `${subjectAnyOf(STATEMENT_SUBJECT_HINTS)} newer_than:${daysBack}d`;
}

// FALLBACK: extremely broad — any email with a PDF attachment in the window.
// We rely on the parser/classifier to filter out non-statement PDFs (invoices,
// receipts, etc.) at parse time. Use only when the subject queries return zero.
export function buildAllPdfAttachmentsQuery(daysBack: number): string {
  return `has:attachment filename:pdf newer_than:${daysBack}d`;
}

/**
 * Build the per-card alert search query.
 *
 * Indian bank alert emails reference the card in many different ways:
 *   "XX5712"          (IDFC, ICICI)
 *   "xx5712"          (lowercase variant)
 *   "XXXX5712"        (HDFC, Kotak)
 *   "xxxx5712"
 *   "ending 5712"     (most banks somewhere in body)
 *   "ending in 5712"
 *   "ending with 5712"
 *   "ending XX5712"   (IDFC body — "ending XX5712" as one phrase)
 *   "*5712"           (Amex)
 *   "**5712"
 *   "****5712"
 *   "5712"            (some banks list it bare in the body)
 *
 * Gmail tokenizes on whitespace + punctuation but NOT on letter/digit
 * boundaries. That means:
 *   - searching "5712" by itself does NOT match "XX5712" (it's one token)
 *   - searching "XX5712" matches "XX5712" exactly
 *   - quoted phrases like "ending 5712" force whole-phrase match
 *
 * So we OR together every variant we know banks use, and rely on the
 * downstream classifier + parser to filter out non-alert emails.
 *
 * No subject filter — many banks (IDFC: "Debit Alert", AU: "Spend Alert")
 * use subject lines that don't match generic transaction-alert phrases.
 */
export function buildAlertSearchQuery(last4: string, daysBack: number): string {
  const variants = cardLast4Variants(last4);
  const orList = variants.map(quote).join(" OR ");
  return `(${orList}) newer_than:${daysBack}d`;
}

/** Same as buildAlertSearchQuery — kept for backwards compat with the worker. */
export function buildAlertBroadSearchQuery(
  last4: string,
  daysBack: number
): string {
  return buildAlertSearchQuery(last4, daysBack);
}

/**
 * Generate every common card-masking pattern for the given last4.
 * Output strings are passed through quote() before being put in the query.
 */
function cardLast4Variants(last4: string): string[] {
  const d = last4.replace(/\D/g, "").slice(-4);
  if (d.length !== 4) return [];
  return [
    // Bare digits — catches body lines like "for card 5712" or "ref 5712"
    d,
    // Masked-with-X variants (HDFC, ICICI, Kotak, IDFC etc.)
    `XX${d}`,
    `XXX${d}`,
    `XXXX${d}`,
    // Masked-with-asterisk variants (Amex, some Axis)
    `*${d}`,
    `**${d}`,
    `***${d}`,
    `****${d}`,
    // "ending <digits>" phrases — most banks have one of these in the body
    `ending ${d}`,
    `ending in ${d}`,
    `ending with ${d}`,
    `ending XX${d}`,
    `ending xx${d}`,
  ];
}

// Backwards-compat aliases - keep so any existing imports don't break.
export { buildStatementWithAttachmentQuery as buildStatementSearchQuery };
export { buildStatementBodyQuery as buildAllStatementBodyQuery };
export { buildAllPdfAttachmentsQuery as buildAllBankEmailsQuery };
