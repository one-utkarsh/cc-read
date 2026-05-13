// Budgets sized for HSBC's DDMMYY+last6 (~1M space per DOB base when we
// have no filename hint). mupdf rejects wrong passwords in <1ms, so 1M
// attempts fits in a few minutes on modern hardware.
const TIMEOUT_MS = 5 * 60_000;
const MAX_ATTEMPTS = 1_500_000;

import type { PasswordCandidate } from "./passwords";

export interface DecryptResult {
  text: string;
  isDecrypted: boolean;
  passwordUsed?: string;
  // Schema that generated the winning password (e.g. "DDMMYYYY + last6-of-card").
  passwordSchema?: string;
  // True if mupdf reported the PDF needed a password. We use this in the
  // worker to drop unencrypted attachments (MITC docs, marketing PDFs)
  // since real statements are always password-protected.
  wasPasswordProtected: boolean;
}


// mupdf has top-level await — load dynamically.
type MupdfModule = typeof import("mupdf");
let mupdfPromise: Promise<MupdfModule> | null = null;
function loadMupdf(): Promise<MupdfModule> {
  if (!mupdfPromise) mupdfPromise = import("mupdf");
  return mupdfPromise;
}

export async function decryptAndExtract(
  pdfBuffer: Buffer,
  candidates: PasswordCandidate[]
): Promise<DecryptResult> {
  const mupdf = await loadMupdf();
  const bytes = new Uint8Array(pdfBuffer);

  const direct = openAndExtract(mupdf, bytes, null);
  if (direct.ok) {
    return { text: direct.text, isDecrypted: false, wasPasswordProtected: false };
  }
  if (!direct.needsPassword) {
    // Opened but empty / image-only — caller falls back to LLM.
    return { text: direct.text, isDecrypted: false, wasPasswordProtected: false };
  }

  // mupdf prints "syntax error: expected object number" to stderr on every
  // wrong password — that's 1M spam lines during a brute force. Silence
  // console.error for the duration of the loop only.
  const origError = console.error;
  console.error = () => {};
  try {
    const start = Date.now();
    let attempts = 0;
    for (const c of candidates) {
      if (Date.now() - start > TIMEOUT_MS || attempts >= MAX_ATTEMPTS) break;
      attempts++;
      const r = openAndExtract(mupdf, bytes, c.password);
      if (r.ok) {
        return {
          text: r.text,
          isDecrypted: true,
          passwordUsed: c.password,
          passwordSchema: c.schema,
          wasPasswordProtected: true,
        };
      }
    }
    return { text: "", isDecrypted: false, wasPasswordProtected: true };
  } finally {
    console.error = origError;
  }
}

interface OpenResult {
  ok: boolean;
  text: string;
  needsPassword: boolean;
}

function openAndExtract(
  mupdf: MupdfModule,
  bytes: Uint8Array,
  password: string | null
): OpenResult {
  let doc: import("mupdf").Document | null = null;
  try {
    doc = mupdf.Document.openDocument(bytes, "application/pdf");

    if (doc.needsPassword()) {
      if (!password) return { ok: false, text: "", needsPassword: true };
      // authenticatePassword: bitfield > 0 = success.
      const accepted = doc.authenticatePassword(password);
      if (!accepted) return { ok: false, text: "", needsPassword: true };
    }

    const pageCount = doc.countPages();
    const parts: string[] = [];
    for (let i = 0; i < pageCount; i++) {
      const page = doc.loadPage(i);
      try {
        const st = page.toStructuredText("preserve-whitespace");
        try {
          parts.push(st.asText());
        } finally {
          st.destroy();
        }
      } finally {
        page.destroy();
      }
    }
    const text = parts.join("\n").trim();
    if (text.length < 50) return { ok: false, text: "", needsPassword: false };
    return { ok: true, text, needsPassword: false };
  } catch {
    // Wrong-password errors land here.
    return { ok: false, text: "", needsPassword: true };
  } finally {
    try {
      doc?.destroy();
    } catch {
      // ignore
    }
  }
}
