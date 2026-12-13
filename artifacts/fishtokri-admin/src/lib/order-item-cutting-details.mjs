function normalizeMethods(value) {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(
    value.map((method) => String(method ?? "").trim()).filter(Boolean),
  ));
}

export function getOrderItemCuttingDetails(item) {
  if (!item || typeof item !== "object") return [];

  const details = [];
  const comboIncludes = Array.isArray(item.comboIncludes) ? item.comboIncludes : [];

  comboIncludes.forEach((include, index) => {
    const methods = normalizeMethods(include?.cuttingMethods);
    if (methods.length === 0) return;

    const baseLabel = String(
      include?.label ?? include?.productName ?? include?.name ?? "",
    ).trim() || `Combo component ${index + 1}`;
    const quantity = Number(include?.quantity);
    const label = quantity > 1 ? `${baseLabel} × ${quantity}` : baseLabel;
    details.push({ label, methods });
  });

  const directMethods = normalizeMethods(item.cuttingMethods);
  if (directMethods.length > 0) details.push({ label: "", methods: directMethods });

  return details;
}
