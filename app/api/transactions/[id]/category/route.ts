import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { transactions } from "@/lib/db/mongo";
import { CC_CATEGORIES } from "@/lib/categories";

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
  const result = await t.updateOne(
    { _id: new ObjectId(id), userId: session.userId },
    {
      $set: {
        category: parsed.data.category,
        preserveTag: true,
        updatedAt: new Date(),
      },
    }
  );
  if (result.matchedCount === 0) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
