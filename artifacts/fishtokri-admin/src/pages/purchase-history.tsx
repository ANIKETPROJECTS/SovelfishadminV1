import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useForm } from "react-hook-form";
import { BookOpen, Building2, Check, ChevronsUpDown, ChevronLeft, ChevronRight, Loader2, Plus, RefreshCw, Search, Trash2, Pencil, IndianRupee, Package, TrendingUp } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useToast } from "@/hooks/use-toast";

type Hub = { id: string; name: string; location?: string };
type CatalogProduct = {
  id: string;
  name: string;
  variantLabel?: string;
  unit?: string;
  price?: number;
  quantity?: number;
  fishInventoryMode?: string;
  wholeFishInventory?: boolean;
};
type PurchaseEntry = {
  _id: string;
  productId: string;
  productName: string;
  productUnit?: string;
  purchaseDate: string;
  quantity: number;
  purchasePrice: number;
  notes?: string;
  createdAt?: string;
};

type PurchaseFormValues = {
  productId: string;
  purchaseDate: string;
  quantity: string;
  purchasePrice: string;
  notes: string;
};

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function formatMoney(value: number) {
  return `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatPurchaseDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value || "—";
  return new Date(year, month - 1, day).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function displayProduct(product: CatalogProduct) {
  return product.variantLabel ? `${product.name} (${product.variantLabel})` : product.name;
}

function lockedHub(name: string, label: string) {
  return (
    <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5">
      <Building2 className="h-3.5 w-3.5 shrink-0 text-[#364F9F]" />
      <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">{label}</span>
      <span className="max-w-40 truncate text-sm font-semibold text-[#162B4D]">{name}</span>
    </div>
  );
}

export default function PurchaseHistory() {
  const { toast } = useToast();
  const [superHubs, setSuperHubs] = useState<Hub[]>([]);
  const [subHubs, setSubHubs] = useState<Hub[]>([]);
  const [selectedSuperHubId, setSelectedSuperHubId] = useState("");
  const [selectedSubHubId, setSelectedSubHubId] = useState("");
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [purchases, setPurchases] = useState<PurchaseEntry[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [loadingPurchases, setLoadingPurchases] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalSpend, setTotalSpend] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<PurchaseEntry | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [productSearchTerm, setProductSearchTerm] = useState("");
  const [productListMetrics, setProductListMetrics] = useState({ clientHeight: 0, scrollHeight: 0, scrollTop: 0 });
  const [deleteTarget, setDeleteTarget] = useState<PurchaseEntry | null>(null);
  const productListRef = useRef<HTMLDivElement>(null);
  const productScrollTrackRef = useRef<HTMLDivElement>(null);
  const productScrollDragOffset = useRef(0);

  const form = useForm<PurchaseFormValues>({
    defaultValues: {
      productId: "",
      purchaseDate: localToday(),
      quantity: "1",
      purchasePrice: "",
      notes: "",
    },
  });

  const selectedSuperHub = superHubs.find((hub) => hub.id === selectedSuperHubId);
  const selectedSubHub = subHubs.find((hub) => hub.id === selectedSubHubId);
  const selectedProductId = form.watch("productId");
  const selectedProduct = products.find((product) => product.id === selectedProductId);
  const quantityValue = Number(form.watch("quantity")) || 0;
  const priceValue = Number(form.watch("purchasePrice")) || 0;

  useEffect(() => {
    let current = true;
    apiFetch("/api/super-hubs")
      .then((data) => {
        if (current) setSuperHubs(data.superHubs ?? []);
      })
      .catch((error) => toast({ title: "Could not load hubs", description: error.message, variant: "destructive" }));
    return () => { current = false; };
  }, [toast]);

  useEffect(() => {
    if (!selectedSuperHubId && superHubs.length > 0) {
      setSelectedSuperHubId(superHubs[0].id);
    }
  }, [selectedSuperHubId, superHubs]);

  useEffect(() => {
    if (!selectedSuperHubId) {
      setSubHubs([]);
      setSelectedSubHubId("");
      return;
    }
    let current = true;
    setSelectedSubHubId("");
    setSubHubs([]);
    apiFetch(`/api/super-hubs/${selectedSuperHubId}/sub-hubs`)
      .then((data) => {
        if (!current) return;
        const nextHubs = data.subHubs ?? [];
        setSubHubs(nextHubs);
        const remembered = localStorage.getItem("fishtokri_last_subhub_id") ?? "";
        const nextId = nextHubs.some((hub: Hub) => hub.id === remembered) ? remembered : nextHubs[0]?.id ?? "";
        setSelectedSubHubId(nextId);
        if (nextId) localStorage.setItem("fishtokri_last_subhub_id", nextId);
      })
      .catch((error) => toast({ title: "Could not load sub-hubs", description: error.message, variant: "destructive" }));
    return () => { current = false; };
  }, [selectedSuperHubId, toast]);

  useEffect(() => {
    setPage(1);
  }, [selectedSubHubId, search, fromDate, toDate]);

  useEffect(() => {
    if (!selectedSubHubId) {
      setProducts([]);
      return;
    }
    let current = true;
    setProducts([]);
    setLoadingProducts(true);
    apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/products`)
      .then((data) => {
        if (!current) return;
        setProducts((data.products ?? []).map((product: any) => ({
          ...product,
          id: String(product._id ?? product.id),
        })));
      })
      .catch((error) => {
        if (current) toast({ title: "Could not load products", description: error.message, variant: "destructive" });
      })
      .finally(() => { if (current) setLoadingProducts(false); });
    return () => { current = false; };
  }, [selectedSubHubId, reload, toast]);

  useEffect(() => {
    if (!selectedSubHubId) {
      setPurchases([]);
      setTotal(0);
      setTotalSpend(0);
      setTotalPages(0);
      return;
    }
    let current = true;
    setLoadingPurchases(true);
    const params = new URLSearchParams({
      subHubId: selectedSubHubId,
      page: String(page),
      limit: "20",
    });
    if (search.trim()) params.set("search", search.trim());
    if (fromDate) params.set("from", fromDate);
    if (toDate) params.set("to", toDate);
    apiFetch(`/api/purchase-history?${params.toString()}`)
      .then((data) => {
        if (!current) return;
        setPurchases(data.purchases ?? []);
        setTotal(Number(data.total) || 0);
        setTotalSpend(Number(data.totalSpend) || 0);
        setTotalPages(Number(data.totalPages) || 0);
      })
      .catch((error) => {
        if (current) toast({ title: "Could not load purchase history", description: error.message, variant: "destructive" });
      })
      .finally(() => { if (current) setLoadingPurchases(false); });
    return () => { current = false; };
  }, [selectedSubHubId, page, search, fromDate, toDate, reload, toast]);

  useEffect(() => {
    const onFocus = () => setReload((value) => value + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const productsById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const formTotal = useMemo(() => quantityValue * priceValue, [quantityValue, priceValue]);

  const updateProductListMetrics = useCallback(() => {
    const list = productListRef.current;
    if (!list) return;
    setProductListMetrics({
      clientHeight: list.clientHeight,
      scrollHeight: list.scrollHeight,
      scrollTop: list.scrollTop,
    });
  }, []);

  const moveProductListScrollThumb = useCallback((clientY: number) => {
    const list = productListRef.current;
    const track = productScrollTrackRef.current;
    if (!list || !track) return;
    const trackHeight = track.clientHeight;
    const thumbHeight = Math.max(24, (list.clientHeight / list.scrollHeight) * trackHeight);
    const maxThumbTop = Math.max(0, trackHeight - thumbHeight);
    const pointerTop = clientY - track.getBoundingClientRect().top - productScrollDragOffset.current;
    const thumbTop = Math.min(maxThumbTop, Math.max(0, pointerTop));
    const maxScrollTop = Math.max(0, list.scrollHeight - list.clientHeight);
    list.scrollTop = maxThumbTop > 0 ? (thumbTop / maxThumbTop) * maxScrollTop : 0;
    updateProductListMetrics();
  }, [updateProductListMetrics]);

  const handleProductScrollTrackPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const list = productListRef.current;
    const track = productScrollTrackRef.current;
    if (!list || !track) return;
    event.preventDefault();
    track.setPointerCapture(event.pointerId);
    const thumbHeight = Math.max(24, (list.clientHeight / list.scrollHeight) * track.clientHeight);
    const trackTop = track.getBoundingClientRect().top;
    const thumbTop = (list.scrollTop / Math.max(1, list.scrollHeight - list.clientHeight)) * (track.clientHeight - thumbHeight);
    const pointerOffset = event.clientY - trackTop;
    productScrollDragOffset.current = event.target === track && (pointerOffset < thumbTop || pointerOffset > thumbTop + thumbHeight)
      ? thumbHeight / 2
      : Math.min(pointerOffset - thumbTop, thumbHeight);
    moveProductListScrollThumb(event.clientY);
  }, [moveProductListScrollThumb]);

  const handleProductScrollTrackKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    const list = productListRef.current;
    if (!list) return;
    const page = Math.max(40, list.clientHeight * 0.8);
    const keyScroll: Record<string, number> = {
      ArrowDown: list.scrollTop + 40,
      ArrowUp: list.scrollTop - 40,
      PageDown: list.scrollTop + page,
      PageUp: list.scrollTop - page,
      Home: 0,
      End: list.scrollHeight,
    };
    if (!(event.key in keyScroll)) return;
    event.preventDefault();
    list.scrollTop = keyScroll[event.key];
    updateProductListMetrics();
  }, [updateProductListMetrics]);

  useEffect(() => {
    if (!productPickerOpen) {
      setProductSearchTerm("");
      return;
    }
    const list = productListRef.current;
    if (!list) return;
    const update = () => updateProductListMetrics();
    const resizeObserver = new ResizeObserver(update);
    const mutationObserver = new MutationObserver(update);
    resizeObserver.observe(list);
    mutationObserver.observe(list, { childList: true, subtree: true, attributes: true });
    const frame = window.requestAnimationFrame(update);
    return () => {
      window.cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [productPickerOpen, productSearchTerm, products.length, updateProductListMetrics]);

  const openCreate = useCallback(() => {
    setEditing(null);
    setProductPickerOpen(false);
    setProductSearchTerm("");
    form.reset({
      productId: "",
      purchaseDate: localToday(),
      quantity: "1",
      purchasePrice: "",
      notes: "",
    });
    setDialogOpen(true);
  }, [form]);

  const openEdit = useCallback((entry: PurchaseEntry) => {
    setEditing(entry);
    setProductPickerOpen(false);
    setProductSearchTerm("");
    form.reset({
      productId: entry.productId,
      purchaseDate: entry.purchaseDate,
      quantity: String(entry.quantity),
      purchasePrice: String(entry.purchasePrice),
      notes: entry.notes ?? "",
    });
    setDialogOpen(true);
  }, [form]);

  const savePurchase = async (values: PurchaseFormValues) => {
    if (!selectedSubHubId) return;
    setSaving(true);
    try {
      const payload = {
        subHubId: selectedSubHubId,
        productId: values.productId,
        purchaseDate: values.purchaseDate,
        quantity: Number(values.quantity),
        purchasePrice: Number(values.purchasePrice),
        notes: values.notes.trim(),
      };
      if (editing) {
        await apiFetch(`/api/purchase-history/${editing._id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch("/api/purchase-history", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      setDialogOpen(false);
      setEditing(null);
      if (!editing) setPage(1);
      setReload((value) => value + 1);
      toast({ title: editing ? "Purchase entry updated" : "Purchase entry saved" });
    } catch (error: any) {
      toast({ title: "Could not save purchase entry", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const deletePurchase = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/purchase-history/${deleteTarget._id}`, { method: "DELETE" });
      setDeleteTarget(null);
      if (purchases.length === 1 && page > 1) setPage((value) => value - 1);
      else setReload((value) => value + 1);
      toast({ title: "Purchase entry deleted" });
    } catch (error: any) {
      toast({ title: "Could not delete purchase entry", description: error.message, variant: "destructive" });
    }
  };

  const headerSlot = document.getElementById("page-header-slot");
  const header = (
    <div className="flex w-full items-center justify-between gap-3">
      <div>
        <p className="text-sm font-bold leading-tight text-[#162B4D]">Purchase History</p>
        <p className="hidden text-[11px] leading-tight text-gray-400 sm:block">Independent reference log. Entries do not change inventory.</p>
      </div>
      <div className="flex items-center gap-2">
        {selectedSuperHub && lockedHub(selectedSuperHub.name, "Super Hub")}
        {selectedSubHub && lockedHub(selectedSubHub.name, "Sub Hub")}
      </div>
    </div>
  );

  return (
    <>
      {headerSlot && createPortal(header, headerSlot)}
      <main className="space-y-5" data-testid="page-purchase-history">
        <section className="flex flex-col gap-4 rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50 to-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-blue-100 p-2.5 text-[#1A56DB]">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-[#162B4D]">Purchase History</h1>
              <p className="mt-1 max-w-2xl text-sm text-slate-600">
                Record what you bought, how much you paid, and compare it with live stock and selling prices.
                Saving here never adjusts inventory.
              </p>
            </div>
          </div>
          <Button type="button" onClick={openCreate} disabled={!selectedSubHubId} data-testid="button-add-purchase">
            <Plus className="h-4 w-4" />
            Add purchase
          </Button>
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border bg-white p-4" data-testid="card-purchase-spend">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-500">
              <IndianRupee className="h-4 w-4 text-blue-600" />
              Recorded spend
            </div>
            <p className="mt-2 text-2xl font-bold text-[#162B4D]">{formatMoney(totalSpend)}</p>
            <p className="mt-1 text-xs text-slate-400">For the selected sub-hub and filters</p>
          </div>
          <div className="rounded-xl border bg-white p-4" data-testid="card-purchase-count">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-500">
              <Package className="h-4 w-4 text-emerald-600" />
              Purchase entries
            </div>
            <p className="mt-2 text-2xl font-bold text-[#162B4D]">{total.toLocaleString("en-IN")}</p>
            <p className="mt-1 text-xs text-slate-400">Each entry is an independent reference record</p>
          </div>
        </section>

        <section className="rounded-2xl border bg-white p-4 shadow-sm">
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="purchase-super-hub">Super Hub</Label>
              <Select value={selectedSuperHubId} onValueChange={setSelectedSuperHubId}>
                <SelectTrigger id="purchase-super-hub" data-testid="select-purchase-super-hub">
                  <SelectValue placeholder="Choose a super hub" />
                </SelectTrigger>
                <SelectContent>
                  {superHubs.map((hub) => <SelectItem key={hub.id} value={hub.id}>{hub.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="purchase-sub-hub">Sub Hub</Label>
              <Select value={selectedSubHubId} onValueChange={(value) => {
                setSelectedSubHubId(value);
                localStorage.setItem("fishtokri_last_subhub_id", value);
              }} disabled={!subHubs.length}>
                <SelectTrigger id="purchase-sub-hub" data-testid="select-purchase-sub-hub">
                  <SelectValue placeholder={subHubs.length ? "Choose a sub-hub" : "No sub-hubs available"} />
                </SelectTrigger>
                <SelectContent>
                  {subHubs.map((hub) => <SelectItem key={hub.id} value={hub.id}>{hub.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          {selectedSubHubId ? (
            <>
              <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div className="relative w-full lg:max-w-sm">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search products or notes"
                    className="pl-9"
                    data-testid="input-purchase-search"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="purchase-from-date" className="text-xs">From date</Label>
                    <Input id="purchase-from-date" type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} data-testid="input-purchase-from-date" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="purchase-to-date" className="text-xs">To date</Label>
                    <Input id="purchase-to-date" type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} data-testid="input-purchase-to-date" />
                  </div>
                </div>
                <Button type="button" variant="outline" onClick={() => setReload((value) => value + 1)} disabled={loadingPurchases || loadingProducts} data-testid="button-refresh-purchase-history">
                  <RefreshCw className={`h-4 w-4 ${loadingPurchases || loadingProducts ? "animate-spin" : ""}`} />
                  Refresh live stock
                </Button>
              </div>

              <div className="overflow-hidden rounded-xl border">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1050px] text-sm">
                    <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Date</th>
                        <th className="px-4 py-3">Product</th>
                        <th className="px-4 py-3 text-right">Bought quantity</th>
                        <th className="px-4 py-3 text-right">Price paid / unit</th>
                        <th className="px-4 py-3 text-right">Purchase total</th>
                        <th className="px-4 py-3 text-right">Current stock</th>
                        <th className="px-4 py-3 text-right">Current sell rate</th>
                        <th className="px-4 py-3">Notes</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loadingPurchases ? (
                        <tr><td colSpan={9} className="px-4 py-12 text-center text-slate-500"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading purchase history…</td></tr>
                      ) : purchases.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-12 text-center">
                            <div className="mx-auto flex max-w-sm flex-col items-center">
                              <div className="mb-3 rounded-full bg-blue-50 p-3 text-blue-600"><BookOpen className="h-5 w-5" /></div>
                              <p className="font-semibold text-[#162B4D]" data-testid="text-purchase-empty">No purchase entries yet</p>
                              <p className="mt-1 text-sm text-slate-500">Add a record to keep a daily reference of purchase prices and quantities.</p>
                            </div>
                          </td>
                        </tr>
                      ) : purchases.map((entry) => {
                        const currentProduct = productsById.get(entry.productId);
                        const liveUnit = currentProduct?.unit || entry.productUnit || "";
                        const isPerKg = currentProduct?.fishInventoryMode === "whole_fish" || currentProduct?.wholeFishInventory;
                        const livePrice = Number(currentProduct?.price);
                        const canCompareRates = !!currentProduct && !isPerKg && liveUnit === (entry.productUnit || liveUnit);
                        const rateDifference = livePrice - Number(entry.purchasePrice);
                        const inventoryText = currentProduct
                          ? `${Number(currentProduct.quantity ?? 0).toLocaleString("en-IN")} ${liveUnit}`.trim()
                          : "Product unavailable";
                        return (
                          <tr key={entry._id} className="hover:bg-slate-50/70" data-testid={`row-purchase-${entry._id}`}>
                            <td className="whitespace-nowrap px-4 py-3 text-slate-700">{formatPurchaseDate(entry.purchaseDate)}</td>
                            <td className="px-4 py-3">
                              <div className="font-semibold text-[#162B4D]">{entry.productName}</div>
                              <div className="text-xs text-slate-400">{entry.productUnit || "Unit not set"}</div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{Number(entry.quantity).toLocaleString("en-IN")} {entry.productUnit}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{formatMoney(Number(entry.purchasePrice))}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{formatMoney(Number(entry.quantity) * Number(entry.purchasePrice))}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums" data-testid={`text-live-stock-${entry._id}`}>{inventoryText}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-right">
                              {currentProduct ? (
                                <div className="tabular-nums">
                                  <div>{formatMoney(livePrice)}</div>
                                  <div className="text-xs text-slate-400">{isPerKg ? "per kg" : `per ${liveUnit || "unit"}`}</div>
                                  {canCompareRates && (
                                    <div className={`mt-1 flex items-center justify-end gap-1 text-xs font-medium ${rateDifference >= 0 ? "text-emerald-700" : "text-red-600"}`} data-testid={`text-rate-difference-${entry._id}`}>
                                      <TrendingUp className="h-3 w-3" />
                                      {rateDifference >= 0 ? "+" : ""}{formatMoney(rateDifference)} rate difference
                                    </div>
                                  )}
                                </div>
                              ) : <span className="text-slate-400">—</span>}
                            </td>
                            <td className="max-w-48 truncate px-4 py-3 text-slate-500" title={entry.notes || ""}>{entry.notes || "—"}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-right">
                              <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${entry.productName} purchase`} onClick={() => openEdit(entry)} data-testid={`button-edit-purchase-${entry._id}`}>
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button type="button" variant="ghost" size="icon" aria-label={`Delete ${entry.productName} purchase`} onClick={() => setDeleteTarget(entry)} data-testid={`button-delete-purchase-${entry._id}`}>
                                <Trash2 className="h-4 w-4 text-red-600" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-col gap-2 border-t bg-slate-50 px-4 py-3 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between">
                  <span>{total ? `Showing ${(page - 1) * 20 + 1}–${Math.min(page * 20, total)} of ${total}` : "No entries"}</span>
                  <div className="flex items-center justify-end gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={page <= 1 || loadingPurchases} onClick={() => setPage((value) => value - 1)} data-testid="button-purchases-previous-page">
                      <ChevronLeft className="h-4 w-4" /> Previous
                    </Button>
                    <span className="min-w-20 text-center">Page {totalPages ? page : 0} of {totalPages}</span>
                    <Button type="button" variant="outline" size="sm" disabled={!totalPages || page >= totalPages || loadingPurchases} onClick={() => setPage((value) => value + 1)} data-testid="button-purchases-next-page">
                      Next <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-dashed p-10 text-center text-slate-500">
              Select a sub-hub to view its products and purchase history.
            </div>
          )}
        </section>
      </main>

      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!saving) setDialogOpen(open); }}>
        <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit purchase entry" : "Record a purchase"}</DialogTitle>
            <DialogDescription>
              This is a reference-only entry. It will not change stock, inventory cost, or the product selling price.
            </DialogDescription>
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(savePurchase)} className="space-y-4">
              <FormField
                control={form.control}
                name="productId"
                rules={{ required: "Select a product" }}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Existing product</FormLabel>
                    <Popover open={productPickerOpen} onOpenChange={setProductPickerOpen}>
                      <FormControl>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            role="combobox"
                            aria-expanded={productPickerOpen}
                            disabled={loadingProducts}
                            className="w-full justify-between font-normal"
                            data-testid="select-purchase-product"
                          >
                            <span className="truncate text-left">
                              {loadingProducts
                                ? "Loading products…"
                                : selectedProduct
                                  ? displayProduct(selectedProduct)
                                  : "Search and select a product"}
                            </span>
                            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                          </Button>
                        </PopoverTrigger>
                      </FormControl>
                      <PopoverContent
                        align="start"
                        side="bottom"
                        sideOffset={4}
                        className="w-[var(--radix-popover-trigger-width)] p-0"
                        onOpenAutoFocus={(event) => event.preventDefault()}
                      >
                        <Command>
                          <CommandInput
                            placeholder="Search products…"
                            value={productSearchTerm}
                            onValueChange={setProductSearchTerm}
                            data-testid="input-purchase-product-search"
                          />
                          <div className="relative">
                          <CommandList
                            ref={productListRef}
                            onScroll={updateProductListMetrics}
                            className="purchase-product-list max-h-[184px] overflow-y-auto overscroll-contain pr-4"
                          >
                            <CommandEmpty>No matching products found.</CommandEmpty>
                            <CommandGroup>
                              {products.map((product) => (
                                <CommandItem
                                  key={product.id}
                                  value={`${displayProduct(product)} ${product.id}`}
                                  onSelect={() => {
                                    field.onChange(product.id);
                                    setProductPickerOpen(false);
                                    setProductSearchTerm("");
                                  }}
                                  data-testid={`option-purchase-product-${product.id}`}
                                >
                                  <Check className={`h-4 w-4 ${field.value === product.id ? "opacity-100" : "opacity-0"}`} />
                                  <span className="truncate">{displayProduct(product)}</span>
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          </CommandList>
                          {productListMetrics.scrollHeight > productListMetrics.clientHeight && (
                            <div
                              ref={productScrollTrackRef}
                              role="scrollbar"
                              aria-label="Product list scrollbar"
                              aria-orientation="vertical"
                              aria-valuemin={0}
                              aria-valuemax={Math.max(0, productListMetrics.scrollHeight - productListMetrics.clientHeight)}
                              aria-valuenow={Math.round(productListMetrics.scrollTop)}
                              tabIndex={0}
                              onPointerDown={handleProductScrollTrackPointerDown}
                              onPointerMove={(event) => {
                                if (event.currentTarget.hasPointerCapture(event.pointerId)) moveProductListScrollThumb(event.clientY);
                              }}
                              onPointerUp={(event) => {
                                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                              }}
                              onPointerCancel={(event) => {
                                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                              }}
                              onKeyDown={handleProductScrollTrackKeyDown}
                              className="purchase-product-scroll-track"
                            >
                              <span
                                className="purchase-product-scroll-thumb"
                                style={{
                                  height: `${Math.max(24, (productListMetrics.clientHeight / productListMetrics.scrollHeight) * productListMetrics.clientHeight)}px`,
                                  top: `${(productListMetrics.scrollTop / Math.max(1, productListMetrics.scrollHeight - productListMetrics.clientHeight)) * Math.max(0, productListMetrics.clientHeight - Math.max(24, (productListMetrics.clientHeight / productListMetrics.scrollHeight) * productListMetrics.clientHeight))}px`,
                                }}
                              />
                            </div>
                          )}
                          </div>
                        </Command>
                      </PopoverContent>
                    </Popover>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {selectedProduct && (
                <div className="grid gap-3 rounded-xl border border-blue-100 bg-blue-50/60 p-3 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Current inventory</p>
                    <p className="mt-1 font-semibold text-[#162B4D]" data-testid="text-selected-product-stock">
                      {Number(selectedProduct.quantity ?? 0).toLocaleString("en-IN")} {selectedProduct.unit}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Current selling rate</p>
                    <p className="mt-1 font-semibold text-[#162B4D]" data-testid="text-selected-product-selling-price">
                      {formatMoney(Number(selectedProduct.price ?? 0))} {selectedProduct.fishInventoryMode === "whole_fish" ? "per kg" : `per ${selectedProduct.unit || "unit"}`}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-3">
                <FormField
                  control={form.control}
                  name="purchaseDate"
                  rules={{ required: "Enter a purchase date", pattern: { value: /^\d{4}-\d{2}-\d{2}$/, message: "Enter a valid date" } }}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Purchase date</FormLabel>
                      <FormControl><Input type="date" {...field} data-testid="input-purchase-date" /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="quantity"
                  rules={{ required: "Enter a quantity", validate: (value) => Number.isFinite(Number(value)) && Number(value) > 0 || "Quantity must be greater than zero" }}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Quantity bought {selectedProduct?.unit ? `(${selectedProduct.unit})` : ""}</FormLabel>
                      <FormControl><Input type="number" min="0.001" step="any" inputMode="decimal" {...field} data-testid="input-purchase-quantity" /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="purchasePrice"
                  rules={{ required: "Enter the price paid", validate: (value) => Number.isFinite(Number(value)) && Number(value) >= 0 || "Price must be zero or more" }}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Price paid per unit (₹)</FormLabel>
                      <FormControl><Input type="number" min="0" step="0.01" inputMode="decimal" {...field} data-testid="input-purchase-unit-price" /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="notes"
                rules={{ maxLength: { value: 1000, message: "Notes must be 1,000 characters or less" } }}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Notes (optional)</FormLabel>
                    <FormControl><Input placeholder="Supplier, quality, or other reference" {...field} data-testid="input-purchase-notes" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2.5 text-sm">
                <span className="text-slate-600">Recorded purchase total</span>
                <strong className="text-[#162B4D]" data-testid="text-purchase-total">{formatMoney(formTotal)}</strong>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving} data-testid="button-cancel-purchase">Cancel</Button>
                <Button type="submit" disabled={saving || !selectedSubHubId} data-testid="button-save-purchase">
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  {editing ? "Save changes" : "Save purchase"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this purchase entry?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes only the reference record for {deleteTarget?.productName ?? "this purchase"}. Inventory will not change.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete-purchase">Keep entry</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => { event.preventDefault(); void deletePurchase(); }} className="bg-red-600 text-white hover:bg-red-700" data-testid="button-confirm-delete-purchase">
              Delete entry
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
