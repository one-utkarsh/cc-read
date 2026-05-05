# Credit Card Tracker

A self-hosted Next.js app that connects to your Gmail, finds your credit card
statements + transaction alerts, and gives you a dashboard with spends,
category breakdowns, and per-card outstanding/limits.

Stack: **Next.js 15 (App Router) + TypeScript + MongoDB + Gemini 2.0 Flash + Tailwind**.

## Onboarding flow

1. **Sign up / Log in** — email + password.
2. **Connect Gmail** — OAuth, read-only access.
3. **Personal info** — first name + last name + DOB. Used **only** to decrypt
   password-protected PDF statements (most Indian banks lock them with
   `<NAME4><DDMM>` etc.).
4. **Discover cards** — we scan the last 30 days of Gmail for statement
   emails, decrypt PDF attachments, parse them, and surface every card we find.
5. **Confirm cards** — pick which cards you want to track. The rest are deleted.
6. **Sync transactions** — for each confirmed card we pull 180 days of
   transaction-alert emails and statement emails, parse them, and store them.
7. **Categorize** — Gemini 2.0 Flash assigns categories to untagged
   transactions in batches.
8. **Dashboard** — overview, transactions, insights, per-card view.

## Supported banks

Statement parsing + transaction alerts: **HDFC, ICICI, Axis, SBI, Kotak,
American Express, RBL, IndusInd, Yes Bank, Standard Chartered, Citi**.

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
#          GEMINI_API_KEY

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
| `NEXT_PUBLIC_APP_URL` | Public URL of this app (used in OAuth redirect) |
| `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | Google OAuth client credentials |
| `GEMINI_API_KEY` | Google AI Studio API key |
| `GEMINI_MODEL` | Defaults to `gemini-2.0-flash` |

## Architecture

```
app/
├── (pages)
│   ├── login/                   email + password auth
│   ├── connect/                 Gmail OAuth start
│   ├── personal-info/           Name + DOB capture
│   ├── discovery/               Polls progress, lets user confirm cards
│   └── dashboard/               Overview, txns, insights, cards
└── api/
    ├── auth/                    login, signup, logout, me
    ├── gmail/                   connect, callback, disconnect
    ├── personal-info/           save name + DOB
    ├── discovery/               start, status, confirm, account/[id]
    ├── transactions/            list, category update, categories
    ├── accounts/                list confirmed cards
    └── insights/                overview, categories, merchants

lib/
├── db/mongo.ts                  Mongo client + collection helpers
├── auth/session.ts              JWT in httpOnly cookie
├── gmail/                       OAuth client + search query builders + fetch
├── pdf/                         Password candidates + qpdf decrypt + extract
├── gemini/                      Statement extraction + transaction categorization
├── parser/
│   ├── classify.ts              Email type classifier
│   ├── alerts.ts                Top-level alert parser
│   ├── statement.ts             Regex statement parser (PDF or HTML)
│   ├── issuer.ts                Bank + network detection
│   ├── amount.ts                Amount + last4 extraction
│   ├── dates.ts                 Flexible Indian date parsing
│   └── banks/                   Per-bank parsers (HDFC, ICICI, Axis, SBI, Kotak, Amex)
└── workers/
    ├── discovery.ts             30-day statement scan
    ├── historical.ts            180-day txn alert sync
    └── categorize.ts            Gemini batch categorization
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
   containing "credit card statement" / "e-statement" / etc., last 30 days.
2. **Download each PDF attachment**.
3. **Build a candidate password list** from name + DOB:
   - HDFC: `<FNAME4><DDMM>` uppercase
   - ICICI / Axis / SC: `<fname4><DDMM>` lowercase
   - SBI: `<DDMMYYYY>`
   - Amex: `<FNAME4><LAST4>` (when last4 known)
   - …plus generic combinations (`<DDMMYYYY>`, `<fname><DDMM>`, etc.)
   - Plus filename-derived digit hints
   - Plus a brute-force tail (`<base><0000-9999>`) capped at 2000 attempts
4. **Decrypt + extract text** with `mupdf` (pure WASM npm package, no system deps).
5. **Regex parse** the text — looks for card last4, totals, due date, and
   per-line transactions in `<date> <description> <amount> [Cr|Dr]` form.
6. **Gemini fallback** — if the regex result is sparse (no last4, < 3 txns,
   missing total), we send the raw text to Gemini 2.0 Flash with a strict
   JSON schema and use its result.

## How transaction alerts work

For each confirmed card, we search Gmail for messages mentioning the last4
in the last 180 days. Each email is classified
(`transaction_alert | payment_alert | refund_alert | statement | irrelevant`)
then handed to a per-bank parser:

- HDFC, ICICI, Axis, SBI, Kotak, Amex have dedicated regex shapes
- A generic fallback parser handles unknown banks

Each parsed transaction gets a stable `internalId` (`alert_<messageId>`) so
re-running the sync is idempotent.

## Categorization

After historical sync, the categorize worker pulls untagged transactions in
batches of 25 and asks Gemini to assign one of: Shopping, Food & Drinks,
Groceries, Travel, Commute, Entertainment, Medical, Education, Utility Bills,
Subscriptions, Insurance, Rent, EMI, Pet Care, House Help, Refunds, Cashback,
Reward, Bill Payment, Fuel, Other.

Manually re-categorized transactions are protected by `preserveTag = true`
so the AI won't overwrite them on a re-run.

## Production notes

- The discovery + historical workers run **inline** in the API route after
  responding to the client. This works fine on a long-lived Node server but
  on serverless platforms (Vercel) you'll want to swap them for a queue
  (Inngest, Trigger.dev, or QStash).
- Gmail Pub/Sub push notifications for live txn updates are not wired yet —
  webhook scaffold exists at `/api/webhook/gmail` (todo).
