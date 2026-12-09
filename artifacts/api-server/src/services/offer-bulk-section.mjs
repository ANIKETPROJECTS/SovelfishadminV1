import { randomUUID } from "node:crypto";

const fail = (errorMessage) => ({ valid: false, errorMessage });

export function normalizeOfferBulkItems(value) {
  if (!Array.isArray(value) || value.length === 0) {
    return fail("Bulk sections must include at least one product.");
  }

  const productIds = new Set();
  const optionIds = new Set();
  const normalized = [];

  for (const [index, rawItem] of value.entries()) {
    const productId = String(rawItem?.productId ?? "").trim();
    if (!productId) return fail(`Offer product ${index + 1} is missing its product ID.`);
    if (productIds.has(productId)) return fail("A product can only be selected once in a Bulk section.");
    productIds.add(productId);

    let priceOverride = null;
    if (rawItem?.priceOverride !== undefined && rawItem?.priceOverride !== null && rawItem?.priceOverride !== "") {
      priceOverride = Number(rawItem.priceOverride);
      if (!Number.isFinite(priceOverride) || priceOverride < 0) {
        return fail(`Offer price for product ${productId} must be a valid non-negative number.`);
      }
    }

    const rawCuttingOptions = rawItem?.cuttingOptions ?? [];
    if (!Array.isArray(rawCuttingOptions)) {
      return fail(`Custom cutting options for product ${productId} must be a list.`);
    }

    const rawWeightOptions = rawItem?.weightOptions ?? [];
    if (!Array.isArray(rawWeightOptions)) {
      return fail(`Weight options for product ${productId} must be a list.`);
    }

    const weightLabels = new Set();
    const weightOptions = [];
    for (const [optionIndex, rawOption] of rawWeightOptions.entries()) {
      const weight = String(rawOption?.weight ?? "").trim();
      if (!weight || weight.length > 80) {
        return fail(`Weight option ${optionIndex + 1} for product ${productId} needs a weight label of 1–80 characters.`);
      }
      const weightKey = weight.toLocaleLowerCase();
      if (weightLabels.has(weightKey)) {
        return fail(`Weight options for product ${productId} cannot have duplicate labels.`);
      }
      weightLabels.add(weightKey);

      const id = String(rawOption?.id ?? "").trim() || randomUUID();
      if (id.length > 100 || optionIds.has(id)) {
        return fail("Bulk option IDs must be unique and no longer than 100 characters.");
      }
      optionIds.add(id);

      let priceOverride = null;
      if (rawOption?.priceOverride !== undefined && rawOption?.priceOverride !== null && rawOption?.priceOverride !== "") {
        priceOverride = Number(rawOption.priceOverride);
        if (!Number.isFinite(priceOverride) || priceOverride < 0) {
          return fail(`Price for weight option "${weight}" on product ${productId} must be a valid non-negative number.`);
        }
      }

      const pieces = String(rawOption?.pieces ?? "").trim();
      const serves = String(rawOption?.serves ?? "").trim();
      if (pieces.length > 100 || serves.length > 100) {
        return fail(`Pieces and Serves details for weight option "${weight}" must be 100 characters or fewer.`);
      }
      weightOptions.push({ id, weight, priceOverride, pieces, serves });
    }

    const cuttingNames = new Set();
    const cuttingOptionIds = new Set();
    const cuttingOptions = [];
    for (const [optionIndex, rawOption] of rawCuttingOptions.entries()) {
      const name = String(rawOption?.name ?? "").trim();
      if (!name || name.length > 100) {
        return fail(`Custom cutting option ${optionIndex + 1} for product ${productId} needs a name of 1–100 characters.`);
      }
      const nameKey = name.toLocaleLowerCase();
      if (cuttingNames.has(nameKey)) {
        return fail(`Custom cutting options for product ${productId} cannot have duplicate names.`);
      }
      cuttingNames.add(nameKey);

      const id = String(rawOption?.id ?? "").trim() || randomUUID();
      if (id.length > 100 || optionIds.has(id) || cuttingOptionIds.has(id)) {
        return fail("Custom cutting option IDs must be unique and no longer than 100 characters.");
      }
      optionIds.add(id);
      cuttingOptionIds.add(id);

      const price = rawOption?.price === undefined || rawOption?.price === null || rawOption?.price === ""
        ? 0
        : Number(rawOption.price);
      if (!Number.isFinite(price) || price < 0) {
        return fail(`Price for custom cutting option "${name}" must be a valid non-negative number.`);
      }
      cuttingOptions.push({ id, name, price });
    }

    normalized.push({
      productId,
      priceOverride,
      isFree: rawItem?.isFree === true,
      weightOptions,
      cuttingOptions,
    });
  }

  if (normalized.some((item) => item.isFree) && !normalized.some((item) => !item.isFree)) {
    return fail("A Bulk section with a free product must also include at least one paid product.");
  }

  return { valid: true, items: normalized };
}
