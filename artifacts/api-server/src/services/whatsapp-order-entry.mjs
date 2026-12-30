const LEGACY_CHAT_ORDER_STATES = new Set([
  "order_mode",
  "preorder_date",
  "categories",
  "products",
  "cutting_method",
  "quantity",
  "add_more",
  "area",
  "customer_name",
  "customer_email",
  "customer_dob",
  "address_label",
  "recipient_choice",
  "recipient_name",
  "recipient_phone",
  "building",
  "street",
  "pincode",
  "location",
  "confirm",
]);

export function isWhatsAppOrderStartCommand(command) {
  const normalized = String(command ?? "").trim().toLocaleLowerCase("en-IN");
  return ["order:start", "1", "order", "buy", "purchase"].includes(normalized)
    || normalized.startsWith("i want to order")
    || normalized.startsWith("i want to buy")
    || normalized.startsWith("buy ")
    || normalized.startsWith("order ");
}

export function isLegacyChatOrderState(state) {
  return LEGACY_CHAT_ORDER_STATES.has(String(state ?? ""));
}

export function createNormalWhatsAppOrderSession(session = {}) {
  return {
    ...session,
    orderType: "normal",
    preorderDate: undefined,
    cart: [],
  };
}
