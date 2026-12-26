import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { SubHub } from "../db/models/sub-hub.js";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { getCustomersConnection } from "../db/customers-connection.js";
import { logger } from "../lib/logger.js";
import { getTodayISODateIST, getTomorrowISODateIST, isAfterFivePMIST } from "../lib/next-day-order.mjs";
import { createPhonePePayment, getPhonePeOrderStatus } from "./phonepe.js";
import { ensureCityAreasInitialized } from "./city-areas.mjs";
import { sendMetaWhatsAppInteractive, sendMetaWhatsAppText } from "./meta-whatsapp-sender.js";
import {
  buildMetaCatalogProduct,
  createMetaCatalogDigest,
  createMetaCatalogRetailerId,
  resolveMetaCatalogProductLink,
  syncMetaCatalogProducts,
} from "./meta-whatsapp-catalog.mjs";
import { buildWhatsAppCatalogOptions } from "./whatsapp-bot-catalog.mjs";
import {
  createPhonePeWebhookEventId,
  createWhatsAppMerchantOrderId,
  normalizeIncomingCommand,
  normalizeWhatsAppNumber,
  parseMetaMessages,
} from "./whatsapp-bot-core.mjs";
import { applyOrderInventoryOnCreate, InsufficientStockError } from "../routes/inventory.js";
import { syncOrderBankPayments } from "../routes/banking.js";
import { FTW_PAYMENT_TIMEOUT_MINUTES } from "./ftw-order-lifecycle.js";

const MAX_EVENT_ATTEMPTS = 8;
const EVENT_LEASE_MS = 45_000;
const MAX_EVENTS_PER_SWEEP = 10;
const CATALOG_PAGE_SIZE = 8;
const CATALOG_PRODUCT_LIST_PAGE_SIZE = 30;
const MAX_CATALOG_OPTIONS = 500;
const MAX_CART_LINES = 8;
const MAX_ORDER_QUANTITY = 30;
const CATALOG_SYNC_LEASE_MS = 240_000;

type CatalogOption = {
  optionKey: string;
  kind: string;
  productId: string;
  name: string;
  price: number;
  unit: string;
  availableQuantity: number;
  allowDecimalQuantity: boolean;
  imageUrl?: string;
  description?: string;
  inventoryBatchId?: string;
  batchNumber?: string;
  fishWeightKg?: number;
  bulkWeightKg?: number;
  bulkSourceWeightKg?: number;
  fishPricePerKg?: number;
  pieces?: string;
  serves?: string;
  isCombo?: boolean;
  comboIncludes?: Array<{ productId: string; label: string; quantity: number; cuttingMethods: string[] }>;
};
type CartLine = { optionKey: string; quantity: number; quotedPrice?: number };
type BotSession = {
  _id: string;
  state: string;
  subHubId?: string;
  productOptions?: CatalogOption[];
  catalogOptions?: CatalogOption[];
  catalogMode?: "legacy" | "meta";
  hubOptions?: string[];
  areaOptions?: string[];
  cart?: CartLine[];
  selectedOptionKey?: string;
  selectedArea?: string;
  customerName?: string;
  customerEmail?: string;
  dateOfBirth?: string;
  addressLabel?: string;
  recipientName?: string;
  recipientPhone?: string;
  building?: string;
  street?: string;
  pincode?: string;
  latitude?: number;
  longitude?: number;
  orderType?: "normal" | "preorder";
  preorderDate?: string;
  catalogPage?: number;
  hubPage?: number;
  areaPage?: number;
  lastOrderId?: string;
  updatedAt?: Date;
};

function orderDatabase() {
  return getSubHubDbConnection("orders").then((connection) => {
    if (!connection.db) throw new Error("Orders database is unavailable.");
    return connection.db;
  });
}

function collection(db: any, name: string) {
  return db.collection(name);
}

function normalizeDisplayPhone(sender: string): string {
  return `+${normalizeWhatsAppNumber(sender)}`;
}

function isExpiredSession(session: BotSession | null): boolean {
  if (!session?.updatedAt) return false;
  const updatedAt = new Date(session.updatedAt).getTime();
  return !Number.isFinite(updatedAt) || Date.now() - updatedAt > 30 * 60_000;
}

async function saveSession(db: any, sender: string, patch: Partial<BotSession>) {
  await collection(db, "whatsapp_bot_sessions").updateOne(
    { _id: sender },
    { $set: { ...patch, updatedAt: new Date() } },
    { upsert: true },
  );
}

async function sendText(sender: string, text: string) {
  const result = await sendMetaWhatsAppText(sender, text);
  if (!result.ok) throw new Error(result.error);
}

async function syncCompletedOrderPayment(orders: any, orderId: any) {
  const order = await orders.findOne({ _id: orderId });
  if (
    !order ||
    !["completed", "paid"].includes(String(order.paymentStatus ?? "").toLowerCase()) ||
    order.phonepeBankSyncedAt
  ) return;
  await syncOrderBankPayments({
    orderId: String(order._id),
    customerName: String(order.customerName ?? ""),
    payments: Array.isArray(order.payments) ? order.payments : [],
    orderRef: String(order.orderId ?? ""),
  });
  await orders.updateOne(
    { _id: order._id, phonepeBankSyncedAt: { $exists: false } },
    { $set: { phonepeBankSyncedAt: new Date() } },
  );
}

async function getSubHubs(): Promise<any[]> {
  return SubHub.find({
    status: { $regex: "^active$", $options: "i" },
    dbName: { $nin: ["", null] },
  })
    .select("name dbName superHubId location")
    .sort({ name: 1 })
    .lean()
    .exec();
}

async function getCatalogOptions(
  subHub: any,
  orderType: "normal" | "preorder",
  deliveryDate?: string,
): Promise<CatalogOption[]> {
  const connection = await getSubHubDbConnection(String(subHub.dbName));
  if (!connection.db) throw new Error("The selected hub catalog is unavailable.");
  const [products, combos] = await Promise.all([
    connection.db.collection("products")
      .find({ isArchived: { $ne: true } })
      .sort({ sortOrder: 1, name: 1 })
      .limit(1000)
      .toArray(),
    connection.db.collection("combos")
      .find({ isArchived: { $ne: true } })
      .sort({ sortOrder: 1, name: 1 })
      .limit(500)
      .toArray(),
  ]);
  return buildWhatsAppCatalogOptions(products, combos, orderType, deliveryDate)
    .slice(0, MAX_CATALOG_OPTIONS);
}

async function getAreas(subHub: any): Promise<any[]> {
  const connection = await getSubHubDbConnection(String(subHub.dbName));
  if (!connection.db) throw new Error("The selected hub service areas are unavailable.");
  await ensureCityAreasInitialized(connection.db);
  const areas = await connection.db.collection("city_areas")
    .find({ isActive: { $ne: false } })
    .project({ name: 1, charge: 1 })
    .sort({ name: 1 })
    .limit(100)
    .toArray();
  return areas.filter((area: any) => String(area.name ?? "").trim());
}

