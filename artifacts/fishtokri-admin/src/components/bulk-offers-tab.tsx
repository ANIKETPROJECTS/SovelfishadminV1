import { useCallback, useEffect, useMemo, useState } from "react";
import { Edit2, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";

type CuttingOption = { id: string; name: string; price: number | string };
type WeightOption = {
  id: string;
  weight: string;
  priceOverride: number | null;
  pieces: string;
  serves: string;
};
type BulkOfferItem = {
  productId: string;
  priceOverride: number | null;
  isFree: boolean;
  weightOptions: WeightOption[];
  cuttingOptions: CuttingOption[];
};

function authToken() {
  return localStorage.getItem("fishtokri_token") ?? "";
}

async function apiFetch(path: string, options?: RequestInit) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${authToken()}`,
      ...(options?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message ?? `Request failed: ${response.status}`);
  }
  return response.json();
}

function idOf(value: any): string {
  if (typeof value === "string") return value;
  return String(value?.$oid ?? value?._id?.$oid ?? value?._id ?? "");
}

function newId(prefix = "bulk-cut") {
  return globalThis.crypto?.randomUUID?.() ?? `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function initialCuttingOptions(product: any): CuttingOption[] {
  const methods = Array.isArray(product?.cuttingMethods) ? product.cuttingMethods : [];
  const names: string[] = [];
  for (const method of methods) {
    const name = String(typeof method === "string" ? method : method?.name ?? "").trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names.map((name) => ({ id: newId(), name, price: 0 }));
}

export function BulkOffersTab({ subHubId }: { subHubId: string }) {
  const { toast } = useToast();
  const [offers, setOffers] = useState<any[]>([]);
  const [sections, setSections] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<any>(null);
  const [deleteOffer, setDeleteOffer] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [offersData, sectionsData, productsData] = await Promise.all([
        apiFetch(`/api/sub-hubs/${subHubId}/menu/bulk-offers`),
        apiFetch(`/api/sub-hubs/${subHubId}/menu/sections`),
        apiFetch(`/api/sub-hubs/${subHubId}/menu/products`),
      ]);
      setOffers(offersData.offers ?? []);
      setSections((sectionsData.sections ?? []).filter((section: any) => section.type === "offer_bulk"));
      setProducts(productsData.products ?? []);
    } catch (error: any) {
      setLoadError(error.message || "Failed to load Bulk offers.");
      toast({ title: "Could not load Bulk offers", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [subHubId, toast]);

  useEffect(() => { void load(); }, [load]);

  const sectionNames = useMemo(() => new Map(sections.map((section) => [String(section._id), section.title])), [sections]);
  const visibleOffers = useMemo(() => offers
    .filter((offer) => {
      if (!search.trim()) return true;
      const sectionName = sectionNames.get(idOf(offer.sectionId)) ?? "";
      return `${offer.name ?? ""} ${sectionName}`.toLowerCase().includes(search.trim().toLowerCase());
    })
    .sort((a, b) => {
      const sectionOrderA = Number(sections.find((section) => String(section._id) === idOf(a.sectionId))?.sortOrder) || 0;
      const sectionOrderB = Number(sections.find((section) => String(section._id) === idOf(b.sectionId))?.sortOrder) || 0;
      return sectionOrderA - sectionOrderB ||
        (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) ||
        String(a.name ?? "").localeCompare(String(b.name ?? ""));
    }), [offers, search, sectionNames, sections]);

  const openCreate = () => {
    setEditingOffer(null);
    setModalOpen(true);
  };

  const handleDelete = async () => {
    if (!deleteOffer) return;
    try {
      await apiFetch(`/api/sub-hubs/${subHubId}/menu/bulk-offers/${deleteOffer._id}`, { method: "DELETE" });
      toast({ title: "Bulk offer deleted" });
      setDeleteOffer(null);
      await load();
    } catch (error: any) {
      toast({ title: "Could not delete Bulk offer", description: error.message, variant: "destructive" });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] max-w-sm flex-1">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search Bulk offers or sections..."
            className="h-9 pl-8 text-sm"
            data-testid="input-search-bulk-offers"
          />
        </div>
        <Button
          type="button"
          onClick={openCreate}
          disabled={sections.length === 0}
          className="h-9 bg-[#1A56DB] text-white hover:bg-[#1447B4] hover:text-white"
          data-testid="button-add-bulk-offer"
        >
          <Plus className="mr-1.5 h-4 w-4" /> Add Bulk Offer
        </Button>
      </div>

      {sections.length === 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Create a <strong>Bulk</strong> content section in Sections first. Then add one or more offers here.
        </div>
      )}
      {loadError && <p role="alert" className="text-sm text-red-600">{loadError}</p>}
      {loading ? (
        <div className="space-y-2">{[1, 2, 3].map((index) => <div key={index} className="h-16 animate-pulse rounded-lg bg-gray-100" />)}</div>
      ) : visibleOffers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-200 py-12 text-center text-sm text-gray-500">
          {offers.length === 0 ? "No Bulk offers yet. Add the first offer to this sub-hub." : "No Bulk offers match your search."}
        </div>
      ) : (
        <div className="space-y-2">
          {visibleOffers.map((offer) => {
            const items = Array.isArray(offer.items) ? offer.items : [];
            return (
              <div key={String(offer._id)} className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-100 bg-white px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-semibold text-[#162B4D]">{offer.name}</p>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${offer.isActive === false ? "border-gray-200 bg-gray-100 text-gray-500" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
                      {offer.isActive === false ? "Inactive" : "Active"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    Section: {sectionNames.get(idOf(offer.sectionId)) ?? "Unassigned"} · {items.length} product{items.length === 1 ? "" : "s"} · Order #{offer.sortOrder ?? 0}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => { setEditingOffer(offer); setModalOpen(true); }}
                  data-testid={`button-edit-bulk-offer-${offer._id}`}
                >
                  <Edit2 className="mr-1.5 h-3.5 w-3.5" /> Edit
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:bg-red-50 hover:text-red-700"
                  onClick={() => setDeleteOffer(offer)}
                  data-testid={`button-delete-bulk-offer-${offer._id}`}
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
                </Button>
              </div>
            );
          })}
        </div>
      )}

      <BulkOfferModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        offer={editingOffer}
        sections={sections}
        products={products}
        subHubId={subHubId}
        onSaved={load}
      />

      <Dialog open={!!deleteOffer} onOpenChange={(open) => !open && setDeleteOffer(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader><DialogTitle>Delete Bulk offer?</DialogTitle></DialogHeader>
          <p className="text-sm text-gray-600">This removes “{deleteOffer?.name}” and its Bulk-only product configuration.</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteOffer(null)}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={() => void handleDelete()}>Delete offer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BulkOfferModal({
  open,
  onOpenChange,
  offer,
  sections,
  products,
  subHubId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offer: any;
  sections: any[];
  products: any[];
  subHubId: string;
  onSaved: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [sortOrder, setSortOrder] = useState("1");
  const [isActive, setIsActive] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [items, setItems] = useState<BulkOfferItem[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(String(offer?.name ?? ""));
    setSectionId(idOf(offer?.sectionId) || String(sections[0]?._id ?? ""));
    setSortOrder(String(offer?.sortOrder ?? 1));
    setIsActive(offer?.isActive !== false);
    setSearch("");
    const savedItems = Array.isArray(offer?.items) ? offer.items : [];
    setItems(savedItems.map((item: any) => ({
      productId: String(item.productId ?? ""),
      priceOverride: item.priceOverride ?? null,
      isFree: item.isFree === true,
      weightOptions: Array.isArray(item.weightOptions) ? item.weightOptions : [],
      cuttingOptions: Array.isArray(item.cuttingOptions) ? item.cuttingOptions : [],
    })));
    setSelectedIds(savedItems.map((item: any) => String(item.productId ?? "")).filter(Boolean));
  }, [open, offer, sections]);

  const filteredProducts = useMemo(() => products
    .filter((product) => !search.trim() || String(product.name ?? "").toLowerCase().includes(search.trim().toLowerCase())), [products, search]);

  const toggleProduct = (productId: string) => {
    const isSelected = selectedIds.includes(productId);
    setSelectedIds((current) => isSelected ? current.filter((id) => id !== productId) : [...current, productId]);
    setItems((current) => isSelected
      ? current.filter((item) => item.productId !== productId)
      : [...current, {
          productId,
          priceOverride: null,
          isFree: false,
          weightOptions: [],
          cuttingOptions: initialCuttingOptions(products.find((product) => String(product._id) === productId)),
        }]);
  };

  const updateItem = (productId: string, patch: Partial<BulkOfferItem>) => {
    setItems((current) => current.map((item) => item.productId === productId ? { ...item, ...patch } : item));
  };

  const addWeightOption = (productId: string) => {
    setItems((current) => current.map((item) => item.productId === productId
      ? { ...item, weightOptions: [...item.weightOptions, { id: newId("bulk-weight"), weight: "", priceOverride: null, pieces: "", serves: "" }] }
      : item));
  };

  const updateWeightOption = (productId: string, optionId: string, patch: Partial<WeightOption>) => {
    setItems((current) => current.map((item) => item.productId === productId
      ? { ...item, weightOptions: item.weightOptions.map((option) => option.id === optionId ? { ...option, ...patch } : option) }
      : item));
  };

  const removeWeightOption = (productId: string, optionId: string) => {
    setItems((current) => current.map((item) => item.productId === productId
      ? { ...item, weightOptions: item.weightOptions.filter((option) => option.id !== optionId) }
      : item));
  };

  const addCuttingOption = (productId: string) => {
    setItems((current) => current.map((item) => item.productId === productId
      ? { ...item, cuttingOptions: [...item.cuttingOptions, { id: newId(), name: "", price: 0 }] }
      : item));
  };

  const updateCuttingOption = (productId: string, optionId: string, patch: Partial<CuttingOption>) => {
    setItems((current) => current.map((item) => item.productId === productId
      ? { ...item, cuttingOptions: item.cuttingOptions.map((option) => option.id === optionId ? { ...option, ...patch } : option) }
      : item));
  };

  const removeCuttingOption = (productId: string, optionId: string) => {
    setItems((current) => current.map((item) => item.productId === productId
      ? { ...item, cuttingOptions: item.cuttingOptions.filter((option) => option.id !== optionId) }
      : item));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      toast({ title: "Enter an offer name", variant: "destructive" });
      return;
    }
    if (!sectionId) {
      toast({ title: "Select a Bulk section", variant: "destructive" });
      return;
    }
    const selectedItems = selectedIds.map((productId) =>
      items.find((item) => item.productId === productId) ?? {
        productId, priceOverride: null, isFree: false, weightOptions: [], cuttingOptions: [],
      });
    if (selectedItems.length === 0) {
      toast({ title: "Select at least one product", variant: "destructive" });
      return;
    }
    if (selectedItems.some((item) => item.isFree) && !selectedItems.some((item) => !item.isFree)) {
      toast({ title: "Add a paid product", description: "A free product must be paired with a paid product in this offer.", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        sectionId,
        sortOrder: Number(sortOrder) || 0,
        isActive,
        items: selectedItems,
      };
      const path = offer
        ? `/api/sub-hubs/${subHubId}/menu/bulk-offers/${offer._id}`
        : `/api/sub-hubs/${subHubId}/menu/bulk-offers`;
      await apiFetch(path, { method: offer ? "PUT" : "POST", body: JSON.stringify(payload) });
      toast({ title: offer ? "Bulk offer updated" : "Bulk offer added" });
      onOpenChange(false);
      await onSaved();
    } catch (error: any) {
      toast({ title: "Could not save Bulk offer", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] w-[96vw] max-w-[1180px] flex-col overflow-hidden">
        <DialogHeader><DialogTitle>{offer ? "Edit Bulk Offer" : "Add Bulk Offer"}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pt-1">
          <div className="grid gap-3 md:grid-cols-[1.5fr_1fr_120px_auto] md:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="bulk-offer-name">Offer name *</Label>
              <Input id="bulk-offer-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} data-testid="input-bulk-offer-name" />
            </div>
            <div className="space-y-1.5">
              <Label>Bulk section *</Label>
              <Select value={sectionId} onValueChange={setSectionId}>
                <SelectTrigger data-testid="select-bulk-offer-section"><SelectValue placeholder="Select section" /></SelectTrigger>
                <SelectContent>
                  {sections.map((section) => <SelectItem key={String(section._id)} value={String(section._id)}>{section.title}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bulk-offer-sort">Sort order</Label>
              <Input id="bulk-offer-sort" type="number" min="0" value={sortOrder} onChange={(event) => setSortOrder(event.target.value)} data-testid="input-bulk-offer-sort-order" />
            </div>
            <label className="flex h-10 items-center justify-between gap-3 rounded-md border border-gray-200 px-3 text-sm">
              Active
              <Switch checked={isActive} onCheckedChange={setIsActive} data-testid="switch-bulk-offer-active" />
            </label>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            Prices and cutting options in this offer are independent from the catalog. Free products must be paired with a paid product.
          </div>

          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search products..." className="h-9 pl-8" data-testid="input-search-bulk-products" />
            </div>
            <span className="text-xs text-gray-500">{selectedIds.length} selected</span>
          </div>

          <div className="min-h-32 flex-1 overflow-y-auto rounded-lg border border-gray-200">
            {filteredProducts.length === 0 ? (
              <p className="p-6 text-center text-sm text-gray-500">No products found.</p>
            ) : (
              <div className="divide-y divide-gray-100">
                {filteredProducts.map((product) => {
                  const productId = String(product._id);
                  const selected = selectedIds.includes(productId);
                  const item = items.find((entry) => entry.productId === productId) ?? {
                    productId, priceOverride: null, isFree: false, weightOptions: [], cuttingOptions: [],
                  };
                  const sourcePrice = product.discountedPrice ?? product.price;
                  return (
                    <div key={productId} className="px-3 py-3">
                      <label className="flex cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleProduct(productId)}
                          className="h-4 w-4 accent-[#1A56DB]"
                          data-testid={`checkbox-bulk-product-${productId}`}
                        />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-800">{product.name}</span>
                        <span className="text-xs text-gray-500">Original ₹{sourcePrice ?? 0}</span>
                      </label>

                      {selected && (
                        <div className="ml-7 mt-3 space-y-3 border-l-2 border-amber-200 pl-3">
                          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                            <div className="space-y-1">
                              <Label className="text-xs">Offer price (this offer only)</Label>
                              <Input
                                type="number"
                                min="0"
                                step="0.01"
                                value={item.priceOverride ?? ""}
                                placeholder={sourcePrice == null ? "Use normal product price" : `Original: ₹${sourcePrice}`}
                                disabled={item.isFree}
                                onChange={(event) => updateItem(productId, { priceOverride: event.target.value === "" ? null : Number(event.target.value) })}
                                data-testid={`input-bulk-price-${productId}`}
                              />
                            </div>
                            <label className="flex h-9 items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800">
                              <input
                                type="checkbox"
                                checked={item.isFree}
                                onChange={(event) => updateItem(productId, { isFree: event.target.checked })}
                                className="h-4 w-4 accent-emerald-700"
                                data-testid={`checkbox-bulk-free-${productId}`}
                              />
                              Free in this offer
                            </label>
                          </div>

                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <Label className="text-xs font-semibold">Weight options</Label>
                                <p className="mt-0.5 text-[11px] text-gray-500">Optional. A blank option price uses this product’s Bulk offer price.</p>
                              </div>
                              <Button type="button" variant="outline" size="sm" onClick={() => addWeightOption(productId)} data-testid={`button-add-bulk-weight-${productId}`}>
                                <Plus className="mr-1 h-3.5 w-3.5" /> Add weight
                              </Button>
                            </div>
                            {item.weightOptions.length > 0 && (
                              <div className="space-y-2">
                                {item.weightOptions.map((option, index) => (
                                  <div key={option.id} className="rounded-md border border-gray-200 bg-gray-50 p-2">
                                    <div className="grid gap-2 sm:grid-cols-[minmax(100px,1fr)_minmax(120px,1fr)_minmax(110px,1fr)_minmax(110px,1fr)_36px]">
                                      <div className="space-y-1">
                                        <Label className="text-[11px]">Weight *</Label>
                                        <Input
                                          value={option.weight}
                                          onChange={(event) => updateWeightOption(productId, option.id, { weight: event.target.value })}
                                          placeholder="e.g. 500 g"
                                          maxLength={80}
                                          required
                                          aria-label={`${product.name} weight option`}
                                          data-testid={`input-bulk-weight-label-${productId}-${index}`}
                                        />
                                      </div>
                                      <div className="space-y-1">
                                        <Label className="text-[11px]">Offer price</Label>
                                        <Input
                                          type="number"
                                          min="0"
                                          step="0.01"
                                          value={option.priceOverride ?? ""}
                                          onChange={(event) => updateWeightOption(productId, option.id, { priceOverride: event.target.value === "" ? null : Number(event.target.value) })}
                                          placeholder={item.priceOverride == null ? `Use ₹${sourcePrice ?? 0}` : `Use ₹${item.priceOverride}`}
                                          disabled={item.isFree}
                                          aria-label={`${product.name} ${option.weight || "weight"} offer price`}
                                          data-testid={`input-bulk-weight-price-${productId}-${index}`}
                                        />
                                      </div>
                                      <div className="space-y-1">
                                        <Label className="text-[11px]">Pieces (optional)</Label>
                                        <Input
                                          value={option.pieces}
                                          onChange={(event) => updateWeightOption(productId, option.id, { pieces: event.target.value })}
                                          placeholder="e.g. 4–5 pieces"
                                          maxLength={100}
                                          aria-label={`${product.name} ${option.weight || "weight"} pieces`}
                                          data-testid={`input-bulk-weight-pieces-${productId}-${index}`}
                                        />
                                      </div>
                                      <div className="space-y-1">
                                        <Label className="text-[11px]">Serves (optional)</Label>
                                        <Input
                                          value={option.serves}
                                          onChange={(event) => updateWeightOption(productId, option.id, { serves: event.target.value })}
                                          placeholder="e.g. Serves 2"
                                          maxLength={100}
                                          aria-label={`${product.name} ${option.weight || "weight"} serves`}
                                          data-testid={`input-bulk-weight-serves-${productId}-${index}`}
                                        />
                                      </div>
                                      <div className="flex items-end">
                                        <Button type="button" variant="ghost" size="icon" className="text-red-600 hover:bg-red-50" onClick={() => removeWeightOption(productId, option.id)} aria-label={`Delete ${option.weight || "weight"} option`} data-testid={`button-delete-bulk-weight-${productId}-${index}`}>
                                          <Trash2 className="h-4 w-4" />
                                        </Button>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label className="text-xs font-semibold">Offer cutting options</Label>
                            <Button type="button" variant="outline" size="sm" onClick={() => addCuttingOption(productId)} data-testid={`button-add-bulk-cutting-${productId}`}>
                              <Plus className="mr-1 h-3.5 w-3.5" /> Add option
                            </Button>
                          </div>
                          {item.cuttingOptions.length === 0 ? (
                            <p className="text-xs text-gray-500">No options. Product methods are copied into this offer when selected.</p>
                          ) : (
                            <div className="space-y-2">
                              {item.cuttingOptions.map((option, index) => (
                                <div key={option.id} className="grid grid-cols-[minmax(0,1fr)_120px_36px] gap-2">
                                  <Input
                                    value={option.name}
                                    onChange={(event) => updateCuttingOption(productId, option.id, { name: event.target.value })}
                                    placeholder="Cutting option name"
                                    maxLength={100}
                                    aria-label={`${product.name} option name`}
                                    data-testid={`input-bulk-cutting-name-${productId}-${index}`}
                                  />
                                  <Input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={option.price}
                                    onChange={(event) => updateCuttingOption(productId, option.id, { price: event.target.value === "" ? "" : Number(event.target.value) })}
                                    aria-label={`${product.name} option price`}
                                    title="Extra price in ₹; zero is free"
                                    data-testid={`input-bulk-cutting-price-${productId}-${index}`}
                                  />
                                  <Button type="button" variant="ghost" size="icon" className="text-red-600 hover:bg-red-50" onClick={() => removeCuttingOption(productId, option.id)} aria-label={`Delete ${option.name || "option"}`} data-testid={`button-delete-bulk-cutting-${productId}-${index}`}>
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </div>
                              ))}
                            </div>
                          )}
                          {Array.isArray(product.cuttingMethods) && product.cuttingMethods.length > 0 && (
                            <p className="text-[11px] text-gray-500">Catalog methods are copied as independent Bulk options. Editing or deleting these copies does not change the product.</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <DialogFooter className="sticky bottom-0 border-t bg-white pt-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving || sections.length === 0} className="bg-[#1A56DB] text-white hover:bg-[#1447B4] hover:text-white" data-testid="button-save-bulk-offer">
              {saving ? "Saving…" : offer ? "Save Changes" : "Add Bulk Offer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
