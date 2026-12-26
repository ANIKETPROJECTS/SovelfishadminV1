import { resolveProductAvailability } from "./product-availability.mjs";
import {
  formatBulkPortionRangeLabel,
  normalizeBulkPortionOptions,
} from "../routes/inventory-batch-order.mjs";

export function isPreorderOnlyProduct(product) {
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
    [
      "preorder_only",
      "preorderonly",
      "preorder",
      "pre_order",
      "pre_order_only",
      "preorder_product",
    ].includes(mode);
}

export function isProductAvailableForPreorder(product, date) {
  let availability = product?.preorderAvailability;
  if (typeof availability === "string") {
    try {
      availability = JSON.parse(availability);
    } catch {
      return false;
    }
  }
  if (!availability || typeof availability !== "object") return true;

  const type = String(availability.type ?? "all");
  const usesDateRange = type === "date_range" || type === "date_range_and_weekdays";
  const usesWeekdays = type === "weekdays" || type === "date_range_and_weekdays";
  if (usesDateRange) {
    const startDate = String(availability.startDate ?? "");
    const endDate = String(availability.endDate ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(endDate) ||
      date < startDate || date > endDate) return false;
  }
  if (usesWeekdays) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return false;
    const day = new Date(`${date}T00:00:00Z`).getUTCDay();
    const weekdays = Array.isArray(availability.weekdays) ? availability.weekdays.map(Number) : [];
    if (!weekdays.includes(day)) return false;
  }
  return type === "all" || usesDateRange || usesWeekdays;
}

function isPreorderAvailable(product) {
  if (typeof product?.isAvailable === "boolean") return product.isAvailable;
  return String(product?.status ?? "available").trim().toLowerCase() !== "unavailable";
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

function catalogMedia(product) {
  const imageUrl = String(
    product?.imageUrl ??
    product?.image_url ??
    product?.image ??
    product?.photoUrl ??
    "",
  ).trim();
  const description = String(product?.description ?? product?.details ?? "").trim();
  return {
    ...(imageUrl ? { imageUrl } : {}),
    ...(description ? { description: description.slice(0, 5000) } : {}),
  };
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
    if (!product) return 0;
    const quantityPerCombo = Math.max(1, Number(include?.quantity) || 1);
    return Math.floor(Math.max(0, Number(product.quantity) || 0) / quantityPerCombo);
  })));
}

function catalogOption({
  kind,
  itemId,
  productId,
  name,
  price,
  unit,
  availableQuantity,
  allowDecimalQuantity = false,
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
    allowDecimalQuantity,
    ...extras,
  };
}

