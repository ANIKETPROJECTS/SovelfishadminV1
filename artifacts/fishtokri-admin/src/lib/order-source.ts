export function orderSource(order: any): { source: string; campaign: string; category: "meta" | "direct" | "other" | null } {
  const id = String(order?.orderId ?? order?.invoiceNo ?? "").trim().replace(/^#+/, "").toUpperCase();
  if (!id.startsWith("FTW")) return { source: "", campaign: "", category: null };
  const source = String(order?.utm_source ?? order?.attribution?.utm_source ?? "").trim();
  const campaign = String(order?.utm_campaign ?? order?.attribution?.utm_campaign ?? "").trim();
  return { source, campaign, category: !source ? "direct" : source.toLowerCase() === "meta" ? "meta" : "other" };
}