function formatRupees(value: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function truncateText(value: string, limit: number): string {
  const text = String(value ?? "").trim();
  return text.length <= limit ? text : `${text.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
}

async function sendButtons(sender: string, text: string, buttons: Array<{ id: string; title: string }>) {
  const result = await sendMetaWhatsAppInteractive(sender, {
    type: "button",
    body: { text },
    action: {
      buttons: buttons.map(({ id, title }) => ({ type: "reply", reply: { id, title } })),
    },
  });
  if (!result.ok) throw new Error(result.error);
}

async function sendList(
  sender: string,
  text: string,
  button: string,
  rows: Array<{ id: string; title: string; description?: string }>,
) {
  const result = await sendMetaWhatsAppInteractive(sender, {
    type: "list",
    body: { text },
    action: {
      button,
      sections: [{ title: "Options", rows }],
    },
  });
  if (!result.ok) throw new Error(result.error);
}

function metaCatalogConfig() {
  const catalogId = String(process.env.META_WHATSAPP_CATALOG_ID ?? "").trim();
  const accessToken = String(process.env.META_WHATSAPP_CATALOG_ACCESS_TOKEN ?? "").trim();
  const productLink = resolveMetaCatalogProductLink(
    process.env.META_WHATSAPP_CATALOG_PRODUCT_LINK,
    process.env.FRESHSTOCK_SUPPORT_PHONE_NUMBER,
  );
  let imageBaseUrl = String(process.env.META_WHATSAPP_CATALOG_IMAGE_BASE_URL ?? "").trim();
  if (!imageBaseUrl) {
    try {
      imageBaseUrl = new URL(String(process.env.PHONEPE_REDIRECT_BASE_URL ?? "")).origin;
    } catch {
      imageBaseUrl = "";
    }
  }
  return { catalogId, accessToken, productLink, imageBaseUrl };
}

function catalogContextKey(catalogId: string, subHubId: string, orderType: string, deliveryDate?: string) {
  const value = `${catalogId}|${subHubId}|${orderType}|${String(deliveryDate ?? "")}`;
  return `meta_catalog_${createHash("sha256").update(value).digest("hex")}`;
}

function buildMetaCatalogEntries(options: CatalogOption[], subHubId: string, orderType: "normal" | "preorder") {
  const config = metaCatalogConfig();
  const entries = options.flatMap((option) => {
    const product = buildMetaCatalogProduct({
      option,
      subHubId,
      orderType,
      imageBaseUrl: config.imageBaseUrl,
      productLink: config.productLink,
    });
    return product ? [{ option, product }] : [];
  });
  return { ...config, entries, skipped: options.length - entries.length };
}

function catalogOptionDescription(option: CatalogOption): string {
  const price = formatRupees(option.price);
  if (option.kind === "whole_fish_preorder") return `Preorder · ${price} per kg`;
  if (option.kind === "bulk_portion") return `Bulk portion · ${price} · ${option.availableQuantity} available`;
  if (option.kind === "whole_fish") return `Whole fish · ${price} · ${option.availableQuantity} available`;
  if (option.kind === "combo") return `Combo · ${price} · ${option.availableQuantity} available`;
  return `${option.kind === "preorder_product" ? "Preorder" : "In stock"} · ${price}${option.unit ? ` / ${option.unit}` : ""}`;
}

async function showLegacyProducts(
  db: any,
  sender: string,
  subHub: any,
  orderType: "normal" | "preorder",
  deliveryDate: string | undefined,
  catalog: CatalogOption[],
  requestedPage: number,
  notice?: string,
) {
  const maxPage = Math.max(0, Math.ceil(catalog.length / CATALOG_PAGE_SIZE) - 1);
  const page = Math.max(0, Math.min(maxPage, Math.trunc(requestedPage)));
  const pageOptions = catalog.slice(page * CATALOG_PAGE_SIZE, (page + 1) * CATALOG_PAGE_SIZE);
  const rows: Array<{ id: string; title: string; description?: string }> = pageOptions.map((option, index) => ({
    id: `pick:${index}`,
    title: truncateText(option.name, 24),
    description: truncateText(catalogOptionDescription(option), 72),
  }));
  if (page > 0) rows.push({ id: "catalog:prev", title: "Previous page" });
  if (page < maxPage) rows.push({ id: "catalog:next", title: "More products" });
  await saveSession(db, sender, {
    state: "products",
    subHubId: String(subHub._id),
    productOptions: pageOptions,
    catalogOptions: catalog,
    catalogMode: "legacy",
    catalogPage: page,
    selectedOptionKey: undefined,
    orderType,
    preorderDate: deliveryDate,
  });
  if (notice) await sendText(sender, notice);
  const heading = orderType === "preorder"
    ? `Choose a preorder item for ${deliveryDate}.`
    : "Choose a product. The menu includes available fish, bulk portions, whole fish, and combos.";
  await sendList(sender, heading, "Choose item", rows);
}

async function showMetaCatalogProducts(
  db: any,
  sender: string,
  subHub: any,
  orderType: "normal" | "preorder",
  deliveryDate: string | undefined,
  catalog: CatalogOption[],
  entries: Array<{ option: CatalogOption; product: any }>,
  requestedPage: number,
  skippedCount: number,
) {
  const maxPage = Math.max(0, Math.ceil(entries.length / CATALOG_PRODUCT_LIST_PAGE_SIZE) - 1);
  const page = Math.max(0, Math.min(maxPage, Math.trunc(requestedPage)));
  const pageEntries = entries.slice(
    page * CATALOG_PRODUCT_LIST_PAGE_SIZE,
    (page + 1) * CATALOG_PRODUCT_LIST_PAGE_SIZE,
  );
  const config = metaCatalogConfig();
  await saveSession(db, sender, {
    state: "products",
    subHubId: String(subHub._id),
    productOptions: pageEntries.map((entry) => entry.option),
    catalogOptions: catalog,
    catalogMode: "meta",
    catalogPage: page,
    selectedOptionKey: undefined,
    orderType,
    preorderDate: deliveryDate,
  });
  const body = orderType === "preorder"
    ? `Browse products available for ${deliveryDate} and add them to your WhatsApp cart.`
    : "Browse available products and add items to your WhatsApp cart.";
  const result = await sendMetaWhatsAppInteractive(sender, {
    type: "product_list",
    header: { type: "text", text: "Fresh Stock Xchange" },
    body: { text: body },
    action: {
      catalog_id: config.catalogId,
      sections: [{
        title: "Available products",
        product_items: pageEntries.map(({ product }) => ({
          product_retailer_id: product.id,
        })),
      }],
    },
  });
  if (!result.ok) throw new Error(result.error);
  const navigationButtons: Array<{ id: string; title: string }> = [];
  if (page > 0) navigationButtons.push({ id: "catalog:prev", title: "Previous page" });
  if (page < maxPage) navigationButtons.push({ id: "catalog:next", title: "More products" });
  if (navigationButtons.length > 0) {
    await sendButtons(sender, `Showing products ${page * CATALOG_PRODUCT_LIST_PAGE_SIZE + 1}–${Math.min(
      (page + 1) * CATALOG_PRODUCT_LIST_PAGE_SIZE,
      entries.length,
    )} of ${entries.length}.`, navigationButtons);
  }
  if (skippedCount > 0) {
    await sendText(sender, `${skippedCount} product${skippedCount === 1 ? " is" : "s are"} missing a public image and cannot appear in the WhatsApp catalog yet. Add an image in Admin to include ${skippedCount === 1 ? "it" : "them"}.`);
  }
}

async function queueMetaCatalogSync(
  db: any,
  sender: string,
  subHub: any,
  orderType: "normal" | "preorder",
  deliveryDate: string | undefined,
  page: number,
) {
  const { catalogId } = metaCatalogConfig();
  const contextKey = catalogContextKey(catalogId, String(subHub._id), orderType, deliveryDate);
  const jobs = collection(db, "whatsapp_catalog_sync_jobs");
  const pending = await jobs.findOne({
    sender,
    contextKey,
    status: { $in: ["pending", "processing"] },
  });
  if (!pending) {
    await jobs.insertOne({
      _id: randomUUID(),
      sender,
      subHubId: String(subHub._id),
      orderType,
      deliveryDate: deliveryDate ?? "",
      contextKey,
      page,
      status: "pending",
      attempts: 0,
      createdAt: new Date(),
    });
  }
  await sendText(sender, "I'm preparing the WhatsApp product catalog with current prices. I'll send the product list here shortly.");
}

async function showProducts(
  db: any,
  sender: string,
  subHub: any,
  orderType: "normal" | "preorder",
  deliveryDate?: string,
  requestedPage = 0,
) {
  const catalog = await getCatalogOptions(subHub, orderType, deliveryDate);
  if (catalog.length === 0) {
    await saveSession(db, sender, {
      state: "products",
      subHubId: String(subHub._id),
      productOptions: [],
      catalogPage: 0,
      orderType,
      preorderDate: deliveryDate,
    });
    await sendText(sender, orderType === "preorder"
      ? "There are no products available for that preorder date. Reply MENU to start again."
      : "There are no in-stock products available in this hub right now. Reply MENU to start again.");
    return;
  }
  const config = metaCatalogConfig();
  if (!config.catalogId || !/^\d+$/.test(config.catalogId) || !config.accessToken || !config.productLink) {
    await showLegacyProducts(
      db,
      sender,
      subHub,
      orderType,
      deliveryDate,
      catalog,
      requestedPage,
      "The live WhatsApp catalog sync is not configured yet, so I'm showing the current product list for now.",
    );
    return;
  }
  const { entries, skipped } = buildMetaCatalogEntries(catalog, String(subHub._id), orderType);
  if (entries.length === 0) {
    await showLegacyProducts(
      db,
      sender,
      subHub,
      orderType,
      deliveryDate,
      catalog,
      requestedPage,
      "Products need public images before WhatsApp can show the catalog. I'm showing the current product list for now.",
    );
    return;
  }
  const contextKey = catalogContextKey(config.catalogId, String(subHub._id), orderType, deliveryDate);
  const digest = createMetaCatalogDigest(entries.map((entry) => entry.product));
  const syncState = await collection(db, "whatsapp_catalog_sync_states").findOne({ _id: contextKey });
  if (syncState?.digest === digest) {
    await showMetaCatalogProducts(db, sender, subHub, orderType, deliveryDate, catalog, entries, requestedPage, skipped);
    return;
  }

  await saveSession(db, sender, {
    state: "products",
    subHubId: String(subHub._id),
    productOptions: [],
    catalogOptions: catalog,
    catalogMode: "meta",
    catalogPage: requestedPage,
    selectedOptionKey: undefined,
    orderType,
    preorderDate: deliveryDate,
  });
  await queueMetaCatalogSync(db, sender, subHub, orderType, deliveryDate, requestedPage);
}

async function getSelectedSubHub(session: BotSession) {
  if (!session.subHubId) return null;
  return SubHub.findOne({
    _id: session.subHubId,
    status: { $regex: "^active$", $options: "i" },
    dbName: { $nin: ["", null] },
  }).select("name dbName superHubId location").lean().exec();
}

async function chooseDeliveryArea(db: any, sender: string, session: BotSession, subHub: any) {
  const areas = await getAreas(subHub);
  if (areas.length === 0) {
    await sendText(sender, "Delivery areas are not configured for this hub yet. Please contact Fresh Stock support.");
    await saveSession(db, sender, { state: "main_menu" });
    return;
  }
  const page = Math.max(0, Math.trunc(Number(session.areaPage) || 0));
  const maxPage = Math.max(0, Math.ceil(areas.length / CATALOG_PAGE_SIZE) - 1);
  const safePage = Math.min(page, maxPage);
  const pageAreas = areas.slice(safePage * CATALOG_PAGE_SIZE, (safePage + 1) * CATALOG_PAGE_SIZE);
  const rows: Array<{ id: string; title: string; description?: string }> = pageAreas.map((area, index) => {
    const charge = Math.max(0, Number(area.charge) || 0);
    return {
      id: `area:${index}`,
      title: truncateText(String(area.name), 24),
      description: charge > 0 ? `Delivery fee ${formatRupees(charge)}` : "Free delivery",
    };
  });
  if (safePage > 0) rows.push({ id: "area:prev", title: "Previous page" });
  if (safePage < maxPage) rows.push({ id: "area:next", title: "More areas" });
  await saveSession(db, sender, {
    state: "area",
    areaOptions: areas.map((area) => String(area.name)),
    areaPage: safePage,
  });
  await sendList(sender, "Choose your delivery area or city.", "Choose area", rows);
}

function customerPhoneNumber(sender: string): string {
  const digits = normalizeWhatsAppNumber(sender);
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  return digits;
}

function deliveryAddressFromSession(session: BotSession, areaName: string, sender: string) {
  const phone = String(session.recipientPhone ?? customerPhoneNumber(sender)).replace(/\D/g, "");
  const building = String(session.building ?? "").trim();
  const street = String(session.street ?? "").trim();
  const pincode = String(session.pincode ?? "").trim();
  const latitude = Number(session.latitude);
  const longitude = Number(session.longitude);
  const hasCoordinates = Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
  const parts = [building, street, areaName, pincode].filter(Boolean);
  return {
    address: parts.join(", ").slice(0, 500),
    detail: {
      label: String(session.addressLabel ?? "Home"),
      type: String(session.addressLabel ?? "Home").toLowerCase(),
      name: String(session.recipientName ?? session.customerName ?? "").trim().slice(0, 100),
      phone,
      building: building.slice(0, 200),
      street: street.slice(0, 300),
      area: areaName,
      cityArea: areaName,
      city: areaName,
      pincode,
      ...(hasCoordinates ? { latitude, longitude } : {}),
    },
  };
}

async function createOrFindCustomer(session: BotSession, sender: string, addressDetail: any): Promise<string | undefined> {
  const phone = customerPhoneNumber(sender);
  if (!/^\d{10}$/.test(phone)) return undefined;
  try {
    const connection = await getCustomersConnection();
    if (!connection.db) return undefined;
    const customers = connection.db.collection("customers");
    const existing = await customers.findOne({ phone }, { projection: { _id: 1 } });
    if (existing) return String(existing._id);

    const now = new Date();
    let email = String(session.customerEmail ?? "").trim().toLowerCase();
    if (email && await customers.findOne({ email }, { projection: { _id: 1 } })) email = "";
    const inserted = await customers.insertOne({
      name: String(session.customerName ?? "").trim().slice(0, 100),
      email,
      phone,
      dateOfBirth: String(session.dateOfBirth ?? "").trim(),
      addresses: [{ ...addressDetail }],
      orders: [],
      usedCoupons: [],
      activeCoupons: [],
      createdAt: now,
      updatedAt: now,
    });
    return String(inserted.insertedId);
  } catch (error) {
    logger.warn(
      { error: String((error as Error)?.message ?? "Customer profile save failed") },
      "WhatsApp order customer profile could not be saved",
    );
    return undefined;
  }
}

async function createBotOrder(db: any, sender: string, session: BotSession): Promise<any> {
  const orderType = session.orderType === "preorder" ? "preorder" : "normal";
  if (
    !session.subHubId || !session.selectedArea || !session.customerName ||
    !session.recipientName || !session.recipientPhone || !session.building ||
    !session.pincode || !/^\d{6}$/.test(session.pincode)
  ) {
    throw new Error("Some delivery details are missing. Reply MENU and try again.");
  }
  if (orderType === "preorder" &&
    (!session.preorderDate || session.preorderDate <= getTodayISODateIST())) {
    throw new Error("A preorder must have a future delivery date. Reply MENU and try again.");
  }
  const subHub = await getSelectedSubHub(session);
  if (!subHub) throw new Error("The selected delivery hub is no longer active.");
  const hubConnection = await getSubHubDbConnection(String(subHub.dbName));
  if (!hubConnection.db) throw new Error("The selected hub is unavailable.");
  const area = await hubConnection.db.collection("city_areas").findOne({
    nameKey: session.selectedArea.trim().toLocaleLowerCase("en-IN"),
    isActive: { $ne: false },
  });
  if (!area) throw new Error("That delivery area is no longer available. Reply MENU to start again.");
  if (!session.cart?.length || session.cart.length > MAX_CART_LINES) throw new Error("The cart is empty or too large.");

  const catalog = await getCatalogOptions(subHub, orderType, session.preorderDate);
  const orderItems: any[] = [];
  for (const line of session.cart) {
    const option = catalog.find((item) => item.optionKey === line.optionKey);
    const quantity = Number(line.quantity);
    const validQuantity = option?.allowDecimalQuantity
      ? Number.isFinite(quantity) && quantity > 0 && quantity <= option.availableQuantity &&
        Math.abs(quantity * 1000 - Math.round(quantity * 1000)) < 1e-7
      : Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= Math.min(MAX_ORDER_QUANTITY, option?.availableQuantity ?? 0);
    if (!option || !validQuantity) {
      throw new Error("One of the selected items is no longer available in that quantity. Reply MENU to review the catalog.");
    }
    if (Number(line.quotedPrice) !== Number(option.price)) {
      throw new Error("An item price changed while you were ordering. Reply MENU to review the latest prices.");
    }
    orderItems.push({
      productId: option.productId,
      name: option.name,
      price: option.price,
      basePrice: option.price,
      quantity,
      unit: option.unit,
      ...(option.inventoryBatchId ? {
        inventoryBatchId: option.inventoryBatchId,
        batchNumber: option.batchNumber ?? "",
        fishWeightKg: option.fishWeightKg,
      } : {}),
      ...(option.bulkWeightKg ? {
        bulkWeightKg: option.bulkWeightKg,
        bulkSourceWeightKg: option.bulkSourceWeightKg ?? option.bulkWeightKg,
        ...(option.pieces ? { pieces: option.pieces } : {}),
        ...(option.serves ? { serves: option.serves } : {}),
      } : {}),
      ...(option.isCombo ? { comboIncludes: option.comboIncludes ?? [] } : {}),
    });
  }

  const subtotal = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const areaCharge = Math.max(0, Number(area.charge) || 0);
  const total = subtotal + areaCharge;
  if (!Number.isSafeInteger(Math.round(total * 100)) || total <= 0) throw new Error("The order total is invalid.");
  const redirectBase = String(process.env.PHONEPE_REDIRECT_BASE_URL ?? "").trim();
  if (!redirectBase) throw new Error("PhonePe return URL is not configured yet.");
  const redirectUrl = new URL(redirectBase);
  if (redirectUrl.protocol !== "https:") throw new Error("PhonePe return URL must use HTTPS.");
  const botMode = String(process.env.WHATSAPP_BOT_MODE ?? "test").trim().toLowerCase();
  const phonePeEnvironment = String(process.env.PHONEPE_ENV ?? "sandbox").trim().toLowerCase();
  if (botMode !== "live" && ["production", "prod"].includes(phonePeEnvironment)) {
    throw new Error("Test mode cannot create a live PhonePe payment.");
  }
  if (
    !process.env.PHONEPE_CLIENT_ID ||
    !process.env.PHONEPE_CLIENT_SECRET ||
    !process.env.PHONEPE_CLIENT_VERSION
  ) {
    throw new Error("PhonePe Payment Gateway credentials are not configured.");
  }

  const deliveryAddress = deliveryAddressFromSession(session, String(area.name), sender);
  const orders = collection(db, "orders");
  const today = getTodayISODateIST();
  const merchantOrderId = createWhatsAppMerchantOrderId(today.replace(/-/g, ""), randomUUID().replace(/-/g, "").slice(-8));
  const orderId = `#${merchantOrderId}`;
  const now = new Date();
  const nextDay = orderType === "normal" && isAfterFivePMIST(now);
  const phone = customerPhoneNumber(sender);
  const order = {
    orderId,
    phonepeMerchantOrderId: merchantOrderId,
    customerName: String(session.customerName).trim().slice(0, 100),
    phone: /^\d{10}$/.test(phone) ? phone : normalizeDisplayPhone(sender),
    email: String(session.customerEmail ?? "").trim().toLowerCase(),
    items: orderItems,
    subtotal,
    discount: 0,
    slotCharge: 0,
    deliveryCharge: 0,
    areaDeliveryCharge: areaCharge,
    cityAreaCharge: areaCharge,
    total,
    deliveryType: "delivery",
    orderType,
    address: deliveryAddress.address,
    deliveryArea: String(area.name),
    cityArea: String(area.name),
    deliveryAddressDetail: deliveryAddress.detail,
    status: "pending",
    source: "whatsapp",
    subHubId: String(subHub._id),
    subHubName: String(subHub.name),
    ...(subHub.superHubId ? { superHubId: String(subHub.superHubId) } : {}),
    paymentStatus: "pending",
    payments: [],
    paidAmount: 0,
    dueAmount: total,
    paymentMode: "phonepe",
    scheduleType: "instant",
    isExpress: false,
    deliveryDate: orderType === "preorder"
      ? session.preorderDate
      : nextDay ? getTomorrowISODateIST(now) : today,
    ...(nextDay ? { nextDayOrder: true } : {}),
    paymentExpiresAt: new Date(now.getTime() + FTW_PAYMENT_TIMEOUT_MINUTES * 60_000),
    ftwPaymentLifecycleVersion: 2,
    inventoryDeducted: orderType !== "preorder",
    createdAt: now,
    updatedAt: now,
  };

  const inserted = await orders.insertOne(order);
  if (orderType !== "preorder") {
    try {
      const deducted = await applyOrderInventoryOnCreate({
        _id: inserted.insertedId,
        subHubId: order.subHubId,
        subHubName: order.subHubName,
        status: order.status,
        orderType: order.orderType,
        items: order.items,
      });
      if (!deducted) throw new Error("Inventory could not be reserved for this order.");
    } catch (error) {
      await orders.updateOne(
        { _id: inserted.insertedId },
        {
          $set: {
            status: "cancelled",
            paymentStatus: "failed",
            paymentFailedAt: new Date(),
            cancelReason: "whatsapp_inventory_reservation_failed",
            inventoryDeducted: false,
            updatedAt: new Date(),
          },
        },
      );
      if (error instanceof InsufficientStockError) {
        throw new Error(`Sorry, ${error.productName} is no longer in stock. Please start again.`);
      }
      throw new Error("Stock could not be reserved. Please contact Fresh Stock support.");
    }
  }

  const customerId = await createOrFindCustomer(session, sender, deliveryAddress.detail);
  if (customerId) {
    await orders.updateOne({ _id: inserted.insertedId }, { $set: { customerId, updatedAt: new Date() } });
  }

  redirectUrl.searchParams.set("merchantOrderId", merchantOrderId);
  try {
    const payment = await createPhonePePayment({
      merchantOrderId,
      amountRupees: total,
      redirectUrl: redirectUrl.toString(),
      expireAfterSeconds: FTW_PAYMENT_TIMEOUT_MINUTES * 60,
    });
    await orders.updateOne(
      { _id: inserted.insertedId },
      {
        $set: {
          phonepeOrderId: payment.phonePeOrderId,
          phonepeRedirectUrl: payment.redirectUrl,
          phonepeState: payment.state,
          updatedAt: new Date(),
        },
      },
    );
    return { ...order, _id: inserted.insertedId, phonepeRedirectUrl: payment.redirectUrl };
  } catch (error) {
    await orders.updateOne(
      { _id: inserted.insertedId },
      {
        $set: {
          paymentStatus: "failed",
          paymentFailedAt: new Date(),
          phonepeInitiationError: "PhonePe checkout could not be created.",
          updatedAt: new Date(),
        },
      },
    );
    logger.error({ orderId, error: String((error as Error)?.message ?? "PhonePe error") }, "WhatsApp order PhonePe initiation failed");
    throw new Error("The order was saved, but PhonePe could not create a payment. Please contact Fresh Stock support.");
  }
}

async function showHubOptions(db: any, sender: string, hubs: any[], requestedPage = 0) {
  const maxPage = Math.max(0, Math.ceil(hubs.length / CATALOG_PAGE_SIZE) - 1);
  const page = Math.max(0, Math.min(maxPage, Math.trunc(requestedPage)));
  const pageHubs = hubs.slice(page * CATALOG_PAGE_SIZE, (page + 1) * CATALOG_PAGE_SIZE);
  const rows = pageHubs.map((hub, index) => ({
    id: `hub:${index}`,
    title: truncateText(String(hub.name ?? "Delivery hub"), 24),
  }));
  if (page > 0) rows.push({ id: "hub:prev", title: "Previous page" });
  if (page < maxPage) rows.push({ id: "hub:next", title: "More hubs" });
  await saveSession(db, sender, {
    state: "hubs",
    hubOptions: hubs.map((hub) => String(hub._id)),
    hubPage: page,
  });
  await sendList(sender, "Choose the delivery hub for this order.", "Choose hub", rows);
}

async function startCatalogForOrder(db: any, sender: string, session: BotSession) {
  const hubs = await getSubHubs();
  if (hubs.length === 0) {
    await sendText(sender, "Ordering is not available right now. Please contact Fresh Stock support.");
    return;
  }
  if (hubs.length === 1) {
    await showProducts(db, sender, hubs[0], session.orderType ?? "normal", session.preorderDate);
    return;
  }
  await showHubOptions(db, sender, hubs);
}

async function showOrderConfirmation(db: any, sender: string, session: BotSession) {
  const subHub = await getSelectedSubHub(session);
  if (!subHub || !session.selectedArea || !session.cart?.length) {
    await sendText(sender, "Your cart or delivery area is no longer available. Reply MENU to start again.");
    await renderMainMenu(db, sender);
    return;
  }
  const connection = await getSubHubDbConnection(String(subHub.dbName));
  if (!connection.db) throw new Error("The selected hub is unavailable.");
  const area = await connection.db.collection("city_areas").findOne({
    nameKey: session.selectedArea.trim().toLocaleLowerCase("en-IN"),
    isActive: { $ne: false },
  });
  if (!area) {
    await sendText(sender, "That delivery area is no longer available. Reply MENU to choose a different area.");
    await chooseDeliveryArea(db, sender, session, subHub);
    return;
  }

  const orderType = session.orderType === "preorder" ? "preorder" : "normal";
  const catalog = await getCatalogOptions(subHub, orderType, session.preorderDate);
  const cart: CartLine[] = [];
  const itemLines: string[] = [];
  let staleItemFound = false;
  for (const line of session.cart) {
    const option = catalog.find((item) => item.optionKey === line.optionKey);
    if (!option || Number(line.quotedPrice) !== Number(option.price)) {
      staleItemFound = true;
      continue;
    }
    cart.push({ ...line, quotedPrice: option.price });
    const quantity = option.allowDecimalQuantity
      ? Number(line.quantity).toLocaleString("en-IN", { maximumFractionDigits: 3 })
      : String(line.quantity);
    itemLines.push(`${option.name} × ${quantity}: ${formatRupees(option.price * line.quantity)}`);
  }
  if (staleItemFound) {
    await saveSession(db, sender, { cart });
    await sendText(sender, "An item is no longer available or its price changed, so it was removed. Review your remaining items.");
    if (cart.length > 0) await showOrderConfirmation(db, sender, { ...session, cart });
    else await showProducts(db, sender, subHub, orderType, session.preorderDate);
    return;
  }

  const areaCharge = Math.max(0, Number(area.charge) || 0);
  const subtotal = cart.reduce((sum, line) => sum + Number(line.quotedPrice) * line.quantity, 0);
  const total = subtotal + areaCharge;
  const address = deliveryAddressFromSession(session, String(area.name), sender).detail;
  const deliveryDate = orderType === "preorder"
    ? `Preorder delivery date: ${session.preorderDate}`
    : isAfterFivePMIST()
      ? `Delivery date: ${getTomorrowISODateIST()} (next day after 5:00 PM IST)`
      : `Delivery date: ${getTodayISODateIST()}`;
  await saveSession(db, sender, { state: "confirm", cart });
  await sendButtons(
    sender,
    `Order summary\n${itemLines.join("\n")}\nDelivery area: ${String(area.name)} (${formatRupees(areaCharge)})\nRecipient: ${address.name} · ${address.phone}\nAddress: ${[address.building, address.street, address.area, address.pincode].filter(Boolean).join(", ")}\n${deliveryDate}\nTotal: ${formatRupees(total)}\n\nConfirm to create the order and get a PhonePe payment link.`,
    [
      { id: "order:pay", title: "Confirm order" },
      { id: "order:cancel", title: "Cancel" },
    ],
  );
}

async function renderMainMenu(db: any, sender: string) {
  await saveSession(db, sender, {
    state: "main_menu",
    subHubId: undefined,
    productOptions: [],
    catalogOptions: [],
    catalogMode: undefined,
    hubOptions: [],
    areaOptions: [],
    cart: [],
    selectedOptionKey: undefined,
    selectedArea: undefined,
    customerName: undefined,
    customerEmail: undefined,
    dateOfBirth: undefined,
    addressLabel: undefined,
    recipientName: undefined,
    recipientPhone: undefined,
    building: undefined,
    street: undefined,
    pincode: undefined,
    latitude: undefined,
    longitude: undefined,
    orderType: undefined,
    preorderDate: undefined,
    lastOrderId: undefined,
  });
  await sendButtons(sender, "Welcome to Fresh Stock Xchange. What would you like to do?", [
    { id: "order:start", title: "I want to order" },
    { id: "support:start", title: "Connect with staff" },
  ]);
}

async function handleMenuCommand(db: any, sender: string, text: string, location?: any) {
  const command = normalizeIncomingCommand(text);
  if (["menu", "start", "hi", "hello", "hey"].includes(command)) {
    await renderMainMenu(db, sender);
    return;
  }
  const session = await collection(db, "whatsapp_bot_sessions").findOne({ _id: sender }) as BotSession | null;
  if (!session || isExpiredSession(session)) {
    await renderMainMenu(db, sender);
    return;
  }
  if (["cancel", "stop"].includes(command)) {
    await renderMainMenu(db, sender);
    await sendText(sender, "Your current order draft was cancelled.");
    return;
  }

  if (session.state === "location" && location) {
    const latitude = Number(location.latitude);
    const longitude = Number(location.longitude);
    if (
      !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180
    ) {
      await sendText(sender, "That location pin is invalid. Share a valid WhatsApp location or reply SKIP.");
      return;
    }
    const street = String(session.street ?? "").trim() ||
      String(location.address ?? location.name ?? "").trim().slice(0, 300);
    const updated = { ...session, latitude, longitude, street };
    await saveSession(db, sender, { latitude, longitude, street });
    await showOrderConfirmation(db, sender, updated);
    return;
  }

  switch (session.state) {
    case "main_menu": {
      if (["order:start", "1", "order", "i want to order"].includes(command)) {
        await saveSession(db, sender, {
          state: "order_mode",
          orderType: "normal",
          cart: [],
          catalogOptions: [],
          catalogMode: undefined,
          selectedArea: undefined,
        });
        await sendButtons(sender, "Choose what kind of delivery order to place.", [
          { id: "mode:normal", title: "Regular order" },
          { id: "mode:preorder", title: "Preorder" },
        ]);
      } else if (["support:start", "2", "support", "staff"].includes(command)) {
        const supportPhone = normalizeWhatsAppNumber(process.env.FRESHSTOCK_SUPPORT_PHONE_NUMBER);
        if (!supportPhone) {
          await sendText(sender, "Fresh Stock support contact is not configured yet. Please contact the store directly.");
        } else {
          await sendText(sender, `Fresh Stock support: +${supportPhone}\nYou can call or WhatsApp this number.`);
        }
      } else {
        await sendButtons(sender, "Choose an option to continue.", [
          { id: "order:start", title: "I want to order" },
          { id: "support:start", title: "Connect with staff" },
        ]);
      }
      break;
    }
    case "order_mode": {
      if (["mode:preorder", "2", "preorder"].includes(command)) {
        await saveSession(db, sender, { state: "preorder_date", orderType: "preorder" });
        await sendText(sender, "What future delivery date do you want? Send it as YYYY-MM-DD.");
      } else if (["mode:normal", "1", "normal", "regular"].includes(command)) {
        const next = { ...session, orderType: "normal" as const, preorderDate: undefined };
        await saveSession(db, sender, { orderType: "normal", preorderDate: undefined });
        await startCatalogForOrder(db, sender, next);
      } else {
        await sendButtons(sender, "Choose a regular order or preorder.", [
          { id: "mode:normal", title: "Regular order" },
          { id: "mode:preorder", title: "Preorder" },
        ]);
      }
      break;
    }
    case "preorder_date": {
      const today = getTodayISODateIST();
      const isRealDate = isIsoDate(command);
      if (!isRealDate || command <= today) {
        await sendText(sender, "Enter a real future date in YYYY-MM-DD format. For example: 2027-01-02.");
        break;
      }
      const next = { ...session, orderType: "preorder" as const, preorderDate: command };
      await saveSession(db, sender, { orderType: "preorder", preorderDate: command });
      await startCatalogForOrder(db, sender, next);
      break;
    }
    case "hubs": {
      if (command === "hub:next" || command === "hub:prev") {
        const page = Math.max(0, Number(session.hubPage) + (command === "hub:next" ? 1 : -1));
        await showHubOptions(db, sender, await getSubHubs(), page);
        break;
      }
      const match = /^(?:hub:)?(\d+)$/.exec(command);
      const index = match ? Number(match[1]) - (command.startsWith("hub:") ? 0 : 1) : -1;
      const hubId = session.hubOptions?.[Math.max(0, Number(session.hubPage) || 0) * CATALOG_PAGE_SIZE + index];
      const hub = (await getSubHubs()).find((item) => String(item._id) === hubId);
      if (!hub || index < 0 || index >= CATALOG_PAGE_SIZE) {
        await sendText(sender, "Choose one of the delivery hubs in the list.");
        break;
      }
      await saveSession(db, sender, { subHubId: String(hub._id) });
      await showProducts(db, sender, hub, session.orderType ?? "normal", session.preorderDate);
      break;
    }
    case "products": {
      const subHub = await getSelectedSubHub(session);
      if (!subHub) {
        await renderMainMenu(db, sender);
        break;
      }
      if (command === "catalog:next" || command === "catalog:prev") {
        const page = Math.max(0, Number(session.catalogPage) + (command === "catalog:next" ? 1 : -1));
        await showProducts(db, sender, subHub, session.orderType ?? "normal", session.preorderDate, page);
        break;
      }
      const match = /^(?:pick:)?(\d+)$/.exec(command);
      const index = match ? Number(match[1]) - (command.startsWith("pick:") ? 0 : 1) : -1;
      const option = session.productOptions?.[index];
      const productPageSize = session.catalogMode === "meta" ? CATALOG_PRODUCT_LIST_PAGE_SIZE : CATALOG_PAGE_SIZE;
      if (!option || index < 0 || index >= productPageSize) {
        await sendText(sender, "Choose an item from the catalog list.");
        break;
      }
      await saveSession(db, sender, { state: "quantity", selectedOptionKey: option.optionKey });
      await sendText(
        sender,
        option.allowDecimalQuantity
          ? `How many kg of ${option.name} would you like? Send a quantity from 0.1 to 100 kg.`
          : `How many ${option.unit || "item"} of ${option.name} would you like? Send a whole number from 1 to ${Math.min(MAX_ORDER_QUANTITY, option.availableQuantity)}.`,
      );
      break;
    }
    case "quantity": {
      const subHub = await getSelectedSubHub(session);
      if (!subHub || !session.selectedOptionKey) {
        await renderMainMenu(db, sender);
        break;
      }
      const catalog = await getCatalogOptions(subHub, session.orderType ?? "normal", session.preorderDate);
      const option = catalog.find((item) => item.optionKey === session.selectedOptionKey);
      const quantity = Number(command);
      const validQuantity = option?.allowDecimalQuantity
        ? Number.isFinite(quantity) && quantity >= 0.1 && quantity <= Math.min(100, option.availableQuantity) &&
          Math.abs(quantity * 1000 - Math.round(quantity * 1000)) < 1e-7
        : Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= Math.min(MAX_ORDER_QUANTITY, option?.availableQuantity ?? 0);
      if (!option || !validQuantity) {
        await sendText(sender, option?.allowDecimalQuantity
          ? "Enter a quantity from 0.1 to 100 kg, using up to three decimal places."
          : `Enter a whole number from 1 to ${Math.min(MAX_ORDER_QUANTITY, option?.availableQuantity ?? 0)}.`);
        break;
      }
      const cart = Array.isArray(session.cart) ? [...session.cart] : [];
      const existing = cart.find((line) => line.optionKey === option.optionKey);
      if (existing) {
        existing.quantity += quantity;
        if (existing.quantity > option.availableQuantity) {
          await sendText(sender, "That quantity is more than the current stock. Send a smaller quantity.");
          existing.quantity -= quantity;
          break;
        }
        existing.quotedPrice = option.price;
      } else if (cart.length < MAX_CART_LINES) {
        cart.push({ optionKey: option.optionKey, quantity, quotedPrice: option.price });
      } else {
        await sendButtons(sender, "Your cart has reached its item limit. Continue to delivery details or cancel.", [
          { id: "cart:checkout", title: "Continue" },
          { id: "cart:cancel", title: "Cancel" },
        ]);
        break;
      }
      await saveSession(db, sender, { state: "add_more", cart, selectedOptionKey: undefined });
      await sendButtons(sender, "Added to your cart. What next?", [
        { id: "cart:add", title: "Add another" },
        { id: "cart:checkout", title: "Continue" },
        { id: "cart:cancel", title: "Cancel" },
      ]);
      break;
    }
    case "add_more": {
      if (["cart:add", "1"].includes(command)) {
        const subHub = await getSelectedSubHub(session);
        if (!subHub) await renderMainMenu(db, sender);
        else await showProducts(db, sender, subHub, session.orderType ?? "normal", session.preorderDate);
      } else if (["cart:checkout", "2"].includes(command)) {
        const subHub = await getSelectedSubHub(session);
        if (!subHub) await renderMainMenu(db, sender);
        else await chooseDeliveryArea(db, sender, { ...session, areaPage: 0 }, subHub);
      } else if (["cart:cancel", "3"].includes(command)) {
        await renderMainMenu(db, sender);
        await sendText(sender, "Your order draft was cancelled.");
      } else {
        await sendButtons(sender, "Added to your cart. What next?", [
          { id: "cart:add", title: "Add another" },
          { id: "cart:checkout", title: "Continue" },
          { id: "cart:cancel", title: "Cancel" },
        ]);
      }
      break;
    }
    case "area": {
      if (command === "area:next" || command === "area:prev") {
        const page = Math.max(0, Number(session.areaPage) + (command === "area:next" ? 1 : -1));
        const subHub = await getSelectedSubHub(session);
        if (!subHub) await renderMainMenu(db, sender);
        else await chooseDeliveryArea(db, sender, { ...session, areaPage: page }, subHub);
        break;
      }
      const match = /^(?:area:)?(\d+)$/.exec(command);
      const index = match ? Number(match[1]) - (command.startsWith("area:") ? 0 : 1) : -1;
      const areaName = session.areaOptions?.[Math.max(0, Number(session.areaPage) || 0) * CATALOG_PAGE_SIZE + index];
      if (!areaName || index < 0 || index >= CATALOG_PAGE_SIZE) {
        await sendText(sender, "Choose a delivery area or city from the list.");
        break;
      }
      await saveSession(db, sender, { state: "customer_name", selectedArea: areaName });
      await sendText(sender, "What is the customer's full name for the order?");
      break;
    }
    case "customer_name": {
      if (command.length < 2 || command.length > 100) {
        await sendText(sender, "Please send a name between 2 and 100 characters.");
        break;
      }
      await saveSession(db, sender, { state: "customer_email", customerName: text.trim().slice(0, 100) });
      await sendText(sender, "Customer email? Send an email address or reply SKIP.");
      break;
    }
    case "customer_email": {
      const email = ["skip", "none", "no"].includes(command) ? "" : text.trim().toLowerCase();
      if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
        await sendText(sender, "Send a valid email address or reply SKIP.");
        break;
      }
      await saveSession(db, sender, { state: "customer_dob", customerEmail: email });
      await sendText(sender, "Date of birth is optional. Send YYYY-MM-DD or reply SKIP.");
      break;
    }
    case "customer_dob": {
      const dateOfBirth = ["skip", "none", "no"].includes(command) ? "" : command;
      const validDob = !dateOfBirth ||
        (isIsoDate(dateOfBirth) && dateOfBirth <= getTodayISODateIST());
      if (!validDob) {
        await sendText(sender, "Send a valid past date as YYYY-MM-DD or reply SKIP.");
        break;
      }
      await saveSession(db, sender, { state: "address_label", dateOfBirth });
      await sendButtons(sender, "Choose a label for this delivery address.", [
        { id: "addr:home", title: "Home" },
        { id: "addr:work", title: "Work" },
        { id: "addr:other", title: "Other" },
      ]);
      break;
    }
    case "address_label": {
      const labels: Record<string, string> = {
        "addr:home": "Home", "1": "Home",
        "addr:work": "Work", "2": "Work",
        "addr:other": "Other", "3": "Other",
      };
      const addressLabel = labels[command];
      if (!addressLabel) {
        await sendButtons(sender, "Choose Home, Work, or Other.", [
          { id: "addr:home", title: "Home" },
          { id: "addr:work", title: "Work" },
          { id: "addr:other", title: "Other" },
        ]);
        break;
      }
      await saveSession(db, sender, { state: "recipient_choice", addressLabel });
      await sendButtons(sender, "Is the delivery recipient the same person using this WhatsApp number?", [
        { id: "recipient:same", title: "Same contact" },
        { id: "recipient:different", title: "Different person" },
      ]);
      break;
    }
    case "recipient_choice": {
      if (["recipient:same", "1", "yes"].includes(command)) {
        const phone = customerPhoneNumber(sender);
        if (!/^\d{10}$/.test(phone)) {
          await sendText(sender, "Please send the recipient's 10-digit Indian phone number.");
          await saveSession(db, sender, { state: "recipient_phone", recipientName: session.customerName });
          break;
        }
        await saveSession(db, sender, {
          state: "building",
          recipientName: session.customerName,
          recipientPhone: phone,
        });
        await sendText(sender, "Send the building or flat number.");
      } else if (["recipient:different", "2", "no"].includes(command)) {
        await saveSession(db, sender, { state: "recipient_name" });
        await sendText(sender, "Send the delivery recipient's full name.");
      } else {
        await sendButtons(sender, "Choose whether the delivery recipient is the same person.", [
          { id: "recipient:same", title: "Same contact" },
          { id: "recipient:different", title: "Different person" },
        ]);
      }
      break;
    }
    case "recipient_name": {
      if (command.length < 2 || command.length > 100) {
        await sendText(sender, "Please send a recipient name between 2 and 100 characters.");
        break;
      }
      await saveSession(db, sender, { state: "recipient_phone", recipientName: text.trim().slice(0, 100) });
      await sendText(sender, "Send the recipient's 10-digit phone number.");
      break;
    }
    case "recipient_phone": {
      let phone = normalizeWhatsAppNumber(text);
      if (phone.length === 12 && phone.startsWith("91")) phone = phone.slice(2);
      if (!/^\d{10}$/.test(phone)) {
        await sendText(sender, "Send exactly 10 digits, or include +91 before the 10-digit number.");
        break;
      }
      await saveSession(db, sender, { state: "building", recipientPhone: phone });
      await sendText(sender, "Send the building or flat number.");
      break;
    }
    case "building": {
      if (!text.trim() || text.trim().length > 200) {
        await sendText(sender, "Send a building or flat number up to 200 characters.");
        break;
      }
      await saveSession(db, sender, { state: "street", building: text.trim() });
      await sendText(sender, "Send the street or landmark, or reply SKIP.");
      break;
    }
    case "street": {
      const street = ["skip", "none", "no"].includes(command) ? "" : text.trim().slice(0, 300);
      await saveSession(db, sender, { state: "pincode", street });
      await sendText(sender, "Send the 6-digit delivery pincode.");
      break;
    }
    case "pincode": {
      const pincode = command.replace(/\D/g, "");
      if (!/^\d{6}$/.test(pincode)) {
        await sendText(sender, "Send a valid 6-digit delivery pincode.");
        break;
      }
      await saveSession(db, sender, { state: "location", pincode });
      await sendText(sender, "Share the delivery location pin in WhatsApp (attach → Location), or reply SKIP. The pin is optional.");
      break;
    }
    case "location": {
      if (!["skip", "none", "no"].includes(command)) {
        await sendText(sender, "Share a WhatsApp location pin, or reply SKIP to continue without map coordinates.");
        break;
      }
      const updated = { ...session, latitude: undefined, longitude: undefined };
      await saveSession(db, sender, { latitude: undefined, longitude: undefined });
      await showOrderConfirmation(db, sender, updated);
      break;
    }
    case "confirm": {
      if (!["order:pay", "1", "confirm", "yes"].includes(command)) {
        if (["order:cancel", "2", "cancel"].includes(command)) {
          await renderMainMenu(db, sender);
          await sendText(sender, "Your order draft was cancelled.");
        } else {
          await sendButtons(sender, "Confirm the order to continue to PhonePe, or cancel it.", [
            { id: "order:pay", title: "Confirm order" },
            { id: "order:cancel", title: "Cancel" },
          ]);
        }
        break;
      }
      const claim = await collection(db, "whatsapp_bot_sessions").updateOne(
        { _id: sender, state: "confirm" },
        { $set: { state: "placing_order", updatedAt: new Date() } },
      );
      if (claim.modifiedCount === 0) {
        await sendText(sender, "Your order is already being prepared. Please wait a moment.");
        break;
      }
      try {
        await sendText(sender, "Placing your order and reserving stock…");
        const order = await createBotOrder(db, sender, session);
        await saveSession(db, sender, { state: "awaiting_payment", lastOrderId: String(order._id) });
        await sendText(
          sender,
          `Order ${order.orderId} is ready. Total: ${formatRupees(order.total)}.\nPay securely with PhonePe: ${order.phonepeRedirectUrl}\nAfter paying, reply PAID to check the payment status.`,
        );
      } catch (error) {
        await saveSession(db, sender, { state: "main_menu", lastOrderId: undefined });
        await sendText(sender, String((error as Error)?.message ?? "The order could not be placed."));
      }
      break;
    }
    case "awaiting_payment": {
      if (["paid", "check", "check payment", "payment status"].includes(command)) {
        const lastOrderId = String(session.lastOrderId ?? "");
        const pending = await collection(db, "orders").findOne({
          ...(mongoose.isValidObjectId(lastOrderId) ? { _id: new mongoose.Types.ObjectId(lastOrderId) } : { _id: null }),
          source: "whatsapp",
          isDeleted: { $ne: true },
        });
        if (!pending?.phonepeMerchantOrderId) {
          await sendText(sender, "There is no pending PhonePe payment for this chat. Reply MENU to place another order.");
          break;
        }
        if (["paid", "completed"].includes(String(pending.paymentStatus ?? "").toLowerCase())) {
          await sendText(sender, `Payment confirmed for ${pending.orderId}. Fresh Stock has received it.`);
          break;
        }
        const status = await getPhonePeOrderStatus(String(pending.phonepeMerchantOrderId));
        await applyPhonePeStatus(db, pending, status);
        const state = String(status.state ?? "").toUpperCase();
        if (state === "COMPLETED") {
          await sendText(sender, `Payment confirmed for ${pending.orderId}. Fresh Stock has received it.`);
        } else if (state === "FAILED") {
          await sendText(sender, `PhonePe reports that payment for ${pending.orderId} failed. Reply MENU to place a new order.`);
        } else {
          await sendText(sender, `PhonePe still shows ${pending.orderId} as pending. Please wait a moment and reply PAID to check again.`);
        }
      } else {
        await sendText(sender, "Reply PAID to check your PhonePe payment, or MENU to place a new order.");
      }
      break;
    }
    case "placing_order": {
      await sendText(sender, "Your order is already being prepared. Please wait a moment or reply MENU to restart.");
      break;
    }
    default:
      await renderMainMenu(db, sender);
  }
}

