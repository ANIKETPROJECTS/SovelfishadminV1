import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPorterPayloadFromOrder,
  buildPorterPayloadFromOrders,
  validatePorterPayload,
} from "../src/services/porter-job-payload.mjs";

test("builds a normalized Porter payload from the saved order address", () => {
  const result = buildPorterPayloadFromOrder({
    _id: "order-1",
    customerName: "Aniket Sanjay Rane",
    phone: "+91 07507 219775",
    deliveryAddressDetail: {
      latitude: 19.211018,
      longitude: 72.959795,
      building: "Flat 101",
      street: "Greenwoods Road",
    },
  });

  assert.equal(result.valid, true);
  assert.deepEqual(result.payload, {
    Lat: "19.211018",
    Lng: "72.959795",
    House: "Flat 101, Greenwoods Road",
    RName: "Aniket Sanjay Rane",
    RPhone: "7507219775",
    UseMyNumber: false,
    SaveAs: "Home",
  });
});

test("builds an ordered multi-stop payload from several saved orders", () => {
  const result = buildPorterPayloadFromOrders([
    {
      _id: "order-1",
      orderId: "FTS-101",
      customerName: "First Customer",
      phone: "9999999999",
      deliveryAddressDetail: {
        latitude: 19.21,
        longitude: 72.95,
        building: "Flat 101",
      },
    },
    {
      _id: "order-2",
      orderId: "FTS-102",
      customerName: "Second Customer",
      phone: "8888888888",
      deliveryAddressDetail: {
        latitude: 19.22,
        longitude: 72.96,
        building: "Shop 2",
      },
    },
  ]);

  assert.equal(result.valid, true);
  assert.deepEqual(result.payload, {
    Stops: [
      {
        Lat: "19.21",
        Lng: "72.95",
        House: "Flat 101",
        RName: "First Customer",
        RPhone: "9999999999",
        UseMyNumber: false,
        SaveAs: "Home",
      },
      {
        Lat: "19.22",
        Lng: "72.96",
        House: "Shop 2",
        RName: "Second Customer",
        RPhone: "8888888888",
        UseMyNumber: false,
        SaveAs: "Home",
      },
    ],
  });
});

test("rejects a merged Porter payload with fewer than two stops", () => {
  const result = validatePorterPayload({ Stops: [] });
  assert.deepEqual(result, {
    valid: false,
    errorMessage: "A merged Porter booking needs at least two delivery stops.",
  });
});

test("identifies the order with an invalid merged stop", () => {
  const result = buildPorterPayloadFromOrders([
    {
      orderId: "FTS-101",
      customerName: "First Customer",
      phone: "9999999999",
      deliveryAddressDetail: { latitude: 19.21, longitude: 72.95, building: "Flat 101" },
    },
    {
      orderId: "FTS-102",
      customerName: "Second Customer",
      phone: "8888888888",
      deliveryAddressDetail: { building: "Shop 2" },
    },
  ]);
  assert.equal(result.valid, false);
  assert.equal(result.errorMessage, "FTS-102: Missing delivery coordinates");
});

test("records a failed, non-runnable result when saved coordinates are missing", () => {
  const result = buildPorterPayloadFromOrder({
    customerName: "Test Customer",
    phone: "9999999999",
    address: "Flat 101",
    deliveryAddressDetail: {},
  });

  assert.deepEqual(result, {
    valid: false,
    errorMessage: "Missing delivery coordinates",
  });
});

test("rejects coordinates outside geographic ranges", () => {
  const result = validatePorterPayload({
    Lat: 91,
    Lng: 72.9,
    House: "Flat 101",
    RName: "Test Customer",
    RPhone: "9999999999",
    UseMyNumber: false,
    SaveAs: "Home",
  });
  assert.equal(result.valid, false);
  assert.equal(result.errorMessage, "Invalid delivery coordinates.");
});

test("rejects shell-sensitive name and address characters", () => {
  for (const value of ["Customer & Son", "O'Neil", 'Customer "Name"', "Unit 2; echo bad", "Flat `5`"]) {
    const result = validatePorterPayload({
      Lat: 19.2,
      Lng: 72.9,
      House: value,
      RName: "Test Customer",
      RPhone: "9999999999",
      UseMyNumber: false,
      SaveAs: "Home",
    });
    assert.equal(result.valid, false, `${value} should not be accepted`);
  }
});

test("rejects payloads that would use the worker's phone number", () => {
  const result = validatePorterPayload({
    Lat: 19.2,
    Lng: 72.9,
    House: "Flat 101",
    RName: "Test Customer",
    RPhone: "9999999999",
    UseMyNumber: true,
    SaveAs: "Home",
  });
  assert.equal(result.valid, false);
  assert.match(result.errorMessage, /customer's phone number/);
});
