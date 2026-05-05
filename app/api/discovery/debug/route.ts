// Debug endpoint: runs each Gmail search query and returns counts + first
// few subjects so we can see exactly what Gmail finds without doing a full
// discovery run. Useful when "no_accounts_found" happens.

import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { getGmailClient } from "@/lib/gmail/client";
import {
  buildStatementWithAttachmentQuery,
  buildStatementBodyQuery,
  buildAllBankEmailsQuery,
} from "@/lib/gmail/search";
import { listMessageIds, getMessage } from "@/lib/gmail/fetch";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const days = 45;
  const queries = {
    "subject-with-attachment": buildStatementWithAttachmentQuery(days),
    "subject-body-only": buildStatementBodyQuery(days),
    "any-pdf-fallback": buildAllBankEmailsQuery(days),
  };

  try {
    const gmail = await getGmailClient(session.userId);
    const result: Record<
      string,
      { query: string; count: number; samples: { subject: string; from: string; date: string; attachments: number }[] }
    > = {};

    for (const [label, q] of Object.entries(queries)) {
      const ids = await listMessageIds(gmail, q, 30);
      const samples: {
        subject: string;
        from: string;
        date: string;
        attachments: number;
      }[] = [];
      for (const id of ids.slice(0, 8)) {
        try {
          const m = await getMessage(gmail, id);
          samples.push({
            subject: m.subject,
            from: m.from,
            date: m.date.toISOString(),
            attachments: m.attachments.length,
          });
        } catch {
          // skip
        }
      }
      result[label] = { query: q, count: ids.length, samples };
    }

    return NextResponse.json({ days, result });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}
