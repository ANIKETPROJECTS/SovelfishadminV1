export function buildAtWassupLiveChatUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;

  try {
    const base = new URL(value.trim());
    if (base.protocol !== "https:" || base.username || base.password) return null;
    return new URL("/live-chat", base.origin).toString();
  } catch {
    return null;
  }
}
