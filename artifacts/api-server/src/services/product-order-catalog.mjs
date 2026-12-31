import { resolveProductAvailability } from "./product-availability.mjs";
import {
  formatBulkPortionRangeLabel,
  normalizeBulkPortionOptions,
} from "../routes/inventory-batch-order.mjs";

function isPreorderOnlyProduct(product) {
  const rawMode = product?.preorderMode ??
    product?.preOrderMode ??
    product?.preorderType ??
    product?.salesMode ??
    product?.sales_mode ??
    product?.productType ??
    "";
  const mode = String(rawMode).trim().toLowerCase().replace(/[\s-]+/g, "_");
  return product?.preorderOnly === true ||
    product?.isPreorderOnly === true ||
    product?.isPreorder === true ||
    product?.preorder === true ||
    ["preorder_only", "preorderonly", "preorder", "pre_order", "pre_order_only", "preorder_product"].includes(mode);
}

function availableBatchQuantity(product, nowMs) {
  const batches = Array.isArray(product?.batches) ? product.batches : [];
  if (batches.length === 0) return Math.max(0, Number(product?.quantity) || 0);
  return batches
    .filter((batch) => !batch?.expiryDate || new Date(batch.expiryDate).getTime() >= nowMs)
    .reduce((total, batch) => total + Math.max(0, Number(batch?.quantity) || 0), 0);
}

function displayName(product) {
  const name = String(product?.name ?? "Product").trim();
  const variant = String(
    product?.variantLabel ??
    product?.netWeight ??
    product?.weight ??
    product?.grossWeight ??
    "",
  ).trim();
  return variant && !name.toLowerCase().includes(variant.toLowerCase())
    ? `${name} (${variant})`
    : name;
}

function catalogCategory(product, fallback) {
  const raw = product?.category;
  const value = typeof raw === "string"
    ? raw
    : Array.isArray(raw)
      ? raw.find((item) => typeof item === "string")
      : raw?.name ?? raw?.label;
  return String(value ?? "").trim().slice(0, 100) || fallback;
}

