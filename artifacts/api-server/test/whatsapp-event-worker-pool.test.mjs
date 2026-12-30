import test from "node:test";
import assert from "node:assert/strict";
import { runWhatsAppEventWorkerPool } from "../src/services/whatsapp-event-worker-pool.mjs";

test("different senders run concurrently while each sender stays ordered", async () => {
  const queue = [
    { id: "a-1", sender: "sender-a" },
    { id: "a-2", sender: "sender-a" },
    { id: "b-1", sender: "sender-b" },
  ];
  const started = [];
  let releaseFirstA;
  let markFirstAStarted;
  let markBStarted;
  const firstAStarted = new Promise((resolve) => { markFirstAStarted = resolve; });
  const bStarted = new Promise((resolve) => { markBStarted = resolve; });
  const blockFirstA = new Promise((resolve) => { releaseFirstA = resolve; });

  const run = runWhatsAppEventWorkerPool({
    maxEvents: 3,
    concurrency: 2,
    claimNext: async (activeSenders) => {
      const index = queue.findIndex((event) => !activeSenders.includes(event.sender));
      return index === -1 ? null : queue.splice(index, 1)[0];
    },
    processEvent: async (event) => {
      started.push(event.id);
      if (event.id === "a-1") {
        markFirstAStarted();
        await blockFirstA;
      }
      if (event.id === "b-1") markBStarted();
    },
  });

  await Promise.all([firstAStarted, bStarted]);
  assert.deepEqual(started, ["a-1", "b-1"]);
  releaseFirstA();
  assert.equal(await run, 3);
  assert.deepEqual(started.filter((id) => id.startsWith("a-")), ["a-1", "a-2"]);
  assert.deepEqual(queue, []);
});

test("worker pool respects the configured concurrency and event limit", async () => {
  const queue = Array.from({ length: 8 }, (_, index) => ({
    id: `event-${index}`,
    sender: `sender-${index}`,
  }));
  let running = 0;
  let maxRunning = 0;
  let processed = 0;

  const claimed = await runWhatsAppEventWorkerPool({
    maxEvents: 5,
    concurrency: 2,
    claimNext: async () => queue.shift() ?? null,
    processEvent: async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 2));
      processed++;
      running--;
    },
  });

  assert.equal(claimed, 5);
  assert.equal(processed, 5);
  assert.equal(maxRunning, 2);
  assert.equal(queue.length, 3);
});
