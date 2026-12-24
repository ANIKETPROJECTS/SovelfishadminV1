import { logger } from "../lib/logger.js";

type PhonePeEnvironment = "sandbox" | "production";

type PhonePeToken = {
  accessToken: string;
  expiresAt: number;
};

export type PhonePeOrderStatus = {
  state: string;
  orderId?: string;
  merchantOrderId?: string;
  amount?: number;
  expireAt?: number;
  paymentDetails?: Array<{
    transactionId?: string;
    paymentMode?: string;
    timestamp?: number;
    amount?: number;
    state?: string;
  }>;
};

let cachedToken: PhonePeToken | null = null;

function getEnvironment(): PhonePeEnvironment {
  const configured = String(process.env.PHONEPE_ENV ?? "sandbox").trim().toLowerCase();
  if (configured === "sandbox" || configured === "uat" || configured === "preprod") return "sandbox";
  if (configured === "production" || configured === "prod") return "production";
  throw new Error("PHONEPE_ENV must be sandbox or production.");
}

function getPhonePeUrls(environment: PhonePeEnvironment) {
  return environment === "production"
    ? {
        token: "https://api.phonepe.com/apis/identity-manager/v1/oauth/token",
        api: "https://api.phonepe.com/apis/pg",
      }
    : {
        token: "https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token",
        api: "https://api-preprod.phonepe.com/apis/pg-sandbox",
      };
}

function requiredCredential(name: string): string {
  const value = String(process.env[name] ?? "").trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

async function phonePeFetch(url: string, init: RequestInit, action: string): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal, redirect: "error" });
    const body: any = await response.json().catch(() => null);
    if (!response.ok) {
      const code = String(body?.code ?? body?.error ?? `HTTP_${response.status}`).slice(0, 80);
      logger.error({ action, status: response.status, code }, "PhonePe API request failed");
      throw new Error(`PhonePe ${action} failed (${response.status}).`);
    }
    return body;
  } catch (error) {
    if ((error as Error)?.name === "AbortError") {
      throw new Error(`PhonePe ${action} timed out.`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function getAccessToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt - now > 60_000) return cachedToken.accessToken;

  const environment = getEnvironment();
  const urls = getPhonePeUrls(environment);
  const form = new URLSearchParams({
    client_id: requiredCredential("PHONEPE_CLIENT_ID"),
    client_version: requiredCredential("PHONEPE_CLIENT_VERSION"),
    client_secret: requiredCredential("PHONEPE_CLIENT_SECRET"),
    grant_type: "client_credentials",
  });
  const data = await phonePeFetch(
    urls.token,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    },
    "OAuth token request",
  );

  const accessToken = String(data?.access_token ?? "");
  if (!accessToken) throw new Error("PhonePe OAuth response did not contain an access token.");
  const rawExpiry = Number(data?.expires_at ?? 0);
  const expiresAt = rawExpiry > now / 1000
    ? rawExpiry * 1000
    : now + Math.max(60, Number(data?.expires_in) || 3600) * 1000;
  cachedToken = { accessToken, expiresAt };
  return accessToken;
}

export async function createPhonePePayment(input: {
  merchantOrderId: string;
  amountRupees: number;
  redirectUrl: string;
  expireAfterSeconds: number;
}): Promise<{ phonePeOrderId: string; state: string; redirectUrl: string; expireAt?: number }> {
  const merchantOrderId = String(input.merchantOrderId ?? "").trim();
  const amount = Math.round(Number(input.amountRupees) * 100);
  const redirectUrl = String(input.redirectUrl ?? "").trim();
  if (!/^[A-Za-z0-9_-]{2,63}$/.test(merchantOrderId)) {
    throw new Error("PhonePe merchant order ID is invalid.");
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("PhonePe amount must be positive.");
  if (!/^https:\/\//i.test(redirectUrl)) throw new Error("A public HTTPS PhonePe redirect URL is required.");

  const environment = getEnvironment();
  const urls = getPhonePeUrls(environment);
  const token = await getAccessToken();
  const data = await phonePeFetch(
    `${urls.api}/checkout/v2/pay`,
    {
      method: "POST",
      headers: {
        Authorization: `O-Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        merchantOrderId,
        amount,
        expireAfter: Math.max(60, Math.min(1200, Math.trunc(input.expireAfterSeconds))),
        paymentFlow: {
          type: "PG_CHECKOUT",
          merchantUrls: { redirectUrl },
        },
      }),
    },
    "payment initiation",
  );

  const phonePeOrderId = String(data?.orderId ?? "");
  const paymentRedirectUrl = String(data?.redirectUrl ?? "");
  if (!phonePeOrderId || !/^https:\/\//i.test(paymentRedirectUrl)) {
    throw new Error("PhonePe did not return a valid checkout URL.");
  }
  return {
    phonePeOrderId,
    state: String(data?.state ?? "PENDING"),
    redirectUrl: paymentRedirectUrl,
    expireAt: Number(data?.expireAt) || undefined,
  };
}

export async function getPhonePeOrderStatus(merchantOrderId: string): Promise<PhonePeOrderStatus> {
  const safeId = String(merchantOrderId ?? "").trim();
  if (!/^[A-Za-z0-9_-]{2,63}$/.test(safeId)) throw new Error("PhonePe merchant order ID is invalid.");
  const environment = getEnvironment();
  const urls = getPhonePeUrls(environment);
  const token = await getAccessToken();
  return phonePeFetch(
    `${urls.api}/checkout/v2/order/${encodeURIComponent(safeId)}/status`,
    {
      method: "GET",
      headers: { Authorization: `O-Bearer ${token}` },
    },
    "order status request",
  ) as Promise<PhonePeOrderStatus>;
}

export function resetPhonePeTokenCacheForTests(): void {
  cachedToken = null;
}