async function applyPhonePeStatus(db: any, order: any, status: any): Promise<boolean> {
  const state = String(status?.state ?? "").trim().toUpperCase();
  const orders = collection(db, "orders");
  const current = await orders.findOne({ _id: order._id }, { projection: { paymentStatus: 1, total: 1, orderId: 1 } });
  if (!current) return false;
  const paymentStatus = String(current.paymentStatus ?? "").toLowerCase();
  if (["paid", "completed"].includes(paymentStatus)) {
    await syncCompletedOrderPayment(orders, order._id);
    return false;
  }
  if (state === "COMPLETED") {
    const transaction = (status.paymentDetails ?? []).find((item: any) => String(item.state ?? "").toUpperCase() === "COMPLETED") ??
      (status.paymentDetails ?? [])[0] ?? {};
    const reference = String(transaction.transactionId ?? status.orderId ?? order.phonepeMerchantOrderId ?? "").slice(0, 120);
    const paidAmount = Math.max(0, Number(current.total) || 0);
    const result = await orders.updateOne(
      { _id: order._id, paymentStatus: { $nin: ["paid", "completed"] }, isDeleted: { $ne: true } },
      {
        $set: {
          paymentStatus: "completed",
          paymentMode: "phonepe",
          paidAmount,
          dueAmount: 0,
          paymentCompletedAt: new Date(),
          phonepeTransactionId: reference,
          updatedAt: new Date(),
        },
        $push: {
          payments: {
            mode: "phonepe",
            amount: paidAmount,
            reference,
            paidAt: new Date(),
          },
        },
      },
    );
    if (result.modifiedCount > 0) {
      await syncCompletedOrderPayment(orders, order._id);
      return true;
    }
    return false;
  }
  if (state === "FAILED") {
    const result = await orders.updateOne(
      { _id: order._id, paymentStatus: { $nin: ["paid", "completed"] }, isDeleted: { $ne: true } },
      {
        $set: {
          paymentStatus: "failed",
          paymentFailedAt: new Date(),
          paymentFailureReason: "phonepe_failed",
          updatedAt: new Date(),
        },
      },
    );
    return result.modifiedCount > 0;
  }
  return false;
}

