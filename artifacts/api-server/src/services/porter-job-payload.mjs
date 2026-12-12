const SAFE_NAME = /^[A-Za-z0-9 ,./-]+$/;
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

function cleanText(value, label, maxLength, { allowSymbols = false } = {}) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return { value: "", error: `${label} is required.` };
  if (text.length > maxLength) return { value: "", error: `${label} is too long.` };
  if (CONTROL_CHARACTERS.test(text)) {
    return { value: "", error: `${label} contains unsupported control characters.` };
  }
  if (!allowSymbols && !SAFE_NAME.test(text)) {
    return {
      value: "",
      error: `${label} contains unsupported characters. Use letters, numbers, spaces, commas, hyphens, slashes, and periods.`,
    };
  }
  return { value: text, error: "" };
}

function normalizePhone(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 13 && digits.startsWith("910")) digits = digits.slice(3);
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^\d{10}$/.test(digits) ? digits : "";
}

function validCoordinates(latitudeValue, longitudeValue) {
  if (
    latitudeValue === undefined || latitudeValue === null || String(latitudeValue).trim() === "" ||
    longitudeValue === undefined || longitudeValue === null || String(longitudeValue).trim() === ""
  ) return null;
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  if (
    !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    !Number.isFinite(longitude) || longitude < -180 || longitude > 180
  ) return null;
  return { latitude, longitude };
}

function validatePorterStop(payload) {
  if (!payload || typeof payload !== "object") {
    return { valid: false, errorMessage: "Missing Porter booking details." };
  }

  const coordinates = validCoordinates(payload.Lat, payload.Lng);
  if (!coordinates) {
    const hasAnyCoordinate =
      payload.Lat !== undefined && payload.Lat !== null && String(payload.Lat).trim() !== "" ||
      payload.Lng !== undefined && payload.Lng !== null && String(payload.Lng).trim() !== "";
    return {
      valid: false,
      errorMessage: hasAnyCoordinate ? "Invalid delivery coordinates." : "Missing delivery coordinates",
    };
  }

  const house = cleanText(payload.House, "House/address", 180, { allowSymbols: true });
  if (house.error) return { valid: false, errorMessage: house.error };
  const recipientName = cleanText(payload.RName, "Customer name", 80);
  if (recipientName.error) return { valid: false, errorMessage: recipientName.error };
  const phone = normalizePhone(payload.RPhone);
  if (!phone) {
    return { valid: false, errorMessage: "Customer phone must normalize to exactly 10 digits." };
  }

  const saveAs = String(payload.SaveAs ?? "Home");
  if (saveAs !== "Home" || payload.UseMyNumber !== false) {
    return { valid: false, errorMessage: "The Porter job must use the Home label and the customer's phone number." };
  }

  return {
    valid: true,
    payload: {
      Lat: String(coordinates.latitude),
      Lng: String(coordinates.longitude),
      House: house.value,
      RName: recipientName.value,
      RPhone: phone,
      UseMyNumber: false,
      SaveAs: "Home",
    },
  };
}

export function validatePorterPayload(payload) {
  if (Array.isArray(payload?.Stops)) {
    if (payload.Stops.length < 2) {
      return { valid: false, errorMessage: "A merged Porter booking needs at least two delivery stops." };
    }
    const stops = [];
    for (const [index, stop] of payload.Stops.entries()) {
      const result = validatePorterStop(stop);
      if (!result.valid) {
        return { valid: false, errorMessage: `Stop ${index + 1}: ${result.errorMessage}` };
      }
      stops.push(result.payload);
    }
    return { valid: true, payload: { Stops: stops } };
  }
  return validatePorterStop(payload);
}

export function validatePorterJobPayload(payload, expectedStopCount) {
  const expected = Number(expectedStopCount);
  if (!Number.isInteger(expected) || expected < 1) {
    return { valid: false, errorMessage: "The Porter job has an invalid selected-order count." };
  }
  const actual = Array.isArray(payload?.Stops) ? payload.Stops.length : 1;
  if (actual !== expected) {
    return {
      valid: false,
      errorMessage: `Porter job has ${actual} stop${actual === 1 ? "" : "s"} for ${expected} selected order${expected === 1 ? "" : "s"}; it was not started.`,
    };
  }
  return validatePorterPayload(payload);
}

function buildPorterStopFromOrder(order) {
  const detail = order?.deliveryAddressDetail && typeof order.deliveryAddressDetail === "object"
    ? order.deliveryAddressDetail
    : {};
  const coordinates = validCoordinates(
    detail.latitude ?? detail.lat ?? order?.deliveryLatitude ?? order?.latitude,
    detail.longitude ?? detail.lng ?? order?.deliveryLongitude ?? order?.longitude,
  );
  if (!coordinates) {
    const hasAnyCoordinate =
      [
        detail.latitude,
        detail.lat,
        order?.deliveryLatitude,
        order?.latitude,
        detail.longitude,
        detail.lng,
        order?.deliveryLongitude,
        order?.longitude,
      ]
        .some((value) => value !== undefined && value !== null && String(value).trim() !== "");
    return {
      valid: false,
      errorMessage: hasAnyCoordinate ? "Invalid delivery coordinates." : "Missing delivery coordinates",
    };
  }

  const houseParts = [
    detail.building,
    detail.street,
    detail.landmark,
  ].map((part) => String(part ?? "").trim()).filter(Boolean);
  const houseSource = houseParts.length > 0
    ? houseParts.join(", ")
    : String(order?.address ?? "").trim();
  const recipientName = String(detail.name ?? detail.contactName ?? order?.customerName ?? "").trim();
  const phone = String(detail.phone ?? order?.phone ?? "").trim();

  return validatePorterPayload({
    Lat: coordinates.latitude,
    Lng: coordinates.longitude,
    House: houseSource,
    RName: recipientName,
    RPhone: phone,
    UseMyNumber: false,
    SaveAs: "Home",
  });
}

export function buildPorterPayloadFromOrder(order) {
  return buildPorterStopFromOrder(order);
}

export function buildPorterPayloadFromOrders(orders) {
  if (!Array.isArray(orders) || orders.length < 2) {
    return { valid: false, errorMessage: "Select at least two orders for a merged Porter booking." };
  }
  const stops = [];
  for (const [index, order] of orders.entries()) {
    const result = buildPorterStopFromOrder(order);
    if (!result.valid) {
      const orderNumber = String(order?.orderId ?? order?._id ?? index + 1);
      return { valid: false, errorMessage: `${orderNumber}: ${result.errorMessage}` };
    }
    stops.push(result.payload);
  }
  return validatePorterPayload({ Stops: stops });
}

export function validatePorterMergeSubHub(orders) {
  if (!Array.isArray(orders) || orders.length < 2) {
    return { valid: false, errorMessage: "Select at least two orders for a merged Porter booking." };
  }
  const pickupSubHubId = String(orders[0]?.subHubId ?? "").trim();
  if (!pickupSubHubId) {
    return { valid: false, errorMessage: "Every selected order must have a pickup sub-hub." };
  }
  if (orders.some((order) => String(order?.subHubId ?? "").trim() !== pickupSubHubId)) {
    return { valid: false, errorMessage: "All selected orders must share the same pickup sub-hub." };
  }
  return { valid: true, errorMessage: "" };
}