function productCuttingMethods(product) {
  const methods = Array.isArray(product?.cuttingMethods) ? product.cuttingMethods : [];
  const seen = new Set();
  return methods
    .map((method) => String(method ?? "").trim().slice(0, 80))
    .filter((method) => {
      const key = method.toLocaleLowerCase("en-IN");
      if (!method || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function stockForCombo(combo, productById) {
  const includes = Array.isArray(combo?.includes) ? combo.includes : [];
  if (includes.length === 0) return 0;
  return Math.max(0, Math.min(...includes.map((include) => {
    const rawId = include?.productId ?? include?.id ?? "";
    const id = String(rawId?.$oid ?? rawId?._id ?? rawId);
    const product = productById.get(id);
    if (
      !product ||
      product.isArchived === true ||
      !resolveProductAvailability(product) ||
      isPreorderOnlyProduct(product)
    ) return 0;
    const quantityPerCombo = Math.max(1, Number(include?.quantity) || 1);
    return Math.floor(Math.max(0, Number(product.quantity) || 0) / quantityPerCombo);
  })));
}

function productOption({
  kind,
  itemId,
  productId,
  name,
  price,
  unit,
  availableQuantity,
  extras = {},
}) {
  const normalizedPrice = Math.round(Number(price) * 100) / 100;
  if (!itemId || !productId || !name || !Number.isFinite(normalizedPrice) || normalizedPrice <= 0) return null;
  return {
    optionKey: itemId,
    kind,
    productId,
    name: String(name).trim().slice(0, 160),
    price: normalizedPrice,
    unit: String(unit ?? "").trim().slice(0, 80),
    availableQuantity: Math.max(0, Number(availableQuantity) || 0),
    ...extras,
  };
}

export function buildProductOrderOptions(products, combos, now = Date.now()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const productList = Array.isArray(products) ? products : [];
  const productById = new Map(productList.map((product) => [String(product?._id ?? ""), product]));
  const options = [];

  for (const product of productList) {
    if (!product?._id || product.isArchived === true || product.isDailyWholeFish === true) continue;
    if (!resolveProductAvailability(product) || isPreorderOnlyProduct(product)) continue;

    const id = String(product._id);
    const name = displayName(product);
    const fishMode = product.fishInventoryMode === "whole_fish" || product.wholeFishInventory === true
      ? "whole_fish"
      : product.fishInventoryMode === "bulk_portions"
        ? "bulk_portions"
        : "standard";
    const productStock = availableBatchQuantity(product, nowMs);

    if (fishMode === "whole_fish") {
      for (const batch of Array.isArray(product.batches) ? product.batches : []) {
        const expiryTime = batch?.expiryDate ? new Date(batch.expiryDate).getTime() : null;
        const expired = expiryTime !== null && (!Number.isFinite(expiryTime) || expiryTime < nowMs);
        const quantity = Math.max(0, Number(batch?.quantity) || 0);
        const weightKg = Number(batch?.fishWeightKg);
        const fishPrice = Number(batch?.fishPrice);
        const batchId = String(batch?._id ?? "");
        if (expired || !batchId || quantity <= 0 || weightKg <= 0 || fishPrice <= 0) continue;
        const option = productOption({
          kind: "whole_fish",
          itemId: `fish:${id}:${batchId}`,
          productId: id,
          name: `${name} (${weightKg.toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg each)`,
          price: Math.round(fishPrice),
          unit: "per fish",
          availableQuantity: quantity,
          extras: {
            inventoryBatchId: batchId,
            batchNumber: String(batch?.batchNumber ?? ""),
            fishWeightKg: weightKg,
            category: catalogCategory(product, "Fish"),
            cuttingMethods: productCuttingMethods(product),
            ...(String(batch?.pieces ?? "").trim() ? { pieces: String(batch.pieces).trim() } : {}),
            ...(String(batch?.serves ?? "").trim() ? { serves: String(batch.serves).trim() } : {}),
          },
        });
        if (option) options.push(option);
      }
      continue;
    }

    if (fishMode === "bulk_portions") {
      const fishPricePerKg = Number(product.fishPricePerKg) > 0
        ? Number(product.fishPricePerKg)
        : Number(product.price) || 0;
      const portionOptions = normalizeBulkPortionOptions(
        product.bulkPortionOptions,
        product.bulkPortionWeightsKg,
      );
      for (const portion of portionOptions) {
        const availableQuantity = Math.floor((productStock + 1e-9) / portion.weightKg);
        if (availableQuantity <= 0) continue;
        const option = productOption({
          kind: "bulk_portion",
          itemId: `bulk:${id}:${portion.weightKg.toFixed(3)}`,
          productId: id,
          name: `${name} (${formatBulkPortionRangeLabel(portion)} portion)`,
          price: Math.round(portion.weightKg * fishPricePerKg),
          unit: "pack",
          availableQuantity,
          extras: {
            bulkWeightKg: portion.weightKg,
            bulkSourceWeightKg: portion.weightKg,
            fishPricePerKg,
            category: catalogCategory(product, "Fish"),
            cuttingMethods: productCuttingMethods(product),
            ...(portion.pieces ? { pieces: portion.pieces } : {}),
            ...(portion.serves ? { serves: portion.serves } : {}),
          },
        });
        if (option) options.push(option);
      }
      continue;
    }

    const quantity = Math.floor(productStock);
    if (quantity <= 0) continue;
    const option = productOption({
      kind: "product",
      itemId: `product:${id}`,
      productId: id,
      name,
      price: Number(product.price),
      unit: String(product.unit ?? "unit"),
      availableQuantity: quantity,
      extras: {
        category: catalogCategory(product, "Other"),
        cuttingMethods: productCuttingMethods(product),
      },
    });
    if (option) options.push(option);
  }

  for (const combo of Array.isArray(combos) ? combos : []) {
    if (!combo?._id || combo.isArchived === true || combo.isActive === false) continue;
    const includes = Array.isArray(combo.includes) ? combo.includes : [];
    if (includes.length === 0) continue;
    const allComponentsExist = includes.every((include) => {
      const rawId = include?.productId ?? include?.id ?? "";
      const product = productById.get(String(rawId?.$oid ?? rawId?._id ?? rawId));
      return Boolean(
        product &&
        product.isArchived !== true &&
        resolveProductAvailability(product) &&
        !isPreorderOnlyProduct(product),
      );
    });
    if (!allComponentsExist) continue;
    const availableQuantity = stockForCombo(combo, productById);
    if (availableQuantity <= 0) continue;

    const option = productOption({
      kind: "combo",
      itemId: `combo:${String(combo._id)}`,
      productId: String(combo._id),
      name: String(combo.name ?? "Combo"),
      price: Number(combo.discountedPrice ?? combo.price) || 0,
      unit: String(combo.weight ?? ""),
      availableQuantity,
      extras: {
        isCombo: true,
        category: catalogCategory(combo, "Combos"),
        cuttingMethods: [],
        comboIncludes: includes.map((include) => ({
          productId: String(include?.productId?.$oid ?? include?.productId?._id ?? include?.productId ?? include?.id ?? ""),
          label: String(include?.label ?? ""),
          quantity: Math.max(1, Number(include?.quantity) || 1),
          cuttingMethods: [],
        })),
      },
    });
    if (option) options.push(option);
  }

  return options.sort((left, right) => left.name.localeCompare(right.name, "en-IN"));
}
