import crypto from "node:crypto";
import mongoose from "mongoose";
import { SubHub } from "../db/models/sub-hub.js";
import { SuperHub } from "../db/models/super-hub.js";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { razorpayLogger } from "../lib/logger.js";
import { getTodayISODateIST, getTomorrowISODateIST, isAfterFivePMIST } from "../lib/next-day-order.mjs";
import { ensureCityAreasInitialized } from "./city-areas.mjs";
import { buildProductOrderOptions } from "./product-order-catalog.mjs";
import {
  buildQuickOrderId,
  normalizeQuickOrderCart,
  verifyQuickOrderPaymentSignature,
} from "./quick-order-core.mjs";
import { autoDeductUndedcutedOrders } from "../routes/inventory.js";

const CHECKOUTS_COLLECTION = "quickorder_checkouts";
const ORDERS_COLLECTION = "orders";
const PAYMENT_WINDOW_MS = 10 * 60_000;
const CHECKOUT_RETENTION_MS = 48 * 60 * 60_000;
const FINALIZATION_LEASE_MS = 2 * 60_000;

let indexesPromise: Promise<void> | null = null;

export class QuickOrderError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "QuickOrderError";
    this.status = status;
    this.code = code;
  }
}

function quickOrderError(status: number, code: string, message: string): never {
  throw new QuickOrderError(status, code, message);
}

async function getQuickOrderContext() {
  const configuredSubHubs = await SubHub.find({
    status: "Active",
    dbName: { $exists: true, $nin: ["", null] },
  })
    .select("name dbName superHubId")
    .sort({ createdAt: 1 })
    .limit(2)
    .lean() as any[];
  if (configuredSubHubs.length === 0) {
    quickOrderError(503, "StoreNotConfigured", "The Quick Order store is not configured.");
  }
  if (configuredSubHubs.length !== 1) {
    quickOrderError(503, "StoreNotConfigured", "Quick Order requires exactly one active configured store.");
  }

  const subHub = configuredSubHubs[0];
  const superHub = await SuperHub.findById(subHub.superHubId).select("name").lean() as any;
  const connection = await getSubHubDbConnection(String(subHub.dbName));
  if (!connection.db) quickOrderError(503, "StoreUnavailable", "This store is temporarily unavailable.");
  return {
    subHub: { ...subHub, _id: String(subHub._id), superHubName: String(superHub?.name ?? "") },
    db: connection.db,
  };
}

async function loadQuickOrderCatalog() {
  const context = await getQuickOrderContext();
  const [products, combos] = await Promise.all([
    context.db.collection("products")
      .find({ isDailyWholeFish: { $ne: true } })
      .sort({ sortOrder: 1, name: 1 })
      .toArray(),
    context.db.collection("combos")
      .find({})
      .sort({ sortOrder: 1, name: 1 })
      .toArray(),
  ]);

  const options = buildProductOrderOptions(products, combos);
  await ensureCityAreasInitialized(context.db);
  const areaEntries = await context.db.collection("city_areas")
    .find({ isActive: { $ne: false } })
    .sort({ name: 1 })
    .toArray();
  const areas = areaEntries
    .map((area: any) => ({
      name: String(area.name ?? "").trim(),
      charge: Math.max(0, Number(area.charge) || 0),
    }))
    .filter((area: any) => area.name);

  const afterCutoff = isAfterFivePMIST();
  return {
    context,
    options,
    deliveryDate: afterCutoff ? getTomorrowISODateIST() : getTodayISODateIST(),
    nextDayOrder: afterCutoff,
    areas,
  };
}

export async function getQuickOrderCatalog() {
  const catalog = await loadQuickOrderCatalog();
  return {
    products: catalog.options.map((option: any) => ({
      optionKey: String(option.optionKey),
      name: String(option.name),
      weight: String(option.unit ?? ""),
      price: Number(option.price),
      availableQuantity: Math.max(0, Number(option.availableQuantity) || 0),
    })),
    areas: catalog.areas,
    deliveryDate: catalog.deliveryDate,
    deliveryType: "instant",
  };
}

