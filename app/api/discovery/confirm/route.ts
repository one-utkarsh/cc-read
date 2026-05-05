import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { accounts, statements, transactions, users, emailEntries } from "@/lib/db/mongo";
import { runHistorical } from "@/lib/workers/historical";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({
  selectedAccountIds: z.array(z.string()).min(1),
});

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const json = await req.json().catch(() => null);
  const parsed = Body.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const userId = session.userId;
  const a = await accounts();
  const all = await a.find({ userId, isActive: true }).toArray();

  const selected = new Set(parsed.data.selectedAccountIds);
  const toDelete = all.filter((c) => !selected.has(c._id!.toString()));
  const toKeep = all.filter((c) => selected.has(c._id!.toString()));

  if (toDelete.length > 0) {
    const ids = toDelete.map((c) => c._id!.toString());
    const objIds = toDelete.map((c) => c._id!);
    await Promise.all([
      a.deleteMany({ _id: { $in: objIds } }),
      (await statements()).deleteMany({ accountId: { $in: ids } }),
      (await transactions()).deleteMany({ accountId: { $in: ids } }),
      (await emailEntries()).deleteMany({
        userId,
        cardIdentifier: { $in: toDelete.map((c) => `${c.cardIssuer.toLowerCase().replace(/\s+/g, "_")}_${c.last4}`) },
      }),
    ]);
  }

  if (toKeep.length > 0) {
    await a.updateMany(
      { _id: { $in: toKeep.map((c) => c._id!) } },
      { $set: { isConfirmed: true, updatedAt: new Date() } }
    );
  }

  await (await users()).updateOne(
    { _id: new ObjectId(userId) },
    { $set: { discoveryStatus: "syncing_transactions", updatedAt: new Date() } }
  );

  // Fire-and-forget historical fetch
  runHistorical(userId).catch((e) => console.error("[historical] bg failed", e));

  return NextResponse.json({ ok: true });
}
