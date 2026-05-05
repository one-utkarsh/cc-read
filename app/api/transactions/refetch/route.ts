// Refetch all transactions for a single card.
// Trigger-and-forget: this route validates the card, kicks off the worker
// without awaiting, and returns immediately. The worker writes its progress
// to cc_accounts.refetchStatus / refetchInserted / refetchError.
// The UI polls /api/transactions/refetch/status to see when it's done.

import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { accounts } from "@/lib/db/mongo";
import { runHistoricalForCard } from "@/lib/workers/historical";

export const runtime = "nodejs";

const Body = z.object({
  accountId: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const json = await req.json().catch(() => null);
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const a = await accounts();
  const card = await a.findOne({
    _id: new ObjectId(parsed.data.accountId),
    userId: session.userId,
    isActive: true,
  });
  if (!card) return NextResponse.json({ error: "card not found" }, { status: 404 });

  // Reject if a refetch is already running for this card. Avoids two
  // concurrent runs deleting + re-inserting on top of each other.
  if (card.refetchStatus === "running") {
    return NextResponse.json({ ok: true, alreadyRunning: true });
  }

  // Fire and forget. The worker flips refetchStatus to "running" immediately,
  // and to "succeeded"/"failed" when done. UI polls /status.
  runHistoricalForCard(session.userId, parsed.data.accountId).catch((e) =>
    console.error("[refetch] bg failed", e)
  );

  return NextResponse.json({ ok: true });
}
