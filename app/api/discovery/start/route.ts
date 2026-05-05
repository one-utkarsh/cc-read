import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getSession } from "@/lib/auth/session";
import { users } from "@/lib/db/mongo";
import { runDiscovery } from "@/lib/workers/discovery";

export const runtime = "nodejs";
export const maxDuration = 300; // 5 min

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const u = await users();
  const user = await u.findOne({ _id: new ObjectId(session.userId) });
  if (!user) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!user.gmail) {
    return NextResponse.json({ error: "gmail_not_connected" }, { status: 400 });
  }
  if (!user.firstName || !user.dob) {
    return NextResponse.json({ error: "needs_personal_info" }, { status: 400 });
  }
  if (user.discoveryStatus === "discovering" || user.discoveryStatus === "syncing_transactions") {
    return NextResponse.json({ ok: true, alreadyRunning: true });
  }

  // Mark as starting and kick off the worker without awaiting.
  await u.updateOne(
    { _id: new ObjectId(session.userId) },
    { $set: { discoveryStatus: "discovering", discoveryStartedAt: new Date() } }
  );

  // Fire-and-forget. In dev, this runs in the same Node process (long-lived).
  // In serverless deployments, swap this for an event/queue trigger.
  runDiscovery(session.userId).catch((e) => console.error("[discovery] bg failed", e));

  return NextResponse.json({ ok: true });
}