function parseMetaOrderPrice(value: unknown): number | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const amount = Number(raw.replace(/[^\d.-]/g, ""));
  return Number.isFinite(amount) && amount >= 0
    ? Math.round(amount * 100) / 100
    : null;
}

async function handleCatalogOrder(db: any, sender: string, catalogOrder: any) {
  const session = await collection(db, "whatsapp_bot_sessions")
    .findOne({ _id: sender }) as BotSession | null;
  if (!session || isExpiredSession(session) || session.state !== "products" ||
    session.catalogMode !== "meta" || !session.subHubId) {
    await sendText(sender, "I couldn't match that catalog order to an active order draft. Reply MENU to start again.");
    return;
  }
  const catalogId = String(process.env.META_WHATSAPP_CATALOG_ID ?? "").trim();
  const incomingCatalogId = String(catalogOrder?.catalogId ?? "").trim();
  if (incomingCatalogId && catalogId && incomingCatalogId !== catalogId) {
    await sendText(sender, "That order came from a different catalog. Reply MENU to start again.");
    return;
  }
  const incomingItems = Array.isArray(catalogOrder?.productItems) ? catalogOrder.productItems : [];
  if (incomingItems.length < 1 || incomingItems.length > MAX_CART_LINES) {
    await sendText(sender, `Please submit up to ${MAX_CART_LINES} catalog items in one order. Reply MENU to start again.`);
    return;
  }

  const subHub = await getSelectedSubHub(session);
  if (!subHub) {
    await sendText(sender, "That delivery hub is no longer active. Reply MENU to start again.");
    await renderMainMenu(db, sender);
    return;
  }
  const orderType = session.orderType === "preorder" ? "preorder" : "normal";
  const liveOptions = await getCatalogOptions(subHub, orderType, session.preorderDate);
  const cachedOptions = Array.isArray(session.catalogOptions) ? session.catalogOptions : [];
  const optionByRetailerId = new Map(
    cachedOptions.map((option) => [
      createMetaCatalogRetailerId(String(session.subHubId ?? subHub._id), orderType, option.optionKey),
      option,
    ]),
  );
  const quantityByOptionKey = new Map<string, number>();

  for (const incoming of incomingItems) {
    const retailerId = String(incoming?.retailerId ?? "").trim();
    const selected = optionByRetailerId.get(retailerId);
    const option = selected
      ? liveOptions.find((item) => item.optionKey === selected.optionKey)
      : undefined;
    const quantity = Number(incoming?.quantity);
    const validQuantity = option?.allowDecimalQuantity
      ? Number.isFinite(quantity) && quantity >= 0.1 && quantity <= Math.min(100, option.availableQuantity) &&
        Math.abs(quantity * 1000 - Math.round(quantity * 1000)) < 1e-7
      : Number.isSafeInteger(quantity) && quantity >= 1 &&
        quantity <= Math.min(MAX_ORDER_QUANTITY, option?.availableQuantity ?? 0);
    const incomingPrice = parseMetaOrderPrice(incoming?.itemPrice);
    const currency = String(incoming?.currency ?? "").trim().toUpperCase();
    if (
      !option ||
      !validQuantity ||
      (incoming?.itemPrice && incomingPrice === null) ||
      (incomingPrice !== null && incomingPrice !== Number(option.price)) ||
      (currency && currency !== "INR")
    ) {
      await sendText(sender, "A catalog item is no longer available or its price changed. I'm refreshing the product list.");
      await collection(db, "whatsapp_catalog_sync_states").deleteOne({
        _id: catalogContextKey(catalogId, session.subHubId, orderType, session.preorderDate),
      });
      await showProducts(db, sender, subHub, orderType, session.preorderDate);
      return;
    }
    quantityByOptionKey.set(
      option.optionKey,
      (quantityByOptionKey.get(option.optionKey) ?? 0) + quantity,
    );
  }

  const cart: CartLine[] = Array.isArray(session.cart) ? session.cart.map((line) => ({ ...line })) : [];
  for (const [optionKey, quantity] of quantityByOptionKey) {
    const option = liveOptions.find((item) => item.optionKey === optionKey);
    if (!option) continue;
    const existing = cart.find((line) => line.optionKey === optionKey);
    const totalQuantity = quantity + Number(existing?.quantity ?? 0);
    const validQuantity = option.allowDecimalQuantity
      ? Number.isFinite(totalQuantity) && totalQuantity > 0 && totalQuantity <= option.availableQuantity &&
        Math.abs(totalQuantity * 1000 - Math.round(totalQuantity * 1000)) < 1e-7
      : Number.isSafeInteger(totalQuantity) && totalQuantity <=
        Math.min(MAX_ORDER_QUANTITY, option.availableQuantity);
    if (!validQuantity) {
      await sendText(sender, `${option.name} does not have enough stock for that cart quantity. I'm refreshing the product list.`);
      await collection(db, "whatsapp_catalog_sync_states").deleteOne({
        _id: catalogContextKey(catalogId, session.subHubId, orderType, session.preorderDate),
      });
      await showProducts(db, sender, subHub, orderType, session.preorderDate);
      return;
    }
    if (existing) {
      existing.quantity = totalQuantity;
      existing.quotedPrice = option.price;
    } else if (cart.length < MAX_CART_LINES) {
      cart.push({ optionKey, quantity, quotedPrice: option.price });
    } else {
      await sendText(sender, `Your cart can contain up to ${MAX_CART_LINES} different items. Remove an item or place a separate order.`);
      return;
    }
  }

  const summary = [...quantityByOptionKey.entries()].map(([optionKey, quantity]) => {
    const option = liveOptions.find((item) => item.optionKey === optionKey)!;
    const formattedQuantity = option.allowDecimalQuantity
      ? quantity.toLocaleString("en-IN", { maximumFractionDigits: 3 })
      : String(quantity);
    return `${option.name} × ${formattedQuantity}`;
  });
  await saveSession(db, sender, {
    state: "add_more",
    cart,
    selectedOptionKey: undefined,
  });
  await sendButtons(
    sender,
    `Added to your cart:\n${summary.join("\n")}\n\nWhat would you like to do next?`,
    [
      { id: "cart:add", title: "Add another" },
      { id: "cart:checkout", title: "Continue" },
      { id: "cart:cancel", title: "Cancel" },
    ],
  );
}

