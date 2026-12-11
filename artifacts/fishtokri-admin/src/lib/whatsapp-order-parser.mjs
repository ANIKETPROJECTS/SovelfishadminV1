const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phoneDigits = (value) => String(value ?? "").replace(/\D/g, "").slice(-10);
const productNamePattern = (name) => {
  const normalized = normalize(name);
  const singular = normalized.endsWith("s") && !normalized.endsWith("ss") ? normalized.slice(0, -1) : normalized;
  return new RegExp(`(?:^| )${escapeRegExp(singular)}(?:s|es)?(?: |$)`);
};
const quantityPattern = /(?:^|[\s:()\-])(\d+(?:\.\d+)?|½|half)\s*(kg|kgs|kilograms?|kilos?|g|gm|gms|grams?|pcs?|pieces?|packets?|packs?)\b/i;
const kgValue = (amount, unit) => /^(?:kg|kgs|kilograms?|kilos?)$/i.test(unit) ? amount : /^(?:g|gm|gms|grams?)$/i.test(unit) ? amount / 1000 : null;
const weightOf = (value) => {
  const match = String(value ?? "").match(/(\d+(?:\.\d+)?)\s*(kg|kgs|kilograms?|kilos?|g|gm|gms|grams?)\b/i);
  return match ? kgValue(Number(match[1]), match[2]) : null;
};

