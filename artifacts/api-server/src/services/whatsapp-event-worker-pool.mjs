export async function runWhatsAppEventWorkerPool({
  claimNext,
  processEvent,
  maxEvents = 50,
  concurrency = 10,
}) {
  const eventLimit = Math.max(1, Math.trunc(Number(maxEvents) || 1));
  const workerCount = Math.max(1, Math.min(eventLimit, Math.trunc(Number(concurrency) || 1)));
  const activeSenders = new Set();
  let claimedCount = 0;
  let claimTail = Promise.resolve();

  async function claimOne() {
    let unlock;
    const previousClaim = claimTail;
    claimTail = new Promise((resolve) => {
      unlock = resolve;
    });
    await previousClaim;

    try {
      if (claimedCount >= eventLimit) return null;
      const event = await claimNext([...activeSenders]);
      if (!event) return null;
      activeSenders.add(String(event.sender ?? ""));
      claimedCount++;
      return event;
    } finally {
      unlock();
    }
  }

  async function worker(firstEvent = null) {
    let event = firstEvent ?? await claimOne();
    while (event) {
      const sender = String(event.sender ?? "");
      try {
        await processEvent(event);
      } finally {
        activeSenders.delete(sender);
      }
      event = await claimOne();
    }
  }

  const firstEvent = await claimOne();
  if (!firstEvent) return 0;
  const results = await Promise.allSettled(
    [
      worker(firstEvent),
      ...Array.from({ length: workerCount - 1 }, () => worker()),
    ],
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
  return claimedCount;
}
