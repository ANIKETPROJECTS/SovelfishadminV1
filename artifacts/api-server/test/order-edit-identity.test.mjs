import test from "node:test";
import assert from "node:assert/strict";
import { deliveryConversionStatus, customerChangeConflict } from "../src/services/order-edit-identity.mjs";

test("takeaway-to-delivery edits return takeaway status to pending", () => {
  assert.equal(deliveryConversionStatus({ deliveryType: "takeaway", status: "takeaway" }, "delivery", undefined), "pending");
  assert.equal(deliveryConversionStatus({ deliveryType: "takeaway", status: "cancelled" }, "delivery", undefined), undefined);
  assert.equal(deliveryConversionStatus({ deliveryType: "delivery", status: "confirmed" }, "delivery", undefined), undefined);
  assert.equal(deliveryConversionStatus({ deliveryType: "takeaway", status: "takeaway" }, "delivery", "confirmed"), "confirmed");
});

test("customer replacement guards wallet and coupon ownership", () => {
  assert.equal(customerChangeConflict({ customerId: "a", payments: [] }, "b", [], false), null);
  assert.match(customerChangeConflict({ customerId: "a", payments: [{ mode: "wallet", amount: 5 }] }, "b", [], false), /wallet/);
  assert.match(customerChangeConflict({ customerId: "a", couponIds: ["c"] }, "b", [], false), /coupons/);
  assert.equal(customerChangeConflict({ customerId: "a", couponIds: ["c"] }, "a", [], false), null);
  assert.equal(customerChangeConflict({ customerId: "a", payments: [] }, null, [], false), null);
});
