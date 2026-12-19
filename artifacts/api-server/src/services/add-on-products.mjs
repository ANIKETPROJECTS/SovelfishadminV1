export const DEFAULT_ADD_ON_PRODUCTS = [
  {
    seedKey: "ready-to-cook-prawns-curry-mix",
    name: "Ready-to-Cook Prawns Curry Mix",
    price: 225,
    weight: "250g pack",
    description: "Specially prepared to cook up to 1 kg of prawns.",
    categoryPattern: /prawn/i,
    fallbackCategory: "Prawns",
    sortOrder: 1,
  },
  {
    seedKey: "ready-to-cook-fish-curry-mix",
    name: "Ready-to-Cook Fish Curry Mix",
    price: 225,
    weight: "250g pack",
    description: "Specially prepared to cook up to 1 kg of fish.",
    categoryPattern: /\bfish\b/i,
    fallbackCategory: "Fish",
    sortOrder: 2,
  },
];

const DEFAULT_SEED_MARKER = "add-on-products-defaults-v1";

export function normalizeAddOnCategoryName(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("en-IN")
    .replace(/[\s_-]+/g, " ");
}

export async function ensureDefaultAddOnProducts(db) {
  const settings = db.collection("menu_settings");
  if (await settings.findOne({ _id: DEFAULT_SEED_MARKER })) return;

  const categories = db.collection("categories");
  const products = db.collection("products");
  const [categoryDocs, productCategories] = await Promise.all([
    categories.find({}).project({ name: 1 }).toArray(),
    products.distinct("category", { isDailyWholeFish: { $ne: true } }),
  ]);
  const categoryNames = Array.from(new Set([
    ...categoryDocs.map((category) => String(category?.name ?? "").trim()),
    ...productCategories.map((category) => String(category ?? "").trim()),
  ].filter(Boolean)));

  const collection = db.collection("addon_products");
  await collection.createIndex({ seedKey: 1 }, { unique: true, sparse: true });
  const now = new Date();
  for (const seed of DEFAULT_ADD_ON_PRODUCTS) {
    const compatibleCategories = categoryNames.filter((name) => seed.categoryPattern.test(name));
    const doc = {
      name: seed.name,
      description: seed.description,
      price: seed.price,
      weight: seed.weight,
      imageUrl: "",
      compatibleCategories: compatibleCategories.length ? compatibleCategories : [seed.fallbackCategory],
      isEnabled: true,
      isAvailable: true,
      standalonePurchaseAllowed: false,
      sortOrder: seed.sortOrder,
      seedKey: seed.seedKey,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await collection.updateOne(
        { seedKey: seed.seedKey },
        { $setOnInsert: doc },
        { upsert: true },
      );
    } catch (error) {
      // Two first-time menu requests can race on the unique seedKey index.
      if (error?.code !== 11000) throw error;
    }
  }
  await settings.updateOne(
    { _id: DEFAULT_SEED_MARKER },
    { $setOnInsert: { initializedAt: now } },
    { upsert: true },
  );
}

