import { parseDOB } from "@/lib/utils";

export interface PasswordContext {
  firstName?: string;
  lastName?: string;
  dob?: string;
  filename?: string;
  visibleDigits?: string;
}

// Each candidate carries the schema string it was generated from. When a
// candidate cracks the PDF, the schema tells downstream code (and the LLM)
// exactly where the card digits sit inside the password.
export interface PasswordCandidate {
  password: string;
  schema: string;
}

function add(out: Map<string, string>, password: string, schema: string) {
  if (!password) return;
  if (!out.has(password)) out.set(password, schema);
}

export function constructPasswordCandidates(ctx: PasswordContext): PasswordCandidate[] {
  const out = new Map<string, string>();
  const fn = (ctx.firstName || "").replace(/[^a-zA-Z]/g, "");
  const ln = (ctx.lastName || "").replace(/[^a-zA-Z]/g, "");
  const dob = ctx.dob ? parseDOB(ctx.dob) : null;

  const fnLower = fn.toLowerCase();
  const fnUpper = fn.toUpperCase();
  const fn4Upper = fn.slice(0, 4).toUpperCase();
  const fn4Lower = fn.slice(0, 4).toLowerCase();
  const ln4Upper = ln.slice(0, 4).toUpperCase();
  const ln4Lower = ln.slice(0, 4).toLowerCase();

  if (dob) {
    const { dd, mm, yyyy, yy } = dob;
    add(out, `${dd}${mm}`, "DDMM");
    add(out, `${dd}${mm}${yyyy}`, "DDMMYYYY");
    add(out, `${dd}${mm}${yy}`, "DDMMYY");
    add(out, `${yyyy}${mm}${dd}`, "YYYYMMDD");

    if (fn4Upper) add(out, `${fn4Upper}${dd}${mm}`, "FNAME4-upper + DDMM");
    if (fn4Lower) add(out, `${fn4Lower}${dd}${mm}`, "fname4-lower + DDMM");
    if (fnUpper) add(out, `${fnUpper}${dd}${mm}`, "FNAME-upper + DDMM");
    if (fnLower) add(out, `${fnLower}${dd}${mm}`, "fname-lower + DDMM");
    if (fnUpper && yyyy) add(out, `${fnUpper}${yyyy}`, "FNAME-upper + YYYY");
    if (fn4Upper) add(out, `${fn4Upper}${dd}${mm}${yy}`, "FNAME4-upper + DDMMYY");
    if (fn4Lower) add(out, `${fn4Lower}${dd}${mm}${yy}`, "fname4-lower + DDMMYY");
    if (ln4Upper) add(out, `${ln4Upper}${dd}${mm}`, "LNAME4-upper + DDMM");
    if (ln4Lower) add(out, `${ln4Lower}${dd}${mm}`, "lname4-lower + DDMM");
    if (fnLower) add(out, `${fnLower}${dd}${mm}${yyyy}`, "fname-lower + DDMMYYYY");
    if (fnLower) add(out, `${fnLower}${dd}${mm}${yy}`, "fname-lower + DDMMYY");
  }

  if (ctx.visibleDigits) {
    const d = ctx.visibleDigits;
    if (fn4Upper) add(out, `${fn4Upper}${d}`, "FNAME4-upper + last4-of-card");
    if (fn4Lower) add(out, `${fn4Lower}${d}`, "fname4-lower + last4-of-card");
    if (fnLower) add(out, `${fnLower}${d}`, "fname-lower + last4-of-card");
    add(out, d, "last4-of-card");
    if (dob) {
      add(out, `${d}${dob.dd}${dob.mm}`, "last4-of-card + DDMM");
      add(out, `${dob.dd}${dob.mm}${d}`, "DDMM + last4-of-card");
    }
  }

  if (ctx.filename) {
    const digits = ctx.filename.replace(/\D/g, "");
    if (digits.length >= 4 && digits.length <= 12) {
      add(out, digits, "filename-digits");
      if (fn4Upper) add(out, `${fn4Upper}${digits.slice(-4)}`, "FNAME4-upper + filename-last4");
      if (fnLower) add(out, `${fnLower}${digits.slice(-4)}`, "fname-lower + filename-last4");
    }
  }

  return Array.from(out, ([password, schema]) => ({ password, schema })).slice(0, 200);
}

// Brute-force tail of card combined with FNAME4+DDMM base. Used when the
// regular candidate list fails AND we have a strong base pattern.
export function constructBruteForceCandidates(
  ctx: PasswordContext,
  prefixDigits = "",
  maxAttempts = 2000
): PasswordCandidate[] {
  const out: PasswordCandidate[] = [];
  const dob = ctx.dob ? parseDOB(ctx.dob) : null;
  const fn4Upper = (ctx.firstName || "").replace(/[^a-zA-Z]/g, "").slice(0, 4).toUpperCase();
  if (!dob || !fn4Upper) return out;
  const base = `${fn4Upper}${dob.dd}${dob.mm}`;
  const schema = "FNAME4-upper + DDMM + last4-of-card";
  for (let i = 0; i < 10000 && out.length < maxAttempts; i++) {
    const tail = String(i).padStart(4, "0");
    if (prefixDigits && !tail.startsWith(prefixDigits.slice(0, 2))) continue;
    out.push({ password: `${base}${tail}`, schema });
  }
  return out;
}

// Last-resort DOB-base + numeric tail. Emits BOTH year widths covering:
//   - HSBC TravelOne: DDMMYY + last6-of-card     (confirmed from email footer)
//   - SBI Card:       DDMMYYYY + last4-of-card   (confirmed)
//   - Various:        DDMMYY + last4, DDMMYYYY + last6
//
// DDMMYY is listed FIRST because it's the more common Indian-bank pattern
// (HSBC, ICICI, several HDFC products). Worker has bounded attempts/timeout
// so the order determines what gets tried before we give up.
export function constructDOBBruteForceCandidates(
  ctx: PasswordContext,
  opts: { tailLength: 4 | 6; maxAttempts?: number; prefixDigits?: string } = {
    tailLength: 4,
  }
): PasswordCandidate[] {
  const out: PasswordCandidate[] = [];
  const dob = ctx.dob ? parseDOB(ctx.dob) : null;
  if (!dob) return out;

  const cap = opts.maxAttempts ?? (opts.tailLength === 4 ? 1500 : 500);
  const total = opts.tailLength === 4 ? 10000 : 1000000;

  const bases: Array<{ base: string; yearWidth: 2 | 4 }> = [
    { base: `${dob.dd}${dob.mm}${dob.yy}`, yearWidth: 2 },
    { base: `${dob.dd}${dob.mm}${dob.yyyy}`, yearWidth: 4 },
  ];

  for (const { base, yearWidth } of bases) {
    const schema = `DD${"M".repeat(2)}${"Y".repeat(yearWidth)} + last${opts.tailLength}-of-card`;
    let emitted = 0;
    for (let i = 0; i < total && emitted < cap; i++) {
      const tail = String(i).padStart(opts.tailLength, "0");
      if (opts.prefixDigits && !tail.startsWith(opts.prefixDigits)) continue;
      out.push({ password: `${base}${tail}`, schema });
      emitted++;
    }
  }
  return out;
}
