import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { SubHub } from "../db/models/sub-hub.js";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { getCustomersConnection } from "../db/customers-connection.js";
import { logger, whatsappWelcomeLogger } from "../lib/logger.js";
import { getTodayISODateIST, getTomorrowISODateIST, isAfterFivePMIST } from "../lib/next-day-order.mjs";
import { createPaymentLink, fetchPaymentLink } from "./razorpay.js";
import {
  getRazorpayPaymentLinkResult,
  razorpayKeyMatchesBotMode,
  WHATSAPP_RAZORPAY_LINK_TIMEOUT_MINUTES,
} from "./razorpay-payment-core.mjs";
import { ensureCityAreasInitialized } from "./city-areas.mjs";
import { sendMetaWhatsAppInteractive, sendMetaWhatsAppText } from "./meta-whatsapp-sender.js";
import { buildWhatsAppCatalogOptions } from "./whatsapp-bot-catalog.mjs";
import {
  readWhatsAppBotEnabled,
  runIfWhatsAppBotEnabled,
  writeWhatsAppBotEnabled,
} from "./whatsapp-bot-settings.mjs";
import {
  createWhatsAppMerchantOrderId,
  isWhatsAppStaffHandoffCommand,
  normalizeIncomingCommand,
  normalizeWhatsAppNumber,
  parseMetaMessages,
  resolveFreshStockSupportPhone,
} from "./whatsapp-bot-core.mjs";
import {
  buildWhatsAppOrderFlowUnavailableMessage,
  buildWhatsAppOrderFlowInitResponse,
  buildWhatsAppOrderFlowInteractive,
  sendWhatsAppOrderFlowOrUnavailable,
} from "./whatsapp-order-flow-launch.mjs";
import {
  buildWhatsAppWelcomeInventoryText,
  deliverWhatsAppWelcome,
  splitWhatsAppWelcomeText,
  WHATSAPP_INTERACTIVE_BODY_MAX_LENGTH,
  WHATSAPP_ORDER_WEBSITE_URL,
  WHATSAPP_WELCOME_HEADING,
} from "./whatsapp-welcome-inventory.mjs";
import {
  buildWhatsAppFlowAreaGroups,
  getWhatsAppFlowAreaGroup,
  getWhatsAppFlowAreaGroupChoices,
} from "./whatsapp-flow-area-groups.mjs";
import {
  createNormalWhatsAppOrderSession,
  isLegacyChatOrderState,
  isWhatsAppOrderStartCommand,
  isWhatsAppWebsiteOrderCommand,
} from "./whatsapp-order-entry.mjs";
import { applyOrderInventoryOnCreate, InsufficientStockError } from "../routes/inventory.js";
import { syncOrderBankPayments } from "../routes/banking.js";
import { createWhatsAppEventSweepScheduler } from "./whatsapp-event-sweep-scheduler.mjs";
import { runWhatsAppEventWorkerPool } from "./whatsapp-event-worker-pool.mjs";
import { getWhatsAppEventRetryDelayMs } from "./whatsapp-event-retry.mjs";
import {
  claimWhatsAppOrderConfirmation,
  WHATSAPP_ORDER_CONFIRMATION_STATE,
} from "./whatsapp-order-confirmation.mjs";
import {
  claimWhatsAppPaymentConfirmation,
  claimWhatsAppPaymentIntent,
  normalizeRazorpayPaymentLink,
  parseRazorpayPaymentLinkPaidEvent,
  validateWhatsAppPaymentLinkPaidEvent,
} from "./whatsapp-razorpay-payment.mjs";

const MAX_EVENT_ATTEMPTS = 8;
const EVENT_LEASE_MS = 45_000;
const MAX_EVENTS_PER_SWEEP = 50;
const MAX_CONCURRENT_WHATSAPP_SENDERS = 10;
const CATALOG_PAGE_SIZE = 8;
const PRODUCT_PAGE_SIZE = 7;
const CUTTING_METHOD_PAGE_SIZE = 7;
const MAX_CATALOG_OPTIONS = 500;
const MAX_CART_LINES = 8;
const MAX_ORDER_QUANTITY = 30;
const CATALOG_SYNC_LEASE_MS = 240_000;
const whatsappPendingPaymentIndexes = new WeakMap<object, Promise<void>>();

