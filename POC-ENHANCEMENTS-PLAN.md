# credit-card (TS POC) — Enhancement Plan (bring pfm learnings back)

Goal: keep this a simple POC (same collections / DB / multi-bank parsers), but add
the three capabilities pfm has and this project lacks:

1. **Real-time email parsing** (Gmail history-diff push) — for statements AND txns.
2. **Exact "why we fell back to AI" logging** — which field was missing, per statement.
3. **AI transaction categorization** — a task that sends txns to Gemini and writes
   back the category (this repo only has a static category LIST + "Untagged").

Scope guard: **do NOT touch the multi-bank parsers** (axis/icici/sbi/generic) —
they stay. Do NOT restructure collections/DB. Extend, don't rewrite.

---

## What this project HAS (verified)

- Discovery worker (`lib/workers/discovery.ts`) — 35-day statement scan, PDF crack,
  multi-bank parse, Gemini statement fallback.
- Historical worker (`lib/workers/historical.ts`) — 6-mo alert scan → transactions.
- Multi-bank statement parsers: hdfc / axis / icici / sbi / generic.
- Alert parser (`lib/parser/alerts.ts`), classifier (`lib/parser/classify.ts`).
- Gemini **statement** extraction fallback (`lib/gemini/extract-statement.ts`).
- Gmail OAuth + fetch + search. Mongo. Next.js API routes.

## What it's MISSING (the 3 asks)

| Gap | Evidence |
|---|---|
| **Real-time** (pubsub/watch/history) | grep for pubsub/watch/history.list = **empty** |
| **Per-field missing log** (why AI) | only `"result is sparse — trying Gemini"` — never says WHICH field. TS has no `missingFields`. |
| **AI txn categorization** | `lib/categories.ts` is a static LIST; txns inserted as `"Untagged"`; no worker sends them to Gemini. |

---

## Enhancement 1 — Real-time via Gmail history diff

Mirror pfm's mechanic (`HandlePushNotification` + `ListHistoryAddedMessages`).

**New files**
- `lib/gmail/history.ts` — `listHistoryAddedMessages(gmail, startHistoryId)`:
  `gmail.users.history.list({startHistoryId, historyTypes:['messageAdded']})`,
  paginate `nextPageToken`, collect `messagesAdded[].message.id`, skip SENT/DRAFT.
  On 404 (stale cursor) → return `{ok:false}` so caller falls back.
- `lib/gmail/watch.ts` — `startWatch(gmail, topic)` (`users.watch`, store returned
  `historyId` + expiration on the user doc), `renewWatch` (re-register near expiry).
- `app/api/gmail/push/route.ts` — Pub/Sub push endpoint:
  1. decode `{emailAddress, historyId}`
  2. resolve user by email (needs a `users` lookup by gmail address — index it)
  3. `listHistoryAddedMessages(startHistoryId = stored cursor)`; fallback to a
     short `messages.list` window if no/stale cursor
  4. for each new message id → **reuse the existing per-email pipeline** (below)
  5. advance stored cursor AFTER processing

**Reuse, don't duplicate:** extract the per-email body of `discovery.ts`
(`processOneStatementEmail`) and the alert path of `historical.ts` into a shared
`processOneEmail(userId, messageId)` that:
- `classifyEmail` → statement | alert | irrelevant
- statement → existing multi-bank parse → (declared/known card) → upsert statement
- alert → existing alert parse → match card by last4 → insert txn
- dedup via the existing `emailEntries` collection (processed flag)

**Store on the user doc** (existing `users`): `gmail.historyId`, `gmail.watchExpiry`.
No new collection. Add an index on the gmail email field for the push→user lookup.

Fallback + cursor-after-process + pagination = same safety as pfm.

---

## Enhancement 2 — Exact "why AI" / "why dropped" logging

Port pfm's `MissingFields` idea into the TS parsers. Today the code only says
"sparse — trying Gemini." Make it say WHICH fields and WHY.

**`lib/parser/banks/statements/index.ts`** — add:
```ts
export function missingStatementFields(s: ParsedStatement | null): string[] {
  if (!s) return ["all"];
  const miss: string[] = [];
  if (!s.last4) miss.push("last4");
  if (s.totalDue == null) miss.push("total_due");
  if (s.minDue == null) miss.push("min_due");
  if (s.creditLimit == null) miss.push("credit_limit");
  if (s.availableCredit == null) miss.push("available_credit");
  if (!s.dueDate) miss.push("due_date");
  return miss;
}
```

