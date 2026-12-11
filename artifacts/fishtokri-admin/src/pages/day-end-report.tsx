import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Download, Package, ChevronDown, ChevronRight,
  Printer, X, Search, ArrowUpDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { InvoiceModal } from "@/components/InvoiceModal";
import { orderSource } from "@/lib/order-source";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import * as XLSX from "xlsx";
import { printHtmlWithQZ } from "@/lib/qz-print";
import { normalizePaymentStatus, paymentStatusDisplayLabel } from "@/lib/invoice-payment-status.mjs";
import { useToast } from "@/hooks/use-toast";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") || "";
const POPPINS = { fontFamily: "Poppins, sans-serif" };

function getToken() { return localStorage.getItem("fishtokri_token") || ""; }
function getAdmin() {
  try { return JSON.parse(localStorage.getItem("fishtokri_admin") || "null"); } catch { return null; }
}
async function apiFetch(path: string) {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error(`Request failed: ${path}`);
  return res.json();
}

function today() { return new Date().toISOString().slice(0, 10); }

function formatDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function formatRupees(n: number) {
  return `₹${(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}
function formatTime12(t: string): string {
  const str = String(t).trim();
  // If the string already has an AM/PM suffix (12-hour format), parse and re-format it.
  const ampmMatch = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampmMatch) {
    const h = parseInt(ampmMatch[1], 10) % 12 || 12;
    return `${h}:${ampmMatch[2]} ${ampmMatch[3].toUpperCase()}`;
  }
  // Otherwise treat as 24-hour format.
  const match = str.match(/(\d{1,2}):(\d{2})/);
  if (!match) return str;
  let h = parseInt(match[1], 10);
  const min = match[2];
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${min} ${ampm}`;
}
function formatTimeSlot(o: any): string | null {
  if (o?.timeslotStart && o?.timeslotEnd) return `${formatTime12(o.timeslotStart)} to ${formatTime12(o.timeslotEnd)}`;
  if (o?.timeslotLabel) { const m = String(o.timeslotLabel).match(/\(([^)]+)\)/); return m ? m[1] : o.timeslotLabel; }
  return null;
}
function orderItemsTotal(items: any[]) {
  return (items ?? []).reduce((s: number, i: any) => s + (Number(i.price) || 0) * (Number(i.quantity) || 1), 0);
}
function effectiveTotal(o: any): number {
  const saved = Number(o?.total); if (saved > 0) return saved;
  const sub = orderItemsTotal(Array.isArray(o?.items) ? o.items : []);
  return Math.max(
    0,
    sub
      - (Number(o?.discount) || 0)
      + (Number(o?.slotCharge) || 0)
      + (Number(o?.deliveryCharge) || 0)
      + (Number(o?.areaDeliveryCharge) || 0)
      + (Number(o?.instantDeliveryCharge) || 0),
  );
}
function numberToWords(n: number): string {
  const ones = ["","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
  const tens = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
  function h(x: number): string {
    if (x < 20) return ones[x];
    if (x < 100) return tens[Math.floor(x/10)] + (x%10 ? " "+ones[x%10] : "");
    if (x < 1000) return ones[Math.floor(x/100)]+" Hundred"+(x%100 ? " "+h(x%100) : "");
    if (x < 100000) return h(Math.floor(x/1000))+" Thousand"+(x%1000 ? " "+h(x%1000) : "");
    if (x < 10000000) return h(Math.floor(x/100000))+" Lakh"+(x%100000 ? " "+h(x%100000) : "");
    return h(Math.floor(x/10000000))+" Crore"+(x%10000000 ? " "+h(x%10000000) : "");
  }
  const int = Math.floor(Math.abs(n)), dec = Math.round((Math.abs(n)-int)*100);
  if (int === 0 && dec === 0) return "Zero Rupees";
  let r = int > 0 ? h(int)+" Rupees" : "";
  if (dec > 0) r += (r ? " and " : "")+h(dec)+" Paise";
  return r;
}

function paymentBadgeStyle(status: string): React.CSSProperties {
  const s = String(status || "").toLowerCase();
  if (s === "paid") return { background: "#16a34a", color: "#fff" };
  if (s === "partial") return { background: "#d97706", color: "#fff" };
  if (s === "unpaid") return { background: "#dc2626", color: "#fff" };
  return { background: "#6b7280", color: "#fff" };
}
function orderStatusBadgeStyle(status: string): React.CSSProperties {
  const s = String(status || "").toLowerCase();
  if (s === "delivered") return { background: "#16a34a", color: "#fff" };
  if (s === "cancelled") return { background: "#dc2626", color: "#fff" };
  if (s === "out_for_delivery") return { background: "#2563eb", color: "#fff" };
  if (s === "confirmed") return { background: "#7c3aed", color: "#fff" };
  if (s === "pending") return { background: "#d97706", color: "#fff" };
  if (s === "takeaway") return { background: "#ea580c", color: "#fff" };
  return { background: "#6b7280", color: "#fff" };
}


// ── Custom drag scrollbar (always-visible, works regardless of OS/browser) ────
// ── Multi-select checkbox filter dropdown ────────────────────────────────────
function MultiFilterDropdown<T extends string>({
  label, selected, options, onToggle, onClear,
}: {
  label: string;
  selected: Set<T>;
  options: [T, string][];
  onToggle: (value: T) => void;
  onClear: () => void;
}) {
  const count = selected.size;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button style={{
          height: 32, padding: "0 12px", borderRadius: 20, border: "1px solid",
          fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "Poppins, sans-serif", whiteSpace: "nowrap",
          display: "flex", alignItems: "center", gap: 5,
          background: count > 0 ? "#364F9F" : "#f3f4f6",
          color: count > 0 ? "#fff" : "#555",
          borderColor: count > 0 ? "transparent" : "#e5e7eb",
        }}>
          {label}{count > 0 ? ` (${count})` : ""}
          <ChevronDown style={{ width: 12, height: 12 }} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" style={{ fontFamily: "Poppins, sans-serif", minWidth: 180 }}>
        {options.map(([val, optLabel]) => (
          <DropdownMenuCheckboxItem
            key={val}
            checked={selected.has(val)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={() => onToggle(val)}
            className="text-sm"
          >
            {optLabel}
          </DropdownMenuCheckboxItem>
        ))}
        {count > 0 && (
          <>
            <div style={{ borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />
            <button
              onClick={onClear}
              style={{ width: "100%", textAlign: "left", padding: "6px 8px", fontSize: 12, color: "#dc2626", background: "none", border: "none", cursor: "pointer", fontFamily: "Poppins, sans-serif" }}
            >
              Clear all
            </button>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DragScrollbar({ scrollRef }: { scrollRef: React.RefObject<HTMLDivElement | null> }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const dragStartX = useRef(0);
  const dragStartScroll = useRef(0);

  const updateThumb = useCallback(() => {
    const el = scrollRef.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!el || !track || !thumb) return;
    const { scrollWidth, clientWidth, scrollLeft } = el;
    if (scrollWidth <= clientWidth) { thumb.style.display = "none"; return; }
    thumb.style.display = "block";
    const trackW = track.clientWidth;
    const thumbW = Math.max(40, (clientWidth / scrollWidth) * trackW);
    const maxScroll = scrollWidth - clientWidth;
    const thumbLeft = (scrollLeft / maxScroll) * (trackW - thumbW);
    thumb.style.width = `${thumbW}px`;
    thumb.style.left = `${thumbLeft}px`;
  }, [scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.addEventListener("scroll", updateThumb, { passive: true });
    const ro = new ResizeObserver(updateThumb);
    ro.observe(el);
    updateThumb();
    return () => { el.removeEventListener("scroll", updateThumb); ro.disconnect(); };
  }, [scrollRef, updateThumb]);

  const onThumbPointerDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    // Pointer capture: browser tracks pointer even outside the window/tab until pointerup.
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragging.current = true;
    dragStartX.current = e.clientX;
    dragStartScroll.current = scrollRef.current?.scrollLeft ?? 0;
    if (thumbRef.current) thumbRef.current.style.cursor = "grabbing";
  }, [scrollRef]);

  const onThumbPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging.current) return;
    const el = scrollRef.current; const track = trackRef.current; const thumb = thumbRef.current;
    if (!el || !track || !thumb) return;
    const dx = e.clientX - dragStartX.current;
    const trackW = track.clientWidth;
    const thumbW = thumb.clientWidth;
    const available = trackW - thumbW;
    if (available <= 0) return; // guard: thumb fills entire track, nothing to drag
    const ratio = dx / available;
    el.scrollLeft = dragStartScroll.current + ratio * (el.scrollWidth - el.clientWidth);
  }, [scrollRef]);

  const onThumbPointerUp = useCallback((e: React.PointerEvent) => {
    dragging.current = false;
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    if (thumbRef.current) thumbRef.current.style.cursor = "grab";
  }, []);

  const onTrackPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as Node) === thumbRef.current) return; // let thumb handler take it
    const thumb = thumbRef.current; const track = trackRef.current; const el = scrollRef.current;
    if (!thumb || !track || !el) return;
    const rect = track.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const thumbW = thumb.clientWidth;
    const available = rect.width - thumbW;
    if (available <= 0) return; // guard: no room to move
    const ratio = Math.max(0, Math.min(1, (clickX - thumbW / 2) / available));
    el.scrollLeft = ratio * (el.scrollWidth - el.clientWidth);
  }, [scrollRef]);

  return (
    <div
      ref={trackRef}
      onPointerDown={onTrackPointerDown}
      style={{
        position: "relative", height: 12, background: "#e2e8f0", borderRadius: 8,
        marginBottom: 8, cursor: "pointer", userSelect: "none", flexShrink: 0,
      }}
    >
      <div
        ref={thumbRef}
        onPointerDown={onThumbPointerDown}
        onPointerMove={onThumbPointerMove}
        onPointerUp={onThumbPointerUp}
        onPointerCancel={onThumbPointerUp}
        style={{
          position: "absolute", top: 2, height: 8,
          background: "#94a3b8", borderRadius: 6, cursor: "grab",
          transition: "background 0.15s",
          touchAction: "none",
        }}
        onMouseEnter={e => (e.currentTarget.style.background = "#64748b")}
        onMouseLeave={e => { if (!dragging.current) e.currentTarget.style.background = "#94a3b8"; }}
      />
    </div>
  );
}

