export function createWhatsAppEventSweepScheduler({
  sweepBatch,
  batchLimit,
  schedule = (callback) => setImmediate(callback),
  onError = () => {},
}) {
  let running = false;
  let scheduled = false;
  let pending = false;

  function request() {
    if (running) {
      pending = true;
      return;
    }
    if (scheduled) return;

    scheduled = true;
    schedule(() => {
      scheduled = false;
      if (running) {
        pending = true;
        return;
      }

      running = true;
      let claimedCount = 0;
      return Promise.resolve()
        .then(() => sweepBatch())
        .then((count) => {
          claimedCount = Math.max(0, Math.trunc(Number(count) || 0));
        })
        .catch((error) => {
          try {
            onError(error);
          } catch {
            // Keep scheduler state healthy even if logging fails.
          }
        })
        .finally(() => {
          running = false;
          const shouldContinue = pending || claimedCount >= batchLimit;
          pending = false;
          if (shouldContinue) request();
        });
    });
  }

  return { request };
}
