import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { accounts } from "@/lib/db/mongo";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const a = await accounts();
  const docs = await a
    .find({ userId: session.userId, isActive: true, isConfirmed: true })
    .sort({ cardIssuer: 1 })
    .toArray();
  return NextResponse.json({
    accounts: docs.map((c) => ({
      id: c._id?.toString(),
      cardIssuer: c.cardIssuer,
      last4: c.last4,
      cardNetwork: c.cardNetwork,
      cardName: c.cardName,
      creditLimit: c.creditLimit,
      availableCredit: c.availableCredit,
      outstandingDue: c.outstandingDue,
      minPaymentDue: c.minPaymentDue,
      paymentDueDate: c.paymentDueDate,
    })),
  });
}
