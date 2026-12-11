const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phoneDigits = (value) => String(value ?? "").replace(/\D/g, "").slice(-10);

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

  for (const line of lines) {
    const quantityMatch = line.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*(kg|kgs|kilograms?|g|gm|gms|grams?|pcs?|pieces?|packets?|packs?)\b/i);
    if (!quantityMatch) continue;
    const normalizedLine = ` ${normalize(line)} `;
    const matches = products.filter((product) => {
      const productName = normalize(product.name);
      if (productName.length < 3) return false;
      return new RegExp(`(?:^| )${escapeRegExp(productName)}(?:s|es)?(?: |$)`).test(normalizedLine);
    });
    if (matches.length !== 1) {
      warnings.push(`Review item: ${line}${matches.length > 1 ? " (multiple catalog matches)" : " (no catalog match)"}`);
      continue;
    }
    const product = matches[0];
    const unit = quantityMatch[2].toLowerCase();
    const qty = Number(quantityMatch[1]);
    const kg = /^(kg|kgs|kilogram|kilograms)$/.test(unit) ? qty : /^(g|gm|gms|gram|grams)$/.test(unit) ? qty / 1000 : null;
    const productUnit = normalize(product.unit);
    if (product.wholeFishInventory === true || product.fishInventoryMode === "bulk_portions" || product.isCombo) {
      warnings.push(`Select weight or stock manually for ${line}.`);
      continue;
    }
    const productKgUnit = /^(kg|kgs|kilogram|kilograms|per kg)$/.test(productUnit);
    const countUnit = /^(pc|pcs|piece|pieces|pack|packs|packet|packets|per piece|per fish)$/.test(productUnit);
    if ((kg !== null && !productKgUnit) || (kg === null && !countUnit)) {
      warnings.push(`Check the unit and weight for ${line}; select it manually.`);
      continue;
    }
    const quantity = kg !== null ? kg : qty;
    if (!(quantity > 0) || (kg === null && !Number.isInteger(quantity))) {
      warnings.push(`Check the quantity for ${line}.`);
      continue;
    }
    if (items.some((item) => item.productId === String(product._id))) {
      warnings.push(`Repeated product requires review: ${line}`);
      continue;
    }
    if (!Number.isFinite(Number(product.quantity)) || Number(product.quantity) < quantity) {
      warnings.push(`Insufficient or unknown available stock for ${line}.`);
      continue;
    }
    const productName = normalize(product.name);
    const methodLines = lines.filter((entry) => new RegExp(`(?:^| )${escapeRegExp(productName)}(?:s|es)?(?: |$)`).test(` ${normalize(entry)} `));
    const methods = (Array.isArray(product.cuttingMethods) ? product.cuttingMethods : [])
      .map((method) => String(typeof method === "string" ? method : method?.name ?? "").trim())
      .filter((method) => method && methodLines.some((entry) => {
        const text = ` ${normalize(entry)} `;
        return new RegExp(`(?:^| )${escapeRegExp(normalize(method))}(?: |$)`).test(text);
      }));
    const uniqueMethods = [...new Set(methods)];
    if (uniqueMethods.length > 1) warnings.push(`Multiple cutting methods mentioned for ${product.name}; choose one manually.`);
    items.push({ productId: String(product._id), name: String(product.name), unit: String(product.unit ?? ""), price: Number(product.price) || 0, quantity, cuttingMethods: uniqueMethods.length === 1 ? uniqueMethods : [], line });
  }
  if (phones.length > 1) warnings.push("Multiple phone numbers found; select the customer manually.");
  if (areaMatches.length > 1) warnings.push("Multiple delivery areas matched; select the correct area manually.");
  if (lines.some((line) => /https?:\/\/.*(?:maps|goo\.gl)/i.test(line))) warnings.push("Map link found; verify and set the delivery pin manually.");
  if (lines.some((line) => /\b(?:cut|clean|devein|fillet|curry|steak)\b/i.test(line))) warnings.push("Cutting instructions found; review and select the appropriate cutting method manually.");
  return { phones, name, email, pincode, area, address, items, warnings };
}
