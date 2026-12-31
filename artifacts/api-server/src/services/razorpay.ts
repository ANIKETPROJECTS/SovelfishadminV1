/**
 * Razorpay Payment Links service
 * Docs: https://razorpay.com/docs/payments/payment-links/apis/
 *
 * Credentials: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET (Replit secrets)
 *
 * Creates a payment link for a COD order so the customer can pay online
 * before the delivery partner arrives. The short_url is stored on the
 * order document and embedded in the out-for-delivery WhatsApp message.
 */
import { logger as appLogger, razorpayLogger } from "../lib/logger.js";
import { FTW_PAYMENT_TIMEOUT_MINUTES } from "./ftw-order-lifecycle.js";
import { buildRazorpayPaymentLinkPayload, isRazorpayIpAllowlistError } from "./razorpay-payment-core.mjs";

const RAZORPAY_API = "https://api.razorpay.com/v1";
const TIMEOUT_MS = 10_000;

type Logger = {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
};

export interface RazorpayPaymentLink {
  id: string;
  short_url: string;
  amount: number;
  status: string;
  reference_id?: string;
  amount_paid?: number;
  payments?: Array<{ payment_id?: string; amount?: number; status?: string }>;
}

export interface RazorpayPaymentRecord {
  id: string;
  amount: number;
  currency: string;
  status: string;
  method?: string;
  created_at?: number;
  contact?: string;
  email?: string;
  order_id?: string | null;
  invoice_id?: string | null;
  description?: string | null;
  refund_status?: string | null;
  amount_refunded?: number;
  captured?: boolean;
  fee?: number | null;
  tax?: number | null;
  error_code?: string | null;
  error_description?: string | null;
  acquirer_data?: {
    rrn?: string;
    bank_transaction_id?: string;
    [key: string]: unknown;
  };
  notes?: Record<string, unknown>;
}

export interface RazorpayPaymentsPage {
  items: RazorpayPaymentRecord[];
  count: number;
}

export class RazorpayApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 502,
  ) {
    super(message);
    this.name = "RazorpayApiError";
  }
}

function safeRazorpayDiagnosticText(value: unknown, limit = 240): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[redacted-number]")
    .replace(/rzp_(?:live|test)_[A-Za-z0-9]+/gi, "[redacted-key-id]")
    .trim()
    .slice(0, limit);
  return text || undefined;
}

function razorpayFailureContext(response: Response, data: any, keyId: string, orderId: string) {
  const providerError = data?.error ?? {};
  return {
    orderId,
    httpStatus: response.status,
    keyMode: keyId.startsWith("rzp_live_") ? "live" : "test_or_unknown",
    requestId: safeRazorpayDiagnosticText(
      response.headers.get("x-razorpay-request-id") ?? response.headers.get("x-request-id"),
      120,
    ),
    providerErrorCode: safeRazorpayDiagnosticText(providerError.code, 100),
    providerErrorSource: safeRazorpayDiagnosticText(providerError.source, 100),
    providerErrorStep: safeRazorpayDiagnosticText(providerError.step, 100),
    providerErrorReason: safeRazorpayDiagnosticText(providerError.reason, 100),
    providerMessage: safeRazorpayDiagnosticText(
      providerError.description ?? providerError.error_user_msg,
    ),
  };
}

/**
 * Reads one page of payments from Razorpay. Credentials are only used here on
 * the API server and are never returned to the admin client or included in logs.
 */
