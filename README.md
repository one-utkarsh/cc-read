# Credit Card Tracker

A self-hosted Next.js app that connects to your Gmail, finds your credit card
statements + transaction alerts, and gives you a dashboard with spends,
category breakdowns, and per-card outstanding/limits.

**What makes this different:** unlike the Go PFM service (HDFC-only), this app
ships **multi-bank parsers** out of the box — statement *and* transaction-alert
parsing across a range of Indian issuers, with a generic fallback for the rest.

Stack: **Next.js 15 (App Router) + TypeScript + MongoDB + Gemini 2.0 Flash + Tailwind**.

## Onboarding flow

1. **Connect Gmail** — Google OAuth (read-only). Your Google email **is** your
   identity; the session cookie is set on the OAuth callback. There is no
   separate email/password signup.
2. **Personal info** — first name + last name + DOB. Used **only** to decrypt
   password-protected PDF statements (most Indian banks lock them with
   `<NAME4><DDMM>` etc.).
3. **Discover cards** — we scan the last **35 days** of Gmail for statement
   emails, decrypt PDF attachments, parse them, and surface every card we find.
4. **Confirm cards** — pick which cards you want to track. The rest are deleted.
5. **Sync transactions** — for each confirmed card we pull **180 days** of
   transaction-alert emails, parse them, and store them.
6. **Dashboard** — overview, transactions, insights, per-card view.

