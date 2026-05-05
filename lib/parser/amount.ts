// Parse rupee amounts to paise.

const AMOUNT_RE =
  /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:rs\.?|inr|₹|\/-)/i;

export function parseAmountToPaise(s: string): number | null {
  const m = AMOUNT_RE.exec(s);
  const v = (m && (m[1] || m[2])) || null;
  if (!v) return null;
  const num = Number(v.replace(/,/g, ""));
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100);
}

export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

export function findAllAmounts(s: string): number[] {
  const re = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/gi;
  const out: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n)) out.push(Math.round(n * 100));
  }
  return out;
}

export function extractLast4(text: string): string | null {
  // Patterns: "card ending 1234", "xx1234", "XXXX1234", "ending in 1234", "ending with 1234"
  const patterns = [
    /card\s+ending\s+(?:in\s+|with\s+)?(\d{4})/i,
    /ending\s+(?:in\s+|with\s+)?(\d{4})/i,
    /\b[xX*]{2,}\s*(\d{4})\b/,
    /\b\d{4}\s?[xX*]{4,}\s?[xX*]{4,}\s?(\d{4})\b/,
    /card\s+no(?:\.|\s).*?(\d{4})\s*$/im,
    /\b\d{4}[xX*]{4,}(\d{4})\b/,
  ];
  for (const p of patterns) {
    const m = p.exec(text);
    if (m) return m[1];
  }
  return null;
}
