import { google, type gmail_v1 } from "googleapis";
import { OAuth2Client } from "google-auth-library";
import { users } from "@/lib/db/mongo";
import { ObjectId } from "mongodb";

export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
];

export function getOAuthClient(): OAuth2Client {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3010";
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_OAUTH_CLIENT_ID/SECRET not configured");
  }
  return new google.auth.OAuth2(
    clientId,
    clientSecret,
    `${appUrl}/api/gmail/callback`
  );
}

export function buildAuthUrl(state: string): string {
  const oauth = getOAuthClient();
  return oauth.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: GMAIL_SCOPES,
    state,
    include_granted_scopes: true,
  });
}

export interface GoogleAuthResult {
  email: string;
  firstName?: string;
  lastName?: string;
  picture?: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

export async function exchangeCodeForTokens(
  code: string
): Promise<GoogleAuthResult> {
  const oauth = getOAuthClient();
  const { tokens } = await oauth.getToken(code);
  if (!tokens.access_token) throw new Error("No access token returned");
  oauth.setCredentials(tokens);

  // Fetch the user's profile (email, given_name, family_name, picture)
  const userInfo = await google.oauth2({ version: "v2", auth: oauth }).userinfo.get();
  const email = userInfo.data.email;
  if (!email) throw new Error("No email returned from Google");

  return {
    email,
    firstName: userInfo.data.given_name || undefined,
    lastName: userInfo.data.family_name || undefined,
    picture: userInfo.data.picture || undefined,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || "",
    expiresAt: tokens.expiry_date
      ? new Date(tokens.expiry_date)
      : new Date(Date.now() + 55 * 60 * 1000),
  };
}

export async function getGmailClient(userId: string): Promise<gmail_v1.Gmail> {
  const u = await users();
  const user = await u.findOne({ _id: new ObjectId(userId) });
  if (!user?.gmail) throw new Error("Gmail not connected");

  const oauth = getOAuthClient();
  oauth.setCredentials({
    access_token: user.gmail.accessToken,
    refresh_token: user.gmail.refreshToken,
    expiry_date: user.gmail.tokenExpiresAt.getTime(),
  });

  // Refresh if expiring within 5 min
  if (user.gmail.tokenExpiresAt.getTime() - Date.now() < 5 * 60 * 1000) {
    try {
      const { credentials } = await oauth.refreshAccessToken();
      if (credentials.access_token) {
        await u.updateOne(
          { _id: new ObjectId(userId) },
          {
            $set: {
              "gmail.accessToken": credentials.access_token,
              "gmail.tokenExpiresAt": credentials.expiry_date
                ? new Date(credentials.expiry_date)
                : new Date(Date.now() + 55 * 60 * 1000),
              updatedAt: new Date(),
            },
          }
        );
      }
    } catch (e) {
      console.error("[gmail] token refresh failed", e);
    }
  }

  return google.gmail({ version: "v1", auth: oauth });
}
