import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { installOrderDeleteTrace } from "../src/order-delete-trace.mjs";

test("traces delete calls and bulk deletes without exposing filter data", () => {
  const calls = [];
  class Collection {
    constructor(name) { this.collectionName = name; }
    deleteOne(...args) { calls.push(["deleteOne", ...args]); return "one"; }
    deleteMany(...args) { calls.push(["deleteMany", ...args]); return "many"; }
    findOneAndDelete(...args) { calls.push(["findOneAndDelete", ...args]); return "find"; }
    bulkWrite(...args) { calls.push(["bulkWrite", ...args]); return "bulk"; }
  }
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    installOrderDeleteTrace(Collection);
    installOrderDeleteTrace(Collection);
    const orders = new Collection("orders");
    const other = new Collection("products");
    assert.equal(orders.deleteOne({ orderId: "#FTW123", phone: "private-phone" }), "one");
    assert.equal(orders.deleteMany({ paymentStatus: "failed" }), "many");
    assert.equal(orders.findOneAndDelete({ _id: "private-id" }), "find");
    assert.equal(orders.bulkWrite([{ updateOne: { filter: {}, update: {} } }]), "bulk");
    assert.equal(orders.bulkWrite([{ deleteMany: { filter: { email: "private-email" } } }]), "bulk");
    other.deleteOne({ email: "private-email" });
  } finally {
    console.log = originalLog;
  }
  assert.equal(calls.length, 6);
  assert.equal(lines.filter((line) => line === "[ORDER-DELETE-TRACE] active").length, 1);
  const events = lines.filter((line) => line.startsWith("[ORDER-DELETE-TRACE] {"))
    .map((line) => JSON.parse(line.slice("[ORDER-DELETE-TRACE] ".length)));
  assert.deepEqual(events.map((event) => event.method),
    ["deleteOne", "deleteMany", "findOneAndDelete", "bulkWrite"]);
  assert.ok(events.every((event) => !Number.isNaN(Date.parse(event.timestamp)) && event.stack.length));
  const serializedEvents = JSON.stringify(events);
  assert.ok(!serializedEvents.includes("private-phone"));
  assert.ok(!serializedEvents.includes("private-email"));
  assert.ok(JSON.stringify(events).includes("#FTW123"));
});

test("installs on the MongoDB driver used by Mongoose", () => {
  assert.equal(mongoose.mongo.Collection.prototype[Symbol.for("fishtokri.orderDeleteTrace")], true);
});

test("captures a Mongoose model delete through the collection driver", async () => {
  class MockDriverCollection {
    constructor() { this.collectionName = "orders"; }
    async deleteOne(filter) { return { acknowledged: true, deletedCount: 0, filter }; }
  }
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  const connection = mongoose.createConnection();
  try {
    installOrderDeleteTrace(MockDriverCollection);
    const model = connection.model("TraceMock", new mongoose.Schema(
      { orderId: String }, { bufferCommands: false }
    ), "orders");
    model.collection.collection = new MockDriverCollection();
    model.collection.buffer = false;
    const result = await model.deleteOne({ orderId: "#FTW123" });
    assert.equal(result.acknowledged, true);
    assert.equal(lines.filter((line) => line.startsWith("[ORDER-DELETE-TRACE] {")).length, 1);
    assert.ok(lines.join("\n").includes("#FTW123"));
    assert.ok(!lines.join("\n").includes("private-phone"));
  } finally {
    console.log = originalLog;
    await connection.close();
  }
});
