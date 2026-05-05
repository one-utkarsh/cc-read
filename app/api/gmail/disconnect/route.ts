// Disconnect = full delete.
//
// Since Gmail OAuth IS the user identity in this app, "disconnect" means
// deleting everything: the user row, all accounts, transactions, statements,
// email entries — and clearing the session cookie so the next visit goes
// to /connect.

import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getSession, clearSessionCookie } from "@/lib/auth/session";
import {
  users,
  accounts,
  transactions,
  statements,
  emailEntries,
} from "@/lib/db/mongo";

export const runtime = "nodejs";

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const userId = session.userId;
  const [a, t, s, e, u] = await Promise.all([
    accounts(),
    transactions(),
    statements(),
    emailEntries(),
    users(),
  ]);
  await Promise.all([
    a.deleteMany({ userId }),
    t.deleteMany({ userId }),
    s.deleteMany({ userId }),
    e.deleteMany({ userId }),
  ]);
  await u.deleteOne({ _id: new ObjectId(userId) });

  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
}