**`lib/workers/discovery.ts`** (+ the new shared `processOneEmail`) — replace the
vague log with a precise one BEFORE the Gemini call:
```ts
if (!isStatementComplete(parsed)) {
  console.log(`[parse] ${bank} statement incomplete msg=${messageId} ` +
    `last4=${parsed?.last4 ?? "?"} missing=[${missingStatementFields(parsed).join(",")}] ` +
    `→ ${isGeminiConfigured() ? "AI fallback" : "AI disabled, keeping regex"}`);
}
```

**Alert path** — when an email classified as a txn alert fails to yield a usable
transaction, log the reason (today `historical.ts` only sets
`processingError:"parse_failed"` silently):
```ts
// alert parsed but no amount/merchant/last4:
console.log(`[parse] alert unparsed msg=${messageId} from=${from} ` +
  `subj="${subject.slice(0,60)}" reason=${!amount ? "no_amount" : !last4 ? "no_card" : "no_merchant"}`);
```
Optionally also append to an `unparsed_emails.log` (like the cc-watch UnparsedLogger)
so you have a running to-do list of formats the regex missed. **POC-friendly: a log
line is enough; the point is to SEE exactly what/why.**

Result: for every statement/alert you can read the log and know
"cool, `min_due` was missing → that's why it went to AI" or
"alert had no last4 → that's why it was dropped."

---

## Enhancement 3 — AI transaction categorization (task)

Today: txns are inserted `category:"Untagged"`; `categories.ts` is just the allowed
list; nothing categorizes them. Add a Gemini categorization pass that mirrors the
statement AI fallback pattern already here.

**New file `lib/gemini/categorize-transactions.ts`:**
```ts
// Batch untagged txns → Gemini → { id, category (from CC_CATEGORIES), merchant, reason }
export async function categorizeTransactions(txns: {id,merchant,amount,rawDesc}[]) {...}
```
- System prompt: "Assign each transaction ONE category from this exact list:
  [CC_CATEGORIES]. Return JSON array of {id, category, merchant, reason}. Never
  invent a category." (reuse `CC_CATEGORIES` as the closed set.)
- Reuse the existing `lib/gemini/client.ts`.

**New worker `lib/workers/categorize.ts`:**
```ts
export async function runCategorization(userId?: string) {
  // find txns where category in ["","Untagged"] AND preserveTag != true, bounded batch
  // → categorizeTransactions(batch)
  // → update each txn: category, categorySource:"ai", aiMerchant, aiReason
  // → recurse until none left or a cap
}
```
- Mirror pfm's guardrails, POC-light: a bounded batch (e.g. 20), a simple in-flight
  flag to avoid concurrent runs, a max-recursion cap. No need for the full
  distributed-lock/circuit-breaker at POC scale.

**Trigger it** after inserts:
- End of `historical.ts` refetch and after real-time alert inserts → call
  `runCategorization(userId)` (or enqueue if you add a queue later).
- Optional API route `app/api/transactions/categorize/route.ts` to run on demand.

**Write-back fields on the txn doc:** `category`, `categorySource:"ai"|"rule"|"user"`,
`aiMerchant`, `aiReason`. (The `[id]/category` route already lets a user override →
set `preserveTag:true` so AI won't re-touch it.)

---

## What pfm HAS that this POC does NOT (summary for you)

| Capability | pfm | this POC | Plan |
|---|---|---|---|
| Real-time (history diff push) | ✅ | ❌ | **Enh 1** |
| Per-field "why AI" log | ✅ (`MissingFields`) | ❌ (vague) | **Enh 2** |
| Alert "why dropped" log | ✅ (`no_matching_card`/`parse_failed`) | partial (silent flag) | **Enh 2** |
| AI txn categorization | ✅ (Bedrock task) | ❌ (static list only) | **Enh 3** |
| Raw→processed idempotent store | ✅ | ❌ (direct writes) | *out of scope — POC keeps direct* |
| Declared-only + delete-undeclares | ✅ | partial | *out of scope for now* |
| Multi-bank parsers | HDFC only | ✅ (axis/icici/sbi/…) | **keep as-is, don't touch** |

The POC already wins on multi-bank; pfm wins on real-time, logging, and AI
categorization. This plan brings those 3 across without disturbing the POC's DB or
its other-bank parsers.

---

## Build order

1. **Enh 2 (logging)** first — smallest, immediately shows you the parse/AI/drop
   reasons on the CURRENT flows. No new infra.
2. **Enh 3 (AI categorization)** — self-contained; reuses gemini client + category list.
3. **Enh 1 (real-time)** — biggest; extract shared `processOneEmail`, add
   history/watch/push. Do last so it reuses the (now better-logged) pipeline.

Each is independent and testable on its own.
