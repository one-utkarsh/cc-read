import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getSession } from "@/lib/auth/session";
import { users } from "@/lib/db/mongo";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ user: null }, { status: 200 });
  const u = await users();
  const user = await u.findOne({ _id: new ObjectId(session.userId) });
  if (!user) return NextResponse.json({ user: null }, { status: 200 });
  return NextResponse.json({
    user: {
      id: user._id?.toString(),
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      dob: user.dob,
      hasGmail: !!user.gmail,
      gmailEmail: user.gmail?.email,
      discoveryStatus: user.discoveryStatus,
      hasPersonalInfo: !!(user.firstName && user.dob),
    },
  });
}