type CatalogOption = {
  optionKey: string;
  kind: string;
  productId: string;
  name: string;
  category: string;
  price: number;
  unit: string;
  availableQuantity: number;
  allowDecimalQuantity: boolean;
  cuttingMethods: string[];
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
type CartLine = { optionKey: string; quantity: number; quotedPrice?: number; cuttingMethod?: string };
type BotSession = {
  _id: string;
  state: string;
  subHubId?: string;
  productOptions?: CatalogOption[];
  categoryOptions?: string[];
  selectedCategory?: string;
  categoryPage?: number;
  cuttingMethodOptions?: string[];
  cuttingMethodPage?: number;
  hubOptions?: string[];
  areaOptions?: string[];
  cart?: CartLine[];
  selectedOptionKey?: string;
  selectedCuttingMethod?: string;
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
  flowToken?: string;
  flowUsedAt?: Date | null;
  catalogPage?: number;
  hubPage?: number;
  areaPage?: number;
  lastOrderId?: string;
  lastPaymentLinkId?: string;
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

async function ensureWhatsAppPendingPaymentIndexes(db: any) {
  const key = db as object;
  let ready = whatsappPendingPaymentIndexes.get(key);
  if (!ready) {
    const indexCreation: Promise<void> = collection(db, "whatsapp_pending_payments")
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
      .then(() => undefined)
      .catch((error: unknown) => {
        whatsappPendingPaymentIndexes.delete(key);
        throw error;
      });
    ready = indexCreation;
    whatsappPendingPaymentIndexes.set(key, indexCreation);
  }
  await ready;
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

async function isWhatsAppOrderBotEnabled() {
  const db = await orderDatabase();
  return readWhatsAppBotEnabled(collection(db, "whatsapp_bot_settings"));
}

async function runIfOrderBotEnabled(action: () => Promise<unknown>) {
  const db = await orderDatabase();
  return runIfWhatsAppBotEnabled(collection(db, "whatsapp_bot_settings"), action);
}

async function sendText(sender: string, text: string) {
  const send = async () => {
    const result = await sendMetaWhatsAppText(sender, text);
    if (!result.ok) throw new Error(result.error);
  };
  await runIfOrderBotEnabled(send);
}

async function syncCompletedOrderPayment(orders: any, orderId: any) {
  const order = await orders.findOne({ _id: orderId });
  if (
    !order ||
    !["completed", "paid"].includes(String(order.paymentStatus ?? "").toLowerCase()) ||
    order.paymentBankSyncedAt
  ) return;
  await syncOrderBankPayments({
    orderId: String(order._id),
    customerName: String(order.customerName ?? ""),
    payments: Array.isArray(order.payments) ? order.payments : [],
    orderRef: String(order.orderId ?? ""),
  });
  await orders.updateOne(
    {
      _id: order._id,
      paymentBankSyncedAt: { $exists: false },
    },
    { $set: { paymentBankSyncedAt: new Date() } },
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
    .limit(5000)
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
  await runIfOrderBotEnabled(async () => {
    const result = await sendMetaWhatsAppInteractive(sender, {
      type: "button",
      body: { text },
      action: {
        buttons: buttons.map(({ id, title }) => ({ type: "reply", reply: { id, title } })),
      },
    });
    if (!result.ok) throw new Error(result.error);
  });
}

async function sendWelcomeMenu(sender: string, bodyText: string, inventoryChunks: string[] = []) {
  try {
    let delivery: { delivered: boolean; retryable: boolean } | undefined;
    const enabled = await runIfOrderBotEnabled(async () => {
      delivery = await deliverWhatsAppWelcome({
        sender,
        bodyText,
        inventoryChunks,
        sendText: sendMetaWhatsAppText,
        sendInteractive: sendMetaWhatsAppInteractive,
        logger: whatsappWelcomeLogger,
      });
    });
    if (enabled && delivery?.retryable) {
      throw new Error("Meta rejected every welcome message; the event can be retried safely.");
    }
  } catch (error) {
    logger.error(
      { error: String((error as Error)?.message ?? error).slice(0, 300) },
      "[WhatsApp] Could not deliver the welcome menu",
    );
    throw error;
  }
}

async function sendList(
  sender: string,
  text: string,
  button: string,
  rows: Array<{ id: string; title: string; description?: string }>,
) {
  await runIfOrderBotEnabled(async () => {
    const result = await sendMetaWhatsAppInteractive(sender, {
      type: "list",
      body: { text },
      action: {
        button,
        sections: [{ title: "Options", rows }],
      },
    });
    if (!result.ok) throw new Error(result.error);
  });
}

function catalogOptionDescription(option: CatalogOption): string {
  const price = formatRupees(option.price);
  if (option.kind === "whole_fish_preorder") return `Preorder · ${price} per kg`;
  if (option.kind === "bulk_portion") return `Bulk portion · ${price} · ${option.availableQuantity} available`;
  if (option.kind === "whole_fish") return `Whole fish · ${price} · ${option.availableQuantity} available`;
  if (option.kind === "combo") return `Combo · ${price} · ${option.availableQuantity} available`;
  return `${option.kind === "preorder_product" ? "Preorder" : "In stock"} · ${price}${option.unit ? ` / ${option.unit}` : ""}`;
}

function getProductCategories(catalog: CatalogOption[]): string[] {
  const byKey = new Map<string, string>();
  for (const option of catalog) {
    const label = String(option.category ?? "").trim() || "Other";
    const key = label.toLocaleLowerCase("en-IN");
    if (!byKey.has(key)) byKey.set(key, label);
  }
  return [...byKey.values()].sort((left, right) => left.localeCompare(right, "en-IN"));
}

async function showProductCategories(
  db: any,
  sender: string,
  subHub: any,
  orderType: "normal" | "preorder",
  deliveryDate: string | undefined,
  catalog: CatalogOption[],
  requestedPage: number,
) {
  const categories = getProductCategories(catalog);
  const maxPage = Math.max(0, Math.ceil(categories.length / CATALOG_PAGE_SIZE) - 1);
  const page = Math.max(0, Math.min(maxPage, Math.trunc(requestedPage)));
  const pageCategories = categories.slice(page * CATALOG_PAGE_SIZE, (page + 1) * CATALOG_PAGE_SIZE);
  const rows: Array<{ id: string; title: string; description?: string }> = pageCategories.map((category, index) => ({
    id: `category:${index}`,
    title: truncateText(category, 24),
    description: `${catalog.filter((option) =>
      String(option.category ?? "Other").toLocaleLowerCase("en-IN") === category.toLocaleLowerCase("en-IN"),
    ).length} available items`,
  }));
  if (page > 0) rows.push({ id: "category:prev", title: "Previous categories" });
  if (page < maxPage) rows.push({ id: "category:next", title: "More categories" });
  await saveSession(db, sender, {
    state: "categories",
    subHubId: String(subHub._id),
    productOptions: [],
    categoryOptions: categories,
    categoryPage: page,
    selectedCategory: undefined,
    catalogPage: 0,
    selectedOptionKey: undefined,
    selectedCuttingMethod: undefined,
    orderType,
    preorderDate: deliveryDate,
  });
  const heading = orderType === "preorder"
    ? `Choose a category for products available on ${deliveryDate}.`
    : "Choose a product category to browse available items.";
  await sendList(sender, heading, "Choose category", rows);
}

async function showCategoryProducts(
  db: any,
  sender: string,
  subHub: any,
  orderType: "normal" | "preorder",
  deliveryDate: string | undefined,
  catalog: CatalogOption[],
  category: string,
  categoryPage: number,
  requestedPage: number,
) {
  const categoryOptions = catalog.filter((option) =>
    String(option.category ?? "Other").toLocaleLowerCase("en-IN") === category.toLocaleLowerCase("en-IN"),
  );
  if (categoryOptions.length === 0) {
    await sendText(sender, "There are no products in that category now. Choose another category.");
    await showProductCategories(db, sender, subHub, orderType, deliveryDate, catalog, categoryPage);
    return;
  }
  const maxPage = Math.max(0, Math.ceil(categoryOptions.length / PRODUCT_PAGE_SIZE) - 1);
  const page = Math.max(0, Math.min(maxPage, Math.trunc(requestedPage)));
  const pageOptions = categoryOptions.slice(page * PRODUCT_PAGE_SIZE, (page + 1) * PRODUCT_PAGE_SIZE);
  const rows: Array<{ id: string; title: string; description?: string }> = pageOptions.map((option, index) => ({
    id: `pick:${index}`,
    title: truncateText(option.name, 24),
    description: truncateText(catalogOptionDescription(option), 72),
  }));
  rows.push({ id: "category:back", title: "Choose another category" });
  if (page > 0) rows.push({ id: "catalog:prev", title: "Previous products" });
  if (page < maxPage) rows.push({ id: "catalog:next", title: "More products" });
  await saveSession(db, sender, {
    state: "products",
    subHubId: String(subHub._id),
    productOptions: pageOptions,
    categoryOptions: getProductCategories(catalog),
    selectedCategory: category,
    categoryPage,
    catalogPage: page,
    selectedOptionKey: undefined,
    selectedCuttingMethod: undefined,
    orderType,
    preorderDate: deliveryDate,
  });
  const heading = orderType === "preorder"
    ? `Choose an item in ${category} for ${deliveryDate}.`
    : `Choose an available item in ${category}.`;
  await sendList(sender, heading, "Choose product", rows);
}

async function showCuttingMethods(
  db: any,
  sender: string,
  option: CatalogOption,
  requestedPage = 0,
) {
  const methods = Array.isArray(option.cuttingMethods) ? option.cuttingMethods : [];
  const maxPage = Math.max(0, Math.ceil(methods.length / CUTTING_METHOD_PAGE_SIZE) - 1);
  const page = Math.max(0, Math.min(maxPage, Math.trunc(requestedPage)));
  const pageMethods = methods.slice(page * CUTTING_METHOD_PAGE_SIZE, (page + 1) * CUTTING_METHOD_PAGE_SIZE);
  const rows: Array<{ id: string; title: string; description?: string }> = pageMethods.map((method, index) => ({
    id: `cut:${index}`,
    title: truncateText(method, 24),
  }));
  rows.push({ id: "cut:none", title: "No cutting" });
  if (page > 0) rows.push({ id: "cut:prev", title: "Previous methods" });
  if (page < maxPage) rows.push({ id: "cut:next", title: "More methods" });
  await saveSession(db, sender, {
    state: "cutting_method",
    productOptions: [option],
    selectedOptionKey: option.optionKey,
    selectedCuttingMethod: undefined,
    cuttingMethodOptions: methods,
    cuttingMethodPage: page,
  });
  await sendList(sender, `Choose one cutting method for ${option.name}, or choose No cutting.`, "Choose method", rows);
}

async function askQuantity(
  db: any,
  sender: string,
  option: CatalogOption,
  cuttingMethod?: string,
) {
  await saveSession(db, sender, {
    state: "quantity",
    selectedOptionKey: option.optionKey,
    selectedCuttingMethod: cuttingMethod,
  });
  await sendText(
    sender,
    option.allowDecimalQuantity
      ? `How many kg of ${option.name} would you like? Send a quantity from 0.1 to 100 kg.`
      : `How many ${option.unit || "item"} of ${option.name} would you like? Send a whole number from 1 to ${Math.min(MAX_ORDER_QUANTITY, option.availableQuantity)}.`,
  );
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
  await showProductCategories(db, sender, subHub, orderType, deliveryDate, catalog, requestedPage);
}

function flowChoices(options: Array<{ id: string; title: string; description?: string }>) {
  return options
    .map((option) => ({ ...option, id: String(option.id).trim() }))
    .filter((option) => option.id.length > 0 && option.id.length <= 200)
    .map((option) => ({
      id: option.id,
      title: truncateText(option.title, 30),
      ...(option.description ? { description: truncateText(option.description, 300) } : {}),
    }));
}

function flowCategories(catalog: CatalogOption[], requestedPage = 0) {
  const categories = getProductCategories(catalog);
  const pageCount = Math.max(1, Math.ceil(categories.length / FLOW_DROPDOWN_PAGE_SIZE));
  const page = Math.max(0, Math.min(pageCount - 1, Math.trunc(Number(requestedPage) || 0)));
  const options: Array<{ id: string; title: string; description?: string }> =
    categories.slice(page * FLOW_DROPDOWN_PAGE_SIZE, (page + 1) * FLOW_DROPDOWN_PAGE_SIZE).map((category) => ({
    id: category,
    title: category,
    description: `${catalog.filter((option) =>
      String(option.category ?? "Other").toLocaleLowerCase("en-IN") === category.toLocaleLowerCase("en-IN"),
    ).length} available items`,
  }));
  if (page > 0) options.unshift({ id: "__flow_categories_previous__", title: "Previous categories" });
  if (page < pageCount - 1) options.push({ id: "__flow_categories_next__", title: "More categories" });
  return flowChoices(options);
}

const FLOW_DROPDOWN_PAGE_SIZE = 180;

function flowProducts(catalog: CatalogOption[], category: string, requestedPage = 0) {
  const matches = catalog
    .filter((option) =>
      String(option.category ?? "Other").toLocaleLowerCase("en-IN") === category.toLocaleLowerCase("en-IN"),
    );
  const pageCount = Math.max(1, Math.ceil(matches.length / FLOW_DROPDOWN_PAGE_SIZE));
  const page = Math.max(0, Math.min(pageCount - 1, Math.trunc(Number(requestedPage) || 0)));
  const options: Array<{ id: string; title: string; description?: string }> =
    matches.slice(page * FLOW_DROPDOWN_PAGE_SIZE, (page + 1) * FLOW_DROPDOWN_PAGE_SIZE)
    .map((option) => ({
      id: option.optionKey,
      title: option.name,
      description: catalogOptionDescription(option),
    }));
  if (page > 0) options.unshift({ id: "__flow_products_previous__", title: "Previous products" });
  if (page < pageCount - 1) options.push({ id: "__flow_products_next__", title: "More products" });
  return flowChoices(options);
}

function flowCuttingMethods(option: CatalogOption) {
  const methods = Array.isArray(option.cuttingMethods) ? option.cuttingMethods : [];
  return flowChoices([
    ...methods.map((method) => ({ id: method, title: method })),
    { id: "none", title: "No cutting" },
  ]);
}

function flowError(screen: string, data: Record<string, unknown>, message: string) {
  return { screen, data: { ...data, error_message: message } };
}

async function getOrderFlowContext(db: any, flowToken: string) {
  if (!flowToken || flowToken.length > 200) throw new Error("Invalid WhatsApp Flow token.");
  const session = await collection(db, "whatsapp_bot_sessions").findOne({ flowToken }) as BotSession | null;
  if (!session || session.flowUsedAt || isExpiredSession(session)) {
    throw new Error("The WhatsApp order form expired. Start a new order from the chat.");
  }
  const subHub = await getSelectedSubHub(session);
  if (!subHub) throw new Error("The selected delivery hub is no longer available.");
  const catalog = await getCatalogOptions(subHub, session.orderType ?? "normal", session.preorderDate);
  return { session, subHub, catalog };
}

function initialOrderFlowData(
  flowToken: string,
  catalog: CatalogOption[],
  categoryPage = 0,
  cart: CartLine[] = [],
  values: { category?: string; product?: string; cutting?: string } = {},
) {
  return {
    flow_token: flowToken,
    categories: flowCategories(catalog, categoryPage),
    category_page: categoryPage,
    category_value: values.category ?? "",
    products: [],
    product_page: 0,
    product_value: values.product ?? "",
    cutting_options: [],
    cutting_value: values.cutting ?? "",
    show_product: false,
    show_cutting: false,
    show_continue: cart.length > 0,
    cart_summary: cart.length > 0 ? flowCartSummary(cart, catalog) : "Your cart is empty.",
  };
}

function flowCartSummary(cart: CartLine[], catalog: CatalogOption[]) {
  return cart.map((line) => {
    const option = catalog.find((item) => item.optionKey === line.optionKey);
    const quantity = Number(line.quantity);
    const quantityLabel = option?.allowDecimalQuantity ? `${quantity} kg` : `${quantity} ${option?.unit || "item"}`;
    const cutting = line.cuttingMethod ? ` · ${line.cuttingMethod}` : "";
    const amount = Number(line.quotedPrice ?? option?.price ?? 0) * quantity;
    return `${truncateText(option?.name ?? "Item", 36)} × ${quantityLabel}${cutting} — ${formatRupees(amount)}`;
  }).join("\n");
}

function validateFlowDeliveryData(data: Record<string, any>, areas: any[]) {
  const selectedArea = String(data.area ?? "").trim();
  const area = areas.find((item) =>
    String(item.name ?? "").trim().toLocaleLowerCase("en-IN") === selectedArea.toLocaleLowerCase("en-IN"),
  );
  const recipientName = String(data.recipient_name ?? "").trim();
  const rawPhone = normalizeWhatsAppNumber(data.recipient_phone);
  const recipientPhone = rawPhone.length === 12 && rawPhone.startsWith("91") ? rawPhone.slice(2) : rawPhone;
  const building = String(data.building ?? "").trim();
  const street = String(data.street ?? "").trim();
  const pincode = String(data.pincode ?? "").replace(/\D/g, "");
  if (!area) return { error: "Choose an active delivery area from the list." };
  if (recipientName.length < 2 || recipientName.length > 100) {
    return { error: "Enter a recipient name between 2 and 100 characters." };
  }
  if (!/^\d{10}$/.test(recipientPhone)) return { error: "Enter a valid 10-digit Indian phone number." };
  if (!building || building.length > 200) return { error: "Enter a building or flat number up to 200 characters." };
  if (street.length > 300) return { error: "Keep the street or landmark under 300 characters." };
  if (!/^\d{6}$/.test(pincode)) return { error: "Enter a valid 6-digit delivery pincode." };
  return { area, selectedArea: String(area.name), recipientName, recipientPhone, building, street, pincode };
}

function flowAreaResultsData(
  flowToken: string,
  areas: any[],
  selectedGroup = "",
  selectedCity = "",
  errorMessage = "",
) {
  const groups = buildWhatsAppFlowAreaGroups(areas);
  const areaGroup = groups.find((group: any) => group.id === selectedGroup);
  const cities = Array.isArray(areaGroup?.areas) ? areaGroup.areas : [];
  const city = cities.find((area: any) =>
    String(area.name ?? "").trim().toLocaleLowerCase("en-IN") ===
    String(selectedCity ?? "").trim().toLocaleLowerCase("en-IN"),
  );
  return {
    flow_token: flowToken,
    area_groups: flowChoices(getWhatsAppFlowAreaGroupChoices()),
    area_group_value: areaGroup?.id ?? "",
    area_group_label: areaGroup?.title ?? "",
    cities: flowChoices(cities.map((area: any) => ({
      id: String(area.name ?? "").trim(),
      title: String(area.name ?? "").trim(),
    }))),
    city_value: city ? String(city.name).trim() : "",
    show_cities: cities.length > 0,
    area_hint: areaGroup
      ? `Choose a city in ${areaGroup.title}.`
      : "Choose a railway line, then select a city.",
    error_message: errorMessage,
  };
}

function flowDeliveryData(
  flowToken: string,
  selectedArea: string,
  values: Record<string, any> = {},
) {
  return {
    flow_token: flowToken,
    selected_area: String(selectedArea ?? ""),
    recipient_name: String(values.recipient_name ?? ""),
    recipient_phone: String(values.recipient_phone ?? ""),
    building: String(values.building ?? ""),
    street: String(values.street ?? ""),
    pincode: String(values.pincode ?? ""),
    error_message: "",
  };
}

function flowDeliveryInput(data: Record<string, any>) {
  return {
    recipient_name: String(data.recipient_name ?? ""),
    recipient_phone: String(data.recipient_phone ?? ""),
    building: String(data.building ?? ""),
    street: String(data.street ?? ""),
    pincode: String(data.pincode ?? ""),
  };
}

export async function handleWhatsAppOrderFlowDataExchange(payload: any) {
  const action = String(payload?.action ?? "");
  if (action === "ping") return { version: "3.0", data: { status: "active" } };
  if (!(await isWhatsAppOrderBotEnabled())) {
    throw new Error("WhatsApp order bot is turned off.");
  }
  if (String(payload?.version ?? "") !== "3.0") {
    throw new Error("Unsupported WhatsApp Flow data-exchange version.");
  }
  const db = await orderDatabase();
  const flowToken = String(payload?.flow_token ?? "").trim();
  const { session, subHub, catalog } = await getOrderFlowContext(db, flowToken);
  const screen = String(payload?.screen ?? "");
  const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
  const cart = Array.isArray(session.cart) ? session.cart : [];
  const itemData = (
    categoryPage = 0,
    values: { category?: string; product?: string; cutting?: string; quantity?: string } = {},
  ) => initialOrderFlowData(flowToken, catalog, categoryPage, cart, values);

  if (action === "INIT") {
    return buildWhatsAppOrderFlowInitResponse(itemData());
  }
  if (action !== "data_exchange") throw new Error("Unsupported WhatsApp Flow action.");

  const event = String(data.event ?? "");
  if (screen === "ORDER_ITEM" && event === "select_category") {
    const category = String(data.category ?? "").trim();
    const categoryPage = Math.max(0, Number(data.category_page) || 0);
    if (
      category === "__flow_categories_next__" ||
      category === "__flow_categories_previous__"
    ) {
      const page = Math.max(0, categoryPage + (category === "__flow_categories_next__" ? 1 : -1));
      return { screen: "ORDER_ITEM", data: itemData(page) };
    }
    const categoryOptions = flowCategories(catalog, categoryPage);
    const products = flowProducts(catalog, category);
    if (!categoryOptions.some((option) => option.id === category) || products.length === 0) {
      return flowError("ORDER_ITEM", itemData(categoryPage), "That category is no longer available. Choose another category.");
    }
    return {
      screen: "ORDER_ITEM",
      data: {
        ...itemData(categoryPage, { category }),
        products,
        product_page: 0,
        show_product: true,
      },
    };
  }
  if (screen === "ORDER_ITEM" && event === "select_product") {
    const category = String(data.category ?? "").trim();
    const categoryPage = Math.max(0, Number(data.category_page) || 0);
    const productPage = Math.max(0, Number(data.product_page) || 0);
    if (
      data.product_key === "__flow_products_next__" ||
      data.product_key === "__flow_products_previous__"
    ) {
      const page = Math.max(0, productPage + (data.product_key === "__flow_products_next__" ? 1 : -1));
      return {
        screen: "ORDER_ITEM",
        data: {
            ...itemData(categoryPage, { category }),
          products: flowProducts(catalog, category, page),
          product_page: page,
          show_product: true,
        },
      };
    }
    const option = catalog.find((item) =>
      item.optionKey === String(data.product_key ?? "") &&
      String(item.category ?? "Other").toLocaleLowerCase("en-IN") === category.toLocaleLowerCase("en-IN"),
    );
    if (!option) {
       return flowError("ORDER_ITEM", itemData(categoryPage, { category }), "That item is no longer available. Choose another product.");
    }
    return {
      screen: "ORDER_ITEM",
      data: {
        ...itemData(categoryPage, { category, product: option.optionKey }),
        products: flowProducts(catalog, category, productPage),
        product_page: productPage,
        cutting_options: flowCuttingMethods(option),
        show_product: true,
        show_cutting: option.cuttingMethods.length > 0,
      },
    };
  }
  if (screen === "ORDER_ITEM" && event === "continue_to_delivery") {
    if (cart.length === 0) {
      return flowError("ORDER_ITEM", itemData(), "Add at least one item before continuing.");
    }
    const areas = await getAreas(subHub);
    if (areas.length === 0) {
      return flowError("ORDER_ITEM", itemData(), "Delivery locations are not configured for this hub yet. Please connect with staff.");
    }
    if (!buildWhatsAppFlowAreaGroups(areas).some((group) => group.areas.length > 0)) {
      return flowError("ORDER_ITEM", itemData(), "No active cities match the railway-line location lists. Please contact Fresh Stock support.");
    }
    return {
      screen: "ORDER_AREA_RESULTS",
      data: flowAreaResultsData(flowToken, areas),
    };
  }
  if (screen === "ORDER_ITEM" && event === "add_item") {
    const category = String(data.category ?? "").trim();
    const categoryPage = Math.max(0, Number(data.category_page) || 0);
    const productPage = Math.max(0, Number(data.product_page) || 0);
    const option = catalog.find((item) =>
      item.optionKey === String(data.product_key ?? "") &&
      String(item.category ?? "Other").toLocaleLowerCase("en-IN") === category.toLocaleLowerCase("en-IN"),
    );
    const quantity = 1;
    if (!option || !flowCategories(catalog, categoryPage).some((item) => item.id === category)) {
      return flowError("ORDER_ITEM", itemData(categoryPage), "Choose a current category and product.");
    }
    const selectedValues = {
      category,
      product: option.optionKey,
      cutting: String(data.cutting_method ?? ""),
    };
    const validQuantity = option.allowDecimalQuantity
      ? Number.isFinite(quantity) && quantity >= 0.1 &&
        quantity <= Math.min(100, option.availableQuantity) &&
        Math.abs(quantity * 1000 - Math.round(quantity * 1000)) < 1e-7
      : Number.isSafeInteger(quantity) && quantity >= 1 &&
        quantity <= Math.min(MAX_ORDER_QUANTITY, option.availableQuantity);
    if (!validQuantity) {
      return flowError("ORDER_ITEM", {
        ...itemData(categoryPage, selectedValues),
        products: flowProducts(catalog, category, productPage),
        product_page: productPage,
        cutting_options: flowCuttingMethods(option),
        show_product: true,
        show_cutting: option.cuttingMethods.length > 0,
      }, option.allowDecimalQuantity
        ? "Less than 1 kg is available. Choose another item or connect with staff."
        : "A full unit is not available. Choose another item or connect with staff.");
    }
    const cuttingMethod = option.cuttingMethods.length > 0
      ? String(data.cutting_method ?? "").trim()
      : "";
    if (cuttingMethod && cuttingMethod !== "none" && !option.cuttingMethods.includes(cuttingMethod)) {
      return flowError("ORDER_ITEM", {
        ...itemData(categoryPage, selectedValues),
        products: flowProducts(catalog, category, productPage),
        product_page: productPage,
        cutting_options: flowCuttingMethods(option),
        show_product: true,
        show_cutting: option.cuttingMethods.length > 0,
      }, "Choose one of this product's current cutting methods, or No cutting.");
    }
    const updatedCart = structuredClone(cart);
    const cartLine = updatedCart.find((line) =>
      line.optionKey === option.optionKey &&
      String(line.cuttingMethod ?? "") === (cuttingMethod === "none" ? "" : cuttingMethod),
    );
    if (cartLine) {
      cartLine.quantity += quantity;
      cartLine.quotedPrice = option.price;
      if (cartLine.quantity > option.availableQuantity) {
        return flowError("ORDER_ITEM", {
          ...itemData(categoryPage, selectedValues),
          products: flowProducts(catalog, category, productPage),
          product_page: productPage,
          cutting_options: flowCuttingMethods(option),
          show_product: true,
          show_cutting: option.cuttingMethods.length > 0,
        }, "There is not enough stock to add one more unit of this item.");
      }
    } else if (updatedCart.length < MAX_CART_LINES) {
      updatedCart.push({
        optionKey: option.optionKey,
        quantity,
        quotedPrice: option.price,
        ...(cuttingMethod && cuttingMethod !== "none" ? { cuttingMethod } : {}),
      });
    } else {
      return flowError("ORDER_ITEM", itemData(categoryPage, selectedValues), "Your cart has reached its item limit.");
    }
    await saveSession(db, String(session._id), { state: "flow_items", cart: updatedCart });
    return {
      screen: "ORDER_ITEM",
      data: initialOrderFlowData(flowToken, catalog, 0, updatedCart),
    };
  }
  if (screen === "ORDER_AREA_RESULTS" && event === "select_area_group") {
    const areas = await getAreas(subHub);
    const groupId = String(data.area_group ?? "").trim();
    const areaGroup = getWhatsAppFlowAreaGroup(areas, groupId);
    if (!areaGroup) {
      return flowError(
        "ORDER_AREA_RESULTS",
        flowAreaResultsData(flowToken, areas),
        "Choose one of the available railway lines.",
      );
    }
    if (areaGroup.areas.length === 0) {
      return flowError(
        "ORDER_AREA_RESULTS",
        flowAreaResultsData(flowToken, areas, areaGroup.id),
        `No active cities are configured for ${areaGroup.title}. Choose another line.`,
      );
    }
    return {
      screen: "ORDER_AREA_RESULTS",
      data: flowAreaResultsData(flowToken, areas, areaGroup.id),
    };
  }
  if (screen === "ORDER_AREA_RESULTS" && event === "select_area") {
    const areas = await getAreas(subHub);
    const groupId = String(data.area_group ?? "").trim();
    const areaGroup = getWhatsAppFlowAreaGroup(areas, groupId);
    if (!areaGroup) {
      return flowError(
        "ORDER_AREA_RESULTS",
        flowAreaResultsData(flowToken, areas),
        "Choose one of the available railway lines.",
      );
    }
    const selectedArea = areaGroup.areas.find((area: any) =>
      String(area.name ?? "").trim().toLocaleLowerCase("en-IN") ===
      String(data.area ?? "").trim().toLocaleLowerCase("en-IN"),
    );
    if (!selectedArea) {
      return flowError(
        "ORDER_AREA_RESULTS",
        flowAreaResultsData(flowToken, areas, areaGroup.id),
        "Choose a city from the selected railway line.",
      );
    }
    const selectedAreaName = String(selectedArea.name).trim();
    await saveSession(db, String(session._id), {
      state: "flow_address",
      selectedArea: selectedAreaName,
    });
    return {
      screen: "ORDER_DELIVERY",
      data: flowDeliveryData(flowToken, selectedAreaName),
    };
  }
  if (screen === "ORDER_DELIVERY" && event === "delivery_submit") {
    const areas = await getAreas(subHub);
    const selectedArea = String(session.selectedArea ?? "");
    const delivery = validateFlowDeliveryData({ ...data, area: selectedArea }, areas);
    const responseData = flowDeliveryData(flowToken, selectedArea, flowDeliveryInput(data));
    if ("error" in delivery) {
      return flowError("ORDER_DELIVERY", {
        ...responseData,
      }, String(delivery.error ?? "Review the delivery information."));
    }
    const cart = Array.isArray(session.cart) ? session.cart : [];
    if (cart.length === 0) {
      return flowError("ORDER_DELIVERY", responseData, "Your cart is empty. Reply MENU and start a new order.");
    }
    const currentCart: CartLine[] = [];
    let subtotal = 0;
    for (const line of cart) {
      const option = catalog.find((item) => item.optionKey === line.optionKey);
      if (!option || line.quantity > option.availableQuantity ||
        (line.cuttingMethod && !option.cuttingMethods.includes(line.cuttingMethod))) {
        return flowError("ORDER_DELIVERY", responseData, "An item changed. Reply MENU and start a new order.");
      }
      currentCart.push({ ...line, quotedPrice: option.price });
      subtotal += option.price * line.quantity;
    }
    const areaCharge = Math.max(0, Number(delivery.area.charge) || 0);
    const itemSummary = truncateText(flowCartSummary(currentCart, catalog), 620);
    const addressSummary = truncateText(
      [delivery.building, delivery.street, delivery.selectedArea, delivery.pincode].filter(Boolean).join(", "),
      260,
    );
    const deliveryDate = `Delivery: ${isAfterFivePMIST() ? getTomorrowISODateIST() : getTodayISODateIST()}`;
    const orderSummary = [
      itemSummary,
      `${deliveryDate} · ${delivery.selectedArea}${areaCharge ? ` · ${formatRupees(areaCharge)}` : " · Free"}`,
      `Recipient: ${truncateText(delivery.recipientName, 60)} · ${delivery.recipientPhone}`,
      `Address: ${addressSummary}`,
      `Total: ${formatRupees(subtotal + areaCharge)}`,
    ].join("\n\n");
    await saveSession(db, String(session._id), {
      state: "flow_review",
      cart: currentCart,
      selectedArea: delivery.selectedArea,
      customerName: delivery.recipientName,
      recipientName: delivery.recipientName,
      recipientPhone: delivery.recipientPhone,
      building: delivery.building,
      street: delivery.street,
      pincode: delivery.pincode,
      addressLabel: "Home",
    });
    return {
      screen: "ORDER_REVIEW",
      data: { flow_token: flowToken, order_summary: orderSummary },
    };
  }
  throw new Error(`Unsupported WhatsApp Flow action for ${screen}.`);
}

async function startOrderFlow(db: any, sender: string, subHub: any) {
  if (!(await isWhatsAppOrderBotEnabled())) return;
  const flowId = String(process.env.META_WHATSAPP_ORDER_FLOW_ID ?? "").trim();
  const privateKey = String(process.env.META_WHATSAPP_FLOW_PRIVATE_KEY ?? "").trim();
  if (!flowId || !privateKey) {
    logger.error(
      { flowIdConfigured: Boolean(flowId), privateKeyConfigured: Boolean(privateKey) },
      "[WhatsApp] Order Flow is not configured; the legacy chat picker is disabled",
    );
    await notifyOrderFormUnavailable(db, sender);
    return;
  }
  const flowToken = randomUUID();
  await saveSession(db, sender, {
    state: "flow_open",
    subHubId: String(subHub._id),
    flowToken,
    flowUsedAt: null,
    cart: [],
    selectedArea: "",
    orderType: "normal",
    preorderDate: "",
  });
  await sendWhatsAppOrderFlowOrUnavailable({
    sendFlow: async () => {
      if (!(await isWhatsAppOrderBotEnabled())) {
        return { ok: false, error: "Order bot was switched off before sending." };
      }
      return sendMetaWhatsAppInteractive(
        sender,
        buildWhatsAppOrderFlowInteractive(
          "Fill in your regular order form. You can add several items before checkout.",
          flowId,
          flowToken,
        ),
      );
    },
    onFailure: (error) => {
      logger.error({ error }, "[WhatsApp] Order Flow could not be sent");
    },
    onUnavailable: () => notifyOrderFormUnavailable(db, sender),
  });
}

async function notifyOrderFormUnavailable(db: any, sender: string) {
  await saveSession(db, sender, {
    state: "main_menu",
    orderType: "normal",
    cart: [],
    flowToken: undefined,
    flowUsedAt: new Date(),
  });
  const supportPhone = resolveFreshStockSupportPhone(process.env.FRESHSTOCK_SUPPORT_PHONE_NUMBER);
  await sendText(sender, buildWhatsAppOrderFlowUnavailableMessage(
    supportPhone,
    WHATSAPP_ORDER_WEBSITE_URL,
  ));
}

async function startNormalOrderForSender(db: any, sender: string, session: BotSession) {
  const normalSession = createNormalWhatsAppOrderSession(session);
  await saveSession(db, sender, {
    state: "main_menu",
    orderType: "normal",
    preorderDate: "",
    cart: [],
    categoryOptions: [],
    selectedCategory: undefined,
    categoryPage: 0,
  });
  const selectedHub = await getSelectedSubHub(normalSession);
  if (selectedHub) {
    await startOrderFlow(db, sender, selectedHub);
  } else {
    await startCatalogForOrder(db, sender);
  }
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

async function buildBotOrderDraft(db: any, sender: string, session: BotSession): Promise<any> {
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
    if (!option || !validQuantity ||
      (line.cuttingMethod && !option.cuttingMethods.includes(line.cuttingMethod))) {
      throw new Error("One of the selected items, quantity, or cutting method is no longer available. Reply MENU to review your choices.");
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
      ...(line.cuttingMethod ? { cuttingMethods: [line.cuttingMethod] } : {}),
      ...(option.isCombo ? { comboIncludes: option.comboIncludes ?? [] } : {}),
    });
  }

  const subtotal = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const areaCharge = Math.max(0, Number(area.charge) || 0);
  const total = subtotal + areaCharge;
  if (!Number.isSafeInteger(Math.round(total * 100)) || total <= 0) throw new Error("The order total is invalid.");
  const botMode = String(process.env.WHATSAPP_BOT_MODE ?? "test").trim().toLowerCase();
  const razorpayKeyId = String(process.env.RAZORPAY_KEY_ID ?? "");
  if (!process.env.RAZORPAY_KEY_SECRET || !razorpayKeyId) {
    throw new Error("Razorpay payment credentials are not configured.");
  }
  if (!["test", "live"].includes(botMode)) {
    throw new Error("WHATSAPP_BOT_MODE must be test or live.");
  }
  if (!razorpayKeyMatchesBotMode(razorpayKeyId, botMode)) {
    throw new Error(botMode === "live"
      ? "Live WhatsApp payments require a Razorpay live key."
      : "Test mode cannot create a live Razorpay payment.");
  }

  const deliveryAddress = deliveryAddressFromSession(session, String(area.name), sender);
  const today = getTodayISODateIST();
  const merchantOrderId = createWhatsAppMerchantOrderId(today.replace(/-/g, ""), randomUUID().replace(/-/g, "").slice(-8));
  const orderId = `#${merchantOrderId}`;
  const now = new Date();
  const nextDay = orderType === "normal" && isAfterFivePMIST(now);
  const phone = customerPhoneNumber(sender);
  const order = {
    _id: new mongoose.Types.ObjectId(),
    orderId,
    razorpayReferenceId: merchantOrderId,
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
    paymentMode: "razorpay",
    scheduleType: "instant",
    isExpress: false,
    deliveryDate: orderType === "preorder"
      ? session.preorderDate
      : nextDay ? getTomorrowISODateIST(now) : today,
    ...(nextDay ? { nextDayOrder: true } : {}),
    paymentExpiresAt: new Date(now.getTime() + WHATSAPP_RAZORPAY_LINK_TIMEOUT_MINUTES * 60_000),
    ftwPaymentLifecycleVersion: 2,
    inventoryDeducted: orderType !== "preorder",
    createdAt: now,
    updatedAt: now,
  };

  return order;
}

async function createBotPaymentIntent(db: any, sender: string, session: BotSession): Promise<any> {
  const orderDraft = await buildBotOrderDraft(db, sender, session);
  const intents = collection(db, "whatsapp_pending_payments");
  await ensureWhatsAppPendingPaymentIndexes(db);

  let payment;
  try {
    payment = await createPaymentLink(orderDraft, logger);
  } catch (error) {
    logger.error(
      { orderId: orderDraft.orderId, error: String((error as Error)?.message ?? "Razorpay error") },
      "WhatsApp order Razorpay payment link creation failed",
    );
    throw new Error("Razorpay could not create the payment link. Please try again or contact Fresh Stock support.");
  }

  const now = new Date();
  const paymentIntent = {
    _id: payment.id,
    sender,
    orderDraft,
    customerDateOfBirth: String(session.dateOfBirth ?? "").trim(),
    razorpayPaymentLinkUrl: payment.short_url,
    status: "pending",
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60_000),
  };
  try {
    await intents.insertOne(paymentIntent);
  } catch (error) {
    logger.error(
      { orderId: orderDraft.orderId, linkId: payment.id, error: String((error as Error)?.message ?? "Database error") },
      "WhatsApp payment link could not be saved for webhook reconciliation",
    );
    throw new Error("The payment link could not be prepared safely. Please contact Fresh Stock support before paying.");
  }

  await saveSession(db, sender, {
    state: "awaiting_payment",
    lastOrderId: "",
    lastPaymentLinkId: payment.id,
  });
  return { ...orderDraft, razorpayPaymentLinkUrl: payment.short_url };
}

async function createPaidWhatsAppOrder(
  db: any,
  intent: any,
  payment: {
    linkId: string;
    referenceId: string;
    amount: number;
    amountPaid: number;
    currency: string;
    status: string;
    paymentId: string;
  },
) {
  const intents = collection(db, "whatsapp_pending_payments");
  const orders = collection(db, "orders");
  const validation = validateWhatsAppPaymentLinkPaidEvent(intent.orderDraft, payment);
  if (!validation.ok) {
    await intents.updateOne(
      { _id: intent._id, status: { $ne: "completed" } },
      {
        $set: {
          status: "payment_mismatch",
          paymentValidationIssue: validation.reason,
          paymentReportedAt: new Date(),
          updatedAt: new Date(),
        },
        $unset: { processingLeaseUntil: "" },
      },
    );
    logger.error(
      { linkId: intent._id, issue: validation.reason },
      "Paid WhatsApp payment link did not match the saved order draft",
    );
    return { state: "mismatch" as const };
  }

  const claimed = await claimWhatsAppPaymentIntent(intents, intent._id);
  if (!claimed) {
    const current = await intents.findOne({ _id: intent._id });
    if (current?.status === "completed") {
      const existing = current.orderMongoId ? await orders.findOne({ _id: current.orderMongoId }) : null;
      return { state: "completed" as const, order: existing, inventoryNeedsReview: Boolean(current.inventoryNeedsReview) };
    }
    if (current?.status === "processing") return { state: "processing" as const };
    return { state: String(current?.status ?? "missing") as "missing" };
  }

  try {
    const draft = intent.orderDraft;
    const orderId = draft._id;
    const existing = await orders.findOne({ _id: orderId });
    if (existing) {
      await syncCompletedOrderPayment(orders, orderId);
      await intents.updateOne(
        { _id: intent._id },
        {
          $set: {
            status: "completed",
            orderMongoId: orderId,
            orderId: String(existing.orderId ?? draft.orderId),
            inventoryNeedsReview: Boolean(existing.inventoryNeedsReview),
            updatedAt: new Date(),
          },
          $unset: { processingLeaseUntil: "" },
        },
      );
      await collection(db, "whatsapp_bot_sessions").updateOne(
        { _id: String(intent.sender), lastPaymentLinkId: String(intent._id) },
        {
          $set: { state: "main_menu", lastOrderId: String(orderId), updatedAt: new Date() },
          $unset: { lastPaymentLinkId: "" },
        },
      );
      return { state: "completed" as const, order: existing, inventoryNeedsReview: Boolean(existing.inventoryNeedsReview) };
    }

    const now = new Date();
    const paymentAmount = validation.expectedAmount / 100;
    const order = {
      ...draft,
      _id: orderId,
      paymentStatus: "completed",
      paymentMode: "razorpay",
      paidAmount: paymentAmount,
      dueAmount: 0,
      paymentCompletedAt: now,
      razorpayPaymentId: payment.paymentId,
      razorpayPaymentLinkId: payment.linkId,
      razorpayPaymentLinkUrl: String(intent.razorpayPaymentLinkUrl ?? ""),
      razorpayPaymentLinkStatus: "paid",
      payments: [{
        mode: "razorpay",
        amount: paymentAmount,
        reference: payment.paymentId,
        paidAt: now,
      }],
      inventoryDeducted: draft.orderType !== "preorder",
      createdAt: now,
      updatedAt: now,
    };
    await orders.insertOne(order);

    let inventoryNeedsReview = false;
    if (order.orderType !== "preorder") {
      try {
        const deducted = await applyOrderInventoryOnCreate({
          _id: order._id,
          subHubId: order.subHubId,
          subHubName: order.subHubName,
          status: order.status,
          orderType: order.orderType,
          items: order.items,
        });
        if (!deducted) {
          inventoryNeedsReview = true;
          await orders.updateOne(
            { _id: order._id },
            {
              $set: {
                inventoryDeducted: false,
                inventoryNeedsReview: true,
                inventoryReservationIssue: "Stock could not be deducted after payment.",
                updatedAt: new Date(),
              },
            },
          );
        }
      } catch (error) {
        inventoryNeedsReview = true;
        await orders.updateOne(
          { _id: order._id },
          {
            $set: {
              inventoryDeducted: false,
              inventoryNeedsReview: true,
              inventoryReservationIssue: error instanceof InsufficientStockError
                ? `Paid before stock was available: ${error.productName}`
                : "Stock could not be deducted after payment.",
              updatedAt: new Date(),
            },
          },
        );
        if (error instanceof InsufficientStockError) {
          logger.warn(
            { orderId: order.orderId, productName: error.productName },
            "Paid WhatsApp order needs inventory review",
          );
        } else {
          logger.error(
            { orderId: order.orderId, error: String((error as Error)?.message ?? "Inventory error") },
            "Paid WhatsApp order stock deduction failed",
          );
        }
      }
    }

    const addressDetail = order.deliveryAddressDetail;
    const customerId = await createOrFindCustomer(
      {
        _id: String(intent.sender),
        state: "awaiting_payment",
        customerName: order.customerName,
        customerEmail: order.email,
        dateOfBirth: String(intent.customerDateOfBirth ?? ""),
      },
      String(intent.sender),
      addressDetail,
    );
    if (customerId) {
      await orders.updateOne({ _id: order._id }, { $set: { customerId, updatedAt: new Date() } });
      order.customerId = customerId;
    }
    await syncCompletedOrderPayment(orders, order._id);
    await intents.updateOne(
      { _id: intent._id },
      {
        $set: {
          status: "completed",
          orderMongoId: order._id,
          orderId: order.orderId,
          inventoryNeedsReview,
          paidAt: now,
          updatedAt: now,
        },
        $unset: { processingLeaseUntil: "" },
      },
    );
    await collection(db, "whatsapp_bot_sessions").updateOne(
      { _id: String(intent.sender), lastPaymentLinkId: String(intent._id) },
      {
        $set: { state: "main_menu", lastOrderId: String(order._id), updatedAt: new Date() },
        $unset: { lastPaymentLinkId: "" },
      },
    );
    return { state: "completed" as const, order, inventoryNeedsReview };
  } catch (error) {
    await intents.updateOne(
      { _id: intent._id, status: "processing" },
      {
        $set: { status: "retry", updatedAt: new Date() },
        $unset: { processingLeaseUntil: "" },
      },
    );
    throw error;
  }
}

export async function handleWhatsAppRazorpayPaymentLinkPaid(payload: any) {
  const payment = parseRazorpayPaymentLinkPaidEvent(payload);
  if (!payment) return { state: "ignored" as const };
  const db = await orderDatabase();
  const intent = await collection(db, "whatsapp_pending_payments").findOne({ _id: payment.linkId });
  if (!intent) {
    logger.info({ linkId: payment.linkId }, "Razorpay payment link event did not match a WhatsApp checkout");
    return { state: "ignored" as const };
  }
  const result = await createPaidWhatsAppOrder(db, intent, payment);
  if (result.state === "completed" && result.order) {
    await sendWhatsAppPaymentConfirmationOnce(db, intent, result.order, result.inventoryNeedsReview);
  }
  return result;
}

async function sendWhatsAppPaymentConfirmationOnce(
  db: any,
  intent: any,
  order: any,
  inventoryNeedsReview: boolean,
) {
  const intents = collection(db, "whatsapp_pending_payments");
  const now = new Date();
  const claimed = await claimWhatsAppPaymentConfirmation(intents, intent._id, now);
  if (!claimed) return;

  const confirmation = inventoryNeedsReview
    ? `Payment received. Order ${order.orderId} is recorded, but stock needs a final check. Fresh Stock support will follow up.`
    : `Payment confirmed. Your order ${order.orderId} is now placed.`;
  try {
    await sendText(String(intent.sender), confirmation);
    await intents.updateOne(
      { _id: intent._id, confirmationStatus: "sending" },
      {
        $set: { confirmationStatus: "sent", confirmationSentAt: new Date(), updatedAt: new Date() },
        $unset: { confirmationLeaseUntil: "" },
      },
    );
  } catch (error) {
    await intents.updateOne(
      { _id: intent._id, confirmationStatus: "sending" },
      {
        $set: { confirmationStatus: "retry", updatedAt: new Date() },
        $unset: { confirmationLeaseUntil: "" },
      },
    );
    logger.warn(
      { orderId: String(order.orderId), error: String((error as Error)?.message ?? "WhatsApp notification failed") },
      "Could not send WhatsApp post-payment confirmation",
    );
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

async function startCatalogForOrder(db: any, sender: string) {
  const hubs = await getSubHubs();
  if (hubs.length === 0) {
    await sendText(sender, "Ordering is not available right now. Please contact Fresh Stock support.");
    return;
  }
  if (hubs.length === 1) {
    await startOrderFlow(db, sender, hubs[0]);
    return;
  }
  await showHubOptions(db, sender, hubs);
}

async function showOrderConfirmation(db: any, sender: string, session: BotSession): Promise<boolean> {
  const subHub = await getSelectedSubHub(session);
  if (!subHub || !session.selectedArea || !session.cart?.length) {
    await sendText(sender, "Your delivery details changed. I’ll reopen the order form so you can review them.");
    return true;
  }
  const connection = await getSubHubDbConnection(String(subHub.dbName));
  if (!connection.db) throw new Error("The selected hub is unavailable.");
  const area = await connection.db.collection("city_areas").findOne({
    nameKey: session.selectedArea.trim().toLocaleLowerCase("en-IN"),
    isActive: { $ne: false },
  });
  if (!area) {
    await sendText(sender, "That delivery location is no longer available. I’ll reopen the order form so you can choose another.");
    return true;
  }

  const orderType = "normal";
  const catalog = await getCatalogOptions(subHub, orderType);
  const cart: CartLine[] = [];
  const itemLines: string[] = [];
  let staleItemFound = false;
  for (const line of session.cart) {
    const option = catalog.find((item) => item.optionKey === line.optionKey);
    if (!option ||
      Number(line.quotedPrice) !== Number(option.price) ||
      (line.cuttingMethod && !option.cuttingMethods.includes(line.cuttingMethod))) {
      staleItemFound = true;
      continue;
    }
    cart.push({ ...line, quotedPrice: option.price });
    const quantity = option.allowDecimalQuantity
      ? Number(line.quantity).toLocaleString("en-IN", { maximumFractionDigits: 3 })
      : String(line.quantity);
    itemLines.push(
      `${option.name} × ${quantity}${line.cuttingMethod ? ` · ${line.cuttingMethod}` : ""}: ${formatRupees(option.price * line.quantity)}`,
    );
  }
  if (staleItemFound) {
    await saveSession(db, sender, { cart });
    if (cart.length === 0) {
      await sendText(sender, "The selected items changed and are no longer available. I’ll reopen the order form so you can choose again.");
      return true;
    }
    await sendText(sender, "An item, price, or cutting method changed, so that cart line was removed. Review the remaining items.");
  }

  const areaCharge = Math.max(0, Number(area.charge) || 0);
  const subtotal = cart.reduce((sum, line) => sum + Number(line.quotedPrice) * line.quantity, 0);
  const total = subtotal + areaCharge;
  const address = deliveryAddressFromSession(session, String(area.name), sender).detail;
  const deliveryDate = isAfterFivePMIST()
    ? `Delivery date: ${getTomorrowISODateIST()} (next day after 5:00 PM IST)`
    : `Delivery date: ${getTodayISODateIST()}`;
  await saveSession(db, sender, { state: WHATSAPP_ORDER_CONFIRMATION_STATE, cart });
  await sendButtons(
    sender,
    `Order summary\n${itemLines.join("\n")}\nDelivery area: ${String(area.name)} (${formatRupees(areaCharge)})\nRecipient: ${address.name} · ${address.phone}\nAddress: ${[address.building, address.street, address.area, address.pincode].filter(Boolean).join(", ")}\n${deliveryDate}\nTotal: ${formatRupees(total)}\n\nConfirm to get a Razorpay payment link. Your Admin order will be created after payment succeeds.`,
    [
      { id: "order:pay", title: "Confirm order" },
      { id: "order:cancel", title: "Cancel" },
    ],
  );
  return false;
}

async function renderMainMenu(db: any, sender: string) {
  let hubs: any[] = [];
  let hubsUnavailable = false;
  try {
    hubs = await getSubHubs();
  } catch (error) {
    hubsUnavailable = true;
    logger.error(
      { error: String((error as Error)?.message ?? error) },
      "[WhatsApp] Could not load active hubs for the welcome menu",
    );
  }
  const hubCatalogs = await Promise.all(hubs.map(async (hub) => {
    try {
      return {
        name: String(hub.name ?? "Delivery hub"),
        options: await getCatalogOptions(hub, "normal"),
      };
    } catch (error) {
      logger.error(
        { hubId: String(hub._id ?? ""), error: String((error as Error)?.message ?? error) },
        "[WhatsApp] Could not load inventory for the welcome menu",
      );
      return { name: String(hub.name ?? "Delivery hub"), options: [], error: true };
    }
  }));
  const inventoryText = hubsUnavailable
    ? `${WHATSAPP_WELCOME_HEADING}\n\nCurrent inventory is temporarily unavailable.`
    : hubs.length === 0
    ? `${WHATSAPP_WELCOME_HEADING}\n\nNo active delivery hubs are currently available.`
    : buildWhatsAppWelcomeInventoryText(hubCatalogs);

  await saveSession(db, sender, {
    state: "main_menu",
    subHubId: undefined,
    productOptions: [],
    categoryOptions: [],
    selectedCategory: undefined,
    categoryPage: 0,
    cuttingMethodOptions: [],
    cuttingMethodPage: 0,
    hubOptions: [],
    areaOptions: [],
    cart: [],
    selectedOptionKey: undefined,
    selectedCuttingMethod: undefined,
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
  const inventoryChunks = inventoryText.length > WHATSAPP_INTERACTIVE_BODY_MAX_LENGTH
    ? splitWhatsAppWelcomeText(inventoryText)
    : [];
  await sendWelcomeMenu(
    sender,
    inventoryChunks.length ? WHATSAPP_WELCOME_HEADING : inventoryText,
    inventoryChunks,
  );
}

async function connectWithStaff(db: any, sender: string) {
  await saveSession(db, sender, {
    state: "main_menu",
    cart: [],
    flowUsedAt: new Date(),
  });
  const supportPhone = resolveFreshStockSupportPhone(process.env.FRESHSTOCK_SUPPORT_PHONE_NUMBER);
  await sendText(sender, `Fresh Stock support: +${supportPhone}\nYou can call or WhatsApp this number.`);
}

async function handleMenuCommand(db: any, sender: string, text: string, location?: any) {
  const command = normalizeIncomingCommand(text);
  if (isWhatsAppStaffHandoffCommand(command)) {
    await connectWithStaff(db, sender);
    return;
  }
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

  if (isLegacyChatOrderState(session.state)) {
    await startNormalOrderForSender(db, sender, session);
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
      if (isWhatsAppWebsiteOrderCommand(command)) {
        await sendText(sender, `Order from our website: ${WHATSAPP_ORDER_WEBSITE_URL}`);
      } else if (isWhatsAppOrderStartCommand(command)) {
        await startNormalOrderForSender(db, sender, session);
      } else {
        await renderMainMenu(db, sender);
      }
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
    await startOrderFlow(db, sender, hub);
      break;
    }
    case "categories": {
      const subHub = await getSelectedSubHub(session);
      if (!subHub) {
        await renderMainMenu(db, sender);
        break;
      }
      if (command === "category:next" || command === "category:prev") {
        const page = Math.max(0, Number(session.categoryPage) + (command === "category:next" ? 1 : -1));
        await showProducts(db, sender, subHub, session.orderType ?? "normal", session.preorderDate, page);
        break;
      }
      const match = /^(?:category:)?(\d+)$/.exec(command);
      const index = match ? Number(match[1]) - (command.startsWith("category:") ? 0 : 1) : -1;
      const page = Math.max(0, Number(session.categoryPage) || 0);
      const category = session.categoryOptions?.[page * CATALOG_PAGE_SIZE + index];
      if (!category || index < 0 || index >= CATALOG_PAGE_SIZE) {
        await sendText(sender, "Choose a product category from the list.");
        break;
      }
      const catalog = await getCatalogOptions(subHub, session.orderType ?? "normal", session.preorderDate);
      await showCategoryProducts(
        db,
        sender,
        subHub,
        session.orderType ?? "normal",
        session.preorderDate,
        catalog,
        category,
        page,
        0,
      );
      break;
    }
    case "products": {
      const subHub = await getSelectedSubHub(session);
      if (!subHub) {
        await renderMainMenu(db, sender);
        break;
      }
      if (!session.selectedCategory) {
        await showProducts(db, sender, subHub, session.orderType ?? "normal", session.preorderDate);
        break;
      }
      if (command === "category:back") {
        await showProducts(db, sender, subHub, session.orderType ?? "normal", session.preorderDate, session.categoryPage ?? 0);
        break;
      }
      if (command === "catalog:next" || command === "catalog:prev") {
        const page = Math.max(0, Number(session.catalogPage) + (command === "catalog:next" ? 1 : -1));
        const catalog = await getCatalogOptions(subHub, session.orderType ?? "normal", session.preorderDate);
        if (!session.selectedCategory) {
          await showProducts(db, sender, subHub, session.orderType ?? "normal", session.preorderDate, session.categoryPage ?? 0);
        } else {
          await showCategoryProducts(
            db,
            sender,
            subHub,
            session.orderType ?? "normal",
            session.preorderDate,
            catalog,
            session.selectedCategory,
            session.categoryPage ?? 0,
            page,
          );
        }
        break;
      }
      const match = /^(?:pick:)?(\d+)$/.exec(command);
      const index = match ? Number(match[1]) - (command.startsWith("pick:") ? 0 : 1) : -1;
      const option = session.productOptions?.[index];
      if (!option || index < 0 || index >= PRODUCT_PAGE_SIZE) {
        await sendText(sender, "Choose a product from the category list.");
        break;
      }
      const cuttingMethods = Array.isArray(option.cuttingMethods) ? option.cuttingMethods : [];
      if (cuttingMethods.length > 0) {
        await showCuttingMethods(db, sender, option);
      } else {
        await askQuantity(db, sender, option);
      }
      break;
    }
    case "cutting_method": {
      const option = session.productOptions?.[0];
      if (!option || !session.selectedOptionKey) {
        await renderMainMenu(db, sender);
        break;
      }
      if (command === "cut:next" || command === "cut:prev") {
        const page = Math.max(0, Number(session.cuttingMethodPage) + (command === "cut:next" ? 1 : -1));
        await showCuttingMethods(db, sender, option, page);
        break;
      }
      if (command === "cut:none") {
        await askQuantity(db, sender, option);
        break;
      }
      const cutMatch = /^cut:(\d+)$/.exec(command);
      const cutIndex = cutMatch ? Number(cutMatch[1]) : -1;
      const method = session.cuttingMethodOptions?.[
        Math.max(0, Number(session.cuttingMethodPage) || 0) * CUTTING_METHOD_PAGE_SIZE + cutIndex
      ];
      if (!method || cutIndex < 0 || cutIndex >= CUTTING_METHOD_PAGE_SIZE) {
        await sendText(sender, "Choose one cutting method from the list, or choose No cutting.");
        break;
      }
      await askQuantity(db, sender, option, method);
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
      if (!option || (session.selectedCuttingMethod &&
        !option.cuttingMethods.includes(session.selectedCuttingMethod))) {
        await sendText(sender, "That cutting method is no longer available. Choose the product again.");
        await showProducts(db, sender, subHub, session.orderType ?? "normal", session.preorderDate);
        break;
      }
      if (!validQuantity) {
        await sendText(sender, option?.allowDecimalQuantity
          ? "Enter a quantity from 0.1 to 100 kg, using up to three decimal places."
          : `Enter a whole number from 1 to ${Math.min(MAX_ORDER_QUANTITY, option?.availableQuantity ?? 0)}.`);
        break;
      }
      const cart = Array.isArray(session.cart) ? [...session.cart] : [];
      const existing = cart.find((line) =>
        line.optionKey === option.optionKey &&
        String(line.cuttingMethod ?? "") === String(session.selectedCuttingMethod ?? ""),
      );
      if (existing) {
        existing.quantity += quantity;
        if (existing.quantity > option.availableQuantity) {
          await sendText(sender, "That quantity is more than the current stock. Send a smaller quantity.");
          existing.quantity -= quantity;
          break;
        }
        existing.quotedPrice = option.price;
      } else if (cart.length < MAX_CART_LINES) {
        cart.push({
          optionKey: option.optionKey,
          quantity,
          quotedPrice: option.price,
          ...(session.selectedCuttingMethod ? { cuttingMethod: session.selectedCuttingMethod } : {}),
        });
      } else {
        await sendButtons(sender, "Your cart has reached its item limit. Continue to delivery details or cancel.", [
          { id: "cart:checkout", title: "Continue" },
          { id: "cart:cancel", title: "Cancel" },
        ]);
        break;
      }
      await saveSession(db, sender, {
        state: "add_more",
        cart,
        selectedOptionKey: undefined,
        selectedCuttingMethod: undefined,
      });
      await sendButtons(sender, "Added to your cart. What next?", [
        { id: "cart:add", title: "Add another" },
        { id: "cart:checkout", title: "Continue" },
        { id: "cart:cancel", title: "Cancel" },
      ]);
      break;
    }
    case "add_more": {
      if (["cart:add", "1", "add another", "add another product", "another product"].includes(command)) {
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
    case WHATSAPP_ORDER_CONFIRMATION_STATE: {
      if (!["order:pay", "1", "confirm", "yes"].includes(command)) {
        if (["order:cancel", "2", "cancel"].includes(command)) {
          await renderMainMenu(db, sender);
          await sendText(sender, "Your order draft was cancelled.");
        } else {
      await sendButtons(sender, "Confirm the order to continue to Razorpay, or cancel it.", [
            { id: "order:pay", title: "Confirm order" },
            { id: "order:cancel", title: "Cancel" },
          ]);
        }
        break;
      }
      const claimed = await claimWhatsAppOrderConfirmation(
        collection(db, "whatsapp_bot_sessions"),
        sender,
      );
      if (!claimed) {
        await sendText(sender, "Your order is already being prepared. Please wait a moment.");
        break;
      }
      try {
        await sendText(sender, "Preparing your secure Razorpay payment link…");
        const order = await createBotPaymentIntent(db, sender, session);
        await sendText(
          sender,
          `Payment link ready. Total: ${formatRupees(order.total)}.\nPay securely with Razorpay: ${order.razorpayPaymentLinkUrl}\nYour Admin order will be created after payment succeeds. Reply PAID if the confirmation does not arrive automatically.`,
        );
      } catch (error) {
        await saveSession(db, sender, { state: "main_menu", lastOrderId: undefined });
        await sendText(sender, String((error as Error)?.message ?? "The order could not be placed."));
      }
      break;
    }
    case "awaiting_payment": {
      if (["paid", "check", "check payment", "payment status"].includes(command)) {
        const lastPaymentLinkId = String(session.lastPaymentLinkId ?? "");
        if (lastPaymentLinkId) {
          const intents = collection(db, "whatsapp_pending_payments");
          const intent = await intents.findOne({ _id: lastPaymentLinkId, sender });
          if (!intent) {
            await sendText(sender, "There is no pending payment for this chat. Reply MENU to place another order.");
            break;
          }
          if (intent.status === "completed") {
            const paidOrder = intent.orderMongoId
              ? await collection(db, "orders").findOne({ _id: intent.orderMongoId })
              : null;
            await sendText(sender, paidOrder
              ? `Payment confirmed. Your order ${paidOrder.orderId} is now placed.`
              : "Payment is confirmed and your order is being finalized.");
            break;
          }
          if (intent.status === "payment_mismatch") {
            await sendText(sender, "Razorpay confirmed payment, but the amount needs a manual check. Please contact Fresh Stock support.");
            break;
          }
          const paymentLink = await fetchPaymentLink(lastPaymentLinkId);
          const payment = normalizeRazorpayPaymentLink(paymentLink);
          if (payment?.status === "paid") {
            const result = await createPaidWhatsAppOrder(db, intent, payment);
            if (result.state === "completed" && result.order) {
              await sendText(sender, result.inventoryNeedsReview
                ? `Payment received. Order ${result.order.orderId} is recorded, but stock needs a final check. Fresh Stock support will follow up.`
                : `Payment confirmed. Your order ${result.order.orderId} is now placed.`);
            } else if (result.state === "processing") {
              await sendText(sender, "Payment is confirmed. Your order is being finalized; please wait a moment.");
            } else {
              await sendText(sender, "Payment is confirmed, but the order details need a manual check. Please contact Fresh Stock support.");
            }
            break;
          }
          if (payment?.status === "expired" || payment?.status === "cancelled") {
            await intents.updateOne(
              { _id: lastPaymentLinkId, status: "pending" },
              { $set: { status: "expired", updatedAt: new Date() } },
            );
            await sendText(sender, "This payment link has expired or was cancelled. Reply MENU to start a new order.");
            break;
          }
          await sendText(sender, "Razorpay still shows your payment as pending. Please wait a moment and reply PAID to check again.");
          break;
        }

        // Keep checking payment links created before the payment-after-order flow was deployed.
        const lastOrderId = String(session.lastOrderId ?? "");
        const pending = await collection(db, "orders").findOne({
          ...(mongoose.isValidObjectId(lastOrderId) ? { _id: new mongoose.Types.ObjectId(lastOrderId) } : { _id: null }),
          source: "whatsapp",
          isDeleted: { $ne: true },
        });
        if (!pending?.razorpayPaymentLinkId) {
          await sendText(sender, "There is no pending payment for this chat. Reply MENU to place another order.");
          break;
        }
        if (["paid", "completed"].includes(String(pending.paymentStatus ?? "").toLowerCase())) {
          await sendText(sender, `Payment confirmed for ${pending.orderId}. Fresh Stock has received it.`);
          break;
        }
        const status = await fetchPaymentLink(String(pending.razorpayPaymentLinkId));
        const applied = await applyRazorpayPaymentLinkStatus(db, pending, status);
        const state = applied.state;
        if (state === "COMPLETED") {
          await sendText(sender, `Payment confirmed for ${pending.orderId}. Fresh Stock has received it.`);
        } else if (state === "FAILED") {
          await sendText(sender, `The payment link for ${pending.orderId} has expired or was cancelled. Reply MENU to place a new order.`);
        } else {
          await sendText(sender, `Razorpay still shows ${pending.orderId} as pending. Please wait a moment and reply PAID to check again.`);
        }
      } else {
        await sendText(sender, "Reply PAID to check your Razorpay payment, or MENU to return to the menu.");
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

async function applyRazorpayPaymentLinkStatus(db: any, order: any, paymentLink: any) {
  const result = getRazorpayPaymentLinkResult(paymentLink);
  const orders = collection(db, "orders");
  const current = await orders.findOne(
    { _id: order._id },
    { projection: { paymentStatus: 1, total: 1, orderId: 1 } },
  );
  if (!current) return { ...result, state: "PENDING" as const };
  const paymentStatus = String(current.paymentStatus ?? "").toLowerCase();
  if (["paid", "completed"].includes(paymentStatus)) {
    await syncCompletedOrderPayment(orders, order._id);
    return { ...result, state: "COMPLETED" as const };
  }

  const expectedAmountPaise = Math.round((Number(current.total) || 0) * 100);
  if (result.state === "COMPLETED" && result.paidAmount !== expectedAmountPaise) {
    logger.error({
      orderId: String(current.orderId ?? ""),
      expectedAmountPaise,
      paidAmountPaise: result.paidAmount,
    }, "Razorpay payment link amount did not match the WhatsApp order");
    return { ...result, state: "PENDING" as const };
  }

  if (result.state === "COMPLETED") {
    const now = new Date();
    const update = await orders.updateOne(
      { _id: order._id, paymentStatus: { $nin: ["paid", "completed"] }, isDeleted: { $ne: true } },
      {
        $set: {
          paymentStatus: "completed",
          paymentMode: "razorpay",
          paidAmount: result.paidAmount / 100,
          dueAmount: 0,
          paymentCompletedAt: now,
          razorpayPaymentId: result.reference,
          razorpayPaymentLinkStatus: String(paymentLink.status ?? "paid"),
          updatedAt: now,
        },
        $push: {
          payments: {
            mode: "razorpay",
            amount: result.paidAmount / 100,
            reference: result.reference,
            paidAt: now,
          },
        },
      },
    );
    if (update.modifiedCount > 0) await syncCompletedOrderPayment(orders, order._id);
    return { ...result, state: "COMPLETED" as const };
  }

  if (result.state === "FAILED") {
    await orders.updateOne(
      { _id: order._id, paymentStatus: { $nin: ["paid", "completed"] }, isDeleted: { $ne: true } },
      {
        $set: {
          paymentStatus: "failed",
          paymentFailedAt: new Date(),
          paymentFailureReason: result.reason,
          razorpayPaymentLinkStatus: String(paymentLink.status ?? ""),
          updatedAt: new Date(),
        },
      },
    );
    return result;
  }

  await orders.updateOne(
    { _id: order._id, paymentStatus: { $nin: ["paid", "completed"] }, isDeleted: { $ne: true } },
    { $set: { razorpayPaymentLinkStatus: String(paymentLink.status ?? ""), updatedAt: new Date() } },
  );
  return result;
}

async function processMetaEvent(db: any, event: any) {
  if (!(await readWhatsAppBotEnabled(collection(db, "whatsapp_bot_settings")))) {
    logger.info({ eventId: String(event._id ?? "") }, "WhatsApp order bot is off; ignored inbound message");
    return;
  }
  if (event.flowSubmission) {
    await processWhatsAppFlowSubmission(db, String(event.sender), event.flowSubmission);
    return;
  }
  if (event.catalogOrder) {
    await sendText(
      String(event.sender),
      "Product-catalog orders are not supported. Reply MENU and tap I want to order to open the order form.",
    );
    return;
  }
  await handleMenuCommand(db, String(event.sender), String(event.text ?? ""), event.location);
}

async function processWhatsAppFlowSubmission(db: any, sender: string, submission: Record<string, any>) {
  const flowToken = String(
    submission.flow_token ??
    submission.extension_message_response?.params?.flow_token ??
    "",
  ).trim();
  const session = flowToken
    ? await collection(db, "whatsapp_bot_sessions").findOne({ _id: sender, flowToken }) as BotSession | null
    : null;
  if (!session || session.flowUsedAt || session.state !== "flow_review" || isExpiredSession(session)) {
    await sendText(sender, "That order form has expired or was already submitted. Reply MENU to start a new order.");
    return;
  }
  const reopenForm = await showOrderConfirmation(db, sender, session);
  await saveSession(db, sender, { flowUsedAt: new Date() });
  if (reopenForm) {
    const subHub = await getSelectedSubHub(session);
    if (subHub) await startOrderFlow(db, sender, subHub);
    else await startCatalogForOrder(db, sender);
  }
}

async function claimEvent(events: any, leaseId: string, activeSenders: string[] = []) {
  const now = new Date();
  const filter: Record<string, any> = {
    status: { $in: ["pending", "retry", "processing"] },
    attempts: { $lt: MAX_EVENT_ATTEMPTS },
    $or: [
      { status: { $in: ["pending", "retry"] }, nextAttemptAt: { $lte: now } },
      { status: "pending", nextAttemptAt: { $exists: false } },
      { status: "retry", nextAttemptAt: { $exists: false } },
      { status: "processing", leaseUntil: { $lte: now } },
      { status: "processing", leaseUntil: { $exists: false } },
    ],
  };
  if (activeSenders.length > 0) filter.sender = { $nin: activeSenders };
  return events.findOneAndUpdate(
    filter,
    {
      $set: { status: "processing", leaseId, leaseUntil: new Date(now.getTime() + EVENT_LEASE_MS) },
      $inc: { attempts: 1 },
    },
    { sort: { createdAt: 1, _id: 1 }, returnDocument: "after" },
  );
}

async function sweepEventCollection(
  db: any,
  name: string,
  processor: (db: any, event: any) => Promise<void>,
): Promise<number> {
  const events = collection(db, name);
  return runWhatsAppEventWorkerPool({
    maxEvents: MAX_EVENTS_PER_SWEEP,
    concurrency: MAX_CONCURRENT_WHATSAPP_SENDERS,
    claimNext: (activeSenders) => claimEvent(events, randomUUID(), activeSenders),
    processEvent: async (event: any) => {
      const startedAt = Date.now();
      const createdAt = new Date(event.createdAt).getTime();
      const queueWaitMs = Number.isFinite(createdAt)
        ? Math.max(0, startedAt - createdAt)
        : undefined;
      logger.info(
        { eventId: String(event._id ?? ""), queueWaitMs },
        "WhatsApp inbound event processing started",
      );
    try {
      await processor(db, event);
        await events.updateOne(
          { _id: event._id, leaseId: event.leaseId },
          {
            $set: { status: "processed", processedAt: new Date() },
            $unset: {
              text: "",
              sender: "",
              location: "",
              catalogOrder: "",
              flowSubmission: "",
              leaseId: "",
              leaseUntil: "",
              nextAttemptAt: "",
              lastError: "",
            },
          },
        );
        logger.info(
          {
            eventId: String(event._id ?? ""),
            processingMs: Date.now() - startedAt,
            queueWaitMs,
          },
          "WhatsApp inbound event processed",
        );
      } catch (error) {
        const message = String((error as Error)?.message ?? "Processing failed").slice(0, 160);
        const attempts = Math.max(1, Number(event.attempts) || 1);
        const exhausted = attempts >= MAX_EVENT_ATTEMPTS;
        await events.updateOne(
          { _id: event._id, leaseId: event.leaseId },
          {
            $set: {
              status: exhausted ? "failed" : "retry",
              lastError: message,
              ...(exhausted
                ? { failedAt: new Date() }
                : { nextAttemptAt: new Date(Date.now() + getWhatsAppEventRetryDelayMs(attempts)) }),
            },
            $unset: {
              leaseId: "",
              leaseUntil: "",
              ...(exhausted ? { nextAttemptAt: "" } : {}),
            },
          },
        );
        logger.error(
          {
            eventId: String(event._id ?? ""),
            eventType: name,
            processingMs: Date.now() - startedAt,
            queueWaitMs,
            attempts,
            retryLimitReached: exhausted,
            error: message,
          },
          exhausted ? "WhatsApp bot event exhausted retries" : "WhatsApp bot event processing failed",
        );
      }
    },
  });
}

const eventSweepScheduler = createWhatsAppEventSweepScheduler({
  batchLimit: MAX_EVENTS_PER_SWEEP,
  sweepBatch: async () => {
    const db = await orderDatabase();
    return sweepEventCollection(db, "whatsapp_bot_events", processMetaEvent);
  },
  onError: (error) => {
    logger.error(
      { error: String((error as Error)?.message ?? "Unknown error") },
      "WhatsApp bot event sweep could not run",
    );
  },
});

export async function runWhatsAppBotEventSweep(): Promise<void> {
  eventSweepScheduler.request();
}

export async function enqueueMetaWebhookPayload(payload: any): Promise<number> {
  const parsedMessages = parseMetaMessages(payload);
  if (parsedMessages.length === 0) return 0;
  const db = await orderDatabase();
  if (!(await readWhatsAppBotEnabled(collection(db, "whatsapp_bot_settings")))) {
    logger.info(
      { messageCount: parsedMessages.length },
      "WhatsApp bot is disabled; inbound messages were not queued",
    );
    return 0;
  }
  const expectedPhoneNumberId = String(process.env.META_WHATSAPP_PHONE_NUMBER_ID ?? "");
  const messages = parsedMessages.filter((message) =>
    !expectedPhoneNumberId || message.phoneNumberId === expectedPhoneNumberId,
  );
  if (messages.length === 0) {
    if (expectedPhoneNumberId) {
      logger.warn(
        { parsedMessageCount: parsedMessages.length },
        "WhatsApp webhook messages did not match the configured phone number",
      );
    }
    return 0;
  }
  const events = collection(db, "whatsapp_bot_events");
  let inserted = 0;
  for (const message of messages) {
    try {
      await events.insertOne({
        _id: message.messageId,
        sender: message.sender,
        text: message.text.slice(0, 4096),
        ...(message.flowSubmission ? { flowSubmission: message.flowSubmission } : {}),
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
  if (inserted > 0) {
    logger.info({ queuedCount: inserted }, "WhatsApp webhook messages queued");
    eventSweepScheduler.request();
  }
  return inserted;
}

export async function getWhatsAppOrderBotEnabled(): Promise<boolean> {
  const db = await orderDatabase();
  return readWhatsAppBotEnabled(collection(db, "whatsapp_bot_settings"));
}

export async function setWhatsAppOrderBotEnabled(enabled: boolean): Promise<boolean> {
  const db = await orderDatabase();
  return writeWhatsAppBotEnabled(collection(db, "whatsapp_bot_settings"), enabled);
}
