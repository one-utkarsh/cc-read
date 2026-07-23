import { MongoClient, type Db, type Collection } from "mongodb";
import type {
  User,
  CreditCardAccount,
  CreditCardStatement,
  CreditCardTransaction,
  EmailRawEntry,
  CategoryRule,
} from "@/lib/types";

const uri = process.env.MONGODB_URI || "mongodb://localhost:27017";
const dbName = process.env.MONGODB_DB || "credit_card_tracker";

declare global {
  // eslint-disable-next-line no-var
  var __mongo_client__: MongoClient | undefined;
  // eslint-disable-next-line no-var
  var __mongo_indexes_built__: boolean | undefined;
}

function getClient(): MongoClient {
  if (!globalThis.__mongo_client__) {
    globalThis.__mongo_client__ = new MongoClient(uri, {
      maxPoolSize: 20,
    });
  }
  return globalThis.__mongo_client__;
}

export async function getDb(): Promise<Db> {
  const client = getClient();
  await client.connect();
  const db = client.db(dbName);
  if (!globalThis.__mongo_indexes_built__) {
    await ensureIndexes(db);
    globalThis.__mongo_indexes_built__ = true;
  }
  return db;
}

async function ensureIndexes(db: Db) {
  await db.collection<User>("users").createIndex({ email: 1 }, { unique: true });
  // Push→user lookup by the connected Gmail address (sparse: only users who
  // connected Gmail have gmail.email).
  await db.collection<User>("users").createIndex({ "gmail.email": 1 }, { sparse: true });
  await db
    .collection<CreditCardAccount>("cc_accounts")
    .createIndex({ userId: 1, cardIssuer: 1, last4: 1 }, { unique: true });
  await db.collection<CreditCardAccount>("cc_accounts").createIndex({ userId: 1, isActive: 1 });
  await db
    .collection<CreditCardStatement>("cc_statements")
    .createIndex({ userId: 1, emailMessageId: 1 }, { unique: true });
  await db.collection<CreditCardStatement>("cc_statements").createIndex({ accountId: 1, statementDate: -1 });
  await db
    .collection<CreditCardTransaction>("cc_transactions")
    .createIndex({ internalId: 1 }, { unique: true });
  await db
    .collection<CreditCardTransaction>("cc_transactions")
    .createIndex({ userId: 1, accountId: 1, transactionDate: -1 });
  // Backs the untagged scan (find txns with no categorySource yet).
  await db
    .collection<CreditCardTransaction>("cc_transactions")
    .createIndex({ userId: 1, categorySource: 1 });
  await db
    .collection<EmailRawEntry>("cc_email_entries")
    .createIndex({ userId: 1, emailMessageId: 1 }, { unique: true });
  // One rule per (user, merchant) — upserted on user category override.
  await db
    .collection<CategoryRule>("cc_category_rules")
    .createIndex({ userId: 1, merchantKey: 1 }, { unique: true });
}

export async function users(): Promise<Collection<User>> {
  return (await getDb()).collection<User>("users");
}
export async function accounts(): Promise<Collection<CreditCardAccount>> {
  return (await getDb()).collection<CreditCardAccount>("cc_accounts");
}
export async function statements(): Promise<Collection<CreditCardStatement>> {
  return (await getDb()).collection<CreditCardStatement>("cc_statements");
}
export async function transactions(): Promise<Collection<CreditCardTransaction>> {
  return (await getDb()).collection<CreditCardTransaction>("cc_transactions");
}
export async function emailEntries(): Promise<Collection<EmailRawEntry>> {
  return (await getDb()).collection<EmailRawEntry>("cc_email_entries");
}
export async function categoryRules(): Promise<Collection<CategoryRule>> {
  return (await getDb()).collection<CategoryRule>("cc_category_rules");
}
