import type { gmail_v1 } from "googleapis";

export interface HistoryResult {
  ok: boolean; // false → caller should fall back to a window re-scan
  messageIds: string[];
}

// Caps how many new message ids one history diff returns. A single push
// normally reports a handful; this is a generous safety ceiling.
const MAX_HISTORY_MESSAGES = 200;

// listHistoryAddedMessages returns the exact messages ADDED since startHistoryId
// (mirrors pfm's ListHistoryAddedMessages). This is the real-time primary path:
// it catches every new inbox message — plain spend alerts included — not just
// statement-shaped mail. Paginates nextPageToken. On a stale/invalid cursor
// Gmail returns 404; we surface ok:false so the caller falls back to a re-scan.
export async function listHistoryAddedMessages(
  gmail: gmail_v1.Gmail,
  startHistoryId: string
): Promise<HistoryResult> {
  if (!startHistoryId) return { ok: false, messageIds: [] };

  const seen = new Set<string>();
  const ids: string[] = [];
  let pageToken: string | undefined;

  try {
    do {
      const res = await gmail.users.history.list({
        userId: "me",
        startHistoryId,
        historyTypes: ["messageAdded"],
        pageToken,
      });
      for (const h of res.data.history || []) {
        for (const added of h.messagesAdded || []) {
          const m = added.message;
          if (!m?.id) continue;
          // Skip our own sent/draft mail — only inbound bank mail matters.
          const labels = m.labelIds || [];
          if (labels.includes("SENT") || labels.includes("DRAFT")) continue;
          if (!seen.has(m.id)) {
            seen.add(m.id);
            ids.push(m.id);
          }
        }
      }
      pageToken = res.data.nextPageToken || undefined;
      if (ids.length >= MAX_HISTORY_MESSAGES) break;
    } while (pageToken);
    return { ok: true, messageIds: ids };
  } catch (e) {
    const status = (e as { code?: number; status?: number }).code ?? (e as { status?: number }).status;
    if (status === 404) {
      // Stale cursor — history expired. Signal fallback.
      return { ok: false, messageIds: [] };
    }
    console.error("[gmail.history] list failed", e instanceof Error ? e.message : e);
    return { ok: false, messageIds: [] };
  }
}
