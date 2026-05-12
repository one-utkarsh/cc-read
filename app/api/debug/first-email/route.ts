// Debug-only: fetch the newest email from a user's Gmail by their address.
// No auth. Use ?email=<gmail-address>.

import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { users } from "@/lib/db/mongo";
import { getGmailClient } from "@/lib/gmail/client";
import { listMessageIds, getMessage } from "@/lib/gmail/fetch";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const email = url.searchParams.get("email");
  if (!email) {
    return NextResponse.json({ error: "email query param required" }, { status: 400 });
  }

  const u = await users();
  const user = await u.findOne({ email });
  if (!user) return NextResponse.json({ error: "user not found" }, { status: 404 });
  if (!user.gmail) {
    return NextResponse.json({ error: "user has no gmail connected" }, { status: 400 });
  }

  const gmail = await getGmailClient(user._id!.toString());
  const ids = await listMessageIds(gmail, "newer_than:30d", 1);
  if (ids.length === 0) {
    return NextResponse.json({ error: "no recent emails found" }, { status: 404 });
  }

  const msg = await getMessage(gmail, ids[0]);
  return NextResponse.json({
    id: msg.id,
    subject: msg.subject,
    from: msg.from,
    date: msg.date,
    bodyText: msg.bodyText.slice(0, 5000),
  });
}
