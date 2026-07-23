import type { ObjectId } from "mongodb";

export type CardNetwork = "VISA" | "MASTERCARD" | "RUPAY" | "AMEX" | "DINERS" | "UNKNOWN";

export type DiscoveryStatus =
  | "idle"
  | "needs_personal_info"
  | "discovering"
  | "completed"
  | "no_accounts_found"
  | "failed"
  | "syncing_transactions"
  | "ready";

export type EmailType =
  | "transaction_alert"
  | "payment_alert"
  | "refund_alert"
  | "statement"
  | "irrelevant";

export type TransactionType =
  | "PURCHASE"
  | "REFUND"
  | "PAYMENT"
  | "CASH_ADVANCE"
  | "EMI"
  | "FEE"
  | "REWARD"
  | "OTHER";

export interface User {
  _id?: ObjectId;
  // Identity = Gmail address; set at OAuth, never changed.
  email: string;
  firstName?: string;
  lastName?: string;
  dob?: string;
  picture?: string;
  createdAt: Date;
  updatedAt: Date;

  gmail?: {
    email: string;
    accessToken: string;
    refreshToken: string;
    tokenExpiresAt: Date;
    connectedAt: Date;
    syncToken?: string;
    // Real-time (Gmail watch → Pub/Sub push): the history cursor advanced on
    // each push, and the current watch's expiry (~7 days; renewed).
    historyId?: string;
    watchExpiry?: Date;
  };

  discoveryStatus: DiscoveryStatus;
  discoveryError?: string;
  discoveryStartedAt?: Date;
  discoveryCompletedAt?: Date;
  totalTransactionsSynced?: number;
  discoveryProgress?: {
    emailsFound: number;
    emailsScanned: number;
    pdfsAttempted: number;
    pdfsDecrypted: number;
    cardsFound: number;
    currentStep: string;
  };
}

export type RefetchStatus = "running" | "succeeded" | "failed";

export interface CreditCardAccount {
  _id?: ObjectId;
  userId: string;
  cardIssuer: string;
  last4: string;
  cardNetwork: CardNetwork;
  cardName?: string;
  creditLimit?: number;
  availableCredit?: number;
  outstandingDue?: number;
  minPaymentDue?: number;
  paymentDueDate?: Date;
  billingCycleDay?: number;
  currency: string;
  isConfirmed: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;

  refetchStatus?: RefetchStatus;
  refetchStartedAt?: Date;
  refetchFinishedAt?: Date;
  refetchInserted?: number;
  refetchError?: string;
}

export type RewardType = "cashback" | "points";

export interface CreditCardStatement {
  _id?: ObjectId;
  userId: string;
  accountId: string;
  emailMessageId: string;
  cardIdentifier: string;
  billingStartDate?: Date;
  billingEndDate?: Date;
  statementDate: Date;
  totalDue?: number;
  minDue?: number;
  creditLimit?: number;
  availableCredit?: number;
  dueDate?: Date;
  // Either cashback (rupees → stored as paise) OR points (raw count), never
  // both. rewardType says which scale rewardAmount uses.
  rewardType?: RewardType;
  rewardAmount?: number;
  transactionCount: number;
  totalSpend: number;
  totalCredits: number;
  sourceType: "pdf" | "email_body";
  isDecrypted: boolean;
  processingError?: string;
  createdAt: Date;
}

export interface CreditCardTransaction {
  _id?: ObjectId;
  // Format: "pdf_<issuer>_<last4>_<seq>" or "alert_<msgId>". Unique index dedups.
  internalId: string;
  userId: string;
  accountId: string;
  amount: number;
  transactionDate: Date;
  description: string;
  merchant?: string;
  transactionType: TransactionType;
  category: string;
  preserveTag: boolean;
  // How `category` was set. Absent = never categorized (the untagged scan picks
  // these up). "rule" = a user merchant→category rule matched; "ai" = Gemini;
  // "user" = the user set it directly (also sets preserveTag).
  categorySource?: "ai" | "rule" | "user";
  aiMerchant?: string;
  aiReason?: string;
  emailMessageId?: string;
  source: "pdf_statement" | "email_alert" | "email_statement";
  createdAt: Date;
  updatedAt: Date;
}

// A user-taught categorization rule: "transactions from this merchant are this
// category." Captured when the user overrides a txn's category, then applied by
// the categorizer's rule pre-pass and injected into the AI prompt as highest
// priority (mirrors pfm's CategoryRuleData).
export interface CategoryRule {
  _id?: ObjectId;
  userId: string;
  merchantKey: string; // normalized (lowercased/trimmed) merchant — the match key
  merchant: string; // display form the user's txn carried
  category: string; // one of CC_CATEGORIES
  createdAt: Date;
  updatedAt: Date;
}

export interface EmailRawEntry {
  _id?: ObjectId;
  userId: string;
  emailMessageId: string;
  cardIdentifier?: string;
  classification?: EmailType;
  subject: string;
  from: string;
  receivedAt: Date;
  processed: boolean;
  processingError?: string;
  createdAt: Date;
}

export interface ParsedTransaction {
  date: Date;
  amount: number;
  description: string;
  merchant?: string;
  type: TransactionType;
  reference?: string;
}

export interface ParsedStatement {
  cardIssuer: string;
  last4: string;
  cardNetwork: CardNetwork;
  cardName?: string;
  statementDate?: Date;
  billingStart?: Date;
  billingEnd?: Date;
  totalDue?: number;
  minDue?: number;
  creditLimit?: number;
  availableCredit?: number;
  dueDate?: Date;
  rewardType?: RewardType;
  rewardAmount?: number;
  transactions: ParsedTransaction[];
}