export function buildWhatsAppCatalogOptions(
  products,
  combos,
  orderType,
  deliveryDate,
  now = Date.now(),
) {
  const preorder = orderType === "preorder";
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const productList = Array.isArray(products) ? products : [];
  const productById = new Map(productList.map((product) => [String(product?._id ?? ""), product]));
  const options = [];

  for (const product of productList) {
    if (!product?._id || product.isArchived === true) continue;
    if (preorder) {
      if (!isPreorderAvailable(product) || !isProductAvailableForPreorder(product, String(deliveryDate ?? ""))) continue;
    } else if (!resolveProductAvailability(product) || isPreorderOnlyProduct(product)) {
      continue;
    }

    const id = String(product._id);
    const name = displayName(product);
    const fishMode = product.fishInventoryMode === "whole_fish" || product.wholeFishInventory === true
      ? "whole_fish"
      : product.fishInventoryMode === "bulk_portions"
        ? "bulk_portions"
        : "standard";
    const productStock = availableBatchQuantity(product, nowMs);

    if (fishMode === "whole_fish") {
      const pricePerKg = Number(product.fishPricePerKg) > 0
        ? Number(product.fishPricePerKg)
        : Number(product.price) || 0;
      if (preorder) {
        const option = catalogOption({
          kind: "whole_fish_preorder",
          itemId: `fishkg:${id}`,
          productId: id,
          name: `${name} (preorder by kg)`,
          price: pricePerKg,
          unit: "kg",
          availableQuantity: 100,
          allowDecimalQuantity: true,
          extras: {
            category: catalogCategory(product, "Fish"),
            cuttingMethods: productCuttingMethods(product),
            fishPricePerKg: pricePerKg,
            ...catalogMedia(product),
          },
        });
        if (option) options.push(option);
      } else {
        const batches = Array.isArray(product.batches) ? product.batches : [];
        for (const batch of batches) {
          const expiryTime = batch?.expiryDate ? new Date(batch.expiryDate).getTime() : null;
          const expired = expiryTime !== null && (!Number.isFinite(expiryTime) || expiryTime < nowMs);
          const quantity = Math.max(0, Number(batch?.quantity) || 0);
          const weightKg = Number(batch?.fishWeightKg);
          const fishPrice = Number(batch?.fishPrice);
          const batchId = String(batch?._id ?? "");
          if (expired || !batchId || quantity <= 0 || weightKg <= 0 || fishPrice <= 0) continue;
          const option = catalogOption({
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
              ...catalogMedia(product),
              ...(String(batch?.pieces ?? "").trim() ? { pieces: String(batch.pieces).trim() } : {}),
              ...(String(batch?.serves ?? "").trim() ? { serves: String(batch.serves).trim() } : {}),
            },
          });
          if (option) options.push(option);
        }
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
        const availableQuantity = preorder
          ? 30
          : Math.floor((productStock + 1e-9) / portion.weightKg);
        if (availableQuantity <= 0) continue;
        const weightLabel = formatBulkPortionRangeLabel(portion);
        const option = catalogOption({
          kind: "bulk_portion",
          itemId: `bulk:${id}:${portion.weightKg.toFixed(3)}`,
          productId: id,
          name: `${name} (${weightLabel} portion)`,
          price: Math.round(portion.weightKg * fishPricePerKg),
          unit: "pack",
          availableQuantity,
          extras: {
            bulkWeightKg: portion.weightKg,
            bulkSourceWeightKg: portion.weightKg,
            fishPricePerKg,
            category: catalogCategory(product, "Fish"),
            cuttingMethods: productCuttingMethods(product),
            ...catalogMedia(product),
            ...(portion.pieces ? { pieces: portion.pieces } : {}),
            ...(portion.serves ? { serves: portion.serves } : {}),
          },
        });
        if (option) options.push(option);
      }
      continue;
    }

    const quantity = preorder ? 30 : Math.floor(productStock);
    if (quantity <= 0) continue;
    const option = catalogOption({
      kind: preorder ? "preorder_product" : "product",
      itemId: `product:${id}`,
      productId: id,
      name,
      price: Number(product.price),
      unit: String(product.unit ?? "unit"),
      availableQuantity: quantity,
      extras: {
        category: catalogCategory(product, "Other"),
        cuttingMethods: productCuttingMethods(product),
        ...catalogMedia(product),
      },
    });
    if (option) options.push(option);
  }

  for (const combo of Array.isArray(combos) ? combos : []) {
    if (!combo?._id || combo.isArchived === true) continue;
    const includes = Array.isArray(combo.includes) ? combo.includes : [];
    if (includes.length === 0) continue;
    const allComponentsExist = includes.every((include) => {
      const rawId = include?.productId ?? include?.id ?? "";
      return productById.has(String(rawId?.$oid ?? rawId?._id ?? rawId));
    });
    if (!allComponentsExist) continue;

    const anyOutOfStock = includes.some((include) => {
      const rawId = include?.productId ?? include?.id ?? "";
      const product = productById.get(String(rawId?.$oid ?? rawId?._id ?? rawId));
      return !product || (Number(product.quantity) || 0) <= 0;
    });
    const orderable = preorder
      ? combo.isActive !== false || anyOutOfStock
      : combo.isActive !== false && stockForCombo(combo, productById) > 0;
    if (!orderable) continue;

    const option = catalogOption({
      kind: "combo",
      itemId: `combo:${String(combo._id)}`,
      productId: String(combo._id),
      name: String(combo.name ?? "Combo"),
      price: Number(combo.discountedPrice ?? combo.price) || 0,
      unit: String(combo.weight ?? ""),
      availableQuantity: preorder ? 30 : stockForCombo(combo, productById),
      extras: {
        isCombo: true,
        category: catalogCategory(combo, "Combos"),
        cuttingMethods: [],
        ...catalogMedia(combo),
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
