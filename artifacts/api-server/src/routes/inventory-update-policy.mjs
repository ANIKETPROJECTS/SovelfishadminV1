import { getTodayISODateIST } from "../lib/next-day-order.mjs";

/**
 * Classifies status-update inventory work before any database mutation.
 * Baseline protection blocks backfills and item reconciliation, but it must
 * never block the inverse of a deduction when an active order is cancelled.
 */
export function getInventoryUpdateAction({
  baselineProtected,
  wasDeducted,
  wasActive,
  wantsDeducted,
}) {
  if (wasDeducted && wasActive && !wantsDeducted) {
    return "restore";
  }
  if (baselineProtected) {
    return "skip";
  }
  if (!wasDeducted && wantsDeducted) {
    return "deduct";
  }
  if (wasDeducted && wantsDeducted) {
    return "reconcile";
  }
  return "unchanged";
}

/**
 * Recover only same-day FTW orders across an API restart. Older order dates
 * stay protected from historical backfills.
 */
export function isSameDayFtwOrder(order, now = new Date()) {
  const orderId = String(order?.orderId ?? "").trim().replace(/^#+/, "").toUpperCase();
  const match = orderId.match(/^FTW(\d{4})(\d{2})(\d{2})/);
  if (!match) return false;

  const createdAt = order?.createdAt instanceof Date
    ? order.createdAt
    : new Date(order?.createdAt ?? "");
  const nowDate = now instanceof Date ? now : new Date(now);
  if (
    !Number.isFinite(createdAt.getTime()) ||
    !Number.isFinite(nowDate.getTime())
  ) {
    return false;
  }

  const orderDate = `${match[1]}-${match[2]}-${match[3]}`;
  return getTodayISODateIST(createdAt) === orderDate &&
    getTodayISODateIST(nowDate) === orderDate;
}