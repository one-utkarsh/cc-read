// Refetch all transactions for a single card.
// Deletes existing transaction rows + alert email-entry rows for the card,
// then re-runs the 180-day Gmail alert search and re-parses everything.
//
// Body: { accountId: string }
// Returns: { ok: true, inserted: number }

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { runHistoricalForCard } from "@/lib/workers/historical";

export const runtime = "nodejs";
export const maxDuration = 300; // 5 min — refetch can pull hundreds of emails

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

  try {
    const inserted = await runHistoricalForCard(
      session.userId,
      parsed.data.accountId
    );
    return NextResponse.json({ ok: true, inserted });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[refetch] failed", e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
