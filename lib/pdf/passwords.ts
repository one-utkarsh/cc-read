// Construct credit-card-statement password candidates.
// Indian banks typically use combinations of name fragments + DOB digits.

import { parseDOB } from "@/lib/utils";

export interface PasswordContext {
  firstName?: string;
  lastName?: string;
  dob?: string; // YYYY-MM-DD
  filename?: string;
  visibleDigits?: string; // e.g., card last 4
}

export function constructPasswordCandidates(ctx: PasswordContext): string[] {
  const out = new Set<string>();
  const fn = (ctx.firstName || "").replace(/[^a-zA-Z]/g, "");
  const ln = (ctx.lastName || "").replace(/[^a-zA-Z]/g, "");
  const dob = ctx.dob ? parseDOB(ctx.dob) : null;

  const fnLower = fn.toLowerCase();
  const fnUpper = fn.toUpperCase();
  const fn4 = fn.slice(0, 4);
  const fn4Upper = fn4.toUpperCase();
  const fn4Lower = fn4.toLowerCase();
  const ln4Upper = ln.slice(0, 4).toUpperCase();
  const ln4Lower = ln.slice(0, 4).toLowerCase();

  if (dob) {
    const { dd, mm, yyyy, yy } = dob;
    // DDMM only — some banks (IDFC First, AU, smaller issuers) use just DDMM
    out.add(`${dd}${mm}`);
    // HDFC: first 4 letters + DDMM (UPPERCASE)
    if (fn4Upper) out.add(`${fn4Upper}${dd}${mm}`);
    if (fn4Lower) out.add(`${fn4Lower}${dd}${mm}`);
    // SBI / various: DDMMYYYY, DDMMYY
    out.add(`${dd}${mm}${yyyy}`);
    out.add(`${dd}${mm}${yy}`);
    out.add(`${yyyy}${mm}${dd}`);
    // ICICI: first 4 of first name (lowercase) + DDMM
    if (fn4Lower) out.add(`${fn4Lower}${dd}${mm}`);
    // Amex: first 4 letters of name + last 4 of card (handled below if visibleDigits set)
    // Standard Chartered: name(lowercase first 4) + DDMM
    // Axis: first 4 of name(lowercase) + DDMM
    // Kotak: name(uppercase first 4) + DDMM
    // Generic combos
    if (fnUpper) out.add(`${fnUpper}${dd}${mm}`);
    if (fnLower) out.add(`${fnLower}${dd}${mm}`);
    if (fnUpper && yyyy) out.add(`${fnUpper}${yyyy}`);
    if (fn4Upper) out.add(`${fn4Upper}${dd}${mm}${yy}`);
    if (fn4Lower) out.add(`${fn4Lower}${dd}${mm}${yy}`);
    if (ln4Upper) out.add(`${ln4Upper}${dd}${mm}`);
    if (ln4Lower) out.add(`${ln4Lower}${dd}${mm}`);
    // First-name-lowercase + ddmmyyyy
    if (fnLower) out.add(`${fnLower}${dd}${mm}${yyyy}`);
    if (fnLower) out.add(`${fnLower}${dd}${mm}${yy}`);
  }

  // Card last 4 + name combos
  if (ctx.visibleDigits) {
    const d = ctx.visibleDigits;
    if (fn4Upper) out.add(`${fn4Upper}${d}`);
    if (fn4Lower) out.add(`${fn4Lower}${d}`);
    if (fnLower) out.add(`${fnLower}${d}`);
    out.add(d);
    if (dob) {
      out.add(`${d}${dob.dd}${dob.mm}`);
      out.add(`${dob.dd}${dob.mm}${d}`);
    }
  }

  // Filename-derived digit hints
  if (ctx.filename) {
    const digits = ctx.filename.replace(/\D/g, "");
    if (digits.length >= 4 && digits.length <= 12) {
      out.add(digits);
      if (fn4Upper) out.add(`${fn4Upper}${digits.slice(-4)}`);
      if (fnLower) out.add(`${fnLower}${digits.slice(-4)}`);
    }
  }

  return Array.from(out).filter((p) => p.length > 0).slice(0, 200);
}

// Brute-force last-4 of card combined with name+DOB pattern.
// This expands to up to 10000 candidates and is used only when the prior
// list fails AND we have a strong base pattern (name+ddmm).
export function constructBruteForceCandidates(
  ctx: PasswordContext,
  prefixDigits = "",
  maxAttempts = 2000
): string[] {
  const out: string[] = [];
  const dob = ctx.dob ? parseDOB(ctx.dob) : null;
  const fn4Upper = (ctx.firstName || "").replace(/[^a-zA-Z]/g, "").slice(0, 4).toUpperCase();
  if (!dob || !fn4Upper) return out;
  const base = `${fn4Upper}${dob.dd}${dob.mm}`;
  // base + 0000..9999 OR digits + base
  for (let i = 0; i < 10000 && out.length < maxAttempts; i++) {
    const tail = String(i).padStart(4, "0");
    if (prefixDigits && !tail.startsWith(prefixDigits.slice(0, 2))) continue;
    out.push(`${base}${tail}`);
  }
  return out;
}

// Last-resort fallback: DOB-base + N-digit numeric tail.
//
// We emit BOTH year widths because banks differ:
//   - SBI:    DDMMYYYY + last4 of card  (8-digit base)
//   - others: DDMMYY  + last4           (6-digit base)
//
// Caps (per width):
//   - 4-digit tail: 10,000 candidates each, capped at 1500.
//   - 6-digit tail: 1,000,000 raw → capped at 500, ideally with a prefix hint.
export function constructDOBBruteForceCandidates(
  ctx: PasswordContext,
  opts: { tailLength: 4 | 6; maxAttempts?: number; prefixDigits?: string } = {
    tailLength: 4,
  }
): string[] {
  const out: string[] = [];
  const dob = ctx.dob ? parseDOB(ctx.dob) : null;
  if (!dob) return out;

  const bases = [
    `${dob.dd}${dob.mm}${dob.yyyy}`, // DDMMYYYY — SBI style
    `${dob.dd}${dob.mm}${dob.yy}`,   // DDMMYY
  ];
  const cap = opts.maxAttempts ?? (opts.tailLength === 4 ? 1500 : 500);
  const total = opts.tailLength === 4 ? 10000 : 1000000;

  for (const base of bases) {
    let emitted = 0;
    for (let i = 0; i < total && emitted < cap; i++) {
      const tail = String(i).padStart(opts.tailLength, "0");
      if (opts.prefixDigits && !tail.startsWith(opts.prefixDigits)) continue;
      out.push(`${base}${tail}`);
      emitted++;
    }
  }
  return out;
}