export function parseWhatsAppOrder(text, products, areas = []) {
  const lines = String(text ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const phones = [...new Set((String(text ?? "").match(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g) ?? []).map(phoneDigits))];
  const name = lines.map((line) => line.match(/^(?:customer\s*)?name\s*[:\-]\s*(.+)$/i)?.[1]?.trim()).find(Boolean) ?? "";
  const email = String(text ?? "").match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i)?.[0] ?? "";
  const pincode = String(text ?? "").match(/\b[1-9]\d{5}\b/)?.[0] ?? "";
  const areaMatches = areas.filter((area) => {
    const value = normalize(area.name);
    return value.length >= 3 && new RegExp(`(?:^| )${escapeRegExp(value)}(?: |$)`).test(normalize(text));
  });
  const area = areaMatches.length === 1 ? String(areaMatches[0].name) : "";
  const addressLines = lines.filter((line) =>
    /^(?:address|delivery address)\s*[:\-]/i.test(line) ||
    (/\b(?:flat|room|floor|building|bldg|wing|society|road|street|near|chawl|apartment|sector)\b/i.test(line) && !/https?:\/\//i.test(line))
  ).map((line) => line.replace(/^(?:address|delivery address)\s*[:\-]\s*/i, ""));
  const address = addressLines.join(", ");
  const items = [];
  const warnings = [];
  const methodNames = products.flatMap((product) => Array.isArray(product.cuttingMethods) ? product.cuttingMethods : [])
    .map((method) => normalize(typeof method === "string" ? method : method?.name ?? ""))
    .filter((method) => method.length >= 3);
  const cuttingInstructions = [...new Set(lines.filter((line) => {
    if (/https?:\/\//i.test(line)) return false;
    if (/\b(?:cut(?:ting|s)?|clean(?:ed|ing)?|de[\s-]?vein(?:ed|ing)?|fillet(?:ed|ing)?|steaks?|curry|descal(?:e|ed|ing)|skin(?:ned|less)?|boneless)\b/i.test(line)) return true;
    const normalizedLine = ` ${normalize(line)} `;
    return methodNames.some((method) => new RegExp(`(?:^| )${escapeRegExp(method)}(?: |$)`).test(normalizedLine));
  }))];

  const itemLines = lines.flatMap((line) => line.split(/\s*(?:,|;|\band\b|&)\s*(?=(?:\d+(?:\.\d+)?\s*(?:kg|g|gm|pcs?|pieces?|packs?)\b|[a-z][a-z ]{1,30}\s+\d+(?:\.\d+)?\s*(?:kg|g|gm|pcs?|pieces?|packs?)\b))/i));
  for (const line of itemLines) {
    const quantityMatch = line.match(quantityPattern);
    const normalizedLine = ` ${normalize(line)} `;
    let matches = products.filter((product) => {
      const productName = normalize(product.name);
      if (productName.length < 3) return false;
      return productNamePattern(productName).test(normalizedLine);
    });
    if (!quantityMatch) {
      if (matches.length && !/\b(?:cut|clean|devein|fillet|curry|steak)\b/i.test(line)) warnings.push(`Product mentioned without a clear quantity: ${line}`);
      continue;
    }
    if (!matches.length) {
      warnings.push(`Review item: ${line} (no catalog match)`);
      continue;
    }
    const unit = quantityMatch[2].toLowerCase();
    const qty = /^(?:half|½)$/i.test(quantityMatch[1]) ? 0.5 : Number(quantityMatch[1]);
    const kg = kgValue(qty, unit);
    if (matches.length > 1 && kg !== null) {
      const weightMatches = matches.filter((product) => {
        const weight = weightOf(product.netWeight || product.variantLabel || product.weight);
        return weight !== null && Math.abs(weight - kg) < 0.0005;
      });
      if (weightMatches.length === 1) matches = weightMatches;
    }
    if (matches.length !== 1) {
      warnings.push(`Review item: ${line} (multiple catalog matches)`);
      continue;
    }
    const product = matches[0];
    const productUnit = normalize(product.unit);
    let quantity;
    let itemDetails = {};
    let itemName = String(product.name);
    let itemUnit = String(product.unit ?? "");
    let itemPrice = Number(product.price) || 0;
    if (product.fishInventoryMode === "bulk_portions") {
      const options = (Array.isArray(product.bulkSaleOptions) ? product.bulkSaleOptions : [])
        .filter((option) => Number.isFinite(Number(option.weightKg)) && Number(option.weightKg) > 0);
      if (kg === null || !(kg > 0) || Math.abs(kg * 1000 - Math.round(kg * 1000)) > 1e-7 || !options.length) {
        warnings.push(`Check the weight and available portion options for ${line}.`);
        continue;
      }
      const exactOptions = options.filter((option) => Math.abs(Number(option.weightKg) - kg) < 1e-9);
      if (exactOptions.length > 1) {
        warnings.push(`Multiple matching weight options for ${line}; select one manually.`);
        continue;
      }
      const option = exactOptions[0] ?? [...options].sort((a, b) =>
        Math.abs(Number(a.weightKg) - kg) - Math.abs(Number(b.weightKg) - kg) || Number(a.weightKg) - Number(b.weightKg)
      )[0];
      const sourceWeight = Number(option.weightKg);
      const isOverride = exactOptions.length === 0;
      const pricePerKg = Number(product.fishPricePerKg) > 0 ? Number(product.fishPricePerKg) : Number(option.price) / sourceWeight;
      const packMatch = line.match(/\b(\d+)\s*(?:x|×)\s*(?=\d)/i);
      quantity = packMatch ? Number(packMatch[1]) : 1;
      if (!(quantity > 0) || !Number.isFinite(Number(product.quantity)) || Number(product.quantity) + 1e-9 < kg * quantity ||
          (!isOverride && (!Number.isFinite(Number(option.availableQuantity)) || Number(option.availableQuantity) < quantity))) {
        warnings.push(`Insufficient or unknown available stock for ${line}.`);
        continue;
      }
      if (!Number.isFinite(pricePerKg) || pricePerKg <= 0) {
        warnings.push(`Check the price per kilogram for ${line}.`);
        continue;
      }
      const formattedWeight = kg < 1 ? `${Math.round(kg * 1000)} g` : `${kg} kg`;
      itemName = `${product.name} (${isOverride ? formattedWeight : option.weightLabel || formattedWeight})`;
      itemUnit = "pack";
      itemPrice = isOverride ? Math.round(kg * pricePerKg) : Number(option.price) || 0;
      itemDetails = {
        bulkWeightKg: kg,
        bulkSourceWeightKg: sourceWeight,
        bulkPricePerKg: pricePerKg,
        bulkBaseName: String(product.name),
        bulkWeightStepGrams: "",
        posWeightOverride: isOverride,
      };
    } else if (product.wholeFishInventory === true || product.isCombo) {
      warnings.push(`Select fish batch or combo manually for ${line}.`);
      continue;
    } else {
    const productKgUnit = /^(kg|kgs|kilogram|kilograms|per kg)$/.test(productUnit);
    const countUnit = /^(pc|pcs|piece|pieces|pack|packs|packet|packets|per piece|per fish)$/.test(productUnit);
    const variantWeight = weightOf(product.netWeight || product.variantLabel || product.weight);
    if (kg !== null && variantWeight !== null && Math.abs(kg - variantWeight) < 0.0005) {
      quantity = 1;
      itemName = product.variantLabel ? `${product.name} (${product.variantLabel})` : String(product.name);
    } else if ((kg !== null && !productKgUnit) || (kg === null && !countUnit) || (kg !== null && variantWeight !== null && !productKgUnit)) {
      warnings.push(`Check the unit and weight for ${line}; select it manually.`);
      continue;
    } else {
      quantity = kg !== null ? kg : qty;
    }
    if (!(quantity > 0) || (kg === null && !Number.isInteger(quantity))) {
      warnings.push(`Check the quantity for ${line}.`);
      continue;
    }
    if (!Number.isFinite(Number(product.quantity)) || Number(product.quantity) < quantity) {
      warnings.push(`Insufficient or unknown available stock for ${line}.`);
      continue;
    }
    }
    if (items.some((item) => item.productId === String(product._id))) {
      warnings.push(`Repeated product requires review: ${line}`);
      continue;
    }
    const productName = normalize(product.name);
    const methodLines = lines.filter((entry) => productNamePattern(productName).test(` ${normalize(entry)} `));
    const methods = (Array.isArray(product.cuttingMethods) ? product.cuttingMethods : [])
      .map((method) => String(typeof method === "string" ? method : method?.name ?? "").trim())
      .filter((method) => method && methodLines.some((entry) => {
        const text = ` ${normalize(entry)} `;
        return new RegExp(`(?:^| )${escapeRegExp(normalize(method))}(?: |$)`).test(text);
      }));
    const uniqueMethods = [...new Set(methods)];
    if (uniqueMethods.length > 1) warnings.push(`Multiple cutting methods mentioned for ${product.name}; choose one manually.`);
    items.push({ productId: String(product._id), name: itemName, unit: itemUnit, price: itemPrice, quantity, cuttingMethods: uniqueMethods.length === 1 ? uniqueMethods : [], ...itemDetails, line });
  }
  if (phones.length > 1) warnings.push("Multiple phone numbers found; select the customer manually.");
  if (areaMatches.length > 1) warnings.push("Multiple delivery areas matched; select the correct area manually.");
  if (cuttingInstructions.length) warnings.push("Cutting instructions will also be added to order notes; review the selected cutting method.");
  return { phones, name, email, pincode, area, address, items, cuttingInstructions, warnings };
}
