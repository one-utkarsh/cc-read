import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { users } from "@/lib/db/mongo";

export const runtime = "nodejs";

const Body = z.object({
  firstName: z.string().min(1).max(60),
  lastName: z.string().min(0).max(60).optional().default(""),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "DOB must be YYYY-MM-DD"),
});

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const json = await req.json().catch(() => null);
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "invalid" },
      { status: 400 }
    );
  }
  const u = await users();
  await u.updateOne(
    { _id: new ObjectId(session.userId) },
    {
      $set: {
        firstName: parsed.data.firstName.trim(),
        lastName: parsed.data.lastName.trim(),
        dob: parsed.data.dob,
        updatedAt: new Date(),
      },
    }
  );
  return NextResponse.json({ ok: true });
}