export async function listPayments(params: {
  count: number;
  skip: number;
  from?: number;
  to?: number;
}): Promise<RazorpayPaymentsPage> {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    throw new RazorpayApiError(
      "Razorpay API credentials are not configured.",
      503,
    );
  }

  const query = new URLSearchParams({
    count: String(params.count),
    skip: String(params.skip),
  });
  if (params.from !== undefined) query.set("from", String(params.from));
  if (params.to !== undefined) query.set("to", String(params.to));

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(`${RAZORPAY_API}/payments?${query.toString()}`, {
      headers: { Authorization: `Basic ${auth}` },
      signal: controller.signal,
    });

    const data: any = await response.json().catch(() => null);

    if (response.status === 401 || response.status === 403) {
      throw new RazorpayApiError(
        "Razorpay rejected the configured credentials. Check the API key ID and secret.",
        502,
      );
    }
    if (isRazorpayIpAllowlistError(data)) {
      throw new RazorpayApiError(
        "Razorpay blocked this API request because IP allowlisting is enabled. Review the allowed IPs for both test and live API keys.",
        502,
      );
    }
    if (!response.ok) {
      throw new RazorpayApiError(
        response.status === 429
          ? "Razorpay is temporarily rate-limiting requests. Try again shortly."
          : `Razorpay could not return transactions (HTTP ${response.status}).`,
        response.status === 429 ? 503 : 502,
      );
    }

    if (!Array.isArray(data?.items)) {
      throw new RazorpayApiError("Razorpay returned an unexpected transactions response.");
    }

    return {
      items: data.items as RazorpayPaymentRecord[],
      count: Number.isFinite(Number(data.count)) ? Number(data.count) : data.items.length,
    };
  } catch (error) {
    if (error instanceof RazorpayApiError) throw error;
    if ((error as Error)?.name === "AbortError") {
      throw new RazorpayApiError("Razorpay did not respond in time. Try again.");
    }
    throw new RazorpayApiError("Could not connect to Razorpay. Try again.");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Creates a Razorpay Payment Link for a WhatsApp order.
 */
export async function createPaymentLink(
  order: any,
  log?: Logger
): Promise<RazorpayPaymentLink> {
  const logger = log ?? appLogger;
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    razorpayLogger.error(
      { hasKeyId: Boolean(keyId), hasKeySecret: Boolean(keySecret) },
      "[Razorpay] Payment link credentials are missing",
    );
    throw new RazorpayApiError("Razorpay API credentials are not configured.", 503);
  }

  const orderId = String(order.orderId ?? "").trim() || String(order._id);
  const dueAmount = Number(order.dueAmount ?? order.total ?? 0);
  let body: ReturnType<typeof buildRazorpayPaymentLinkPayload>;
  try {
    body = buildRazorpayPaymentLinkPayload(order, undefined, FTW_PAYMENT_TIMEOUT_MINUTES * 60);
  } catch (error) {
    throw new RazorpayApiError((error as Error)?.message ?? "The Razorpay payment link data is invalid.", 400);
  }
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(`${RAZORPAY_API}/payment_links`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data: any = await response.json().catch(() => null);
    const failureContext = razorpayFailureContext(response, data, keyId, orderId);
    if (isRazorpayIpAllowlistError(data)) {
      razorpayLogger.error(failureContext, "[Razorpay] Payment link request blocked by IP allowlisting");
      throw new RazorpayApiError(
        "Razorpay blocked this API request because IP allowlisting is enabled. Review the allowed IPs for both test and live API keys.",
        502,
      );
    }
    if (response.status === 401 || response.status === 403) {
      razorpayLogger.error(failureContext, "[Razorpay] Payment link credentials were rejected");
      throw new RazorpayApiError("Razorpay rejected the configured credentials. Check the server-side API keys.");
    }
    if (!response.ok) {
      razorpayLogger.error(failureContext, "[Razorpay] Payment link request failed");
      throw new RazorpayApiError(
        `Razorpay could not create a payment link (HTTP ${response.status}).`,
        response.status === 429 ? 503 : 502,
      );
    }

    const id = String(data?.id ?? "").trim();
    const shortUrl = String(data?.short_url ?? "").trim();
    if (!/^plink_[A-Za-z0-9]+$/.test(id) || !/^https:\/\//i.test(shortUrl)) {
      razorpayLogger.error(
        {
          orderId,
          httpStatus: response.status,
          keyMode: keyId.startsWith("rzp_live_") ? "live" : "test_or_unknown",
          requestId: safeRazorpayDiagnosticText(
            response.headers.get("x-razorpay-request-id") ?? response.headers.get("x-request-id"),
            120,
          ),
          hasPaymentLinkId: Boolean(id),
          hasSecureShortUrl: /^https:\/\//i.test(shortUrl),
        },
        "[Razorpay] Payment link response was incomplete",
      );
      throw new RazorpayApiError("Razorpay returned an invalid payment link.");
    }
    logger.info(
      { orderId, amount: dueAmount, linkId: id },
      "[Razorpay] Payment link created"
    );
    return { ...data, id, short_url: shortUrl };
  } catch (error) {
    if (error instanceof RazorpayApiError) throw error;
    if ((error as Error)?.name === "AbortError") {
      razorpayLogger.error(
        { orderId, timeoutMs: TIMEOUT_MS, keyMode: keyId.startsWith("rzp_live_") ? "live" : "test_or_unknown" },
        "[Razorpay] Payment link request timed out",
      );
      throw new RazorpayApiError("Razorpay did not respond in time while creating a payment link.", 503);
    }
    razorpayLogger.error(
      {
        orderId,
        errorName: safeRazorpayDiagnosticText((error as Error)?.name, 80),
        networkCode: safeRazorpayDiagnosticText((error as any)?.cause?.code, 80),
        keyMode: keyId.startsWith("rzp_live_") ? "live" : "test_or_unknown",
      },
      "[Razorpay] Payment link creation failed",
    );
    throw new RazorpayApiError("Could not connect to Razorpay while creating a payment link.", 503);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPaymentLink(paymentLinkId: string): Promise<RazorpayPaymentLink> {
  const id = String(paymentLinkId ?? "").trim();
  if (!/^plink_[A-Za-z0-9]+$/.test(id)) {
    throw new RazorpayApiError("The Razorpay payment link ID is invalid.", 400);
  }
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    throw new RazorpayApiError("Razorpay API credentials are not configured.", 503);
  }
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${RAZORPAY_API}/payment_links/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Basic ${auth}` },
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null) as RazorpayPaymentLink | null;
    if (response.status === 401 || response.status === 403) {
      throw new RazorpayApiError("Razorpay rejected the configured credentials. Check the server-side API keys.");
    }
    if (isRazorpayIpAllowlistError(data)) {
      throw new RazorpayApiError(
        "Razorpay blocked this API request because IP allowlisting is enabled. Review the allowed IPs for both test and live API keys.",
        502,
      );
    }
    if (!response.ok) {
      throw new RazorpayApiError(
        `Razorpay could not check this payment link (HTTP ${response.status}).`,
        response.status === 429 ? 503 : 502,
      );
    }
    if (String(data?.id ?? "") !== id || !String(data?.status ?? "")) {
      throw new RazorpayApiError("Razorpay returned an unexpected payment link response.");
    }
    return data;
  } catch (error) {
    if (error instanceof RazorpayApiError) throw error;
    if ((error as Error)?.name === "AbortError") {
      throw new RazorpayApiError("Razorpay did not respond in time while checking the payment.", 503);
    }
    throw new RazorpayApiError("Could not connect to Razorpay while checking the payment.", 503);
  } finally {
    clearTimeout(timer);
  }
}