export function normalizeAddOnProductPayload(input) {
  const name = String(input?.name ?? "").trim();
  const description = String(input?.description ?? "").trim();
  const weight = String(input?.weight ?? "").trim();
  const imageUrl = String(input?.imageUrl ?? "").trim();
  const price = Number(input?.price);
  const seenCategories = new Set();
  const compatibleCategories = (Array.isArray(input?.compatibleCategories) ? input.compatibleCategories : [])
    .map((category) => String(category ?? "").trim())
    .filter((category) => {
      if (!category) return false;
      const key = normalizeAddOnCategoryName(category);
      if (seenCategories.has(key)) return false;
      seenCategories.add(key);
      return true;
    });

  if (!name || name.length > 120) {
    return { error: "Enter an add-on name up to 120 characters." };
  }
  if (!description || description.length > 1000) {
    return { error: "Enter a description up to 1,000 characters." };
  }
  if (!Number.isFinite(price) || price <= 0 || price > 100000) {
    return { error: "Enter a valid price greater than ₹0." };
  }
  if (!weight || weight.length > 100) {
    return { error: "Enter the pack weight or size up to 100 characters." };
  }
  if (imageUrl.length > 1000 || (imageUrl && (
    (imageUrl.startsWith("/") && imageUrl.startsWith("//")) ||
    (!imageUrl.startsWith("/") && !/^https?:\/\//i.test(imageUrl))
  ))) {
    return { error: "Image must be an HTTP(S) URL or a local image path." };
  }
  if (compatibleCategories.length === 0 || compatibleCategories.length > 30) {
    return { error: "Select at least one compatible product category." };
  }

  return {
    value: {
      name,
      description,
      price: Math.round(price * 100) / 100,
      weight,
      imageUrl,
      compatibleCategories,
      isEnabled: input?.isEnabled !== false,
      isAvailable: input?.isAvailable !== false,
      standalonePurchaseAllowed: false,
      sortOrder: Math.max(0, Number(input?.sortOrder) || 0),
    },
  };
}

export function isAddOnEligibleForProduct(addOn, product) {
  if (!addOn || !product || product.isArchived === true) return false;
  if (addOn.isEnabled === false || addOn.isAvailable === false) return false;
  const productCategory = normalizeAddOnCategoryName(product.category);
  if (!productCategory) return false;
  return (Array.isArray(addOn.compatibleCategories) ? addOn.compatibleCategories : [])
    .some((category) => normalizeAddOnCategoryName(category) === productCategory);
}

export function getEligibleAddOnProducts(addOns, products) {
  const eligibleCategories = new Set(
    (Array.isArray(products) ? products : [])
      .filter((product) => product && product.isArchived !== true)
      .map((product) => normalizeAddOnCategoryName(product.category))
      .filter(Boolean),
  );
  return (Array.isArray(addOns) ? addOns : []).filter((addOn) =>
    addOn?.isEnabled !== false &&
    addOn?.isAvailable !== false &&
    (Array.isArray(addOn?.compatibleCategories) ? addOn.compatibleCategories : [])
      .some((category) => eligibleCategories.has(normalizeAddOnCategoryName(category))),
  );
}

function toMap(values) {
  if (values instanceof Map) return values;
  return new Map((Array.isArray(values) ? values : []).map((value) => [String(value?._id ?? ""), value]));
}

export function validateAddOnSelections(items, productRecords, addOnRecords) {
  const products = toMap(productRecords);
  const addOns = toMap(addOnRecords);
  if (!Array.isArray(items)) return { error: "Order items must be a list." };

  const normalizedItems = [];
  for (const item of items) {
    if (!item || typeof item !== "object") return { error: "Invalid order item." };
    if (item.isAddOn === true) {
      return { error: "Add-on products must be attached to an eligible main product." };
    }
    if (addOns.has(String(item.productId ?? ""))) {
      return { error: "Add-on products cannot be purchased as standalone items." };
    }
    if (item.addOns !== undefined && !Array.isArray(item.addOns)) {
      return { error: "Add-ons must be attached as a list to a main product." };
    }
    const requestedAddOns = Array.isArray(item.addOns) ? item.addOns : [];
    if (requestedAddOns.length === 0) {
      normalizedItems.push({ ...item, addOns: undefined });
      continue;
    }

    const mainProduct = products.get(String(item.productId ?? ""));
    if (!mainProduct || mainProduct.isArchived === true) {
      return { error: "Add-ons can only be attached to a saved, active main product." };
    }

    const normalizedAddOns = [];
    for (const selection of requestedAddOns) {
      const addOnProductId = String(selection?.addOnProductId ?? "").trim();
      const addOn = addOns.get(addOnProductId);
      const quantity = Number(selection?.quantity);
      if (!addOn) return { error: "One or more selected add-ons could not be found." };
      if (addOn.isEnabled === false || addOn.isAvailable === false) {
        return { error: `${addOn.name} is not currently available.` };
      }
      if (!isAddOnEligibleForProduct(addOn, mainProduct)) {
        return { error: `${addOn.name} is not compatible with ${mainProduct.name ?? "this product"}.` };
      }
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return { error: "Add-on quantity must be a whole number between 1 and 99." };
      }
      normalizedAddOns.push({
        addOnProductId,
        isAddOn: true,
        name: String(addOn.name ?? ""),
        description: String(addOn.description ?? ""),
        price: Number(addOn.price) || 0,
        quantity,
        unit: String(addOn.weight ?? ""),
        weight: String(addOn.weight ?? ""),
        imageUrl: String(addOn.imageUrl ?? ""),
      });
    }
    normalizedItems.push({ ...item, addOns: normalizedAddOns });
  }
  return { items: normalizedItems };
}
