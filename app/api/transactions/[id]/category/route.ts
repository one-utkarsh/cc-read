import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { transactions, categoryRules } from "@/lib/db/mongo";
import { CC_CATEGORIES } from "@/lib/categories";
import { normalizeMerchant } from "@/lib/workers/categorize";

export const runtime = "nodejs";

const Body = z.object({
  category: z.string().refine((c) => CC_CATEGORIES.includes(c), "invalid category"),
});

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const json = await req.json().catch(() => null);
  const parsed = Body.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const t = await transactions();
  const txn = await t.findOne({ _id: new ObjectId(id), userId: session.userId });
  if (!txn) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  await t.updateOne(
    { _id: txn._id },
    {
      $set: {
        category: parsed.data.category,
        categorySource: "user",
        preserveTag: true,
        updatedAt: new Date(),
      },
    }
  );

  // Teach a rule from this override: future transactions from the same merchant
  // get auto-tagged (rule pre-pass) and the rule is fed into the AI prompt as
  // highest priority. Skip when there's no usable merchant to key on.
  const merchantKey = normalizeMerchant(txn.merchant);
  if (merchantKey) {
    const now = new Date();
    const rules = await categoryRules();
    await rules.updateOne(
      { userId: session.userId, merchantKey },
      {
        $set: {
          category: parsed.data.category,
          merchant: txn.merchant ?? merchantKey,
          updatedAt: now,
        },
        $setOnInsert: {
          userId: session.userId,
          merchantKey,
          createdAt: now,
        },
      },
      { upsert: true }
    );
  }

  return NextResponse.json({ ok: true });
}
