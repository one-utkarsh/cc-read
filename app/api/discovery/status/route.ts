import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getSession } from "@/lib/auth/session";
import { users, accounts } from "@/lib/db/mongo";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const u = await users();
  const user = await u.findOne({ _id: new ObjectId(session.userId) });
  if (!user) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const a = await accounts();
  const cards = await a.find({ userId: session.userId, isActive: true }).toArray();

  return NextResponse.json({
    status: user.discoveryStatus || "idle",
    error: user.discoveryError || null,
    progress: user.discoveryProgress || null,
    totalTransactionsSynced: user.totalTransactionsSynced || 0,
    accounts: cards.map((c) => ({
      id: c._id?.toString(),
      cardIssuer: c.cardIssuer,
      last4: c.last4,
      cardNetwork: c.cardNetwork,
      cardName: c.cardName,
      creditLimit: c.creditLimit,
      outstandingDue: c.outstandingDue,
      paymentDueDate: c.paymentDueDate,
      isConfirmed: c.isConfirmed,
    })),
  });
}