async function processMetaEvent(db: any, event: any) {
  if (event.catalogOrder) {
    await handleCatalogOrder(db, String(event.sender), event.catalogOrder);
    return;
  }
  await handleMenuCommand(db, String(event.sender), String(event.text ?? ""), event.location);
}

async function processPhonePeEvent(db: any, event: any) {
  const merchantOrderId = String(event.merchantOrderId ?? "");
  if (!merchantOrderId) return;
  const orders = collection(db, "orders");
  const order = await orders.findOne({
    phonepeMerchantOrderId: merchantOrderId,
    source: "whatsapp",
    isDeleted: { $ne: true },
  });
  if (!order) return;
  const status = await getPhonePeOrderStatus(merchantOrderId);
  const changed = await applyPhonePeStatus(db, order, status);
  if (!changed) return;
  if (String(status.state).toUpperCase() === "COMPLETED") {
    await sendText(String(order.phone ?? ""), `Payment confirmed for ${order.orderId}. Fresh Stock has received it.`);
  } else if (String(status.state).toUpperCase() === "FAILED") {
    await sendText(String(order.phone ?? ""), `PhonePe reports that payment for ${order.orderId} failed. The order will follow the normal failed-payment cleanup.`);
  }
}

async function claimEvent(events: any, leaseId: string) {
  const now = new Date();
  return events.findOneAndUpdate(
    {
      status: { $in: ["pending", "retry", "processing"] },
      attempts: { $lt: MAX_EVENT_ATTEMPTS },
      $or: [
      { status: { $in: ["pending", "retry"] }, nextAttemptAt: { $lte: now } },
        { status: "pending", nextAttemptAt: { $exists: false } },
      { status: "retry", nextAttemptAt: { $exists: false } },
        { status: "processing", leaseUntil: { $lte: now } },
        { status: "processing", leaseUntil: { $exists: false } },
      ],
    },
    {
      $set: { status: "processing", leaseId, leaseUntil: new Date(now.getTime() + EVENT_LEASE_MS) },
      $inc: { attempts: 1 },
    },
    { sort: { createdAt: 1 }, returnDocument: "after" },
  );
}

