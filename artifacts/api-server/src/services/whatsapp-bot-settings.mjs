const WHATSAPP_BOT_SETTING_ID = "order_bot";

export async function readWhatsAppBotEnabled(settings) {
  const setting = await settings.findOne({ _id: WHATSAPP_BOT_SETTING_ID });
  return typeof setting?.enabled === "boolean" ? setting.enabled : true;
}

export async function writeWhatsAppBotEnabled(settings, enabled) {
  if (typeof enabled !== "boolean") {
    throw new TypeError("WhatsApp bot enabled state must be a boolean.");
  }
  await settings.updateOne(
    { _id: WHATSAPP_BOT_SETTING_ID },
    { $set: { enabled, updatedAt: new Date() } },
    { upsert: true },
  );
  return enabled;
}

export async function runIfWhatsAppBotEnabled(settings, action) {
  if (!(await readWhatsAppBotEnabled(settings))) return false;
  await action();
  return true;
}
