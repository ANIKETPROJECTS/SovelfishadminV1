import { Router, type IRouter } from "express";
import mongoose from "mongoose";
import { mongoose as mainMongoose } from "../db/index.js";
import { SubHub } from "../db/models/sub-hub.js";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { requireAuth } from "../middlewares/auth.js";
import { canAccessSubHub, loadScope, type ScopedRequest } from "../middlewares/scope.js";

const router: IRouter = Router();
router.use(requireAuth as any);
router.use(loadScope as any);

const entrySchema = new mainMongoose.Schema(
  {
    subHubId: { type: String, required: true, index: true },
    subHubName: { type: String, default: "" },
    productId: { type: String, required: true, index: true },
    productName: { type: String, required: true },
    productUnit: { type: String, default: "" },
    purchaseDate: { type: String, required: true, index: true },
    quantity: { type: Number, required: true, min: 0.0001 },
    purchasePrice: { type: Number, required: true, min: 0 },
    notes: { type: String, default: "" },
    createdByName: { type: String, default: "" },
    createdByEmail: { type: String, default: "" },
  },
  { timestamps: true, collection: "reference_purchase_history" },
);

entrySchema.index({ subHubId: 1, purchaseDate: -1, createdAt: -1 });

function getEntryModel() {
  return mainMongoose.models.ReferencePurchaseHistory ??
    mainMongoose.model("ReferencePurchaseHistory", entrySchema);
}

function validDateOnly(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? value
    : null;
}

function positiveNumber(value: unknown): number | null {
  if (value === "" || value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function nonNegativeNumber(value: unknown): number | null {
  if (value === "" || value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function getSubHubContext(subHubId: string, req: ScopedRequest, res: any) {
  if (!mongoose.isValidObjectId(subHubId)) {
    res.status(400).json({ error: "ValidationError", message: "A valid sub-hub is required" });
    return null;
  }
  if (!canAccessSubHub(req.scope, subHubId)) {
    res.status(403).json({ error: "Forbidden", message: "You do not have access to this sub-hub" });
    return null;
  }
  const subHub = await SubHub.findById(subHubId).lean();
  if (!subHub) {
    res.status(404).json({ error: "NotFound", message: "Sub-hub not found" });
    return null;
  }
  if (!subHub.dbName) {
    res.status(400).json({ error: "NoDB", message: "This sub-hub has no linked product database" });
    return null;
  }
  const connection = await getSubHubDbConnection(subHub.dbName);
  return { subHub, products: connection.db!.collection("products") };
}

async function resolveProduct(productId: unknown, products: any, res: any) {
  const id = typeof productId === "string" ? productId : "";
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ error: "ValidationError", message: "Select a valid product" });
    return null;
  }
  const product = await products.findOne({
    _id: new mongoose.Types.ObjectId(id),
    isDailyWholeFish: { $ne: true },
  });
  if (!product) {
    res.status(404).json({ error: "NotFound", message: "The selected product no longer exists in this sub-hub" });
    return null;
  }
  const variant = String(
    product.netWeight ||
    product.variantLabel ||
    product.weight ||
    product.grossWeight ||
    "",
  ).trim();
  return {
    id,
    name: variant ? `${product.name} (${variant})` : String(product.name ?? "Unnamed product"),
    unit: String(product.unit ?? ""),
  };
}

function getEntryId(value: string) {
  return mongoose.isValidObjectId(value) ? new mongoose.Types.ObjectId(value) : null;
}

router.get("/", async (req, res) => {
  try {
    const subHubId = String(req.query.subHubId ?? "");
    const ctx = await getSubHubContext(subHubId, req as ScopedRequest, res);
    if (!ctx) return;

    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 20)));
    const filter: Record<string, any> = { subHubId };
    const from = req.query.from == null ? "" : String(req.query.from);
    const to = req.query.to == null ? "" : String(req.query.to);
    if (from && !validDateOnly(from)) {
      res.status(400).json({ error: "ValidationError", message: "Invalid start date" });
      return;
    }
    if (to && !validDateOnly(to)) {
      res.status(400).json({ error: "ValidationError", message: "Invalid end date" });
      return;
    }
    if (from && to && from > to) {
      res.status(400).json({ error: "ValidationError", message: "Start date must not be after end date" });
      return;
    }
    if (from || to) {
      filter.purchaseDate = {
        ...(from ? { $gte: from } : {}),
        ...(to ? { $lte: to } : {}),
      };
    }
    if (req.query.productId) {
      filter.productId = String(req.query.productId);
    }
    const search = String(req.query.search ?? "").trim().slice(0, 100);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ productName: pattern }, { notes: pattern }];
    }

    const Entry = getEntryModel() as any;
    const [purchases, total, spendResult] = await Promise.all([
      Entry.find(filter).sort({ purchaseDate: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Entry.countDocuments(filter),
      Entry.aggregate([
        { $match: filter },
        { $group: { _id: null, totalSpend: { $sum: { $multiply: ["$quantity", "$purchasePrice"] } } } },
      ]),
    ]);

    res.json({
      purchases,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      totalSpend: Number(spendResult[0]?.totalSpend ?? 0),
      subHub: { id: String(ctx.subHub._id), name: ctx.subHub.name },
    });
  } catch (err) {
    req.log?.error({ err }, "Failed to load purchase history");
    res.status(500).json({ error: "InternalError", message: "Failed to load purchase history" });
  }
});

