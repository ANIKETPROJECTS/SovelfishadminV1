import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeProductAvailability,
  resolveProductAvailability,
} from "../src/services/product-availability.mjs";

test("availability reads explicit values before legacy status", () => {
  assert.equal(resolveProductAvailability({ isAvailable: false, status: "available" }), false);
  assert.equal(resolveProductAvailability({ isAvailable: true, status: "unavailable" }), true);
});

test("legacy unavailable and out-of-stock statuses remain unavailable", () => {
  assert.equal(resolveProductAvailability({ status: "unavailable" }), false);
  assert.equal(resolveProductAvailability({ status: "out_of_stock" }), false);
  assert.equal(resolveProductAvailability({ status: "available" }), true);
});

test("manual availability updates keep out-of-stock separate", () => {
  assert.deepEqual(normalizeProductAvailability("out_of_stock", false), {
    isAvailable: false,
    status: "unavailable",
  });
  assert.deepEqual(normalizeProductAvailability("out_of_stock", true), {
    isAvailable: true,
    status: "available",
  });
});
