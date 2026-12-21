import { createHash } from "node:crypto";

const PHONEPE_PRODUCTION_BASE_URL = "https://mercury-t2.phonepe.com";
const PHONEPE_SANDBOX_BASE_URL = "https://mercury-uat.phonepe.com/enterprise-sandbox";
const TRANSACTIONS_PATH = "/v1/transactions/details";
const REQUEST_TIMEOUT_MS = 12_000;

export type PhonePeTransactionCursor = {
  timestamp: number;
  transactionId: string;
};

export type PhonePeTransactionRecord = {
  merchantId: string;
  transactionId: string;
  providerReferenceId: string;
  merchantOrderId?: string;
  amount: number;
  paymentState: string;
  paymentMode?: string;
  paymentModes?: unknown;
  transactionDate: number;
  transactionLevelSettlement?: unknown;
  instrumentLevelSettlementDetails?: unknown;
  refundTransactionDetails?: unknown;
  [key: string]: unknown;
};

export class PhonePeTransactionsError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 502,
    public readonly configurationError = false,
  ) {
    super(message);
    this.name = "PhonePeTransactionsError";
  }
}

export async function listPhonePeTransactions(params: {
  from: number;
  to: number;
  size: number;
  searchAfter?: PhonePeTransactionCursor;
}): Promise<{
  items: PhonePeTransactionRecord[];
  totalResult: number;
  searchAfter?: PhonePeTransactionCursor;
}> {
  const merchantId = process.env.PHONEPE_MERCHANT_ID?.trim();
  const saltKey = process.env.PHONEPE_SALT_KEY;
  const saltIndex = process.env.PHONEPE_SALT_INDEX?.trim();

  if (!merchantId || !saltKey || !saltIndex) {
    throw new PhonePeTransactionsError(
      "PhonePe transaction reconciliation is not configured. Add the merchant ID, salt key, and salt index in the server secrets.",
      503,
      true,
    );
  }

  const payload: Record<string, unknown> = {
    merchantId,
    startTimestamp: params.from,
    endTimestamp: params.to,
    size: params.size,
    ...(params.searchAfter ? { searchAfter: params.searchAfter } : {}),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
  const checksum = createHash("sha256")
    .update(`${encodedPayload}${TRANSACTIONS_PATH}${saltKey}`)
    .digest("hex");
  const verifyHeader = `${checksum}###${saltIndex}`;

  const isSandbox = process.env.PHONEPE_ENV?.trim().toLowerCase() === "sandbox";
  const baseUrl = isSandbox ? PHONEPE_SANDBOX_BASE_URL : PHONEPE_PRODUCTION_BASE_URL;
  const providerId = process.env.PHONEPE_PROVIDER_ID?.trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${baseUrl}${TRANSACTIONS_PATH}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-VERIFY": verifyHeader,
        ...(providerId ? { "X-PROVIDER-ID": providerId } : {}),
      },
      body: JSON.stringify({ request: encodedPayload }),
      signal: controller.signal,
    });
    const result: any = await response.json().catch(() => null);

    if (response.status === 401 || response.status === 403) {
      throw new PhonePeTransactionsError(
        "PhonePe rejected the configured credentials or this merchant account is not enabled for transaction reconciliation.",
        502,
      );
    }
    if (!response.ok || result?.success !== true) {
      throw new PhonePeTransactionsError(
        response.status === 429
          ? "PhonePe is rate-limiting transaction requests. Try again shortly."
          : "PhonePe could not return transactions. Check that the reconciliation API is enabled for this merchant account.",
        response.status === 429 ? 503 : 502,
      );
    }

    const data = result.data;
    if (!Array.isArray(data?.transactionDetails)) {
      throw new PhonePeTransactionsError("PhonePe returned an unexpected transaction response.");
    }

    const cursor = data.searchAfter;
    return {
      items: data.transactionDetails as PhonePeTransactionRecord[],
      totalResult: Number.isFinite(Number(data.totalResult))
        ? Number(data.totalResult)
        : data.transactionDetails.length,
      ...(cursor &&
      Number.isSafeInteger(Number(cursor.timestamp)) &&
      typeof cursor.transactionId === "string"
        ? {
            searchAfter: {
              timestamp: Number(cursor.timestamp),
              transactionId: cursor.transactionId,
            },
          }
        : {}),
    };
  } catch (error) {
    if (error instanceof PhonePeTransactionsError) throw error;
    if ((error as Error)?.name === "AbortError") {
      throw new PhonePeTransactionsError("PhonePe did not respond in time. Try again.");
    }
    throw new PhonePeTransactionsError("Could not connect to the PhonePe transaction service.");
  } finally {
    clearTimeout(timeout);
  }
}
