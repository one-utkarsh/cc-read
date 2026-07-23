// Single-source-of-truth auth callback.
//
// Flow:
//   1. User clicks "Sign in with Google" on /connect → /api/gmail/connect
//      returns the OAuth URL → user grants access on Google's screen.
//   2. Google redirects here with `?code=...`.
//   3. We exchange the code for tokens, get the user's Gmail address +
//      profile (first/last name, picture), upsert a user record keyed by
//      that email, set the session cookie, and redirect to the right page.

import { NextRequest, NextResponse } from "next/server";
import { exchangeCodeForTokens } from "@/lib/gmail/client";
import { users } from "@/lib/db/mongo";
import { setSessionCookie } from "@/lib/auth/session";
import { startWatch } from "@/lib/gmail/watch";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3010";

  if (error) {
    return NextResponse.redirect(
      `${appUrl}/connect?error=${encodeURIComponent(error)}`
    );
  }
  if (!code) {
    return NextResponse.redirect(`${appUrl}/connect?error=missing_code`);
  }

  let auth;
  try {
    auth = await exchangeCodeForTokens(code);
  } catch (e) {
    console.error("[oauth.callback] exchange failed", e);
    return NextResponse.redirect(`${appUrl}/connect?error=oauth_failed`);
  }

  const u = await users();
  const now = new Date();

  // Upsert by Gmail address (= user identity in this app).
  // - New user: $setOnInsert seeds createdAt + discoveryStatus="idle" + names from Google
  // - Returning user: $set refreshes Gmail tokens, leaves names/dob alone.
  await u.updateOne(
    { email: auth.email },
    {
      $setOnInsert: {
        email: auth.email,
        firstName: auth.firstName,
        lastName: auth.lastName,
        picture: auth.picture,
        discoveryStatus: "idle",
        createdAt: now,
      },
      $set: {
        gmail: {
          email: auth.email,
          accessToken: auth.accessToken,
          refreshToken: auth.refreshToken,
          tokenExpiresAt: auth.expiresAt,
          connectedAt: now,
        },
        updatedAt: now,
      },
    },
    { upsert: true }
  );

  const user = await u.findOne({ email: auth.email });
  if (!user) {
    // Shouldn't happen — upsert just ran.
    return NextResponse.redirect(`${appUrl}/connect?error=user_not_found`);
  }

  // Register the Gmail watch for real-time push (stores gmail.historyId cursor).
  // Fire-and-forget + no-op when GMAIL_PUBSUB_TOPIC is unset. Runs AFTER the
  // gmail upsert above so it isn't clobbered by that $set.
  void startWatch(user._id!.toString());

  // Decide where to send the user next.
  let redirectPath = "/dashboard";
  if (!user.firstName || !user.dob) {
    redirectPath = "/personal-info";
  } else if (
    user.discoveryStatus === "idle" ||
    user.discoveryStatus === "no_accounts_found" ||
    user.discoveryStatus === "failed" ||
    user.discoveryStatus === "needs_personal_info" ||
    user.discoveryStatus === "completed" ||
    user.discoveryStatus === "discovering" ||
    user.discoveryStatus === "syncing_transactions"
  ) {
    redirectPath = "/discovery";
  }

  const res = NextResponse.redirect(`${appUrl}${redirectPath}`);
  await setSessionCookie(res, {
    userId: user._id!.toString(),
    email: user.email,
  });
  return res;
}