router.post("/", async (req, res) => {
  try {
    const subHubId = String(req.body?.subHubId ?? "");
    const ctx = await getSubHubContext(subHubId, req as ScopedRequest, res);
    if (!ctx) return;
    const product = await resolveProduct(req.body?.productId, ctx.products, res);
    if (!product) return;

    const purchaseDate = validDateOnly(req.body?.purchaseDate);
    const quantity = positiveNumber(req.body?.quantity);
    const purchasePrice = nonNegativeNumber(req.body?.purchasePrice);
    if (!purchaseDate || quantity == null || purchasePrice == null) {
      res.status(400).json({
        error: "ValidationError",
        message: "Enter a valid purchase date, a quantity greater than zero, and a non-negative price",
      });
      return;
    }

    const Entry = getEntryModel() as any;
    const entry = await Entry.create({
      subHubId,
      subHubName: String(ctx.subHub.name ?? ""),
      productId: product.id,
      productName: product.name,
      productUnit: product.unit,
      purchaseDate,
      quantity,
      purchasePrice,
      notes: String(req.body?.notes ?? "").trim().slice(0, 1000),
      createdByName: String((req as ScopedRequest).admin?.email ?? ""),
      createdByEmail: String((req as ScopedRequest).admin?.email ?? ""),
    });
    res.status(201).json({ purchase: entry });
  } catch (err) {
    req.log?.error({ err }, "Failed to save purchase history entry");
    res.status(500).json({ error: "InternalError", message: "Failed to save purchase history entry" });
  }
});

router.put("/:purchaseId", async (req, res) => {
  try {
    const entryId = getEntryId(req.params.purchaseId);
    if (!entryId) {
      res.status(400).json({ error: "ValidationError", message: "Invalid purchase entry" });
      return;
    }
    const Entry = getEntryModel() as any;
    const existing = await Entry.findById(entryId).lean();
    if (!existing) {
      res.status(404).json({ error: "NotFound", message: "Purchase entry not found" });
      return;
    }
    const ctx = await getSubHubContext(String(existing.subHubId), req as ScopedRequest, res);
    if (!ctx) return;
    const product = await resolveProduct(req.body?.productId, ctx.products, res);
    if (!product) return;

    const purchaseDate = validDateOnly(req.body?.purchaseDate);
    const quantity = positiveNumber(req.body?.quantity);
    const purchasePrice = nonNegativeNumber(req.body?.purchasePrice);
    if (!purchaseDate || quantity == null || purchasePrice == null) {
      res.status(400).json({
        error: "ValidationError",
        message: "Enter a valid purchase date, a quantity greater than zero, and a non-negative price",
      });
      return;
    }
    const purchase = await Entry.findByIdAndUpdate(
      entryId,
      {
        $set: {
          productId: product.id,
          productName: product.name,
          productUnit: product.unit,
          purchaseDate,
          quantity,
          purchasePrice,
          notes: String(req.body?.notes ?? "").trim().slice(0, 1000),
        },
      },
      { new: true, runValidators: true },
    );
    res.json({ purchase });
  } catch (err) {
    req.log?.error({ err }, "Failed to update purchase history entry");
    res.status(500).json({ error: "InternalError", message: "Failed to update purchase history entry" });
  }
});

router.delete("/:purchaseId", async (req, res) => {
  try {
    const entryId = getEntryId(req.params.purchaseId);
    if (!entryId) {
      res.status(400).json({ error: "ValidationError", message: "Invalid purchase entry" });
      return;
    }
    const Entry = getEntryModel() as any;
    const existing = await Entry.findById(entryId).lean();
    if (!existing) {
      res.status(404).json({ error: "NotFound", message: "Purchase entry not found" });
      return;
    }
    const ctx = await getSubHubContext(String(existing.subHubId), req as ScopedRequest, res);
    if (!ctx) return;
    await Entry.deleteOne({ _id: entryId });
    res.json({ success: true });
  } catch (err) {
    req.log?.error({ err }, "Failed to delete purchase history entry");
    res.status(500).json({ error: "InternalError", message: "Failed to delete purchase history entry" });
  }
});

export default router;
