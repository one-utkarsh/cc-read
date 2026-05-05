import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getSession } from "@/lib/auth/session";
import { accounts, statements, transactions } from "@/lib/db/mongo";

export const runtime = "nodejs";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const a = await accounts();
  const acc = await a.findOne({ _id: new ObjectId(id), userId: session.userId });
  if (!acc) return NextResponse.json({ error: "not_found" }, { status: 404 });

  await Promise.all([
    a.deleteOne({ _id: acc._id }),
    (await statements()).deleteMany({ accountId: id }),
    (await transactions()).deleteMany({ accountId: id }),
  ]);
  return NextResponse.json({ ok: true });
}
