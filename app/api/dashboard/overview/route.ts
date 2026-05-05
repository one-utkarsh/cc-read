// Dashboard overview — feeds the /dashboard landing page.
// Returns: card-level totals, current-month spends, last-12-months trend, per-card list.

import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { accounts, transactions } from "@/lib/db/mongo";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const userId = session.userId;
  const a = await accounts();
  const t = await transactions();

  const cards = await a.find({ userId, isActive: true, isConfirmed: true }).toArray();
  const totalLimit = cards.reduce((s, c) => s + (c.creditLimit || 0), 0);
  const totalOutstanding = cards.reduce((s, c) => s + (c.outstandingDue || 0), 0);

  // Last 12 months trend
  const since = new Date();
  since.setUTCMonth(since.getUTCMonth() - 11);
  since.setUTCDate(1);
  since.setUTCHours(0, 0, 0, 0);

  const monthly = await t
    .aggregate([
      { $match: { userId, transactionDate: { $gte: since } } },
      {
        $group: {
          _id: {
            y: { $year: "$transactionDate" },
            m: { $month: "$transactionDate" },
          },
          spends: {
            $sum: { $cond: [{ $gt: ["$amount", 0] }, "$amount", 0] },
          },
          payments: {
            $sum: {
              $cond: [
                { $eq: ["$transactionType", "PAYMENT"] },
                { $abs: "$amount" },
                0,
              ],
            },
          },
          refunds: {
            $sum: {
              $cond: [
                { $eq: ["$transactionType", "REFUND"] },
                { $abs: "$amount" },
                0,
              ],
            },
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { "_id.y": 1, "_id.m": 1 } },
    ])
    .toArray();

  const monthlyOut = monthly.map((m) => ({
    year: m._id.y,
    month: m._id.m,
    label: `${m._id.y}-${String(m._id.m).padStart(2, "0")}`,
    spends: m.spends,
    payments: m.payments,
    refunds: m.refunds,
    count: m.count,
  }));

  // Current month spends (this month so far)
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const currentMonthSpends = await t
    .aggregate([
      {
        $match: {
          userId,
          transactionDate: { $gte: monthStart },
          amount: { $gt: 0 },
        },
      },
      { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
    ])
    .toArray();

  return NextResponse.json({
    totalCards: cards.length,
    totalLimit,
    totalOutstanding,
    totalAvailable: cards.reduce((s, c) => s + (c.availableCredit || 0), 0),
    utilization: totalLimit > 0 ? (totalOutstanding / totalLimit) * 100 : 0,
    currentMonthSpends: currentMonthSpends[0]?.total || 0,
    currentMonthCount: currentMonthSpends[0]?.count || 0,
    monthly: monthlyOut,
    cards: cards
      .map((c) => ({
        id: c._id?.toString(),
        cardIssuer: c.cardIssuer,
        last4: c.last4,
        cardNetwork: c.cardNetwork,
        cardName: c.cardName,
        creditLimit: c.creditLimit,
        outstandingDue: c.outstandingDue,
        minPaymentDue: c.minPaymentDue,
        paymentDueDate: c.paymentDueDate,
        utilization:
          c.creditLimit && c.outstandingDue
            ? (c.outstandingDue / c.creditLimit) * 100
            : 0,
      }))
      .sort((x, y) => (y.outstandingDue || 0) - (x.outstandingDue || 0)),
  });
}
