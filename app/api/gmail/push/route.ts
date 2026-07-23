// Gmail → Pub/Sub push webhook (real-time ingestion).
//
// Gmail's push carries only { emailAddress, historyId } — NOT the email. We
// resolve the user by emailAddress, fetch the exact new messages via a history
// diff (listHistoryAddedMessages), and run each through the shared per-email
// pipeline. Mirrors pfm's HandlePushNotification.
//
// TODO(security): this endpoint is UNAUTHENTICATED — it trusts the emailAddress
// in the payload (matches pfm's known deferral). Add OIDC token verification or
// a shared-secret check before enabling for real users.

import { NextRequest, NextResponse } from "next/server";
import { users } from "@/lib/db/mongo";
import { getGmailClient } from "@/lib/gmail/client";
import { listMessageIds } from "@/lib/gmail/fetch";
import { listHistoryAddedMessages } from "@/lib/gmail/history";
import {
  buildStatementBodyQuery,
  buildAllPdfAttachmentsQuery,
} from "@/lib/gmail/search";
import { processOneEmail } from "@/lib/workers/process-email";

export const runtime = "nodejs";

// Fallback window when the history cursor can't be used (first push / stale).
const PUSH_LOOKBACK_DAYS = 3;

interface PubSubEnvelope {
  message?: { data?: string };
}

export async function POST(req: NextRequest) {
  // Always ack (200) — a non-2xx makes Pub/Sub redeliver, and there's nothing
  // to retry for unknown users / malformed payloads.
  const decoded = await decodePush(req);
  if (!decoded) return NextResponse.json({ ok: true });
  const { emailAddress, historyId } = decoded;
  if (!emailAddress) return NextResponse.json({ ok: true });

  const u = await users();
  const user = await u.findOne({ "gmail.email": emailAddress });
  if (!user?.gmail) {
    console.log(`[push] no connected user for ${emailAddress} — dropping`);
    return NextResponse.json({ ok: true });
  }
  const userId = user._id!.toString();

  try {
    const gmail = await getGmailClient(userId);

    // Primary: exact new messages since the stored cursor (catches spend alerts,
    // not just statements). Fallback: a short window re-scan.
    let ids: string[] = [];
    const startCursor = user.gmail.historyId || "";
    const diff = await listHistoryAddedMessages(gmail, startCursor);
    if (diff.ok) {
      ids = diff.messageIds;
    } else {
      console.log(`[push] history diff unavailable for ${emailAddress} — window re-scan`);
      ids = await recentCandidates(gmail);
    }

    for (const id of ids) {
      try {
        await processOneEmail(userId, id);
      } catch (e) {
        console.error(`[push] processing msg ${id} failed`, e);
      }
    }

    // Advance the cursor ONLY after processing, so a mid-way failure re-processes
    // on the next push (dedup makes that safe) rather than skipping.
    if (historyId && historyId !== user.gmail.historyId) {
      await u.updateOne(
        { _id: user._id },
        { $set: { "gmail.historyId": historyId, updatedAt: new Date() } }
      );
    }
    console.log(`[push] processed ${ids.length} message(s) for ${emailAddress}`);
  } catch (e) {
    console.error("[push] handler failed", e);
  }

  return NextResponse.json({ ok: true });
}

// recentCandidates is the fallback message source: a short-window scan for
// statement- and PDF-shaped mail. Downstream classification/dedup filter it.
async function recentCandidates(
  gmail: Awaited<ReturnType<typeof getGmailClient>>
): Promise<string[]> {
  const queries = [
    buildStatementBodyQuery(PUSH_LOOKBACK_DAYS),
    buildAllPdfAttachmentsQuery(PUSH_LOOKBACK_DAYS),
  ];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const q of queries) {
    try {
      const found = await listMessageIds(gmail, q, 25);
      for (const id of found) {
        if (!seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
    } catch {
      // ignore a failing query; try the next
    }
  }
  return ids;
}

async function decodePush(
  req: NextRequest
): Promise<{ emailAddress: string; historyId: string } | null> {
  const body = (await req.json().catch(() => null)) as PubSubEnvelope | null;
  const data = body?.message?.data;
  if (!data) return null;
  try {
    const json = JSON.parse(Buffer.from(data, "base64").toString("utf-8"));
    return {
      emailAddress: String(json.emailAddress || ""),
      historyId: json.historyId != null ? String(json.historyId) : "",
    };
  } catch {
    return null;
  }
}
