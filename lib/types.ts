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
  /** Identity = the user's Gmail address. Set during OAuth, never changed. */
  email: string;
  firstName?: string;
  lastName?: string;
  dob?: string; // YYYY-MM-DD
  /** URL to the user's Google profile picture, if provided in the OAuth userinfo. */
  picture?: string;
  createdAt: Date;
  updatedAt: Date;

  // Gmail OAuth tokens — present iff the user has connected their inbox.
  // (Always present in this app since OAuth is the only way to sign in.)
  gmail?: {
    email: string;
    accessToken: string;
    refreshToken: string;
    tokenExpiresAt: Date;
    connectedAt: Date;
    syncToken?: string; // historyId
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
  cardIssuer: string; // "HDFC Bank", "ICICI Bank", etc.
  last4: string;
  cardNetwork: CardNetwork;
  cardName?: string; // "Regalia", "Amazon Pay" etc.
  creditLimit?: number; // in paise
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

  // Per-card refetch state. Same trigger-and-poll pattern as discovery —
  // POST /api/transactions/refetch flips status to "running" and the UI
  // polls /api/transactions/refetch/status until it's terminal.
  refetchStatus?: RefetchStatus;
  refetchStartedAt?: Date;
  refetchFinishedAt?: Date;
  refetchInserted?: number;
  refetchError?: string;
}

export interface CreditCardStatement {
  _id?: ObjectId;
  userId: string;
  accountId: string;
  emailMessageId: string; // dedup key
  cardIdentifier: string; // <issuer>_<last4>
  billingStartDate?: Date;
  billingEndDate?: Date;
  statementDate: Date;
  totalDue?: number;
  minDue?: number;
  creditLimit?: number;
  availableCredit?: number;
  dueDate?: Date;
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
  internalId: string; // unique - "pdf_<issuer>_<last4>_<seq>" or "alert_<msgId>"
  userId: string;
  accountId: string;
  amount: number; // paise
  transactionDate: Date;
  description: string;
  merchant?: string;
  transactionType: TransactionType;
  category: string;
  preserveTag: boolean;
  emailMessageId?: string;
  source: "pdf_statement" | "email_alert" | "email_statement";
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
  amount: number; // paise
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
  totalDue?: number; // paise
  minDue?: number;
  creditLimit?: number;
  availableCredit?: number;
  dueDate?: Date;
  transactions: ParsedTransaction[];
}
