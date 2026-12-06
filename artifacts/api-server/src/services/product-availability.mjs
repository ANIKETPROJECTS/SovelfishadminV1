export function resolveProductAvailability(product) {
  if (typeof product?.isAvailable === "boolean") {
    return product.isAvailable;
  }

  const status = String(product?.status ?? "available").trim().toLowerCase();
  return status !== "unavailable" && status !== "out_of_stock";
}

export function normalizeProductAvailability(status, isAvailable) {
  if (typeof isAvailable === "boolean") {
    return {
      isAvailable,
      status: isAvailable ? "available" : "unavailable",
    };
  }

  const normalizedStatus = String(status ?? "available").trim().toLowerCase() || "available";
  return {
    isAvailable: normalizedStatus !== "unavailable" && normalizedStatus !== "out_of_stock",
    status: normalizedStatus,
  };
}
