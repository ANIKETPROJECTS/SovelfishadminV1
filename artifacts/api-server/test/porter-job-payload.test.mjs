import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPorterPayloadFromOrder,
  buildPorterPayloadFromOrders,
  validatePorterJobPayload,
  validatePorterMergeSubHub,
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

test("uses legacy top-level coordinates for single and merged orders", () => {
  const first = buildPorterPayloadFromOrder({
    orderId: "FTS-201",
    latitude: 19.23,
    longitude: 72.97,
    address: "Flat 201",
    customerName: "First Customer",
    phone: "9999999999",
  });
  const merged = buildPorterPayloadFromOrders([
    {
      orderId: "FTS-201",
      latitude: 19.23,
      longitude: 72.97,
      address: "Flat 201",
      customerName: "First Customer",
      phone: "9999999999",
    },
    {
      orderId: "FTS-202",
      deliveryLatitude: 19.24,
      deliveryLongitude: 72.98,
      address: "Flat 202",
      customerName: "Second Customer",
      phone: "8888888888",
    },
  ]);

  assert.equal(first.valid, true);
  assert.equal(first.payload.Lat, "19.23");
  assert.equal(first.payload.Lng, "72.97");
  assert.equal(merged.valid, true);
  assert.deepEqual(
    merged.payload.Stops.map(({ Lat, Lng }) => [Lat, Lng]),
    [["19.23", "72.97"], ["19.24", "72.98"]],
  );
});

test("rejects a merged Porter payload with fewer than two stops", () => {
  const result = validatePorterPayload({ Stops: [] });
  assert.deepEqual(result, {
    valid: false,
    errorMessage: "A merged Porter booking needs at least two delivery stops.",
  });
});

test("refuses to run a one-stop payload for a two-order Porter job", () => {
  const payload = {
    Lat: "19.21",
    Lng: "72.95",
    House: "Flat 101",
    RName: "Test Customer",
    RPhone: "9999999999",
    UseMyNumber: false,
    SaveAs: "Home",
  };
  const result = validatePorterJobPayload(payload, 2);

  assert.deepEqual(result, {
    valid: false,
    errorMessage: "Porter job has 1 stop for 2 selected orders; it was not started.",
  });
});

test("accepts a merged Porter payload only when stops match selected orders", () => {
  const built = buildPorterPayloadFromOrders([
    {
      customerName: "First Customer",
      phone: "9999999999",
      deliveryAddressDetail: { latitude: 19.21, longitude: 72.95, building: "Flat 101" },
    },
    {
      customerName: "Second Customer",
      phone: "8888888888",
      deliveryAddressDetail: { latitude: 19.22, longitude: 72.96, building: "Flat 202" },
    },
  ]);
  assert.equal(built.valid, true);
  assert.equal(validatePorterJobPayload(built.payload, 2).valid, true);
  assert.equal(
    validatePorterJobPayload(built.payload, 1).errorMessage,
    "Porter job has 2 stops for 1 selected order; it was not started.",
  );
});

test("allows Porter merges across dates and delivery windows when pickup sub-hub matches", () => {
  const result = validatePorterMergeSubHub([
    {
      subHubId: "airoli",
      deliveryDate: "2026-12-09",
      scheduleType: "instant",
      timeslotStart: "09:00",
      timeslotEnd: "10:00",
    },
    {
      subHubId: "airoli",
      deliveryDate: "2026-12-12",
      scheduleType: "standard",
      timeslotStart: "18:00",
      timeslotEnd: "20:00",
    },
  ]);

  assert.deepEqual(result, { valid: true, errorMessage: "" });
});

test("rejects Porter merges across pickup sub-hubs", () => {
  const result = validatePorterMergeSubHub([
    { subHubId: "airoli", deliveryDate: "2026-12-09" },
    { subHubId: "thane", deliveryDate: "2026-12-12" },
  ]);

  assert.deepEqual(result, {
    valid: false,
    errorMessage: "All selected orders must share the same pickup sub-hub.",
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

test("builds and preserves punctuation and Unicode in Porter addresses", () => {
  const building = "Flat #A-4 @ Lakeside";
  const street = `O'Reilly $5 & Co; "Near Café" + 10%`;
  const result = buildPorterPayloadFromOrder({
    customerName: "Test Customer",
    phone: "9999999999",
    deliveryAddressDetail: {
      latitude: 19.2,
      longitude: 72.9,
      building,
      street,
    },
  });

  assert.equal(result.valid, true);
  assert.equal(result.payload.House, `${building}, ${street}`);
});

test("continues rejecting unsupported recipient-name characters", () => {
  for (const value of ["Customer & Son", "O'Neil", 'Customer "Name"', "Unit 2; echo bad", "Flat `5`"]) {
    const result = validatePorterPayload({
      Lat: 19.2,
      Lng: 72.9,
      House: "Flat 5",
      RName: value,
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
