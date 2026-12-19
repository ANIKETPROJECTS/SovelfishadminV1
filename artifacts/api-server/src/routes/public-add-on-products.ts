import { Router } from "express";
import mongoose from "mongoose";
import { SubHub } from "../db/models/sub-hub.js";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import {
  getEligibleAddOnProducts,
  validateAddOnSelections,
} from "../services/add-on-products.mjs";

const router = Router();

async function getSubHubDatabase(subHubId: unknown, res: any) {
  const id = String(subHubId ?? "").trim();
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ error: "InvalidId", message: "A valid sub-hub ID is required." });
    return null;
  }
  const subHub = await SubHub.findById(id).select("dbName").lean() as any;
  if (!subHub?.dbName) {
    res.status(404).json({ error: "NotFound", message: "Sub-hub not found." });
    return null;
  }
  const connection = await getSubHubDbConnection(String(subHub.dbName));
  return { subHubId: id, db: connection.db! };
}

function parseIds(value: unknown): string[] | null {
  if (typeof value !== "string" || !value.trim()) return [];
  const ids = Array.from(new Set(value.split(",").map((id) => id.trim()).filter(Boolean)));
  if (ids.length > 50 || ids.some((id) => !mongoose.isValidObjectId(id))) return null;
  return ids;
}

// Public storefront read API. Add-ons are returned only when the request
// includes saved main-product IDs from the active cart.
router.get("/sub-hubs/:subHubId/add-on-products", async (req, res) => {
  try {
    const mainProductIds = parseIds(req.query.mainProductIds);
    if (mainProductIds === null) {
      res.status(400).json({ error: "ValidationError", message: "Provide up to 50 valid main product IDs." });
      return;
    }
    const subHubDatabase = await getSubHubDatabase(req.params.subHubId, res);
    if (!subHubDatabase) return;
    if (mainProductIds.length === 0) {
      res.json({ subHubId: subHubDatabase.subHubId, addOnProducts: [] });
      return;
    }
    const { db, subHubId } = subHubDatabase;
    const productObjectIds = mainProductIds.map((id) => new mongoose.Types.ObjectId(id));
    const [products, addOns] = await Promise.all([
      db.collection("products").find({
        _id: { $in: productObjectIds },
        isArchived: { $ne: true },
        isDailyWholeFish: { $ne: true },
      }).project({ _id: 1, name: 1, category: 1, isArchived: 1 }).toArray(),
      db.collection("addon_products").find({}).sort({ sortOrder: 1, name: 1 }).toArray(),
    ]);
    const eligible = getEligibleAddOnProducts(addOns, products).map((addOn: any) => ({
      id: String(addOn._id),
      name: String(addOn.name ?? ""),
      description: addOn.description ? String(addOn.description) : null,
      price: Number(addOn.price) || 0,
      weight: String(addOn.weight ?? ""),
      imageUrl: addOn.imageUrl ? String(addOn.imageUrl) : null,
      compatibleCategories: Array.isArray(addOn.compatibleCategories) ? addOn.compatibleCategories : [],
      standalonePurchaseAllowed: false,
    }));
    res.json({ subHubId, addOnProducts: eligible });
  } catch (err) {
    req.log.error({ err }, "Failed to get eligible public add-on products");
    res.status(500).json({ error: "InternalError", message: "Could not load eligible add-on products." });
  }
});

// Storefront servers must call this during final checkout validation. The
// response contains server-owned price/name snapshots; client prices are ignored.
router.post("/sub-hubs/:subHubId/add-on-products/validate", async (req, res) => {
  try {
    const items = req.body?.items;
    if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
      res.status(400).json({ error: "ValidationError", message: "Provide 1 to 100 cart items." });
      return;
    }
    const subHubDatabase = await getSubHubDatabase(req.params.subHubId, res);
    if (!subHubDatabase) return;
    const { db } = subHubDatabase;

    const mainIds = Array.from(new Set(items
      .map((item: any) => String(item?.productId ?? "").trim())
      .filter((id: string) => id && mongoose.isValidObjectId(id))));
    const addOnIds = Array.from(new Set([
      ...items.map((item: any) => String(item?.productId ?? "").trim()),
      ...items.flatMap((item: any) =>
        (Array.isArray(item?.addOns) ? item.addOns : [])
          .map((selection: any) => String(selection?.addOnProductId ?? "").trim()),
      ),
    ].filter((id: string) => id && mongoose.isValidObjectId(id))));
    if (mainIds.length === 0 && items.some((item: any) => Array.isArray(item?.addOns) && item.addOns.length > 0)) {
      res.status(400).json({ error: "ValidationError", message: "Add-ons require a saved main product in the cart." });
      return;
    }
    const [products, addOns] = await Promise.all([
      mainIds.length
        ? db.collection("products").find({ _id: { $in: mainIds.map((id) => new mongoose.Types.ObjectId(id)) } }).toArray()
        : Promise.resolve([]),
      addOnIds.length
        ? db.collection("addon_products").find({ _id: { $in: addOnIds.map((id) => new mongoose.Types.ObjectId(id)) } }).toArray()
        : Promise.resolve([]),
    ]);
    const validation = validateAddOnSelections(items, products, addOns);
    if (validation.error) {
      res.status(400).json({ error: "AddOnValidationError", message: validation.error });
      return;
    }
    const addOnSubtotal = validation.items.reduce((sum: number, item: any) =>
      sum + (Array.isArray(item.addOns)
        ? item.addOns.reduce((lineSum: number, addOn: any) => lineSum + addOn.price * addOn.quantity, 0)
        : 0), 0);
    res.json({ items: validation.items, addOnSubtotal });
  } catch (err) {
    req.log.error({ err }, "Failed to validate public add-on selections");
    res.status(500).json({ error: "InternalError", message: "Could not validate add-on selections." });
  }
});

export default router;