async function sweepEventCollection(
  db: any,
  name: string,
  processor: (db: any, event: any) => Promise<void>,
) {
  const events = collection(db, name);
  for (let index = 0; index < MAX_EVENTS_PER_SWEEP; index++) {
    const leaseId = randomUUID();
    const event = await claimEvent(events, leaseId);
    if (!event) return;
    try {
      await processor(db, event);
      await events.updateOne(
        { _id: event._id, leaseId },
        { $set: { status: "processed", processedAt: new Date() }, $unset: { text: "", sender: "", location: "", catalogOrder: "", leaseId: "", leaseUntil: "", nextAttemptAt: "", lastError: "" } },
      );
    } catch (error) {
      const message = String((error as Error)?.message ?? "Processing failed").slice(0, 160);
      await events.updateOne(
        { _id: event._id, leaseId },
        {
          $set: {
            status: "retry",
            lastError: message,
            nextAttemptAt: new Date(Date.now() + Math.min(60_000, 2_000 * 2 ** Math.min(Number(event.attempts) || 1, 5))),
          },
          $unset: { leaseId: "", leaseUntil: "" },
        },
      );
      logger.error({ eventType: name, error: message }, "WhatsApp bot event processing failed");
    }
  }
}

let eventSweepRunning = false;

export async function runWhatsAppBotEventSweep(): Promise<void> {
  if (eventSweepRunning) return;
  eventSweepRunning = true;
  try {
    const db = await orderDatabase();
    await sweepEventCollection(db, "whatsapp_bot_events", processMetaEvent);
    await sweepEventCollection(db, "phonepe_webhook_events", processPhonePeEvent);
  } catch (error) {
    logger.error({ error: String((error as Error)?.message ?? "Unknown error") }, "WhatsApp bot event sweep could not run");
  } finally {
    eventSweepRunning = false;
  }
}

