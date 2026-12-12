import test from "node:test";
import assert from "node:assert/strict";
import { validatePayload } from "../payload-validation.mjs";

function validStop(overrides = {}) {
  return {
    Lat: "19.2",
    Lng: "72.9",
    House: "Flat 5",
    RName: "Test Customer",
    RPhone: "9999999999",
    UseMyNumber: false,
    SaveAs: "Home",
    ...overrides,
  };
}

test("worker accepts and preserves punctuation and Unicode in addresses", () => {
  const address = `Flat #A-4 @ Lakeside, $5 & O'Reilly; "Near Café" + 10%`;
  const payload = validStop({ House: address });

  assert.equal(validatePayload(payload), "");
  assert.equal(payload.House, address);
});

test("worker rejects control characters and overlong addresses", () => {
  assert.match(validatePayload(validStop({ House: "Flat\u0000 5" })), /control characters/);
  assert.match(validatePayload(validStop({ House: "x".repeat(181) })), /too long/);
});

test("worker continues validating names and booking options", () => {
  assert.match(validatePayload(validStop({ RName: "O'Neil" })), /Customer name/);
  assert.match(validatePayload(validStop({ UseMyNumber: true })), /unsupported Porter booking option/);
});
