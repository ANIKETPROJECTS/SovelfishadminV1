const SAFE_NAME = /^[A-Za-z0-9 ,./-]+$/;
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

function validateStopPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "The job did not include a Porter booking payload.";
  }
  const lat = Number(payload.Lat);
  const lng = Number(payload.Lng);
  if (
    !Number.isFinite(lat) || lat < -90 || lat > 90 ||
    !Number.isFinite(lng) || lng < -180 || lng > 180
  ) return "Missing or invalid delivery coordinates.";

  const house = String(payload.House ?? "").trim();
  if (!house || house.length > 180 || CONTROL_CHARACTERS.test(house)) {
    return "House/address is missing, too long, or contains unsupported control characters.";
  }
  const recipientName = String(payload.RName ?? "").trim();
  if (!recipientName || recipientName.length > 80 || !SAFE_NAME.test(recipientName)) {
    return "Customer name is missing or contains unsupported characters.";
  }
  if (!/^\d{10}$/.test(String(payload.RPhone ?? ""))) {
    return "Customer phone must be exactly 10 digits.";
  }
  if (payload.UseMyNumber !== false || payload.SaveAs !== "Home") {
    return "The job contains an unsupported Porter booking option.";
  }
  return "";
}

export function validatePayload(payload) {
  if (Array.isArray(payload?.Stops)) {
    if (payload.Stops.length < 2) return "A merged Porter booking needs at least two delivery stops.";
    for (const [index, stop] of payload.Stops.entries()) {
      const invalid = validateStopPayload(stop);
      if (invalid) return `Stop ${index + 1}: ${invalid}`;
    }
    return "";
  }
  return validateStopPayload(payload);
}