function normalizeCustomer(value: any) {
  const name = String(value?.name ?? "").trim();
  const rawPhone = String(value?.phone ?? "").trim();
  const digits = rawPhone.replace(/\D/g, "");
  const nationalDigits = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits;
  const email = String(value?.email ?? "").trim().toLowerCase();
  const address = String(value?.address ?? "").trim();
  const cityArea = String(value?.cityArea ?? "").trim();

  if (!name || name.length > 120) {
    quickOrderError(400, "InvalidCustomer", "Enter your name.");
  }
  if (!/^[6-9]\d{9}$/.test(nationalDigits)) {
    quickOrderError(400, "InvalidPhone", "Enter a valid 10-digit mobile number.");
  }
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    quickOrderError(400, "InvalidEmail", "Enter a valid email address or leave it blank.");
  }
  if (!address || address.length > 500) {
    quickOrderError(400, "InvalidAddress", "Enter your full delivery address.");
  }
  if (!cityArea || cityArea.length > 120) {
    quickOrderError(400, "InvalidArea", "Choose a delivery area.");
  }

  return {
    name,
    phone: `+91${nationalDigits}`,
    email,
    address,
    cityArea,
  };
}

async function ensureQuickOrderIndexes(db: any) {
  if (!indexesPromise) {
    indexesPromise = Promise.all([
      db.collection(CHECKOUTS_COLLECTION).createIndex(
        { razorpayOrderId: 1 },
        { unique: true, partialFilterExpression: { razorpayOrderId: { $type: "string" } } },
      ),
      db.collection(CHECKOUTS_COLLECTION).createIndex(
        { purgeAt: 1 },
        { expireAfterSeconds: 0 },
      ),
      db.collection(ORDERS_COLLECTION).createIndex(
        { quickOrderCheckoutId: 1 },
        { unique: true, partialFilterExpression: { quickOrderCheckoutId: { $type: "string" } } },
      ),
    ]).then(() => undefined).catch((error) => {
      indexesPromise = null;
      throw error;
    });
  }
  await indexesPromise;
}

async function createRazorpayOrder(amountPaise: number, checkoutId: string, subHubId: string) {
  const keyId = String(process.env.RAZORPAY_KEY_ID ?? "").trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET ?? "");
  if (!keyId || !keySecret) {
    quickOrderError(503, "PaymentUnavailable", "Online payment is temporarily unavailable.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt: `qo_${checkoutId.slice(-20)}`,
        notes: { source: "quickorder", checkoutId, subHubId },
      }),
      signal: controller.signal,
      redirect: "error",
    });
    const data: any = await response.json().catch(() => null);
    const orderId = String(data?.id ?? "");
    if (!response.ok || !orderId || Number(data?.amount) !== amountPaise || data?.currency !== "INR") {
      const errorCode = String(data?.error?.code ?? `HTTP_${response.status}`).slice(0, 80);
      razorpayLogger.error(
        { httpStatus: response.status, errorCode, checkoutId },
        "[QuickOrder] Razorpay order creation failed",
      );
      quickOrderError(502, "PaymentUnavailable", "Razorpay could not start payment. Please try again.");
    }
    return { keyId, orderId, amount: amountPaise, currency: "INR" };
  } catch (error) {
    if (error instanceof QuickOrderError) throw error;
    const reason = (error as Error)?.name === "AbortError" ? "timeout" : "network_error";
    razorpayLogger.error({ reason, checkoutId }, "[QuickOrder] Razorpay order request failed");
    quickOrderError(503, "PaymentUnavailable", "Razorpay did not respond. Please try again.");
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchRazorpayPayment(paymentId: string) {
  const keyId = String(process.env.RAZORPAY_KEY_ID ?? "").trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET ?? "");
  if (!keyId || !keySecret) {
    quickOrderError(503, "PaymentUnavailable", "Online payment verification is temporarily unavailable.");
  }
  if (!/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
    quickOrderError(400, "InvalidPayment", "Razorpay returned an invalid payment reference.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
      },
      signal: controller.signal,
      redirect: "error",
    });
    const data: any = await response.json().catch(() => null);
    if (!response.ok || !data?.id) {
      const errorCode = String(data?.error?.code ?? `HTTP_${response.status}`).slice(0, 80);
      razorpayLogger.error(
        { httpStatus: response.status, errorCode, paymentIdRef: crypto.createHash("sha256").update(paymentId).digest("hex").slice(0, 16) },
        "[QuickOrder] Razorpay payment verification request failed",
      );
      quickOrderError(502, "PaymentVerificationFailed", "Could not verify the Razorpay payment. Please retry.");
    }
    return data;
  } catch (error) {
    if (error instanceof QuickOrderError) throw error;
    const reason = (error as Error)?.name === "AbortError" ? "timeout" : "network_error";
    razorpayLogger.error(
      { reason, paymentIdRef: crypto.createHash("sha256").update(paymentId).digest("hex").slice(0, 16) },
      "[QuickOrder] Razorpay payment verification request failed",
    );
    quickOrderError(503, "PaymentVerificationFailed", "Razorpay verification is temporarily unavailable.");
  } finally {
    clearTimeout(timeout);
  }
}