// ── ORDERS REPORT ─────────────────────────────────────────────────────────────
function OrdersReport({ from, to, onDownload, downloadRef }: { from: string; to: string; onDownload: (fn: () => void) => void; downloadRef: any }) {
  const [invoiceOrder, setInvoiceOrder] = useState<any | null>(null);
  const [ordSearch, setOrdSearch] = useState("");
  const [ordSourceFilter, setOrdSourceFilter] = useState("");
  const [ordPayFilter, setOrdPayFilter] = useState<Set<"paid" | "partial" | "unpaid">>(new Set());
  const [ordPayModeFilter, setOrdPayModeFilter] = useState<Set<"cash" | "upi" | "card" | "wallet">>(new Set());
  const [ordStatusFilter, setOrdStatusFilter] = useState<Set<"confirmed" | "out_for_delivery" | "delivered" | "takeaway" | "pending" | "cancelled">>(new Set());
  const [openInfoCard, setOpenInfoCard] = useState<string | null>(null);

  function toggleInSet<T>(set: Set<T>, setter: (s: Set<T>) => void, value: T) {
    const next = new Set(set);
    if (next.has(value)) next.delete(value); else next.add(value);
    setter(next);
  }
  const [ordSort, setOrdSort] = useState<"default" | "total_desc" | "total_asc" | "customer_az" | "invoice_az">("default");

  const tableScrollRef = useRef<HTMLDivElement>(null);

  function orderMatchesPayMode(o: any, mode: string): boolean {
    const pays: any[] = Array.isArray(o.payments) ? o.payments : [];
    const matchesCategory = (value: unknown): boolean => {
      const modeParts = String(value ?? "")
        .trim()
        .replace(/^custom_/i, "")
        .toLowerCase()
        .split("+")
        .map((part) => part.trim().replace(/[\s_-]+/g, ""))
        .filter(Boolean);

      return modeParts.some((part) => {
        if (mode === "cash") return part === "cod" || part.includes("cash");
        if (mode === "upi") {
          return ["upi", "gpay", "googlepay", "paytm", "phonepe", "phonepay", "bhim", "amazonpay", "rzpay", "razorpay"]
            .some((alias) => part.includes(alias));
        }
        if (mode === "card") return part.includes("card") || ["visa", "mastercard", "amex"].includes(part);
        if (mode === "wallet") return part.includes("wallet");
        return false;
      });
    };

    // Check both the payment entries and the summary field. A single custom
    // entry such as "CASH+UPI" belongs to both categories; it is not an error.
    return [...pays.map((p: any) => p?.mode), o.paymentMode].some(matchesCategory);
  }

  function orderWalletUsed(o: any): number {
    const pays: any[] = Array.isArray(o.payments) ? o.payments : [];
    return pays
      .filter((p: any) => String(p?.mode || "").toLowerCase() === "wallet")
      .reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
  }

  function orderDueAmount(o: any): number {
    const status = String(o.paymentStatus || "").toLowerCase();
    const total = Number(o.total) || 0;
    if (status === "paid") return 0;
    // Unpaid: always the full order total — DB dueAmount may be 0 for older records
    if (status === "unpaid") return total;
    // Partial: trust dueAmount when explicitly positive, else derive from paidAmount
    if (status === "partial") {
      if (o.dueAmount != null && Number(o.dueAmount) > 0) return Number(o.dueAmount);
      if (o.paidAmount != null) return Math.max(0, total - Number(o.paidAmount));
      return total;
    }
    return 0;
  }

function orderChannel(o: any): "web" | "pos" | null {
  const orderId = String(o.orderId || "").replace(/^#/, "").toUpperCase();
  if (orderId.startsWith("FTW")) return "web";
  if (orderId.startsWith("FTS")) return "pos";
  return null;
}

  const { data, isLoading, isError } = useQuery({
    queryKey: ["day-end-orders", from, to],
    queryFn: () => {
      const p = new URLSearchParams({ from, to });
      return apiFetch(`/api/reports/day-end/orders?${p}`);
    },
  });

  const orders: any[] = data?.orders ?? [];

  const filteredOrders = useMemo(() => {
    let list = [...orders];
    const q = ordSearch.trim().toLowerCase();
    if (q) {
      const words = q.split(/\s+/).filter(Boolean);
      list = list.filter(o => {
        const invoiceRaw = String(o.invoiceNo || o.orderId || "").toLowerCase();
        const invoiceNoHash = invoiceRaw.startsWith("#") ? invoiceRaw.slice(1) : invoiceRaw;
        const haystack = [
          o.customerName || "",
          o.phone || "",
          invoiceRaw,
          invoiceNoHash,
          o.deliveryPerson || "",
          o.itemsSummary || "",
        ].join(" ").toLowerCase();
        return words.every(word => haystack.includes(word));
      });
    }
    if (ordPayFilter.size > 0) list = list.filter(o => ordPayFilter.has(normalizePaymentStatus(o.paymentStatus) as any));
    if (ordPayModeFilter.size > 0) list = list.filter(o => Array.from(ordPayModeFilter).some(m => orderMatchesPayMode(o, m)));
    if (ordStatusFilter.size > 0) list = list.filter(o => ordStatusFilter.has(String(o.status || "").toLowerCase() as any));
    if (ordSourceFilter) list = list.filter(o => orderSource(o).category === ordSourceFilter);
    if (ordSort === "total_desc") list.sort((a, b) => (b.total || 0) - (a.total || 0));
    else if (ordSort === "total_asc") list.sort((a, b) => (a.total || 0) - (b.total || 0));
    else if (ordSort === "customer_az") list.sort((a, b) => (a.customerName || "").localeCompare(b.customerName || ""));
    else if (ordSort === "invoice_az") list.sort((a, b) => (a.invoiceNo || "").localeCompare(b.invoiceNo || ""));
    return list;
  }, [orders, ordSearch, ordPayFilter, ordPayModeFilter, ordStatusFilter, ordSourceFilter, ordSort]);

  const stats = useMemo(() => {
    let cash = 0, upi = 0, card = 0, wallet = 0, totalRev = 0, unpaid = 0, walletUsedTotal = 0;

    for (const o of filteredOrders) {
      const isCancelled = String(o.orderStatus || o.status || "").toLowerCase() === "cancelled";
      const total = Number(o.total) || 0;
      const statusLower = String(o.paymentStatus || "").toLowerCase();
      const isUnpaid = statusLower === "unpaid";
      const isPartial = statusLower === "partial";

      // Unpaid dues — only for non-cancelled orders
      if (!isCancelled) {
        if (isUnpaid) {
          unpaid += total;
        } else if (isPartial) {
          if (o.dueAmount != null && Number(o.dueAmount) > 0) {
            unpaid += Number(o.dueAmount);
          } else if (o.paidAmount != null) {
            unpaid += Math.max(0, total - Number(o.paidAmount));
          } else {
            unpaid += total;
          }
        }
      }

      // Cancelled or fully unpaid → no revenue contribution
      if (isCancelled || isUnpaid) continue;

      const pays: any[] = Array.isArray(o.payments) ? o.payments : [];

      // Wallet used: prefer payments[] wallet entries; fall back to o.walletUsed (now in server response)
      const walletFromPays = pays
        .filter((p: any) => String(p?.mode || "").toLowerCase() === "wallet")
        .reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
      const walletUsed = walletFromPays > 0 ? walletFromPays : (Number(o.walletUsed) || 0);

      // Collected = total − wallet (the physically received non-wallet amount)
      const collected = Math.max(0, total - walletUsed);

      // Excess: physically received more than order total → credited back to wallet balance
      const nonWalletPaid = pays
        .filter((p: any) => String(p?.mode || "").toLowerCase() !== "wallet")
        .reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
      wallet += Math.max(0, nonWalletPaid - total);

      // Grand total: one contribution per order, no double-counting across modes
      totalRev += collected;
      walletUsedTotal += walletUsed;

      // Mode buckets use the SAME filter logic as the UI mode buttons.
      // An order with mixed modes (e.g. Cash + UPI) contributes its full collected
      // amount to BOTH buckets — consistent with: "filter by mode → sum total−wallet".
      if (orderMatchesPayMode(o, "cash")) cash += collected;
      if (orderMatchesPayMode(o, "upi"))  upi  += collected;
      if (orderMatchesPayMode(o, "card")) card += collected;
    }

    const r2 = (n: number) => Math.round(n * 100) / 100;
    return {
      cash:       r2(cash),
      upi:        r2(upi),
      card:       r2(card),
      wallet:     r2(wallet),
      totalRev:   r2(totalRev + wallet),
      // netRev = physically collected via cash/UPI/card (wallet bonuses excluded).
      // This is the correct base for Today's Sales — wallet overpayments are excess
      // amounts credited back to customer wallets, not business revenue.
      netRev:        r2(totalRev),
      unpaid:        r2(unpaid),
      walletUsedTotal: r2(walletUsedTotal),
      todaySales:    r2(totalRev + walletUsedTotal + unpaid),
    };
  }, [filteredOrders]);

  const handleDownload = useCallback(() => {
    if (!filteredOrders.length) return;
    const webOrderCount = filteredOrders.filter(o => orderChannel(o) === "web").length;
    const posOrderCount = filteredOrders.filter(o => orderChannel(o) === "pos").length;
    const rows: any[] = [["Invoice No","Order Placed","Delivery Date","Customer","Phone","Items & Qty","Total (₹)","Wallet Used (₹)","Bal. Due Cash/UPI (₹)","Due Amount (₹)","Delivery Partner","Payment Mode","Payment Status","Order Status","Source","Campaign"]];
    for (const o of filteredOrders) {
      const itemsQty = (o.items || []).map((it: any) => `${it.name} × ${it.quantity}`).join(", ");
      const placedDate = o.createdAt ? new Date(o.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
      const delivDate = o.deliveryDate ? formatDate(o.deliveryDate) : "—";
      const due = orderDueAmount(o);
      const walletUsed = orderWalletUsed(o);
      const balDueCashUpi = (Number(o.total) || 0) - walletUsed;
      rows.push([o.invoiceNo, placedDate, delivDate, o.customerName, o.phone, itemsQty, o.total, walletUsed > 0 ? walletUsed : "—", walletUsed > 0 ? balDueCashUpi : "—", due > 0 ? due : "—", o.deliveryPerson || "—", o.paymentMode, paymentStatusDisplayLabel(o.paymentStatus), String(o.status || "").replace(/_/g, " "), orderSource(o).source, orderSource(o).campaign]);
    }
    rows.push([]);
    rows.push(["SUMMARY", "", "", "", "", "", "", "", "", "", "", "", "", ""]);
    rows.push(["Showing (filtered)", filteredOrders.length, "of", orders.length, "total orders"]);
    rows.push(["FTW Web Orders", webOrderCount]);
    rows.push(["FTS POS Orders", posOrderCount]);
    rows.push(["Cash Revenue", stats.cash]);
    rows.push(["UPI Revenue", stats.upi]);
    rows.push(["Card Revenue", stats.card]);
    rows.push(["Grand Total (Cash+UPI+Card)", stats.totalRev]);
    rows.push(["Wallet Collected (Extra)", stats.wallet]);
    rows.push(["Unpaid Dues", stats.unpaid]);
    rows.push(["Today's Sales (Cash+UPI+Card+Wallet Used+Unpaid)", stats.todaySales]);
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = [{wch:20},{wch:22},{wch:14},{wch:48},{wch:14},{wch:22},{wch:14},{wch:14},{wch:20},{wch:14},{wch:16},{wch:16},{wch:16},{wch:18},{wch:16},{wch:24}];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Orders Report");
    XLSX.writeFile(wb, `orders-report-${from}-to-${to}.xlsx`);
  }, [filteredOrders, orders.length, stats, from, to]);

  downloadRef.current = handleDownload;

  return (
    <div style={POPPINS}>
      {/* Stats strip */}
      {(() => {
        const cancelledCount = filteredOrders.filter(o => String(o.orderStatus || o.status || "").toLowerCase() === "cancelled").length;
        const regularCount   = filteredOrders.length - cancelledCount;
        const webOrderCount  = filteredOrders.filter(o => orderChannel(o) === "web").length;
        const posOrderCount  = filteredOrders.filter(o => orderChannel(o) === "pos").length;

        type InfoLine = { label: string; color: string; value?: string };
        type StatCard = {
          label: string;
          value: string;
          color: string;
          sub?: { text: string; color: string }[];
          info?: { lines: InfoLine[]; note?: string };
        };

        const cards: StatCard[] = [
          {
            label: "Total Orders",
            value: String(filteredOrders.length),
            color: "#000",
            sub: [
              { text: `${regularCount} regular`, color: "#16a34a" },
              { text: `${cancelledCount} cancelled`, color: "#dc2626" },
              { text: `${webOrderCount} web (FTW)`, color: "#2563eb" },
              { text: `${posOrderCount} POS (FTS)`, color: "#ea580c" },
            ],
          },
          { label: "Cash Payment",     value: formatRupees(stats.cash),       color: "#16a34a" },
          { label: "UPI Payment",      value: formatRupees(stats.upi),        color: "#7c3aed" },
          { label: "Card Payment",     value: formatRupees(stats.card),       color: "#ea580c" },
          {
            label: "Grand Total",
            value: formatRupees(stats.totalRev),
            color: "#000",
            info: {
              lines: [
                { label: "Cash Payment",     color: "#16a34a", value: formatRupees(stats.cash) },
                { label: "UPI Payment",      color: "#7c3aed", value: formatRupees(stats.upi) },
                { label: "Card Payment",     color: "#ea580c", value: formatRupees(stats.card) },
                { label: "Wallet Bonuses",   color: "#2563eb", value: formatRupees(stats.wallet) },
              ],
              note: "Net collected per order (order total minus any wallet portion used), plus excess wallet bonuses received.",
            },
          },
          { label: "Wallet Collected", value: formatRupees(stats.wallet),     color: "#2563eb" },
          { label: "Unpaid Dues",      value: formatRupees(stats.unpaid),     color: "#dc2626" },
          {
            label: "Today's Sales",
            value: formatRupees(stats.todaySales),
            color: "#0f766e",
            info: {
              lines: [
                { label: "Net Collected (Cash + UPI + Card)", color: "#0f766e", value: formatRupees(stats.netRev) },
                { label: "Wallet Used",                       color: "#7c3aed", value: formatRupees(stats.walletUsedTotal) },
                { label: "Unpaid Dues",                       color: "#dc2626", value: formatRupees(stats.unpaid) },
              ],
              note: "Wallet Collected (excess bonuses credited back to customer wallets) is excluded — only wallet amounts used to pay for orders are included.",
            },
          },
        ];

        return (
          <>
            {/* Click-outside backdrop to close any open info popover */}
            {openInfoCard && (
              <div
                onClick={() => setOpenInfoCard(null)}
                style={{ position: "fixed", inset: 0, zIndex: 99 }}
              />
            )}
            <div style={{ display: "flex", gap: 0, background: "#fff", borderRadius: 14, border: "1px solid #ebebeb", marginBottom: 20, overflow: "visible" }}>
              {cards.map((s, i, arr) => {
                const isOpen = openInfoCard === s.label;
                return (
                  <div
                    key={s.label}
                    style={{
                      flex: 1,
                      padding: "16px 14px",
                      borderRight: i < arr.length - 1 ? "1px solid #ebebeb" : "none",
                      position: "relative",
                      borderRadius: i === 0 ? "14px 0 0 14px" : i === arr.length - 1 ? "0 14px 14px 0" : undefined,
                    }}
                  >
                    {/* Header row: label + optional (i) button */}
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 5 }}>
                      <p style={{ fontSize: 9, fontWeight: 600, color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", margin: 0 }}>{s.label}</p>
                      {s.info && (
                        <button
                          onClick={(e) => { e.stopPropagation(); setOpenInfoCard(isOpen ? null : s.label); }}
                          title="How is this calculated?"
                          style={{
                            background: isOpen ? "#e0e7ff" : "none",
                            border: "1px solid",
                            borderColor: isOpen ? "#818cf8" : "#cbd5e1",
                            color: isOpen ? "#4338ca" : "#94a3b8",
                            borderRadius: "50%",
                            width: 16,
                            height: 16,
                            fontSize: 9,
                            fontWeight: 700,
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            lineHeight: 1,
                            flexShrink: 0,
                            padding: 0,
                            transition: "all 0.15s",
                          }}
                        >
                          i
                        </button>
                      )}
                    </div>

                    <p style={{ fontSize: 17, fontWeight: 700, color: s.color, lineHeight: 1.1 }}>{s.value}</p>

                    {s.sub && (
                      <div style={{ display: "flex", gap: 8, marginTop: 5, flexWrap: "wrap" }}>
                        {s.sub.map(line => (
                          <span key={line.text} style={{ fontSize: 10, fontWeight: 600, color: line.color }}>{line.text}</span>
                        ))}
                      </div>
                    )}

                    {/* Info popover */}
                    {s.info && isOpen && (
                      <div
                        onClick={e => e.stopPropagation()}
                        style={{
                          position: "absolute",
                          top: "calc(100% + 8px)",
                          right: 0,
                          zIndex: 100,
                          background: "#fff",
                          border: "1px solid #e2e8f0",
                          borderRadius: 12,
                          boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
                          padding: "14px 16px",
                          minWidth: 230,
                          maxWidth: 280,
                        }}
                      >
                        {/* Arrow */}
                        <div style={{
                          position: "absolute",
                          top: -6,
                          right: 12,
                          width: 10,
                          height: 10,
                          background: "#fff",
                          border: "1px solid #e2e8f0",
                          borderRight: "none",
                          borderBottom: "none",
                          transform: "rotate(45deg)",
                        }} />

                        <p style={{ fontSize: 10, fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 10 }}>
                          How it's calculated
                        </p>

                        <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                          {s.info.lines.map((line, li) => (
                            <div key={line.label} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              {li > 0 && (
                                <span style={{ fontSize: 11, color: "#94a3b8", fontWeight: 600, width: 10, flexShrink: 0, textAlign: "center" }}>+</span>
                              )}
                              {li === 0 && <span style={{ width: 10, flexShrink: 0 }} />}
                              <span style={{
                                flex: 1,
                                fontSize: 11,
                                fontWeight: 600,
                                color: line.color === "#000" ? "#1e293b" : line.color,
                                background: line.color === "#000" ? "#f1f5f9" : `${line.color}15`,
                                borderRadius: 6,
                                padding: "3px 8px",
                              }}>
                                {line.label}
                              </span>
                              {line.value && (
                                <span style={{ fontSize: 11, fontWeight: 700, color: "#334155", flexShrink: 0 }}>{line.value}</span>
                              )}
                            </div>
                          ))}
                        </div>

                        {/* Divider + total */}
                        <div style={{ borderTop: "1px solid #f1f5f9", marginTop: 10, paddingTop: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span style={{ fontSize: 11, fontWeight: 700, color: "#1e293b" }}>{s.label}</span>
                          <span style={{ fontSize: 13, fontWeight: 800, color: s.color === "#000" ? "#1e293b" : s.color }}>{s.value}</span>
                        </div>

                        {s.info.note && (
                          <p style={{ fontSize: 10, color: "#94a3b8", marginTop: 8, lineHeight: 1.5, borderTop: "1px solid #f1f5f9", paddingTop: 8 }}>
                            {s.info.note}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        );
      })()}

      {isLoading && <div style={{ textAlign: "center", padding: "60px 0", color: "#aaa", fontSize: 14 }}>Loading orders…</div>}
      {isError && <div style={{ textAlign: "center", padding: "60px 0", color: "#ef4444", fontSize: 14 }}>Failed to load. Please try again.</div>}
      {!isLoading && !isError && orders.length === 0 && (
        <div style={{ textAlign: "center", padding: "60px 0", color: "#aaa" }}>
          <Package style={{ width: 40, height: 40, margin: "0 auto 10px", opacity: 0.3 }} />
          <p style={{ fontSize: 14, fontWeight: 500 }}>No orders found for this period</p>
        </div>
      )}

      {/* Search / Filter / Sort toolbar */}
      {!isLoading && !isError && orders.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
          {/* Search */}
          <div style={{ position: "relative", flexShrink: 0 }}>
            <Search style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", width: 13, height: 13, color: "#aaa", pointerEvents: "none" }} />
            <input
              type="text"
              placeholder="Search customer, phone, invoice…"
              value={ordSearch}
              onChange={e => setOrdSearch(e.target.value)}
              style={{ paddingLeft: 28, paddingRight: 10, height: 32, border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 12, fontFamily: "Poppins, sans-serif", color: "#000", background: "#fff", width: 230, outline: "none" }}
            />
          </div>

          {/* Payment status multi-select */}
          <MultiFilterDropdown
            label="Pay Status"
            selected={ordPayFilter}
            options={[
              ["paid", "Paid"],
              ["partial", "Partial"],
              ["unpaid", "Unpaid"],
            ]}
            onToggle={(v) => toggleInSet(ordPayFilter, setOrdPayFilter, v as any)}
            onClear={() => setOrdPayFilter(new Set())}
          />

          {/* Payment mode multi-select */}
          <MultiFilterDropdown
            label="Pay Mode"
            selected={ordPayModeFilter}
            options={[
              ["cash", "Cash"],
              ["upi", "UPI"],
              ["card", "Card"],
              ["wallet", "Wallet"],
            ]}
            onToggle={(v) => toggleInSet(ordPayModeFilter, setOrdPayModeFilter, v as any)}
            onClear={() => setOrdPayModeFilter(new Set())}
          />

          {/* Order status multi-select */}
          <MultiFilterDropdown
            label="Order Status"
            selected={ordStatusFilter}
            options={[
              ["confirmed", "Confirmed"],
              ["out_for_delivery", "Out for Delivery"],
              ["delivered", "Delivered"],
              ["takeaway", "Takeaway"],
              ["pending", "Pending"],
              ["cancelled", "Cancelled"],
            ]}
            onToggle={(v) => toggleInSet(ordStatusFilter, setOrdStatusFilter, v as any)}
            onClear={() => setOrdStatusFilter(new Set())}
          />

          <select aria-label="Order source" value={ordSourceFilter} onChange={e => setOrdSourceFilter(e.target.value)}
            style={{ height: 32, border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 12, color: "#000", background: "#fff", padding: "0 10px" }}>
            <option value="">All Sources</option>
            <option value="meta">Meta</option>
            <option value="direct">Direct</option>
            <option value="other">Other</option>
          </select>

          {/* Sort */}
          <div style={{ position: "relative", flexShrink: 0 }}>
            <ArrowUpDown style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", width: 12, height: 12, color: "#aaa", pointerEvents: "none" }} />
            <select value={ordSort} onChange={e => setOrdSort(e.target.value as typeof ordSort)}
              style={{ paddingLeft: 26, paddingRight: 10, height: 32, border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 12, fontFamily: "Poppins, sans-serif", color: "#000", background: "#fff", cursor: "pointer", outline: "none" }}>
              <option value="default">Sort: Default</option>
              <option value="total_desc">Total: High → Low</option>
              <option value="total_asc">Total: Low → High</option>
              <option value="customer_az">Customer A → Z</option>
              <option value="invoice_az">Invoice A → Z</option>
            </select>
          </div>

          {/* Count */}
          <span style={{ fontSize: 11, color: "#888", fontFamily: "Poppins, sans-serif", marginLeft: "auto" }}>
            Showing <strong style={{ color: "#000" }}>{filteredOrders.length}</strong> of {orders.length} orders
          </span>
        </div>
      )}

      {/* No-results message when search/filter returns nothing */}
      {!isLoading && !isError && orders.length > 0 && filteredOrders.length === 0 && (
        <div style={{ textAlign: "center", padding: "40px 0", color: "#aaa" }}>
          <Package style={{ width: 32, height: 32, margin: "0 auto 8px", opacity: 0.3 }} />
          <p style={{ fontSize: 13, fontWeight: 500 }}>No orders match your search or filter</p>
        </div>
      )}

      {/* Table — horizontally scrollable with custom drag scrollbar */}
      {!isLoading && !isError && filteredOrders.length > 0 && (
        <>
          {/* Custom always-visible drag scrollbar */}
          <DragScrollbar scrollRef={tableScrollRef} />
          {/* Actual table */}
          <div
            ref={tableScrollRef}
            style={{ overflowX: "auto", overflowY: "visible", marginLeft: -28, marginRight: -28, paddingLeft: 28, paddingRight: 28, paddingBottom: 4 }}
          >
          <table style={{ width: "max-content", minWidth: 1600, borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f9fafb", borderBottom: "1px solid #e5e7eb" }}>
                {["Invoice No","Order Placed","Delivery Date","Customer","Phone","Items & Qty","Total","Wallet Used","Total - Wallet Used","Due Amount","Delivery Partner","Payment Mode","Payment Status","Order Status","Source","Receipt"].map(h => (
                  <th key={h} style={{ padding: "10px 14px", textAlign: "left", fontSize: 11, fontWeight: 600, color: "#555", whiteSpace: "nowrap", textTransform: "uppercase", letterSpacing: "0.04em" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredOrders.map((o, i) => (
                <tr key={i} style={{ borderBottom: "1px solid #f3f4f6" }}
                  onMouseEnter={e => (e.currentTarget.style.background = "#fafafa")}
                  onMouseLeave={e => (e.currentTarget.style.background = "transparent")}>
                  <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                    <span style={{ fontFamily: "monospace", fontSize: 12, fontWeight: 700, color: "#364F9F", background: "#eff3ff", padding: "2px 8px", borderRadius: 6 }}>{o.invoiceNo}</span>
                  </td>
                  <td style={{ padding: "10px 14px", whiteSpace: "nowrap", color: "#444", fontSize: 12 }}>
                    {o.createdAt ? new Date(o.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                  </td>
                  <td style={{ padding: "10px 14px", whiteSpace: "nowrap", color: "#444", fontSize: 12 }}>
                    {o.deliveryDate ? formatDate(o.deliveryDate) : "—"}
                  </td>
                  <td style={{ padding: "10px 14px", fontWeight: 600, color: "#000", whiteSpace: "nowrap" }}>{o.customerName}</td>
                  <td style={{ padding: "10px 14px", color: "#444", whiteSpace: "nowrap" }}>{o.phone}</td>
                  <td style={{ padding: "10px 14px", minWidth: 140 }}>
                    {(o.items || []).map((it: any, j: number) => (
                      <div key={j} style={{ fontSize: 12, color: "#222" }}>
                        <span style={{ fontWeight: 600 }}>{it.name}</span>
                        <span style={{ color: "#888" }}> × {it.quantity}</span>
                      </div>
                    ))}
                  </td>
                  <td style={{ padding: "10px 14px", fontWeight: 700, color: "#000", whiteSpace: "nowrap", textAlign: "right" }}>{formatRupees(o.total)}</td>
                  {(() => {
                    const walletUsed = orderWalletUsed(o);
                    const balDue = (Number(o.total) || 0) - walletUsed;
                    return (
                      <>
                        <td style={{ padding: "10px 14px", fontWeight: 600, whiteSpace: "nowrap", textAlign: "right", color: walletUsed > 0 ? "#7c3aed" : "#bbb" }}>
                          {walletUsed > 0 ? formatRupees(walletUsed) : "—"}
                        </td>
                        <td style={{ padding: "10px 14px", fontWeight: 700, whiteSpace: "nowrap", textAlign: "right", color: walletUsed > 0 ? "#0369a1" : "#bbb" }}>
                          {walletUsed > 0 ? formatRupees(balDue) : "—"}
                        </td>
                      </>
                    );
                  })()}
                  <td style={{ padding: "10px 14px", fontWeight: 700, whiteSpace: "nowrap", textAlign: "right", color: orderDueAmount(o) > 0 ? "#dc2626" : "#16a34a" }}>
                    {orderDueAmount(o) > 0 ? formatRupees(orderDueAmount(o)) : "—"}
                  </td>
                  <td style={{ padding: "10px 14px", color: "#444", whiteSpace: "nowrap" }}>{o.deliveryPerson}</td>
                  <td style={{ padding: "10px 14px", fontWeight: 500, color: "#000", whiteSpace: "nowrap" }}>{(String(o.paymentMode || "").toLowerCase() === "upi" && o.upiVariant) ? o.upiVariant : o.paymentMode}</td>
                  <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                    <span style={{ fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20, ...paymentBadgeStyle(normalizePaymentStatus(o.paymentStatus)) }}>
                      {paymentStatusDisplayLabel(o.paymentStatus)}
                    </span>
                  </td>
                  <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                    <span style={{ fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20, textTransform: "capitalize", ...orderStatusBadgeStyle(o.status) }}>
                      {String(o.status || "").replace(/_/g, " ")}
                    </span>
                  </td>
                  <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                    {orderSource(o).source || "—"}
                    {orderSource(o).campaign && <div style={{ fontSize: 11, color: "#888" }}>{orderSource(o).campaign}</div>}
                  </td>
                  <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                    <button
                      onClick={() => setInvoiceOrder(o)}
                      title="View Receipt"
                      style={{ background: "none", border: "none", cursor: "pointer", padding: "2px 4px", borderRadius: 6, display: "inline-flex", alignItems: "center", justifyContent: "center" }}
                    >
                      <img src="/receipt-icon.png" alt="View Receipt" style={{ width: 28, height: 28, objectFit: "contain" }} />
                    </button>
                  </td>
                </tr>
              ))}
              {(() => {
                const gtTotal    = filteredOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
                const gtWallet   = filteredOrders.reduce((s, o) => s + orderWalletUsed(o), 0);
                // True grand total of "Total − Wallet Used" across ALL filtered rows (not just the
                // ones with a non-zero wallet contribution) — this is the actual cash/UPI/card amount
                // physically collected, and should reconcile with the Cash/UPI/Card stat cards above
                // when a Pay Mode filter is applied.
                const gtNetCol   = filteredOrders.reduce((s, o) => s + Math.max(0, (Number(o.total) || 0) - orderWalletUsed(o)), 0);
                const gtDue      = filteredOrders.reduce((s, o) => s + orderDueAmount(o), 0);
                const cellBase   = { padding: "10px 14px", fontWeight: 700, whiteSpace: "nowrap" as const, fontSize: 13 };
                const numCell    = { ...cellBase, textAlign: "right" as const };
                const bg         = { background: "#f1f5f9", borderTop: "2px solid #cbd5e1" };
                return (
                  <tr style={bg}>
                    <td style={{ ...cellBase, ...bg, color: "#1e3a5f", fontSize: 12, textTransform: "uppercase" as const, letterSpacing: "0.05em" }}>Grand Total</td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...numCell, ...bg, color: "#111" }}>{formatRupees(gtTotal)}</td>
                    <td style={{ ...numCell, ...bg, color: gtWallet > 0 ? "#7c3aed" : "#bbb" }}>{gtWallet > 0 ? formatRupees(gtWallet) : "—"}</td>
                    <td style={{ ...numCell, ...bg, color: gtNetCol > 0 ? "#0369a1" : "#bbb" }}>{gtNetCol > 0 ? formatRupees(gtNetCol) : "—"}</td>
                    <td style={{ ...numCell, ...bg, color: gtDue > 0 ? "#dc2626" : "#16a34a" }}>{gtDue > 0 ? formatRupees(gtDue) : "—"}</td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...cellBase, ...bg }}></td>
                    <td style={{ ...cellBase, ...bg }}></td>
                  </tr>
                );
              })()}
            </tbody>
          </table>
          </div>
        </>
      )}

      {invoiceOrder && <InvoiceModal order={invoiceOrder} onClose={() => setInvoiceOrder(null)} />}
    </div>
  );
}

// ── INVENTORY REPORT ──────────────────────────────────────────────────────────
function InventoryReport({ firstSubHubId, onDownload, downloadRef, expandAllRef, collapseAllRef, onHasProducts }: { firstSubHubId: string; onDownload: (fn: () => void) => void; downloadRef: any; expandAllRef: any; collapseAllRef: any; onHasProducts: (v: boolean) => void }) {
  const [expandedProducts, setExpandedProducts] = useState<Set<string>>(new Set());
  const [invSearch, setInvSearch] = useState("");
  const [invStockFilter, setInvStockFilter] = useState<"all" | "in_stock" | "out_of_stock" | "expiring">("all");
  const [invSort, setInvSort] = useState<"default" | "name_az" | "name_za" | "qty_desc" | "qty_asc" | "cat_az">("default");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["day-end-inventory", firstSubHubId],
    queryFn: () => apiFetch(`/api/reports/day-end/inventory?subHubId=${firstSubHubId}`),
    enabled: !!firstSubHubId,
  });

  const products: any[] = data?.products ?? [];
  const grandTotal = useMemo(() => products.reduce((s, p) => s + p.totalQuantity, 0), [products]);

  const filteredProducts = useMemo(() => {
    let list = [...products];
    const q = invSearch.trim().toLowerCase();
    if (q) list = list.filter(p => p.name?.toLowerCase().includes(q) || p.category?.toLowerCase().includes(q));
    if (invStockFilter === "in_stock") list = list.filter(p => p.activeQuantity > 0);
    else if (invStockFilter === "out_of_stock") list = list.filter(p => p.activeQuantity === 0);
    else if (invStockFilter === "expiring") list = list.filter(p => p.batches?.some((b: any) => !b.isExpired && b.daysLeft !== null && b.daysLeft <= 1));
    if (invSort === "name_az") list.sort((a, b) => a.name.localeCompare(b.name));
    else if (invSort === "name_za") list.sort((a, b) => b.name.localeCompare(a.name));
    else if (invSort === "qty_desc") list.sort((a, b) => b.totalQuantity - a.totalQuantity);
    else if (invSort === "qty_asc") list.sort((a, b) => a.totalQuantity - b.totalQuantity);
    else if (invSort === "cat_az") list.sort((a, b) => (a.category || "").localeCompare(b.category || ""));
    return list;
  }, [products, invSearch, invStockFilter, invSort]);

  const toggleProduct = (id: string) => setExpandedProducts(prev => {
    const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next;
  });
  const expandAll = () => setExpandedProducts(new Set(filteredProducts.map(p => p.productId)));
  const collapseAll = () => setExpandedProducts(new Set());

  // Expose expand/collapse to parent portal
  expandAllRef.current = expandAll;
  collapseAllRef.current = collapseAll;

  useEffect(() => { onHasProducts(products.length > 0); }, [products.length]);

  const handleDownload = useCallback(() => {
    if (!filteredProducts.length) return;
    const filteredGrandTotal = filteredProducts.reduce((s, p) => s + (p.totalQuantity || 0), 0);
    const rows: any[] = [["Product Name","Category","Unit","Price (₹)","Batch No.","Batch Qty","Received Date","Expiry Date","Shelf Life (Days)","Days Left","Status","Notes","Product Total Qty"]];
    for (const p of filteredProducts) {
      const batches: any[] = p.batches ?? [];
      if (!batches.length) { rows.push([p.name,p.category,p.unit,p.price,"—",0,"—","—","—","—",p.status==="available"?"Available":"Unavailable","—",p.totalQuantity]); continue; }
      batches.forEach((b) => {
        const daysLeftLabel = b.daysLeft===null?"No Expiry":b.isExpired?`Expired (${Math.abs(b.daysLeft)}d ago)`:`${b.daysLeft}d left`;
        rows.push([p.name,p.category,p.unit,p.price,b.batchNumber,b.quantity,b.receivedDate||"—",b.expiryDate||"—",b.shelfLifeDays??"—",daysLeftLabel,b.isExpired?"Expired":"Active",b.notes||"—",""]);
      });
      rows.push(["","","","","↳ SUBTOTAL",p.totalQuantity,"","","","","","",p.totalQuantity]);
    }
    rows.push([]); rows.push(["GRAND TOTAL (Filtered)","","","","",filteredGrandTotal]);
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = [{wch:28},{wch:18},{wch:12},{wch:10},{wch:16},{wch:10},{wch:14},{wch:14},{wch:16},{wch:16},{wch:12},{wch:22},{wch:16}];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventory Report");
    XLSX.writeFile(wb, `${(data?.subHub?.name||"inventory").replace(/\s+/g,"-")}-inventory-${today()}.xlsx`);
  }, [filteredProducts, data]);

  downloadRef.current = handleDownload;

  return (
    <div style={POPPINS}>
      {!firstSubHubId && <div style={{ textAlign: "center", padding: "60px 0", color: "#aaa", fontSize: 14 }}>No sub hub linked to your account.</div>}

      {/* Stats strip */}
      {products.length > 0 && (
        <div style={{ display: "flex", gap: 0, background: "#fff", borderRadius: 14, border: "1px solid #ebebeb", marginBottom: 20, overflow: "hidden" }}>
          {[
            { label: "Total Products", value: String(products.length) },
            { label: "Total Stock", value: grandTotal.toLocaleString("en-IN") },
            { label: "Out of Stock", value: String(products.filter(p => p.activeQuantity === 0).length) },
            { label: "Expiring Soon (≤1d)", value: String(products.filter(p => p.batches.some((b:any) => !b.isExpired && b.daysLeft !== null && b.daysLeft <= 1)).length) },
          ].map((s, i, arr) => (
            <div key={s.label} style={{ flex: 1, padding: "16px 18px", borderRight: i < arr.length - 1 ? "1px solid #ebebeb" : "none" }}>
              <p style={{ fontSize: 10, fontWeight: 600, color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 5 }}>{s.label}</p>
              <p style={{ fontSize: 20, fontWeight: 700, color: i === 2 ? "#dc2626" : i === 3 ? "#d97706" : "#000", lineHeight: 1.1 }}>{s.value}</p>
            </div>
          ))}
        </div>
      )}

      {firstSubHubId && isLoading && <div style={{ textAlign: "center", padding: "60px 0", color: "#aaa", fontSize: 14 }}>Loading inventory…</div>}
      {firstSubHubId && isError && <div style={{ textAlign: "center", padding: "60px 0", color: "#ef4444", fontSize: 14 }}>Failed to load. Please try again.</div>}
      {firstSubHubId && !isLoading && !isError && products.length === 0 && <div style={{ textAlign: "center", padding: "60px 0", color: "#aaa", fontSize: 14 }}>No inventory products found.</div>}

      {/* Search / Filter / Sort toolbar */}
      {firstSubHubId && !isLoading && !isError && products.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
          {/* Search */}
          <div style={{ position: "relative", flexShrink: 0 }}>
            <Search style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", width: 13, height: 13, color: "#aaa", pointerEvents: "none" }} />
            <input
              type="text"
              placeholder="Search product or category…"
              value={invSearch}
              onChange={e => setInvSearch(e.target.value)}
              style={{ paddingLeft: 28, paddingRight: 10, height: 32, border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 12, fontFamily: "Poppins, sans-serif", color: "#000", background: "#fff", width: 220, outline: "none" }}
            />
          </div>

          {/* Stock filter pills */}
          <div style={{ display: "flex", gap: 4 }}>
            {([ ["all","All"], ["in_stock","In Stock"], ["out_of_stock","Out of Stock"], ["expiring","Expiring Soon"] ] as [typeof invStockFilter, string][]).map(([val, label]) => (
              <button
                key={val}
                onClick={() => setInvStockFilter(val)}
                style={{
                  height: 32, padding: "0 12px", borderRadius: 20, border: "1px solid",
                  fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "Poppins, sans-serif",
                  whiteSpace: "nowrap",
                  background: invStockFilter === val ? (val === "out_of_stock" ? "#dc2626" : val === "expiring" ? "#d97706" : val === "in_stock" ? "#16a34a" : "#364F9F") : "#f3f4f6",
                  color: invStockFilter === val ? "#fff" : "#555",
                  borderColor: invStockFilter === val ? "transparent" : "#e5e7eb",
                }}
              >{label}</button>
            ))}
          </div>

          {/* Sort */}
          <div style={{ position: "relative", flexShrink: 0 }}>
            <ArrowUpDown style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", width: 12, height: 12, color: "#aaa", pointerEvents: "none" }} />
            <select
              value={invSort}
              onChange={e => setInvSort(e.target.value as typeof invSort)}
              style={{ paddingLeft: 26, paddingRight: 10, height: 32, border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 12, fontFamily: "Poppins, sans-serif", color: "#000", background: "#fff", cursor: "pointer", outline: "none" }}
            >
              <option value="default">Sort: Default</option>
              <option value="name_az">Name A → Z</option>
              <option value="name_za">Name Z → A</option>
              <option value="qty_desc">Qty: High → Low</option>
              <option value="qty_asc">Qty: Low → High</option>
              <option value="cat_az">Category A → Z</option>
            </select>
          </div>

          {/* Results count */}
          <span style={{ fontSize: 11, color: "#888", fontFamily: "Poppins, sans-serif", marginLeft: "auto" }}>
            Showing <strong style={{ color: "#000" }}>{filteredProducts.length}</strong> of {products.length} products
          </span>
        </div>
      )}

      {/* No-results message when search/filter returns nothing */}
      {firstSubHubId && !isLoading && !isError && products.length > 0 && filteredProducts.length === 0 && (
        <div style={{ textAlign: "center", padding: "40px 0", color: "#aaa" }}>
          <Package style={{ width: 32, height: 32, margin: "0 auto 8px", opacity: 0.3 }} />
          <p style={{ fontSize: 13, fontWeight: 500 }}>No products match your search or filter</p>
        </div>
      )}

      {/* Table — no wrapper card, full width */}
      {firstSubHubId && !isLoading && !isError && filteredProducts.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f9fafb", borderBottom: "1px solid #e5e7eb" }}>
                <th style={{ width: 28, padding: "10px 8px" }}></th>
                {["Product Name","Category","Total Qty","Stock Status"].map(h => (
                  <th key={h} style={{ padding: "10px 14px", textAlign: "left", fontSize: 11, fontWeight: 600, color: "#555", whiteSpace: "nowrap", textTransform: "uppercase", letterSpacing: "0.04em" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map(p => {
                const isExpanded = expandedProducts.has(p.productId);
                const hasBatches = p.batches && p.batches.length > 0;
                const inStock = p.activeQuantity > 0;
                return (
                  <>
                    <tr key={p.productId}
                      style={{ borderBottom: "1px solid #f3f4f6", cursor: hasBatches ? "pointer" : "default", background: "transparent" }}
                      onClick={() => hasBatches && toggleProduct(p.productId)}
                      onMouseEnter={e => hasBatches && (e.currentTarget.style.background = "#f8faff")}
                      onMouseLeave={e => (e.currentTarget.style.background = "transparent")}>
                      <td style={{ padding: "10px 8px", color: "#999" }}>{hasBatches ? (isExpanded ? <ChevronDown style={{width:14,height:14}} /> : <ChevronRight style={{width:14,height:14}} />) : null}</td>
                      <td style={{ padding: "10px 14px" }}>
                        <span style={{ fontWeight: 600, color: "#000" }}>{p.name}</span>
                        {hasBatches && <span style={{ marginLeft: 6, fontSize: 11, color: "#888", fontWeight: 400 }}>{p.batches.length} batch{p.batches.length !== 1 ? "es" : ""}</span>}
                      </td>
                      <td style={{ padding: "10px 14px", color: "#444" }}>{p.category}</td>
                      <td style={{ padding: "10px 14px", fontWeight: 700, fontSize: 16, color: inStock ? "#000" : "#dc2626" }}>{p.totalQuantity.toLocaleString("en-IN")}</td>
                      <td style={{ padding: "10px 14px" }}>
                        <span style={{ fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20, color: "#fff", background: inStock ? "#16a34a" : "#dc2626" }}>
                          {inStock ? "In Stock" : "Out of Stock"}
                        </span>
                      </td>
                    </tr>

                    {isExpanded && hasBatches && (
                      <>
                        <tr style={{ background: "#eff6ff" }}>
                          <td style={{ padding: "8px 8px" }}></td>
                          {["Batch No.","Batch Qty","Date Added","Expiry Date","Days Left"].map(h => (
                            <th key={h} style={{ padding: "8px 14px", textAlign: "left", fontSize: 11, fontWeight: 600, color: "#3b82f6", textTransform: "uppercase", letterSpacing: "0.03em" }}>{h}</th>
                          ))}
                        </tr>
                        {p.batches.map((b: any, bi: number) => (
                          <tr key={bi} style={{ background: "#f5f9ff", borderBottom: "1px solid #dbeafe" }}>
                            <td style={{ padding: "9px 8px" }}></td>
                            <td style={{ padding: "9px 14px" }}>
                              <span style={{ fontFamily: "monospace", fontSize: 12, fontWeight: 600, color: "#222" }}>{b.batchNumber || `Batch ${bi+1}`}</span>
                              {b.notes && <p style={{ fontSize: 11, color: "#888", marginTop: 2 }}>{b.notes}</p>}
                            </td>
                            <td style={{ padding: "9px 14px", fontWeight: 700, fontSize: 15, color: b.isExpired ? "#aaa" : "#000" }}>{b.quantity.toLocaleString("en-IN")}</td>
                            <td style={{ padding: "9px 14px", fontSize: 12, color: "#444" }}>{formatDate(b.receivedDate)}</td>
                            <td style={{ padding: "9px 14px", fontSize: 12, color: "#444" }}>{b.expiryDate ? formatDate(b.expiryDate) : <span style={{ color: "#aaa" }}>No Expiry</span>}</td>
                            <td style={{ padding: "9px 14px" }}>
                              {b.daysLeft === null ? <span style={{ color: "#aaa", fontSize: 12 }}>—</span>
                                : b.isExpired ? <span style={{ fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20, background: "#dc2626", color: "#fff" }}>Expired {Math.abs(b.daysLeft)}d ago</span>
                                : b.daysLeft <= 1 ? <span style={{ fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20, background: "#d97706", color: "#fff" }}>{b.daysLeft}d left ⚠️</span>
                                : <span style={{ fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20, background: "#16a34a", color: "#fff" }}>{b.daysLeft}d left</span>}
                            </td>
                          </tr>
                        ))}
                        <tr style={{ background: "#eef2ff", borderBottom: "2px solid #c7d2fe" }}>
                          <td style={{ padding: "9px 8px" }}></td>
                          <td style={{ padding: "9px 14px", fontWeight: 700, color: "#364F9F", fontSize: 13 }} colSpan={1}>↳ {p.name} — Subtotal</td>
                          <td style={{ padding: "9px 14px", fontWeight: 700, color: "#364F9F", fontSize: 15 }}>{p.totalQuantity.toLocaleString("en-IN")}</td>
                          <td colSpan={2} style={{ padding: "9px 14px", fontSize: 12, color: "#666" }}>
                            Active: {p.activeQuantity.toLocaleString("en-IN")}
                            {p.totalQuantity !== p.activeQuantity && <span style={{ marginLeft: 8, color: "#dc2626" }}>({(p.totalQuantity - p.activeQuantity).toLocaleString("en-IN")} expired)</span>}
                          </td>
                        </tr>
                      </>
                    )}
                  </>
                );
              })}
              <tr style={{ background: "#1e3a6e", borderTop: "2px solid #364F9F" }}>
                <td style={{ padding: "14px 8px" }}></td>
                <td style={{ padding: "14px 14px", fontWeight: 700, color: "#fff", fontSize: 14 }} colSpan={2}>
                  {filteredProducts.length < products.length
                    ? `FILTERED TOTAL — ${filteredProducts.length} products`
                    : `OVERALL TOTAL — ${data?.subHub?.name || "All Products"}`}
                </td>
                <td style={{ padding: "14px 14px", fontWeight: 800, fontSize: 22, color: "#fff" }}>
                  {filteredProducts.reduce((s, p) => s + p.totalQuantity, 0).toLocaleString("en-IN")}
                </td>
                <td style={{ padding: "14px 14px" }}></td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── MAIN PAGE ─────────────────────────────────────────────────────────────────
type Tab = "orders" | "inventory";

export default function DayEndReportPage() {
  const [activeTab, setActiveTab] = useState<Tab>("orders");
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [hasInventoryProducts, setHasInventoryProducts] = useState(false);
  const ordersDownloadRef = { current: null as (() => void) | null };
  const inventoryDownloadRef = { current: null as (() => void) | null };
  const expandAllRef = { current: null as (() => void) | null };
  const collapseAllRef = { current: null as (() => void) | null };
  const admin = getAdmin();
  const isMaster = admin?.role === "master_admin";
  const isSuperHub = admin?.role === "super_hub";

  const { data: subHubsData } = useQuery({
    queryKey: ["sub-hubs-for-report"],
    queryFn: () => apiFetch("/api/sub-hubs"),
    enabled: isMaster || isSuperHub,
  });

  const firstSubHubId = useMemo(() => {
    if (admin?.role === "sub_hub") {
      return admin?.subHubIds?.[0] || admin?.subHubId || "";
    }
    const raw = subHubsData?.subHubs ?? subHubsData?.data ?? [];
    return raw[0]?._id || raw[0]?.id || "";
  }, [subHubsData, admin]);

  const handleDownload = () => {
    if (activeTab === "orders" && ordersDownloadRef.current) ordersDownloadRef.current();
    else if (activeTab === "inventory" && inventoryDownloadRef.current) inventoryDownloadRef.current();
  };

  const dateInputStyle: React.CSSProperties = {
    border: "1px solid #e5e7eb",
    borderRadius: 8,
    padding: "4px 8px",
    fontSize: 12,
    fontFamily: "Poppins, sans-serif",
    color: "#000",
    background: "#fff",
    height: 30,
  };

  const headerSlot = document.getElementById("page-header-slot");

  const headerContent = (
    <div style={{ display: "flex", alignItems: "center", gap: 14, width: "100%", fontFamily: "Poppins, sans-serif" }}>
      {/* Title */}
      <h1 style={{ fontSize: 15, fontWeight: 700, color: "#000", margin: 0, whiteSpace: "nowrap", flexShrink: 0 }}>
        Day End Report
      </h1>

      {/* Divider */}
      <div style={{ width: 1, height: 20, background: "#e5e7eb", flexShrink: 0 }} />

      {/* Date range */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
        <label style={{ fontSize: 11, fontWeight: 500, color: "#888", whiteSpace: "nowrap" }}>From</label>
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} style={dateInputStyle} />
        <label style={{ fontSize: 11, fontWeight: 500, color: "#888", whiteSpace: "nowrap" }}>To</label>
        <input type="date" value={to} onChange={e => setTo(e.target.value)} style={dateInputStyle} />
      </div>

      {/* Spacer */}
      <div style={{ flex: 1 }} />

      {/* Expand/Collapse All — only on inventory tab when products exist */}
      {activeTab === "inventory" && hasInventoryProducts && (
        <>
          <button onClick={() => expandAllRef.current?.()} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 600, color: "#555", background: "#f3f4f6", border: "none", borderRadius: 8, padding: "5px 12px", cursor: "pointer", fontFamily: "Poppins, sans-serif", flexShrink: 0, height: 30 }}>
            <ChevronDown style={{ width: 12, height: 12 }} /> Expand All
          </button>
          <button onClick={() => collapseAllRef.current?.()} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 600, color: "#555", background: "#f3f4f6", border: "none", borderRadius: 8, padding: "5px 12px", cursor: "pointer", fontFamily: "Poppins, sans-serif", flexShrink: 0, height: 30 }}>
            <ChevronRight style={{ width: 12, height: 12 }} /> Collapse All
          </button>
          <div style={{ width: 1, height: 20, background: "#e5e7eb", flexShrink: 0 }} />
        </>
      )}

      {/* Tab buttons */}
      <div style={{ display: "flex", background: "#f3f4f6", borderRadius: 9, padding: 3, gap: 2, flexShrink: 0 }}>
        {([
          { key: "orders" as Tab, label: "Orders Report" },
          { key: "inventory" as Tab, label: "Inventory Report" },
        ] as { key: Tab; label: string }[]).map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setActiveTab(key)}
            style={{
              padding: "5px 14px",
              borderRadius: 7,
              border: "none",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 600,
              fontFamily: "Poppins, sans-serif",
              transition: "all 0.15s",
              background: activeTab === key ? "#fff" : "transparent",
              color: activeTab === key ? "#F05B4E" : "#666",
              boxShadow: activeTab === key ? "0 1px 4px rgba(0,0,0,0.08)" : "none",
              whiteSpace: "nowrap",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Download */}
      <button
        onClick={handleDownload}
        title="Download Excel"
        style={{
          width: 34, height: 34, borderRadius: 9, border: "1px solid #e5e7eb",
          background: "#fff", cursor: "pointer", display: "flex", alignItems: "center",
          justifyContent: "center", color: "#15803d", transition: "all 0.15s", flexShrink: 0,
        }}
        onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "#f0fdf4"; (e.currentTarget as HTMLElement).style.borderColor = "#86efac"; }}
        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = "#fff"; (e.currentTarget as HTMLElement).style.borderColor = "#e5e7eb"; }}
      >
        <Download style={{ width: 15, height: 15 }} />
      </button>
    </div>
  );

  return (
    <>
      {/* Inject all controls into the layout's top white bar */}
      {headerSlot && createPortal(headerContent, headerSlot)}

      {/* Page content — no own header, no blue bg */}
      <div style={{ padding: "24px 28px", background: "#fff", minHeight: "100vh", ...POPPINS }}>
        {activeTab === "orders" && (
          <OrdersReport
            from={from}
            to={to}
            onDownload={() => {}}
            downloadRef={ordersDownloadRef}
          />
        )}
        {activeTab === "inventory" && (
          <InventoryReport
            firstSubHubId={firstSubHubId}
            onDownload={() => {}}
            downloadRef={inventoryDownloadRef}
            expandAllRef={expandAllRef}
            collapseAllRef={collapseAllRef}
            onHasProducts={setHasInventoryProducts}
          />
        )}
      </div>
    </>
  );
}