> Transactions are stored `Untagged` today. AI categorization is **not wired
> yet** (see [Roadmap](#roadmap)); a static category list exists in
> `lib/categories.ts` and users can manually set a category (protected by
> `preserveTag`).

## Supported banks (multi-bank — the differentiator)

**Transaction-alert parsers** (dedicated regex shapes):
**HDFC, ICICI, Axis, SBI, Kotak, American Express, IDFC First, HSBC, BOBCARD** —
plus a **generic fallback** parser for any unrecognised issuer.

**Statement (PDF) parsers**: **HDFC, ICICI, Axis, SBI** — plus a **generic**
statement parser.

If the regex parser can't extract a clean statement (sparse data, unusual
layout), we fall back to **Gemini** which reads the raw PDF text and returns
structured JSON.

## Prerequisites

- Node.js 20+
- MongoDB (local or Atlas)
- A Google Cloud project with **Gmail API** enabled and OAuth client
  credentials. Add `http://localhost:3010/api/gmail/callback` as an
  authorized redirect URI.
- A **Gemini API key** from Google AI Studio (free tier works).

## Setup

```bash
cp .env.local.example .env.local
# Fill in: MONGODB_URI, JWT_SECRET, GOOGLE_OAUTH_CLIENT_ID/SECRET,
#          NEXT_PUBLIC_APP_URL, GEMINI_API_KEY

npm install
npm run dev
```

App runs on **http://localhost:3010**.

## Environment variables

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | Mongo connection string |
| `MONGODB_DB` | Database name (default: `credit_card_tracker`) |
| `JWT_SECRET` | Secret for signing session cookies |
| `NEXT_PUBLIC_APP_URL` | Public URL of this app (used in the OAuth redirect) |
| `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | Google OAuth client credentials |
| `GOOGLE_CLOUD_PROJECT` | GCP project (reserved for Gmail Pub/Sub push) |
| `GMAIL_PUBSUB_TOPIC` | Pub/Sub topic for real-time push (reserved; see Roadmap) |
| `GEMINI_API_KEY` | Google AI Studio API key |
| `GEMINI_MODEL` | Defaults to `gemini-2.0-flash` |

## Architecture

```
app/
├── (pages)
│   ├── connect/                  Gmail OAuth start
│   ├── personal-info/            Name + DOB capture
│   ├── discovery/                Polls progress, lets user confirm cards
│   └── dashboard/                Overview, transactions, cards
└── api/
    ├── auth/                     me, logout (identity comes from Gmail OAuth)
    ├── gmail/                    connect, callback, disconnect
    ├── personal-info/            save name + DOB
    ├── discovery/                start, status, confirm, debug, account/[id]
    ├── transactions/             list, category update, categories, refetch
    ├── accounts/                 list confirmed cards
    └── dashboard/                overview

lib/
├── db/mongo.ts                   Mongo client + collection helpers
├── auth/session.ts               JWT in httpOnly cookie
├── gmail/                        OAuth client + search query builders + fetch
├── pdf/                          Password candidates + decrypt + extract
├── gemini/                       client + statement extraction fallback
├── parser/
│   ├── classify.ts               Email type classifier
│   ├── alerts.ts                 Top-level alert parser (dispatches per issuer)
│   ├── statement.ts              Regex statement parser (PDF or HTML)
│   ├── issuer.ts                 Bank + network detection
│   ├── amount.ts                 Amount + last4 extraction
│   ├── dates.ts                  Flexible Indian date parsing
│   └── banks/                    Per-bank alert + statement parsers
│       └── statements/           hdfc, icici, axis, sbi, generic
└── workers/
    ├── discovery.ts              35-day statement scan
    └── historical.ts             180-day txn alert sync
```

## Data model (MongoDB)

| Collection | Key indexes | Purpose |
|---|---|---|
| `users` | `{ email }` unique | Account + Gmail tokens + discovery state |
| `cc_accounts` | `{ userId, cardIssuer, last4 }` unique | One per discovered card |
| `cc_statements` | `{ userId, emailMessageId }` unique | One per parsed statement email |
| `cc_transactions` | `{ internalId }` unique | Deduped transaction records |
| `cc_email_entries` | `{ userId, emailMessageId }` unique | Per-email audit + dedup |

## How statement parsing works

1. **Search Gmail** for messages from known issuer senders with subjects
   containing "credit card statement" / "e-statement" / etc., last 35 days.
2. **Download each PDF attachment**.
3. **Build a candidate password list** from name + DOB:
   - HDFC: `<FNAME4><DDMM>` uppercase
   - ICICI / Axis / SC: `<fname4><DDMM>` lowercase
   - SBI: `<DDMMYYYY>`
   - Amex: `<FNAME4><LAST4>` (when last4 known)
   - …plus generic combinations (`<DDMMYYYY>`, `<fname><DDMM>`, etc.)
   - Plus filename-derived digit hints
   - Plus a brute-force tail (`<base><0000-9999>`) capped at 2000 attempts
4. **Decrypt + extract text**.
5. **Regex parse** the text — looks for card last4, totals, due date, and
   per-line transactions in `<date> <description> <amount> [Cr|Dr]` form.
6. **Gemini fallback** — if the regex result is incomplete (missing last4,
   totals, or due date), we send the raw text to Gemini 2.0 Flash with a strict
   JSON schema and use its result.

## How transaction alerts work

For each confirmed card, we search Gmail for messages mentioning the last4
in the last 180 days. Each email is classified
(`transaction_alert | payment_alert | refund_alert | statement | irrelevant`)
then handed to a per-bank alert parser (see [Supported banks](#supported-banks-multi-bank--the-differentiator));
unknown issuers fall through to the generic parser.

Each parsed transaction gets a stable `internalId` (`alert_<messageId>`) so
re-running the sync is idempotent.

## Categories

`lib/categories.ts` holds the closed category list: Shopping, Food & Drinks,
Groceries, Travel, Commute, Entertainment, Medical, Education, Utility Bills,
Subscriptions, Insurance, Rent, EMI, Pet Care, House Help, Refunds, Cashback,
Reward, Bill Payment, Fuel, Other.

Transactions are inserted `Untagged`. A user can set a category manually via
`PATCH /api/transactions/[id]/category`, which sets `preserveTag = true` so a
future automated pass won't overwrite it.

## Roadmap

Capabilities the Go PFM service has that this POC does not yet — see
[POC-ENHANCEMENTS-PLAN.md](POC-ENHANCEMENTS-PLAN.md):

- **AI transaction categorization** — a Gemini pass that tags `Untagged` txns
  against the closed category list. Not built yet.
- **Real-time Gmail push** — `users.watch` + Pub/Sub + history-diff ingestion.
  Env vars (`GOOGLE_CLOUD_PROJECT`, `GMAIL_PUBSUB_TOPIC`) are reserved; the
  handler is not wired yet.
- **Per-field "why AI / why dropped" logging** — log exactly which statement
  field was missing (why we fell back to Gemini) and why an alert was dropped.

Multi-bank parsing stays as-is — it's this project's advantage over PFM.

## Production notes

- The discovery + historical workers run **inline** in the API route after
  responding to the client. This works fine on a long-lived Node server but
  on serverless platforms (Vercel) you'll want to swap them for a queue
  (Inngest, Trigger.dev, or QStash).
- Gmail Pub/Sub push notifications for live txn updates are **not wired yet**
  (see Roadmap).
