import type { CardNetwork } from "@/lib/types";

export function detectIssuerFromSender(from: string): string | null {
  const f = from.toLowerCase();
  if (f.includes("hdfc")) return "HDFC Bank";
  if (f.includes("icici")) return "ICICI Bank";
  if (f.includes("axis")) return "Axis Bank";
  if (f.includes("sbicard") || f.includes("sbi")) return "SBI Card";
  if (f.includes("kotak")) return "Kotak Mahindra Bank";
  if (f.includes("americanexpress") || f.includes("aexp")) return "American Express";
  if (f.includes("rblbank")) return "RBL Bank";
  if (f.includes("indusind")) return "IndusInd Bank";
  if (f.includes("yesbank")) return "Yes Bank";
  if (f.includes("standardchartered") || f.includes("sc.com")) return "Standard Chartered";
  if (f.includes("citi")) return "Citibank";
  if (f.includes("hsbc")) return "HSBC";
  if (f.includes("bobcard") || f.includes("bankofbaroda")) return "BOBCARD";
  return null;
}

// Only scan the first ~800 chars — IDFC statements mention "HDFC IFSC" in
// payment-instructions footers and would otherwise false-match as HDFC.
export function detectIssuerFromText(text: string): string | null {
  const head = text.slice(0, 800).toLowerCase();
  // IDFC must come before HDFC — substring overlap.
  if (/\bidfc\s*(first)?\s*bank\b|\bfirst\s+select\b|\bidfc\s+first\b/.test(head)) {
    return "IDFC First Bank";
  }
  if (/\bhdfc\s*bank\b|hdfcbank/.test(head)) return "HDFC Bank";
  if (/\bicici\s*bank\b|icicibank/.test(head)) return "ICICI Bank";
  if (/\baxis\s*bank\b|axisbank/.test(head)) return "Axis Bank";
  if (/\bsbi\s*card\b|\bsbicard\b/.test(head)) return "SBI Card";
  if (/\bkotak\s*(mahindra)?\s*bank\b|kotak\.com/.test(head)) {
    return "Kotak Mahindra Bank";
  }
  if (/american\s*express|\bamex\b/.test(head)) return "American Express";
  if (/\brbl\s*bank\b/.test(head)) return "RBL Bank";
  if (/\bindusind\s*bank\b/.test(head)) return "IndusInd Bank";
  if (/\byes\s*bank\b/.test(head)) return "Yes Bank";
  if (/standard\s*chartered/.test(head)) return "Standard Chartered";
  if (/\bciti(bank)?\b/.test(head)) return "Citibank";
  if (/\bau\s*small\s*finance\s*bank\b|\bau\s*bank\b/.test(head)) {
    return "AU Small Finance Bank";
  }
  if (/\bhsbc\b/.test(head)) return "HSBC";
  if (/\bbobcard\b|\bbank\s+of\s+baroda\b/.test(head)) return "BOBCARD";
  return null;
}

export function detectNetwork(text: string): CardNetwork {
  const t = text.toLowerCase();
  if (/\bvisa\b/.test(t)) return "VISA";
  if (/\bmaster\s*card\b|\bmastercard\b/.test(t)) return "MASTERCARD";
  if (/\brupay\b/.test(t)) return "RUPAY";
  if (/\bamex\b|american\s*express/.test(t)) return "AMEX";
  if (/\bdiners\b/.test(t)) return "DINERS";
  return "UNKNOWN";
}

export function cardIdentifier(issuer: string, last4: string): string {
  return `${issuer.toLowerCase().replace(/\s+/g, "_")}_${last4}`;
}
