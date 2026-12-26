import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMetaCatalogProduct,
  createMetaCatalogDigest,
  createMetaCatalogRetailerId,
  resolveMetaCatalogImageUrl,
  resolveMetaCatalogProductLink,
  syncMetaCatalogProducts,
} from "../src/services/meta-whatsapp-catalog.mjs";

test("catalog retailer IDs are stable and separated by hub and order type", () => {
  const first = createMetaCatalogRetailerId("hub-1", "normal", "product:fish-1");
  assert.equal(first, createMetaCatalogRetailerId("hub-1", "normal", "product:fish-1"));
  assert.notEqual(first, createMetaCatalogRetailerId("hub-2", "normal", "product:fish-1"));
  assert.notEqual(first, createMetaCatalogRetailerId("hub-1", "preorder", "product:fish-1"));
  assert.match(first, /^fsx_[a-f0-9]{40}$/);
});

test("catalog product payload requires public image and link URLs", () => {
  const option = {
    optionKey: "product:fish-1",
    name: "Fresh fish",
    price: 450,
    unit: "kg",
    availableQuantity: 4,
    imageUrl: "/images/fish.jpg",
  };
  const payload = buildMetaCatalogProduct({
    option,
    subHubId: "hub-1",
    orderType: "normal",
    imageBaseUrl: "https://admin.example.com",
    productLink: "https://wa.me/919999999999",
  });

  assert.equal(payload.title, "Fresh fish");
  assert.equal(payload.price, "450.00 INR");
  assert.equal(payload.image_link, "https://admin.example.com/images/fish.jpg");
  assert.equal(payload.link, "https://wa.me/919999999999");
  assert.equal(payload.availability, "in stock");
  assert.equal(buildMetaCatalogProduct({
    option: { ...option, imageUrl: "" },
    subHubId: "hub-1",
    orderType: "normal",
    imageBaseUrl: "https://admin.example.com",
    productLink: "https://wa.me/919999999999",
  }), null);
  assert.equal(resolveMetaCatalogImageUrl("http://insecure.example/fish.jpg"), null);
  assert.equal(resolveMetaCatalogProductLink("", "+91 99999 99999"), "https://wa.me/919999999999");
});

test("catalog digest ignores input order but changes when a price changes", () => {
  const first = { id: "a", title: "Fish", price: "450.00 INR" };
  const second = { id: "b", title: "Prawns", price: "700.00 INR" };
  assert.equal(createMetaCatalogDigest([first, second]), createMetaCatalogDigest([second, first]));
  assert.notEqual(
    createMetaCatalogDigest([first, second]),
    createMetaCatalogDigest([first, { ...second, price: "710.00 INR" }]),
  );
});

test("Meta catalog sync uses items_batch and waits for completion", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const payload = calls.length === 1
      ? { handles: ["batch-handle"] }
      : { status: "finished", errors_total_count: 0 };
    return { ok: true, json: async () => payload };
  };
  const product = {
    id: "fsx_test",
    title: "Fresh fish",
    description: "Fish · kg",
    availability: "in stock",
    condition: "new",
    price: "450.00 INR",
    link: "https://wa.me/919999999999",
    image_link: "https://cdn.example.com/fish.jpg",
    brand: "Fresh Stock Xchange",
  };

  const result = await syncMetaCatalogProducts([product], {
    catalogId: "1928261248361456",
    accessToken: "test-token",
    fetchImpl,
    maxWaitMs: 5,
    pollIntervalMs: 1,
    sleep: async () => {},
  });

  assert.equal(result.status, "finished");
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/1928261248361456\/items_batch$/);
  assert.match(calls[1].url, /\/check_batch_request_status\?/);
  const requestBody = new URLSearchParams(calls[0].options.body);
  assert.equal(requestBody.get("allow_upsert"), "true");
  assert.equal(requestBody.get("item_type"), "PRODUCT_ITEM");
  assert.equal(JSON.parse(requestBody.get("requests"))[0].data.id, "fsx_test");
});

test("Meta catalog sync fails explicitly when Meta rejects a product batch", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    const payload = calls === 1
      ? { handles: ["batch-handle"] }
      : { status: "finished", errors_total_count: 1 };
    return { ok: true, json: async () => payload };
  };
  await assert.rejects(() => syncMetaCatalogProducts([{
    id: "fsx_test",
    title: "Fresh fish",
    price: "450.00 INR",
    image_link: "https://cdn.example.com/fish.jpg",
    link: "https://wa.me/919999999999",
  }], {
    catalogId: "1928261248361456",
    accessToken: "test-token",
    fetchImpl,
    maxWaitMs: 5,
    pollIntervalMs: 1,
    sleep: async () => {},
  }), /Meta rejected 1 catalog product updates/);
});
