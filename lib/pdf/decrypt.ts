// Decrypt + extract text from a credit card statement PDF.
// Uses `mupdf` (pure WASM npm package). No system binaries required —
// works on Vercel / serverless / Docker without extra setup.

const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 2000;

export interface DecryptResult {
  text: string;
  isDecrypted: boolean;
  passwordUsed?: string;
}

// mupdf is an ESM package with top-level await — load it dynamically.
type MupdfModule = typeof import("mupdf");
let mupdfPromise: Promise<MupdfModule> | null = null;
function loadMupdf(): Promise<MupdfModule> {
  if (!mupdfPromise) mupdfPromise = import("mupdf");
  return mupdfPromise;
}

export async function decryptAndExtract(
  pdfBuffer: Buffer,
  candidates: string[]
): Promise<DecryptResult> {
  const mupdf = await loadMupdf();
  const bytes = new Uint8Array(pdfBuffer);

  // Try opening unencrypted first.
  const direct = openAndExtract(mupdf, bytes, null);
  if (direct.ok) return { text: direct.text, isDecrypted: false };
  if (!direct.needsPassword) {
    // Document opened but text was empty / image-only — caller falls back to LLM.
    return { text: direct.text, isDecrypted: false };
  }

  // Walk through password candidates.
  const start = Date.now();
  let attempts = 0;
  for (const pwd of candidates) {
    if (Date.now() - start > TIMEOUT_MS || attempts >= MAX_ATTEMPTS) break;
    attempts++;
    const r = openAndExtract(mupdf, bytes, pwd);
    if (r.ok) return { text: r.text, isDecrypted: true, passwordUsed: pwd };
  }
  return { text: "", isDecrypted: false };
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
      // authenticatePassword: bitfield > 0 = success; 0 = failure.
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
    // Most "wrong password" errors throw here.
    return { ok: false, text: "", needsPassword: true };
  } finally {
    try {
      doc?.destroy();
    } catch {
      // ignore
    }
  }
}
