import { Router } from "express";
import { requireAuth, requireMasterAdmin } from "../middlewares/auth.js";
import {
  listPhonePeTransactions,
  PhonePeTransactionsError,
} from "../services/phonepe-transactions.js";

const router = Router();

router.use(requireAuth as any);
router.use(requireMasterAdmin as any);

function parseInteger(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

// GET /api/phonepe-transactions?from=<epoch-seconds>&to=<epoch-seconds>&size=25
router.get("/phonepe-transactions", async (req, res) => {
  const from = parseInteger(req.query.from);
  const to = parseInteger(req.query.to);
  const size = req.query.size === undefined ? 25 : parseInteger(req.query.size);
  const cursorTimestamp = req.query.searchAfterTimestamp === undefined
    ? undefined
    : parseInteger(req.query.searchAfterTimestamp);
  const cursorTransactionId = req.query.searchAfterTransactionId;

  if (from === null || to === null) {
    res.status(400).json({ message: "Valid from and to timestamps are required." });
    return;
  }
  if (from > to) {
    res.status(400).json({ message: "The start time must be before the end time." });
    return;
  }
  if (size === null || size < 1 || size > 100) {
    res.status(400).json({ message: "size must be between 1 and 100." });
    return;
  }
  if (
    cursorTimestamp === null ||
    (cursorTimestamp === undefined) !== (cursorTransactionId === undefined) ||
    (cursorTransactionId !== undefined && typeof cursorTransactionId !== "string")
  ) {
    res.status(400).json({ message: "Both transaction cursor values must be provided together." });
    return;
  }

  try {
    const result = await listPhonePeTransactions({
      from,
      to,
      size,
      ...(cursorTimestamp !== undefined && typeof cursorTransactionId === "string"
        ? {
            searchAfter: {
              timestamp: cursorTimestamp,
              transactionId: cursorTransactionId,
            },
          }
        : {}),
    });
    res.json(result);
  } catch (error) {
    if (error instanceof PhonePeTransactionsError && error.configurationError) {
      res.json({ configured: false, message: error.message });
      return;
    }
    if (error instanceof PhonePeTransactionsError) {
      res.status(error.statusCode).json({ message: error.message });
      return;
    }
    req.log?.error({ err: error }, "Could not load PhonePe transactions");
    res.status(502).json({ message: "Could not load PhonePe transactions." });
  }
});

export default router;
