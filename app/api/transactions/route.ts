import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getSession } from "@/lib/auth/session";
import { transactions, accounts } from "@/lib/db/mongo";
import type { Filter } from "mongodb";
import type { CreditCardTransaction } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);

  const accountId = url.searchParams.get("accountId");
  const category = url.searchParams.get("category");
  const type = url.searchParams.get("type");
  const search = url.searchParams.get("search");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const limit = Math.min(parseInt(url.searchParams.get("limit") || "100", 10), 500);
  const offset = parseInt(url.searchParams.get("offset") || "0", 10);

  const filter: Filter<CreditCardTransaction> = { userId: session.userId };
  if (accountId) filter.accountId = accountId;
  if (category) filter.category = category;
  if (type) filter.transactionType = type as CreditCardTransaction["transactionType"];
  if (search) {
    filter.$or = [
      { description: { $regex: search, $options: "i" } },
      { merchant: { $regex: search, $options: "i" } },
    ];
  }
  if (from || to) {
    filter.transactionDate = {};
    if (from) filter.transactionDate.$gte = new Date(from);
    if (to) filter.transactionDate.$lte = new Date(to);
  }

  const t = await transactions();
  const [docs, total] = await Promise.all([
    t.find(filter).sort({ transactionDate: -1 }).skip(offset).limit(limit).toArray(),
    t.countDocuments(filter),
  ]);

  // Enrich with account info
  const accIds = Array.from(new Set(docs.map((d) => d.accountId)));
  const accColl = await accounts();
  const accs = await accColl
    .find({ _id: { $in: accIds.map((id) => new ObjectId(id)) } })
    .toArray();
  const accMap = new Map(accs.map((a) => [a._id!.toString(), a]));

  return NextResponse.json({
    total,
    hasMore: offset + docs.length < total,
    transactions: docs.map((d) => {
      const acc = accMap.get(d.accountId);
      return {
        id: d._id?.toString(),
        internalId: d.internalId,
        accountId: d.accountId,
        cardIssuer: acc?.cardIssuer,
        cardLast4: acc?.last4,
        cardNetwork: acc?.cardNetwork,
        amount: d.amount,
        date: d.transactionDate,
        description: d.description,
        merchant: d.merchant,
        type: d.transactionType,
        category: d.category,
        source: d.source,
      };
    }),
  });
}