function buildOrderItems(lines: Array<{ option: any; quantity: number; price: number }>) {
  return lines.map(({ option, quantity, price }) => ({
    productId: String(option.productId),
    name: String(option.name),
    price,
    basePrice: price,
    quantity,
    unit: String(option.unit ?? ""),
    ...(option.inventoryBatchId ? {
      inventoryBatchId: String(option.inventoryBatchId),
      batchNumber: String(option.batchNumber ?? ""),
      fishWeightKg: Number(option.fishWeightKg) || undefined,
    } : {}),
    ...(Number(option.bulkWeightKg) > 0 ? {
      bulkWeightKg: Number(option.bulkWeightKg),
      bulkSourceWeightKg: Number(option.bulkSourceWeightKg) || Number(option.bulkWeightKg),
    } : {}),
    ...(option.isCombo === true ? {
      isCombo: true,
      comboIncludes: Array.isArray(option.comboIncludes) ? option.comboIncludes : [],
    } : {}),
  }));
}

async function ensureQuickOrderInventory(db: any, order: any) {
  if (!order || order.inventoryDeducted === true) return order;
  await autoDeductUndedcutedOrders(db, [order]);
  const refreshed = await db.collection(ORDERS_COLLECTION).findOne({ _id: order._id });
  if (refreshed?.inventoryDeducted === true) {
    await db.collection(ORDERS_COLLECTION).updateOne(
      { _id: order._id },
      { $unset: { inventoryReviewRequired: "", inventoryReviewReason: "" } },
    );
    return { ...refreshed, inventoryDeducted: true };
  }

  await db.collection(ORDERS_COLLECTION).updateOne(
    { _id: order._id },
    {
      $set: {
        inventoryReviewRequired: true,
        inventoryReviewReason: "Payment was captured, but stock deduction needs review.",
        updatedAt: new Date(),
      },
    },
  );
  razorpayLogger.error(
    {
      orderId: order.orderId,
      checkoutId: order.quickOrderCheckoutId,
    },
    "[QuickOrder] Paid order requires inventory review",
  );
  return refreshed;
}

