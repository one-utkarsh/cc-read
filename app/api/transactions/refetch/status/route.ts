// Poll target for the refetch button. Returns the current refetch state
// from the cc_accounts document.
//
// Response shape:
//   { status: "idle" | "running" | "succeeded" | "failed",
//     inserted?: number,
//     error?: string,
//     startedAt?: string,
//     finishedAt?: string }

import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getSession } from "@/lib/auth/session";
import { accounts } from "@/lib/db/mongo";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const accountId = url.searchParams.get("accountId");
  if (!accountId) {
    return NextResponse.json({ error: "accountId required" }, { status: 400 });
  }

  const a = await accounts();
  const card = await a.findOne({
    _id: new ObjectId(accountId),
    userId: session.userId,
  });
  if (!card) return NextResponse.json({ error: "card not found" }, { status: 404 });

  return NextResponse.json({
    status: card.refetchStatus || "idle",
    inserted: card.refetchInserted ?? null,
    error: card.refetchError ?? null,
    startedAt: card.refetchStartedAt ?? null,
    finishedAt: card.refetchFinishedAt ?? null,
  });
}
