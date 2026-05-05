import type { gmail_v1 } from "googleapis";

export interface FetchedEmail {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: Date;
  snippet: string;
  bodyText: string;
  bodyHtml: string;
  attachments: Array<{ id: string; filename: string; mimeType: string }>;
}

export async function listMessageIds(
  gmail: gmail_v1.Gmail,
  query: string,
  max = 200
): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const res = await gmail.users.messages.list({
      userId: "me",
      q: query,
      maxResults: Math.min(max - ids.length, 100),
      pageToken,
    });
    res.data.messages?.forEach((m) => m.id && ids.push(m.id));
    pageToken = res.data.nextPageToken || undefined;
    if (ids.length >= max) break;
  } while (pageToken);
  return ids;
}

export async function getMessage(
  gmail: gmail_v1.Gmail,
  messageId: string
): Promise<FetchedEmail> {
  const res = await gmail.users.messages.get({
    userId: "me",
    id: messageId,
    format: "full",
  });

  const msg = res.data;
  const headers = msg.payload?.headers || [];
  const get = (name: string) =>
    headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || "";

  const subject = get("Subject");
  const from = get("From");
  const dateStr = get("Date");
  const internalDate = msg.internalDate ? new Date(Number(msg.internalDate)) : new Date();
  const date = dateStr ? new Date(dateStr) : internalDate;

  const { text, html, attachments } = extractParts(msg.payload || {});

  return {
    id: msg.id || messageId,
    threadId: msg.threadId || "",
    subject,
    from,
    date: isNaN(date.getTime()) ? internalDate : date,
    snippet: msg.snippet || "",
    bodyText: text,
    bodyHtml: html,
    attachments,
  };
}

function extractParts(payload: gmail_v1.Schema$MessagePart): {
  text: string;
  html: string;
  attachments: Array<{ id: string; filename: string; mimeType: string }>;
} {
  let text = "";
  let html = "";
  const attachments: Array<{ id: string; filename: string; mimeType: string }> = [];

  const walk = (p: gmail_v1.Schema$MessagePart) => {
    const mime = p.mimeType || "";
    const filename = p.filename || "";
    const data = p.body?.data;
    const attachmentId = p.body?.attachmentId;

    if (filename && attachmentId && mime.toLowerCase().includes("pdf")) {
      attachments.push({ id: attachmentId, filename, mimeType: mime });
    } else if (mime === "text/plain" && data) {
      text += decodeBase64Url(data);
    } else if (mime === "text/html" && data) {
      html += decodeBase64Url(data);
    }
    p.parts?.forEach(walk);
  };
  walk(payload);

  if (!text && html) {
    text = stripHtml(html);
  }
  return { text, html, attachments };
}

export async function getAttachmentBytes(
  gmail: gmail_v1.Gmail,
  messageId: string,
  attachmentId: string
): Promise<Buffer> {
  const res = await gmail.users.messages.attachments.get({
    userId: "me",
    messageId,
    id: attachmentId,
  });
  const data = res.data.data;
  if (!data) throw new Error("Empty attachment data");
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function decodeBase64Url(s: string): string {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf-8");
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>(\n)?/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
