// Returns the Google OAuth URL. Public — this is the entry point for both
// new users (signing in for the first time) and returning users (re-connecting).
// The actual auth happens in /api/gmail/callback after Google redirects back.

import { NextResponse } from "next/server";
import { buildAuthUrl } from "@/lib/gmail/client";

export const runtime = "nodejs";

export async function POST() {
  // No state needed — the OAuth callback identifies the user by their Gmail
  // address from Google's userinfo response, not from the state parameter.
  const url = buildAuthUrl("");
  return NextResponse.json({ url });
}
