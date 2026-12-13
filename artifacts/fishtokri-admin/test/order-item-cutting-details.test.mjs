import test from "node:test";
import assert from "node:assert/strict";
import { getOrderItemCuttingDetails } from "../src/lib/order-item-cutting-details.mjs";

test("returns each combo component's selected cutting methods with its label", () => {
  const details = getOrderItemCuttingDetails({
    name: "Pomfret and Bombil combo",
    cuttingMethods: [],
    comboIncludes: [
      { label: "Pomfret (200up)", quantity: 1, cuttingMethods: ["Cleaned but whole"] },
      { label: "Bombil", quantity: 1, cuttingMethods: ["Just cleaned"] },
    ],
  });

  assert.deepEqual(details, [
    { label: "Pomfret (200up)", methods: ["Cleaned but whole"] },
    { label: "Bombil", methods: ["Just cleaned"] },
  ]);
});

test("keeps regular item cutting methods and omits unselected combo components", () => {
  assert.deepEqual(
    getOrderItemCuttingDetails({
      cuttingMethods: ["Curry cut", "Curry cut"],
      comboIncludes: [
        { label: "Prawns", cuttingMethods: [] },
        { label: "Pomfret", cuttingMethods: ["Cleaned", "Sliced"], quantity: 2 },
      ],
    }),
    [
      { label: "Pomfret × 2", methods: ["Cleaned", "Sliced"] },
      { label: "", methods: ["Curry cut"] },
    ],
  );
});
