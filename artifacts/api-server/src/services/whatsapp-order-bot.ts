import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { SubHub } from "../db/models/sub-hub.js";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { logger } from "../lib/logger.js";
import { getTodayISODateIST, getTomorrowISODateIST, isAfterFivePMIST } from "../lib/next-day-order.mjs";
import { resolveProductAvailability } from "./product-availability.mjs";
import { createPhonePePayment, getPhonePeOrderStatus } from "./phonepe.js";
import { ensureCityAreasInitialized } from "./city-areas.mjs";
import { sendMetaWhatsAppText } from "./meta-whatsapp-sender.js";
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
const MAX_PRODUCTS = 10;
const MAX_CART_LINES = 8;
const MAX_ORDER_QUANTITY = 30;

type CartLine = { productId: string; quantity: number; quotedPrice?: number };
type BotSession = {
  _id: string;
  state: string;
  subHubId?: string;
  productOptions?: string[];
  areaOptions?: string[];
  cart?: CartLine[];
  selectedProductId?: string;
  selectedArea?: string;
  deliveryAddress?: string;
  customerName?: string;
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

function isTestSenderAllowed(sender: string): boolean {
  const mode = String(process.env.WHATSAPP_BOT_MODE ?? "test").trim().toLowerCase();
  if (mode === "live") return true;
  const allowedNumber = normalizeWhatsAppNumber(process.env.WHATSAPP_BOT_TEST_PHONE_NUMBER);
  return Boolean(allowedNumber && allowedNumber === normalizeWhatsAppNumber(sender));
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

async function getProducts(subHub: any): Promise<any[]> {
  const connection = await getSubHubDbConnection(String(subHub.dbName));
  if (!connection.db) throw new Error("The selected hub catalog is unavailable.");
  const products = await connection.db.collection("products")
    .find({ isArchived: { $ne: true } })
    .project({
      name: 1,
      price: 1,
      quantity: 1,
      unit: 1,
      status: 1,
      isAvailable: 1,
      salesMode: 1,
      isPreorderOnly: 1,
      fishInventoryMode: 1,
      wholeFishInventory: 1,
      type: 1,
      productType: 1,
    })
    .sort({ name: 1 })
    .limit(250)
    .toArray();

  return products
    .filter((product: any) => {
      const salesMode = String(product.salesMode ?? "").trim().toLowerCase();
      const kind = String(product.type ?? product.productType ?? "").trim().toLowerCase();
      return resolveProductAvailability(product) &&
        salesMode !== "preorder_only" &&
        product.isPreorderOnly !== true &&
        String(product.fishInventoryMode ?? "standard") === "standard" &&
        product.wholeFishInventory !== true &&
        kind !== "combo" &&
        Number(product.quantity) > 0 &&
        Number(product.price) > 0;
    })
    .slice(0, MAX_PRODUCTS);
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

function productLabel(product: any): string {
  const unit = String(product.unit ?? "").trim();
  return `${String(product.name ?? "Product").trim()}${unit ? ` (${unit})` : ""}`;
}

function productMenuText(products: any[]): string {
  if (products.length === 0) {
    return "There are no standard in-stock products available in this hub right now. Reply MENU to start again.";
  }
  const rows = products.map((product, index) => {
    const price = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 })
      .format(Number(product.price));
    return `${index + 1}. ${productLabel(product)} — ${price}`;
  });
  return `Choose a product by replying with its number:\n${rows.join("\n")}\n\nReply MENU to start again.`;
}

function formatRupees(value: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
}

async function showProducts(db: any, sender: string, subHub: any) {
  const products = await getProducts(subHub);
  await saveSession(db, sender, {
    state: "products",
    subHubId: String(subHub._id),
    productOptions: products.map((product) => String(product._id)),
    selectedProductId: undefined,
  });
  await sendText(sender, productMenuText(products));
}

async function getSelectedSubHub(session: BotSession) {
  if (!session.subHubId) return null;
  return SubHub.findOne({
    _id: session.subHubId,
    status: { $regex: "^active$", $options: "i" },
    dbName: { $nin: ["", null] },
  }).select("name dbName superHubId location").lean().exec();
}

async function findProduct(subHub: any, productId: string) {
  const connection = await getSubHubDbConnection(String(subHub.dbName));
  if (!connection.db) throw new Error("Product catalog is unavailable.");
  if (!mongoose.isValidObjectId(productId)) return null;
  const product = await connection.db.collection("products").findOne({
    _id: new mongoose.Types.ObjectId(productId),
    isArchived: { $ne: true },
  });
  if (!product || !resolveProductAvailability(product as any)) return null;
  if (
    String(product.salesMode ?? "").trim().toLowerCase() === "preorder_only" ||
    product.isPreorderOnly === true ||
    String(product.fishInventoryMode ?? "standard") !== "standard" ||
    product.wholeFishInventory === true ||
    Number(product.price) <= 0 ||
    Number(product.quantity) <= 0
  ) return null;
  return product;
}

async function chooseDeliveryArea(db: any, sender: string, session: BotSession, subHub: any) {
  const areas = await getAreas(subHub);
  if (areas.length === 0) {
    await sendText(sender, "Delivery areas are not configured for this hub yet. Please contact Fresh Stock support.");
    await saveSession(db, sender, { state: "main_menu" });
    return;
  }
  await saveSession(db, sender, {
    state: "area",
    areaOptions: areas.map((area) => String(area.name)),
  });
  const rows = areas.map((area, index) => {
    const charge = Math.max(0, Number(area.charge) || 0);
    return `${index + 1}. ${String(area.name)}${charge > 0 ? ` — delivery ${formatRupees(charge)}` : " — free delivery"}`;
  });
  await sendText(sender, `Choose your delivery area/city:\n${rows.join("\n")}\n\nReply with the area number.`);
}

async function createBotOrder(db: any, sender: string, session: BotSession): Promise<any> {
  if (!session.subHubId || !session.selectedArea || !session.deliveryAddress || !session.customerName) {
    throw new Error("Some delivery details are missing. Reply MENU and try again.");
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

  const orderItems: any[] = [];
  for (const line of session.cart) {
    const product = await findProduct(subHub, line.productId);
    const quantity = Math.trunc(Number(line.quantity));
    if (!product || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_ORDER_QUANTITY) {
      throw new Error("One of the selected products is no longer available. Reply MENU to start again.");
    }
    if (Number(line.quotedPrice) !== Number(product.price)) {
      throw new Error("A product price changed while you were ordering. Reply MENU to review the latest prices.");
    }
    orderItems.push({
      productId: String(product._id),
      name: String(product.name ?? "").trim(),
      price: Number(product.price),
      basePrice: Number(product.price),
      quantity,
      unit: String(product.unit ?? ""),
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

  const orders = collection(db, "orders");
  const today = getTodayISODateIST();
  const merchantOrderId = createWhatsAppMerchantOrderId(today.replace(/-/g, ""), randomUUID().replace(/-/g, "").slice(-8));
  const orderId = `#${merchantOrderId}`;
  const now = new Date();
  const nextDay = isAfterFivePMIST(now);
  const order = {
    orderId,
    phonepeMerchantOrderId: merchantOrderId,
    customerName: String(session.customerName).trim().slice(0, 100),
    phone: normalizeDisplayPhone(sender),
    email: "",
    items: orderItems,
    subtotal,
    discount: 0,
    slotCharge: 0,
    deliveryCharge: 0,
    areaDeliveryCharge: areaCharge,
    cityAreaCharge: areaCharge,
    total,
    deliveryType: "delivery",
    orderType: "normal",
    address: String(session.deliveryAddress).trim().slice(0, 500),
    deliveryArea: String(area.name),
    cityArea: String(area.name),
    deliveryAddressDetail: {
      label: "WhatsApp",
      name: String(session.customerName).trim().slice(0, 100),
      address: String(session.deliveryAddress).trim().slice(0, 500),
      area: String(area.name),
      cityArea: String(area.name),
      city: String(area.name),
      phone: normalizeDisplayPhone(sender),
    },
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
    deliveryDate: nextDay ? getTomorrowISODateIST(now) : today,
    ...(nextDay ? { nextDayOrder: true } : {}),
    paymentExpiresAt: new Date(now.getTime() + FTW_PAYMENT_TIMEOUT_MINUTES * 60_000),
    ftwPaymentLifecycleVersion: 2,
    inventoryDeducted: true,
    createdAt: now,
    updatedAt: now,
  };

  const inserted = await orders.insertOne(order);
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
    throw new Error("The order was saved, but PhonePe could not create a payment link. Please contact Fresh Stock support.");
  }
}

async function renderMainMenu(db: any, sender: string) {
  await saveSession(db, sender, {
    state: "main_menu",
    subHubId: undefined,
    productOptions: [],
    areaOptions: [],
    cart: [],
    selectedProductId: undefined,
    selectedArea: undefined,
    deliveryAddress: undefined,
    customerName: undefined,
  });
  await sendText(sender, "Welcome to Fresh Stock Xchange.\nReply 1 to place a delivery order.\nReply 2 to connect with Fresh Stock support.");
}

async function handleMenuCommand(db: any, sender: string, text: string) {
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
    await sendText(sender, "Your current order draft was cancelled. Reply 1 to start a new order.");
    return;
  }

  switch (session.state) {
    case "main_menu": {
      if (command === "1") {
        const hubs = await getSubHubs();
        if (hubs.length === 0) {
          await sendText(sender, "Ordering is not available right now. Please contact Fresh Stock support.");
        } else if (hubs.length === 1) {
          await showProducts(db, sender, hubs[0]);
        } else {
          await saveSession(db, sender, {
            state: "hubs",
            productOptions: hubs.map((hub) => String(hub._id)),
          });
          await sendText(sender, `Choose your delivery hub:\n${hubs.map((hub, index) => `${index + 1}. ${hub.name}`).join("\n")}`);
        }
      } else if (command === "2") {
        const supportPhone = normalizeWhatsAppNumber(process.env.FRESHSTOCK_SUPPORT_PHONE_NUMBER);
        if (!supportPhone) {
          await sendText(sender, "Fresh Stock support contact is not configured yet. Please contact the store directly.");
        } else {
          await sendText(sender, `Fresh Stock support: +${supportPhone}\nYou can call or WhatsApp this number.`);
        }
      } else {
        await sendText(sender, "Reply 1 to place a delivery order or 2 to connect with support.");
      }
      break;
    }
    case "hubs": {
      const hubs = await getSubHubs();
      const index = Number(command) - 1;
      const hubId = session.productOptions?.[index];
      const hub = hubs.find((item) => String(item._id) === hubId);
      if (!hub) {
        await sendText(sender, "Choose one of the listed hub numbers.");
        break;
      }
      await showProducts(db, sender, hub);
      break;
    }
    case "products": {
      const subHub = await getSelectedSubHub(session);
      if (!subHub) {
        await renderMainMenu(db, sender);
        break;
      }
      const productId = session.productOptions?.[Number(command) - 1];
      const product = productId ? await findProduct(subHub, productId) : null;
      if (!product) {
        const products = await getProducts(subHub);
        await saveSession(db, sender, { productOptions: products.map((item) => String(item._id)) });
        await sendText(sender, productMenuText(products));
        break;
      }
      await saveSession(db, sender, { state: "quantity", selectedProductId: String(product._id) });
      await sendText(sender, `How many ${productLabel(product)} would you like? Reply with a whole number (1–${MAX_ORDER_QUANTITY}).`);
      break;
    }
    case "quantity": {
      const quantity = Number(command);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_ORDER_QUANTITY || !session.selectedProductId) {
        await sendText(sender, `Please reply with a whole number from 1 to ${MAX_ORDER_QUANTITY}.`);
        break;
      }
      const selectedHub = await getSelectedSubHub(session);
      const selectedProduct = selectedHub ? await findProduct(selectedHub, session.selectedProductId) : null;
      if (!selectedProduct) {
        await sendText(sender, "That product is no longer available. Reply MENU to start again.");
        break;
      }
      const cart = Array.isArray(session.cart) ? [...session.cart] : [];
      const existing = cart.find((line) => line.productId === session.selectedProductId);
      if (existing) {
        existing.quantity += quantity;
        existing.quotedPrice = Number(selectedProduct.price);
      } else if (cart.length < MAX_CART_LINES) {
        cart.push({ productId: session.selectedProductId, quantity, quotedPrice: Number(selectedProduct.price) });
      }
      else {
        await sendText(sender, "Your cart has reached its item limit. Reply 2 to continue to delivery details.");
        break;
      }
      await saveSession(db, sender, { state: "add_more", cart, selectedProductId: undefined });
      await sendText(sender, "Added to your cart. Reply 1 to add another product or 2 to continue to delivery details.");
      break;
    }
    case "add_more": {
      if (command === "1") {
        const subHub = await getSelectedSubHub(session);
        if (!subHub) await renderMainMenu(db, sender);
        else await showProducts(db, sender, subHub);
      } else if (command === "2") {
        const subHub = await getSelectedSubHub(session);
        if (!subHub) await renderMainMenu(db, sender);
        else await chooseDeliveryArea(db, sender, session, subHub);
      } else {
        await sendText(sender, "Reply 1 to add a product or 2 to continue.");
      }
      break;
    }
    case "area": {
      const areaName = session.areaOptions?.[Number(command) - 1];
      const subHub = await getSelectedSubHub(session);
      if (!areaName || !subHub) {
        await sendText(sender, "Choose one of the listed area numbers.");
        break;
      }
      await saveSession(db, sender, { state: "address", selectedArea: areaName });
      await sendText(sender, "Send your full delivery address, including building/flat and landmark.");
      break;
    }
    case "address": {
      if (command.length < 8) {
        await sendText(sender, "Please send a fuller delivery address (at least 8 characters).");
        break;
      }
      await saveSession(db, sender, { state: "customer_name", deliveryAddress: text.trim().slice(0, 500) });
      await sendText(sender, "What name should we put on the order?");
      break;
    }
    case "customer_name": {
      if (command.length < 2 || command.length > 100) {
        await sendText(sender, "Please send a name between 2 and 100 characters.");
        break;
      }
      const updatedSession = { ...session, customerName: text.trim().slice(0, 100) };
      const subHub = await getSelectedSubHub(updatedSession);
      if (!subHub) {
        await renderMainMenu(db, sender);
        break;
      }
      const connection = await getSubHubDbConnection(String(subHub.dbName));
      const area = await connection.db!.collection("city_areas").findOne({
        nameKey: String(updatedSession.selectedArea).trim().toLocaleLowerCase("en-IN"),
        isActive: { $ne: false },
      });
      const items = [];
      const quotedCart: CartLine[] = [];
      for (const line of updatedSession.cart ?? []) {
        const product = await findProduct(subHub, line.productId);
        if (product) {
          items.push(`${productLabel(product)} × ${line.quantity}: ${formatRupees(Number(product.price) * line.quantity)}`);
          quotedCart.push({ productId: line.productId, quantity: line.quantity, quotedPrice: Number(product.price) });
        }
      }
      const itemSubtotal = quotedCart.reduce((sum, line) => sum + Number(line.quotedPrice) * line.quantity, 0);
      if (items.length === 0 || !area) {
        await sendText(sender, "Your cart or delivery area is no longer available. Reply MENU to start again.");
        await renderMainMenu(db, sender);
        break;
      }
      const total = itemSubtotal + Math.max(0, Number(area.charge) || 0);
      await saveSession(db, sender, { state: "confirm", customerName: updatedSession.customerName, cart: quotedCart });
      const nextDayMessage = isAfterFivePMIST() ? "\nDelivery is scheduled for tomorrow because it is after 5:00 PM IST." : "";
      await sendText(
        sender,
        `Order summary:\n${items.join("\n")}\nDelivery: ${String(area.name)} (${formatRupees(Number(area.charge) || 0)})\nTotal: ${formatRupees(total)}${nextDayMessage}\n\nReply 1 to place this order and get a PhonePe payment link, or 2 to cancel.`,
      );
      break;
    }
    case "confirm": {
      if (command !== "1") {
        if (command === "2") {
          await renderMainMenu(db, sender);
          await sendText(sender, "Your order draft was cancelled.");
        } else {
          await sendText(sender, "Reply 1 to place the order or 2 to cancel.");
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
        await sendText(sender, "Reply PAID to check your PhonePe payment, or MENU to start a new order.");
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

async function processMetaEvent(db: any, event: any) {
  if (!isTestSenderAllowed(String(event.sender ?? ""))) return;
  await handleMenuCommand(db, String(event.sender), String(event.text ?? ""));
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
        { $set: { status: "processed", processedAt: new Date() }, $unset: { text: "", sender: "", leaseId: "", leaseUntil: "", nextAttemptAt: "", lastError: "" } },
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
    phone: normalizeDisplayPhone(sender),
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