export async function createQuickOrderCheckout(body: any) {
  const customer = normalizeCustomer(body?.customer);
  const catalog = await loadQuickOrderCatalog();
  const selectedArea = catalog.areas.find(
    (area: any) => area.name.toLocaleLowerCase("en-IN") === customer.cityArea.toLocaleLowerCase("en-IN"),
  );
  if (!selectedArea) quickOrderError(400, "InvalidArea", "That delivery area is not available for this store.");

  const cart = normalizeQuickOrderCart(body?.items, catalog.options);
  if ("error" in cart) {
    quickOrderError(cart.code === "InsufficientStock" ? 409 : 400, cart.code ?? "InvalidCart", cart.error);
  }

  const areaCharge = Math.max(0, Number(selectedArea.charge) || 0);
  const total = Math.round((cart.subtotal + areaCharge) * 100) / 100;
  const amountPaise = Math.round(total * 100);
  if (amountPaise < 100) quickOrderError(400, "InvalidAmount", "The payment total is too small.");

  const checkoutId = new mongoose.Types.ObjectId().toHexString();
  const subHubIdString = String(catalog.context.subHub._id);
  const subHubName = String(catalog.context.subHub.name ?? "");
  const superHubId = catalog.context.subHub.superHubId
    ? String(catalog.context.subHub.superHubId)
    : undefined;
  const ordersConnection = await getSubHubDbConnection("orders");
  const db = ordersConnection.db;
  if (!db) quickOrderError(503, "OrdersUnavailable", "Checkout is temporarily unavailable.");
  await ensureQuickOrderIndexes(db);
  const payment = await createRazorpayOrder(amountPaise, checkoutId, subHubIdString);
  const now = new Date();

  const orderSnapshot = {
    customerName: customer.name,
    phone: customer.phone,
    email: customer.email,
    address: customer.address,
    cityArea: customer.cityArea,
    cityAreaCharge: areaCharge,
    subtotal: cart.subtotal,
    total,
    items: buildOrderItems(cart.lines),
    deliveryDate: catalog.deliveryDate,
    nextDayOrder: catalog.nextDayOrder,
    deliveryAddressDetail: {
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
      address: customer.address,
      area: customer.cityArea,
      cityArea: customer.cityArea,
    },
    subHubId: subHubIdString,
    subHubName,
    superHubId,
    superHubName: catalog.context.subHub.superHubName
      ? String(catalog.context.subHub.superHubName)
      : undefined,
  };
  const paymentExpiresAt = new Date(now.getTime() + PAYMENT_WINDOW_MS);
  const purgeAt = new Date(now.getTime() + CHECKOUT_RETENTION_MS);

  try {
    await db.collection(CHECKOUTS_COLLECTION).insertOne({
      checkoutId,
      razorpayOrderId: payment.orderId,
      amountPaise,
      currency: payment.currency,
      status: "created",
      orderSnapshot,
      paymentExpiresAt,
      purgeAt,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    razorpayLogger.error(
      { checkoutId, razorpayOrderId: payment.orderId, error: String((error as Error)?.message ?? "database_error") },
      "[QuickOrder] Checkout could not be saved",
    );
    quickOrderError(503, "CheckoutUnavailable", "Checkout could not be saved. Please try again.");
  }

  return {
    checkoutId,
    razorpayKeyId: payment.keyId,
    razorpayOrderId: payment.orderId,
    amount: payment.amount,
    currency: payment.currency,
    total,
    areaDeliveryCharge: areaCharge,
    paymentExpiresAt: paymentExpiresAt.toISOString(),
    deliveryDate: catalog.deliveryDate,
  };
}

async function finalizeQuickOrderPayment(
  razorpayOrderId: string,
  payment: { id: string; amount: number; currency: string; status: string; created_at?: number },
) {
  const ordersConnection = await getSubHubDbConnection("orders");
  const db = ordersConnection.db;
  if (!db) quickOrderError(503, "OrdersUnavailable", "Order finalization is temporarily unavailable.");
  await ensureQuickOrderIndexes(db);
  const checkouts = db.collection(CHECKOUTS_COLLECTION);
  const orders = db.collection(ORDERS_COLLECTION);
  const checkout = await checkouts.findOne({ razorpayOrderId });
  if (!checkout) return { state: "not_found" as const };

  if (
    String(payment.status) !== "captured" ||
    Number(payment.amount) !== Number(checkout.amountPaise) ||
    String(payment.currency) !== "INR" ||
    String(checkout.currency) !== "INR"
  ) {
    razorpayLogger.error(
      {
        checkoutId: checkout.checkoutId,
        razorpayOrderId,
        paymentIdRef: crypto.createHash("sha256").update(payment.id).digest("hex").slice(0, 16),
      },
      "[QuickOrder] Captured payment did not match checkout amount or currency",
    );
    quickOrderError(409, "PaymentMismatch", "The payment does not match this order. Contact Fresh Stock support.");
  }

  const existing = await orders.findOne({ quickOrderCheckoutId: String(checkout.checkoutId) });
  if (existing) {
    await ensureQuickOrderInventory(db, existing);
    await checkouts.updateOne(
      { _id: checkout._id },
      {
        $set: {
          status: "finalized",
          finalOrderId: String(existing.orderId),
          finalizedAt: existing.updatedAt ?? new Date(),
          updatedAt: new Date(),
        },
        $unset: { orderSnapshot: "", finalizationLeaseUntil: "" },
      },
    );
    return { state: "finalized" as const, orderId: String(existing.orderId) };
  }

  if (checkout.finalizationLeaseUntil && new Date(checkout.finalizationLeaseUntil).getTime() > Date.now()) {
    return { state: "processing" as const };
  }
  const leaseUntil = new Date(Date.now() + FINALIZATION_LEASE_MS);
  const lease = await checkouts.findOneAndUpdate(
    {
      _id: checkout._id,
      finalOrderId: { $exists: false },
      $or: [
        { finalizationLeaseUntil: { $exists: false } },
        { finalizationLeaseUntil: { $lte: new Date() } },
      ],
    },
    { $set: { finalizationLeaseUntil: leaseUntil, status: "finalizing", updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!lease) {
    const latest = await checkouts.findOne({ _id: checkout._id });
    if (latest?.finalOrderId) return { state: "finalized" as const, orderId: String(latest.finalOrderId) };
    return { state: "processing" as const };
  }

  try {
    const snapshot = checkout.orderSnapshot;
    if (!snapshot || !Array.isArray(snapshot.items) || snapshot.items.length === 0) {
      quickOrderError(500, "CheckoutSnapshotMissing", "The saved checkout details are unavailable.");
    }

    const now = new Date();
    const orderId = buildQuickOrderId(
      getTodayISODateIST().replace(/-/g, ""),
      crypto.randomBytes(5).toString("hex"),
    );
    const total = Number(snapshot.total);
    const paymentIdRef = crypto.createHash("sha256").update(payment.id).digest("hex").slice(0, 16);
    const orderDoc: any = {
      ...snapshot,
      orderId,
      quickOrderCheckoutId: String(checkout.checkoutId),
      razorpayOrderId,
      razorpayPaymentId: payment.id,
      upiTransactionId: payment.id,
      paymentStatus: "completed",
      paymentMode: "upi",
      upiVariant: "RZPAY",
      payments: [{
        mode: "upi",
        variant: "RZPAY",
        amount: total,
        reference: payment.id,
        paidAt: payment.created_at ? new Date(Number(payment.created_at) * 1000) : now,
      }],
      paidAmount: total,
      dueAmount: 0,
      deliveryType: "delivery",
      deliveryArea: String(snapshot.cityArea),
      cityArea: String(snapshot.cityArea),
      cityAreaCharge: Number(snapshot.cityAreaCharge) || 0,
      orderType: "normal",
      scheduleType: "instant",
      isExpress: false,
      status: "pending",
      source: "online",
      inventoryDeducted: false,
      createdAt: now,
      updatedAt: now,
      ...(snapshot.nextDayOrder ? { nextDayOrder: true } : {}),
      areaDeliveryCharge: Number(snapshot.cityAreaCharge) || 0,
    };
    delete orderDoc.nextDayOrder;
    if (snapshot.nextDayOrder) orderDoc.nextDayOrder = true;
    delete orderDoc.superHubName;
    if (snapshot.superHubName) orderDoc.superHubName = snapshot.superHubName;

    let createdOrder = await orders.findOne({ quickOrderCheckoutId: String(checkout.checkoutId) });
    if (!createdOrder) {
      try {
        const inserted = await orders.insertOne(orderDoc);
        createdOrder = { ...orderDoc, _id: inserted.insertedId };
      } catch (error) {
        if ((error as any)?.code !== 11000) throw error;
        createdOrder = await orders.findOne({ quickOrderCheckoutId: String(checkout.checkoutId) });
        if (!createdOrder) throw error;
      }
    }
    if (!createdOrder) {
      quickOrderError(500, "OrderFinalizationFailed", "The paid order could not be saved.");
    }

    if (createdOrder.inventoryDeducted !== true) await ensureQuickOrderInventory(db, createdOrder);

    await checkouts.updateOne(
      { _id: checkout._id },
      {
        $set: {
          status: "finalized",
          finalOrderId: String(createdOrder.orderId),
          finalizedAt: new Date(),
          updatedAt: new Date(),
        },
        $unset: { orderSnapshot: "", finalizationLeaseUntil: "" },
      },
    );
    return { state: "finalized" as const, orderId: String(createdOrder.orderId) };
  } catch (error) {
    await checkouts.updateOne(
      { _id: checkout._id },
      { $set: { status: "retry", finalizationLeaseUntil: new Date(0), updatedAt: new Date() } },
    ).catch(() => undefined);
    throw error;
  }
}

export async function verifyQuickOrderPayment(body: any) {
  const orderId = String(body?.razorpay_order_id ?? "").trim();
  const paymentId = String(body?.razorpay_payment_id ?? "").trim();
  const signature = String(body?.razorpay_signature ?? "").trim();
  if (!orderId || !paymentId || !signature) {
    quickOrderError(400, "InvalidPaymentResponse", "Razorpay payment details are incomplete.");
  }
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET ?? "");
  if (!verifyQuickOrderPaymentSignature(orderId, paymentId, signature, keySecret)) {
    quickOrderError(400, "InvalidPaymentSignature", "Razorpay could not verify this payment.");
  }

  const ordersConnection = await getSubHubDbConnection("orders");
  const db = ordersConnection.db;
  if (!db) quickOrderError(503, "OrdersUnavailable", "Payment verification is temporarily unavailable.");
  const checkout = await db.collection(CHECKOUTS_COLLECTION).findOne({ razorpayOrderId: orderId });
  if (!checkout) quickOrderError(404, "CheckoutNotFound", "This checkout could not be found.");
  if (checkout.finalOrderId) {
    return { verified: true, orderId: String(checkout.finalOrderId), alreadyFinalized: true };
  }

  const payment = await fetchRazorpayPayment(paymentId);
  if (String(payment.order_id) !== orderId) {
    quickOrderError(409, "PaymentMismatch", "This payment does not belong to the checkout.");
  }
  if (String(payment.status) !== "captured") {
    if (["created", "authorized", "pending"].includes(String(payment.status))) {
      return { verified: false, pending: true, paymentStatus: String(payment.status) };
    }
    quickOrderError(409, "PaymentNotCaptured", "Razorpay has not captured this payment.");
  }
  const result = await finalizeQuickOrderPayment(orderId, payment);
  if (result.state === "not_found") quickOrderError(404, "CheckoutNotFound", "This checkout could not be found.");
  if (result.state === "processing") {
    return { verified: true, orderId: "", finalizationPending: true };
  }
  return { verified: true, orderId: result.orderId, alreadyFinalized: result.state === "finalized" };
}

export async function handleQuickOrderPaymentCapturedWebhook(payload: any) {
  if (String(payload?.event ?? "") !== "payment.captured") return { state: "ignored" as const };
  const payment = payload?.payload?.payment?.entity;
  const orderId = String(payment?.order_id ?? "").trim();
  const paymentId = String(payment?.id ?? "").trim();
  if (!orderId || !paymentId) return { state: "ignored" as const };
  return finalizeQuickOrderPayment(orderId, payment);
}
