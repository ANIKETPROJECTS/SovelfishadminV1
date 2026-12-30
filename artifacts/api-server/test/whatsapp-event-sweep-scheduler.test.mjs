import test from "node:test";
import assert from "node:assert/strict";
import { createWhatsAppEventSweepScheduler } from "../src/services/whatsapp-event-sweep-scheduler.mjs";

function createQueuedScheduler(sweepBatch, options = {}) {
  const jobs = [];
  const scheduler = createWhatsAppEventSweepScheduler({
    sweepBatch,
    batchLimit: options.batchLimit ?? 10,
    schedule: (callback) => jobs.push(callback),
    onError: options.onError,
  });
  return { jobs, scheduler };
}

test("new event sweeps are scheduled immediately and duplicate kicks coalesce", async () => {
  let calls = 0;
  const { jobs, scheduler } = createQueuedScheduler(async () => {
    calls++;
    return 1;
  });

  scheduler.request();
  scheduler.request();
  scheduler.request();
  assert.equal(jobs.length, 1);

  await jobs.shift()();
  assert.equal(calls, 1);
  assert.equal(jobs.length, 0);
});

test("a full event batch immediately schedules the next batch", async () => {
  let calls = 0;
  const { jobs, scheduler } = createQueuedScheduler(async () => {
    calls++;
    return calls === 1 ? 10 : 2;
  });

  scheduler.request();
  await jobs.shift()();
  assert.equal(jobs.length, 1);
  await jobs.shift()();
  assert.equal(calls, 2);
  assert.equal(jobs.length, 0);
});

test("a new event arriving during a sweep requests another immediate batch", async () => {
  let resolveSweep;
  let calls = 0;
  const { jobs, scheduler } = createQueuedScheduler(() => {
    calls++;
    if (calls > 1) return Promise.resolve(0);
    return new Promise((resolve) => {
      resolveSweep = resolve;
    });
  });

  scheduler.request();
  const firstRun = jobs.shift()();
  await Promise.resolve();
  scheduler.request();
  resolveSweep(1);
  await firstRun;

  assert.equal(jobs.length, 1);
  await jobs.shift()();
  assert.equal(calls, 2);
});

test("a failed sweep is logged and left for the recovery poll", async () => {
  const errors = [];
  const { jobs, scheduler } = createQueuedScheduler(
    async () => {
      throw new Error("database unavailable");
    },
    { onError: (error) => errors.push(error.message) },
  );

  scheduler.request();
  await jobs.shift()();
  assert.deepEqual(errors, ["database unavailable"]);
  assert.equal(jobs.length, 0);
});