let catalogSyncSweepRunning = false;

function isCatalogJobSession(session: BotSession | null, job: any): session is BotSession {
  return Boolean(
    session &&
    session.state === "products" &&
    session.subHubId === String(job.subHubId) &&
    (session.orderType === "preorder" ? "preorder" : "normal") === job.orderType &&
    String(session.preorderDate ?? "") === String(job.deliveryDate ?? ""),
  );
}

export async function runWhatsAppCatalogSyncSweep(): Promise<void> {
  if (catalogSyncSweepRunning) return;
  catalogSyncSweepRunning = true;
  let job: any = null;
  let db: any = null;
  try {
    const config = metaCatalogConfig();
    if (!config.catalogId || !config.accessToken || !config.productLink) return;
    db = await orderDatabase();
    const jobs = collection(db, "whatsapp_catalog_sync_jobs");
    const now = new Date();
    job = await jobs.findOneAndUpdate(
      {
        attempts: { $lt: 3 },
        $or: [
          { status: "pending" },
          { status: "processing", leaseUntil: { $lte: now } },
          { status: "processing", leaseUntil: { $exists: false } },
        ],
      },
      {
        $set: {
          status: "processing",
          leaseUntil: new Date(now.getTime() + CATALOG_SYNC_LEASE_MS),
        },
        $inc: { attempts: 1 },
      },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    if (!job) return;

    const sessions = collection(db, "whatsapp_bot_sessions");
    const session = await sessions.findOne({ _id: String(job.sender) }) as BotSession | null;
    if (!isCatalogJobSession(session, job) || isExpiredSession(session)) {
      await jobs.updateOne(
        { _id: job._id },
        { $set: { status: "completed", completedAt: new Date(), skipped: true }, $unset: { leaseUntil: "" } },
      );
      return;
    }

    const subHub = await getSelectedSubHub(session);
    if (!subHub) throw new Error("The selected delivery hub is no longer active.");
    const orderType = job.orderType === "preorder" ? "preorder" : "normal";
    const deliveryDate = String(job.deliveryDate ?? "") || undefined;
    const options = await getCatalogOptions(subHub, orderType, deliveryDate);
    const { entries, skipped } = buildMetaCatalogEntries(options, String(subHub._id), orderType);
    if (entries.length === 0) {
      throw new Error("No currently available products have public images for the Meta catalog.");
    }

    const digest = createMetaCatalogDigest(entries.map((entry) => entry.product));
    const syncStates = collection(db, "whatsapp_catalog_sync_states");
    const previousSync = await syncStates.findOne({ _id: job.contextKey });
    if (previousSync?.digest !== digest) {
      await syncMetaCatalogProducts(entries.map((entry) => entry.product), {
        catalogId: config.catalogId,
        accessToken: config.accessToken,
        graphVersion: String(process.env.META_WHATSAPP_GRAPH_API_VERSION ?? "v27.0"),
      });
    }
    await syncStates.updateOne(
      { _id: job.contextKey },
      { $set: { digest, syncedAt: new Date(), itemCount: entries.length } },
      { upsert: true },
    );

    const currentSession = await sessions.findOne({ _id: String(job.sender) }) as BotSession | null;
    if (isCatalogJobSession(currentSession, job) && !isExpiredSession(currentSession)) {
      await showMetaCatalogProducts(
        db,
        String(job.sender),
        subHub,
        orderType,
        deliveryDate,
        options,
        entries,
        Number(job.page) || 0,
        skipped,
      );
    }
    await jobs.updateOne(
      { _id: job._id },
      { $set: { status: "completed", completedAt: new Date() }, $unset: { leaseUntil: "" } },
    );
  } catch (error) {
    const message = String((error as Error)?.message ?? "Unknown catalog sync error").slice(0, 180);
    logger.error({ error: message }, "WhatsApp Meta catalog sync failed");
    if (job && db) {
      await collection(db, "whatsapp_catalog_sync_jobs").updateOne(
        { _id: job._id },
        { $set: { status: "failed", failedAt: new Date(), lastError: message }, $unset: { leaseUntil: "" } },
      ).catch(() => {});
      const session = await collection(db, "whatsapp_bot_sessions")
        .findOne({ _id: String(job.sender) }) as BotSession | null;
      if (isCatalogJobSession(session, job) && !isExpiredSession(session)) {
        try {
          const subHub = await getSelectedSubHub(session);
          const orderType = job.orderType === "preorder" ? "preorder" : "normal";
          const deliveryDate = String(job.deliveryDate ?? "") || undefined;
          const options = subHub ? await getCatalogOptions(subHub, orderType, deliveryDate) : [];
          if (subHub && options.length > 0) {
            await showLegacyProducts(
              db,
              String(job.sender),
              subHub,
              orderType,
              deliveryDate,
              options,
              Number(job.page) || 0,
              "The WhatsApp catalog could not be refreshed, so I'm showing the current product list instead.",
            );
          } else {
            await sendText(String(job.sender), "The WhatsApp catalog could not be refreshed. Reply MENU to try again.");
          }
        } catch {
          // Keep the sync failure logged without retrying an unsendable fallback message.
        }
      }
    }
  } finally {
    catalogSyncSweepRunning = false;
  }
}

export async function enqueueMetaWebhookPayload(payload: any): Promise<number> {
  const expectedPhoneNumberId = String(process.env.META_WHATSAPP_PHONE_NUMBER_ID ?? "");
  const messages = parseMetaMessages(payload).filter((message) =>
    !expectedPhoneNumberId || message.phoneNumberId === expectedPhoneNumberId,
  );
  if (messages.length === 0) return 0;
  const db = await orderDatabase();
  const events = collection(db, "whatsapp_bot_events");
  let inserted = 0;
  for (const message of messages) {
    try {
      await events.insertOne({
        _id: message.messageId,
        sender: message.sender,
        text: message.text.slice(0, 4096),
        ...(message.location ? { location: message.location } : {}),
        ...(message.catalogOrder ? { catalogOrder: message.catalogOrder } : {}),
        status: "pending",
        attempts: 0,
        createdAt: new Date(),
      });
      inserted++;
    } catch (error: any) {
      if (error?.code !== 11000) throw error;
    }
  }
  return inserted;
}

export async function enqueuePhonePeWebhookPayload(payload: any, rawBody: Buffer): Promise<void> {
  const merchantOrderId = String(payload?.payload?.merchantOrderId ?? payload?.merchantOrderId ?? "").trim();
  if (!merchantOrderId) throw new Error("PhonePe webhook did not include a merchant order ID.");
  const db = await orderDatabase();
  const events = collection(db, "phonepe_webhook_events");
  const eventId = createPhonePeWebhookEventId(rawBody);
  try {
    await events.insertOne({
      _id: eventId,
      merchantOrderId,
      callbackState: String(payload?.payload?.state ?? payload?.state ?? ""),
      status: "pending",
      attempts: 0,
      createdAt: new Date(),
    });
  } catch (error: any) {
    if (error?.code !== 11000) throw error;
  }
}

export async function checkPhonePePaymentForSender(sender: string, merchantOrderId: string): Promise<string> {
  const db = await orderDatabase();
  const order = await collection(db, "orders").findOne({
    phonepeMerchantOrderId: merchantOrderId,
    source: "whatsapp",
    phone: { $in: [customerPhoneNumber(sender), normalizeDisplayPhone(sender)] },
    isDeleted: { $ne: true },
  });
  if (!order) throw new Error("That payment could not be found for this WhatsApp number.");
  const status = await getPhonePeOrderStatus(merchantOrderId);
  await applyPhonePeStatus(db, order, status);
  return String(status.state ?? "PENDING").toUpperCase();
}

export async function refreshPhonePeOrder(merchantOrderId: string): Promise<string> {
  const db = await orderDatabase();
  const order = await collection(db, "orders").findOne({
    phonepeMerchantOrderId: merchantOrderId,
    source: "whatsapp",
    isDeleted: { $ne: true },
  });
  if (!order) throw new Error("PhonePe order was not found.");
  const status = await getPhonePeOrderStatus(merchantOrderId);
  await applyPhonePeStatus(db, order, status);
  return String(status.state ?? "PENDING").toUpperCase();
}
