// Temporary diagnostic: instrument the driver used by both Mongoose and raw
// collection calls. Do not print filter values or arbitrary field names.
import mongoose from "mongoose";

const marker = Symbol.for("fishtokri.orderDeleteTrace");
const safeFields = new Set([
  "_id", "orderId", "isDeleted", "paymentStatus", "source",
  "pendingPaymentExpiresAt", "failedPaymentCleanupAt", "deletedAt",
  "ftwPaymentCleanupReason",
]);
const safeOperators = new Set([
  "$and", "$or", "$nor", "$eq", "$ne", "$in", "$nin", "$exists",
  "$lt", "$lte", "$gt", "$gte", "$not", "$regex", "$options",
]);

function safeFilter(value, depth = 0, allowValue = false) {
  if (depth > 8) return "[redacted]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => safeFilter(v, depth + 1, allowValue));
  if (value instanceof Date) return allowValue ? value.toISOString() : "[redacted]";
  if (value?._bsontype === "ObjectId") {
    return allowValue ? value.toHexString() : "[redacted]";
  }
  if (!value || typeof value !== "object") {
    if (!allowValue || (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean" && value !== null)) {
      return "[redacted]";
    }
    return typeof value === "string" ? value.slice(0, 100) : value;
  }
  if (value._bsontype) {
    return "[redacted]";
  }
  const result = {};
  for (const [key, child] of Object.entries(value).slice(0, 50)) {
    const isSafeField = safeFields.has(key);
    const isOperator = safeOperators.has(key);
    const safeKey = isSafeField || isOperator ? key : "[redacted-field]";
    if (isSafeField || isOperator) {
      result[safeKey] = safeFilter(child, depth + 1, isSafeField || (isOperator && allowValue));
    } else {
      result[safeKey] = "[redacted]";
    }
  }
  return result;
}

export function installOrderDeleteTrace(Collection) {
  const prototype = Collection.prototype;
  if (prototype[marker]) return;
  Object.defineProperty(prototype, marker, { value: true });

  for (const method of ["deleteOne", "deleteMany", "findOneAndDelete", "bulkWrite"]) {
    const original = prototype[method];
    if (typeof original !== "function") continue;
    prototype[method] = function (...args) {
      try {
        if (this.collectionName === "orders") {
          const filters = method === "bulkWrite"
            ? (Array.isArray(args[0]) ? args[0] : [])
                .filter((op) => op && (op.deleteOne || op.deleteMany))
                .map((op) => ({
                  method: op.deleteOne ? "deleteOne" : "deleteMany",
                  filter: safeFilter((op.deleteOne || op.deleteMany).filter),
                }))
            : null;
          if (method !== "bulkWrite" || filters.length) {
            // JSON encoding keeps each event on one line, including its stack.
            const stack = (new Error().stack ?? "").split("\n").slice(1)
              .filter((line) => /^\s*at /.test(line))
              .map((line) => line.replace(/(?:mongodb(?:\+srv)?:\/\/|https?:\/\/)\S+/gi, "[redacted-url]"));
            console.log("[ORDER-DELETE-TRACE] " + JSON.stringify({
              timestamp: new Date().toISOString(), method,
              filter: method === "bulkWrite" ? filters : safeFilter(args[0]), stack,
            }));
          }
        }
      } catch {
        // Diagnostics must never change the outcome of a database operation.
      }
      return original.apply(this, args);
    };
  }
  console.log("[ORDER-DELETE-TRACE] active");
}

installOrderDeleteTrace(mongoose.mongo.Collection);
