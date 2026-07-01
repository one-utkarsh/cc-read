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
