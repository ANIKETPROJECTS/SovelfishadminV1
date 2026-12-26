import { createHash } from "node:crypto";

const DEFAULT_GRAPH_VERSION = "v27.0";
const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_WAIT_MS = 180_000;
const DEFAULT_POLL_INTERVAL_MS = 5_000;

export function createMetaCatalogRetailerId(subHubId, orderType, optionKey) {
  const hub = String(subHubId ?? "").trim();
  const type = orderType === "preorder" ? "preorder" : "normal";
  const key = String(optionKey ?? "").trim();
  if (!hub || !key) throw new Error("A hub and catalog option are required.");
  return `fsx_${createHash("sha256").update(`${hub}|${type}|${key}`).digest("hex").slice(0, 40)}`;
}

function validHttpUrl(value) {
  try {
    const url = new URL(String(value ?? "").trim());
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

export function resolveMetaCatalogImageUrl(imageUrl, imageBaseUrl = "") {
  const raw = String(imageUrl ?? "").trim();
  if (!raw) return null;
  const absolute = validHttpUrl(raw);
  if (absolute) return absolute.protocol === "https:" ? absolute.toString() : null;
  if (!imageBaseUrl) return null;
  try {
    const base = validHttpUrl(imageBaseUrl);
    if (!base || base.protocol !== "https:") return null;
    const resolved = new URL(raw, base);
    return resolved.protocol === "https:" ? resolved.toString() : null;
  } catch {
    return null;
  }
}

export function resolveMetaCatalogProductLink(configuredLink, fallbackPhone) {
  const configured = validHttpUrl(configuredLink);
  if (configured) return configured.toString();
  const phone = String(fallbackPhone ?? "").replace(/\D/g, "");
  if (phone.length < 10 || phone.length > 15) return null;
  return `https://wa.me/${phone}`;
}

export function buildMetaCatalogProduct({
  option,
  subHubId,
  orderType,
  imageBaseUrl,
  productLink,
  brand = "Fresh Stock Xchange",
}) {
  const imageLink = resolveMetaCatalogImageUrl(option?.imageUrl, imageBaseUrl);
  const link = validHttpUrl(productLink);
  const price = Number(option?.price);
  if (!imageLink || !link || !Number.isFinite(price) || price <= 0) return null;

  const retailerId = createMetaCatalogRetailerId(subHubId, orderType, option?.optionKey);
  const title = String(option?.name ?? "").trim().slice(0, 150);
  if (!title) return null;
  const unit = String(option?.unit ?? "").trim();
  const description = String(option?.description ?? "").trim().slice(0, 5000) ||
    (unit ? `${title} · ${unit}` : title);

  return {
    id: retailerId,
    title,
    description,
    availability: Number(option?.availableQuantity) > 0 ? "in stock" : "out of stock",
    condition: "new",
    price: `${price.toFixed(2)} INR`,
    link: link.toString(),
    image_link: imageLink,
    brand: String(brand).trim().slice(0, 100),
  };
}

export function createMetaCatalogDigest(products) {
  const stableProducts = [...(Array.isArray(products) ? products : [])]
    .map((product) => ({
      id: String(product?.id ?? ""),
      title: String(product?.title ?? ""),
      description: String(product?.description ?? ""),
      availability: String(product?.availability ?? ""),
      price: String(product?.price ?? ""),
      link: String(product?.link ?? ""),
      image_link: String(product?.image_link ?? ""),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return createHash("sha256").update(JSON.stringify(stableProducts)).digest("hex");
}

function responseError(payload, status) {
  const code = String(payload?.error?.code ?? `HTTP_${status}`).slice(0, 80);
  return new Error(`Meta catalog request failed (${code}).`);
}

async function fetchJson(url, options, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal, redirect: "error" });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.error) throw responseError(payload, response.status);
    return payload ?? {};
  } catch (error) {
    if ((error)?.name === "AbortError") throw new Error("Meta catalog request timed out.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function syncMetaCatalogProducts(
  products,
  {
    catalogId,
    accessToken,
    graphVersion = DEFAULT_GRAPH_VERSION,
    fetchImpl = fetch,
    maxWaitMs = DEFAULT_MAX_WAIT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {},
) {
  const id = String(catalogId ?? "").trim();
  const token = String(accessToken ?? "").trim();
  const items = Array.isArray(products) ? products : [];
  if (!id || !/^\d+$/.test(id)) throw new Error("WhatsApp catalog ID is not configured.");
  if (!token) throw new Error("WhatsApp catalog access token is not configured.");
  if (items.length < 1 || items.length > 5000) throw new Error("Catalog sync needs between 1 and 5,000 products.");
  if (items.some((item) => !item?.id || !item?.title || !item?.price || !item?.image_link || !item?.link)) {
    throw new Error("Catalog sync contains a product missing required Meta fields.");
  }

  const baseUrl = `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(id)}`;
  const requestBody = new URLSearchParams({
    allow_upsert: "true",
    item_type: "PRODUCT_ITEM",
    requests: JSON.stringify(items.map((data) => ({ method: "UPDATE", data }))),
  });
  const submitted = await fetchJson(`${baseUrl}/items_batch`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: requestBody.toString(),
  }, fetchImpl);
  const handle = String(submitted?.handles?.[0] ?? submitted?.handle ?? "").trim();
  if (!handle) {
    if (submitted?.validation_status?.status === "finished") return submitted;
    throw new Error("Meta did not return a catalog sync handle.");
  }

  const deadline = Date.now() + Math.max(0, Number(maxWaitMs) || 0);
  while (Date.now() <= deadline) {
    await sleep(Math.max(0, Number(pollIntervalMs) || 0));
    const statusUrl = new URL(`${baseUrl}/check_batch_request_status`);
    statusUrl.searchParams.set("handle", handle);
    const rawStatus = await fetchJson(statusUrl.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    }, fetchImpl);
    const status = Array.isArray(rawStatus?.data) ? rawStatus.data[0] : rawStatus;
    if (String(status?.status ?? "").toLowerCase() === "finished") {
      if (Number(status?.errors_total_count) > 0) {
        throw new Error(`Meta rejected ${Number(status.errors_total_count)} catalog product updates.`);
      }
      return status;
    }
  }
  throw new Error("Meta catalog updates are still processing. Try browsing again shortly.");
}
