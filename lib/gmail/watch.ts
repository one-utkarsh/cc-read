import { ObjectId } from "mongodb";
import { users } from "@/lib/db/mongo";
import { getGmailClient } from "@/lib/gmail/client";

// Gmail watches last ~7 days; renew when within this window of expiry.
const WATCH_RENEW_THRESHOLD_MS = 2 * 24 * 60 * 60 * 1000;

function pubsubTopic(): string {
  return process.env.GMAIL_PUBSUB_TOPIC || "";
}

// startWatch registers a Gmail users.watch so Gmail pushes change
// notifications to our Pub/Sub topic, then stores the returned historyId
// (the real-time cursor) and expiry on the user. No-op when GMAIL_PUBSUB_TOPIC
// is unset — real-time is simply disabled in that case (same guard as pfm).
export async function startWatch(userId: string): Promise<void> {
  const topic = pubsubTopic();
  if (!topic) {
    console.log("[gmail.watch] no GMAIL_PUBSUB_TOPIC configured — skipping watch");
    return;
  }
  try {
    const gmail = await getGmailClient(userId);
    const res = await gmail.users.watch({
      userId: "me",
      requestBody: {
        topicName: topic,
        labelIds: ["INBOX"],
        labelFilterAction: "include",
      },
    });

    const u = await users();
    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (res.data.historyId) {
      set["gmail.historyId"] = String(res.data.historyId);
    }
    if (res.data.expiration) {
      set["gmail.watchExpiry"] = new Date(Number(res.data.expiration));
    }
    await u.updateOne({ _id: new ObjectId(userId) }, { $set: set });
    console.log(`[gmail.watch] registered for user ${userId}, historyId=${res.data.historyId}`);
  } catch (e) {
    console.error("[gmail.watch] users.watch failed", e instanceof Error ? e.message : e);
  }
}

// renewWatch re-registers the watch if it's missing or within the renew
// threshold of expiry. Callable from a cron/route; POC can also rely on
// re-connect to refresh the watch.
export async function renewWatch(userId: string): Promise<void> {
  if (!pubsubTopic()) return;
  const u = await users();
  const user = await u.findOne({ _id: new ObjectId(userId) });
  if (!user?.gmail) return;
  const expiry = user.gmail.watchExpiry?.getTime() ?? 0;
  if (expiry - Date.now() > WATCH_RENEW_THRESHOLD_MS) return; // still fresh
  await startWatch(userId);
}
