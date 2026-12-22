import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Search, X, RefreshCw, ClipboardList, Clock, CheckCircle2, XCircle,
  Truck, Package, ChevronLeft, ChevronRight, Eye, MapPin,
  Phone, User, UserPlus, SlidersHorizontal, ArrowUpDown, UserCheck,
  ShoppingBag, Building2, AlertCircle, ChevronDown, Check,
  Pencil, Trash2, Plus, Store, Home, Trash, Mail, Calendar, Tag, Ticket, Zap, RotateCcw,
  Wallet, CreditCard, Banknote, Smartphone, Landmark, FileText, Printer, MoreVertical,
  Download, Loader2, Mic, Copy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { InvoiceModal } from "@/components/InvoiceModal";
import { orderSource } from "@/lib/order-source";
import { parseWhatsAppOrder } from "@/lib/whatsapp-order-parser.mjs";
import { getOrderItemCuttingDetails } from "@/lib/order-item-cutting-details.mjs";
import { parseMapLinkCoordinates } from "@/lib/map-link-coordinates";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter,
} from "@/components/ui/sheet";
import iconView from "@/assets/icon-view.png";
import iconEdit from "@/assets/icon-edit.png";
import iconDelete from "@/assets/icon-delete.png";
import recycleIcon from "@/assets/recycling-symbol.png";
import iconUser from "@/assets/icon-user.png";
import iconPhoneCall from "@/assets/icon-phone-call.png";
import iconPin from "@/assets/icon-pin.png";
import iconGrocery from "@/assets/icon-grocery.png";
import iconWallet from "@/assets/icon-wallet.png";
import iconMotorbike from "@/assets/icon-motorbike.png";
import iconGroup from "@/assets/icon-group.png";
import iconClipboardCheck from "@/assets/icon-clipboard-check.png";
import { BRAND_COLORS } from "@/lib/brand";
import { DIRECT_ORDER_ONLY, TIMESLOT_FEATURE_ENABLED } from "@/lib/feature-flags";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { playOrderAlertOnce } from "@/hooks/use-order-alert";
import { printHtmlWithQZ } from "@/lib/qz-print";
import { useLocation } from "wouter";
import { getCurrentAdminScope, logBorzoDispatchResult } from "@/lib/api";
import { AddressCoordinatePicker } from "@/components/AddressCoordinatePicker";
import { BorzoOrderDetailsDialog } from "@/components/BorzoOrderDetailsDialog";
import { PosBatchManagerDialog } from "@/components/PosBatchManagerDialog";
import { DayPicker, type Matcher } from "react-day-picker";
import { format } from "date-fns";
import "react-day-picker/style.css";

// Manual delivery-partner assignment is disabled in the order admin.
// Keep legacy assignment data and processing available for historical records.
const DELIVERY_PARTNER_ASSIGNMENT_ENABLED = false;

type PorterQueueControlStatus = {
  automationQueuePaused: boolean;
  automationActive: boolean;
  desiredWorkerRunning: boolean;
  workerOnline: boolean;
  scrcpyActive: boolean;
  phoneConnected: boolean;
  workerSupportsScriptCancel: boolean;
};

/**
 * Tinted PNG icon — uses CSS mask-image so the provided black PNG silhouettes
 * can be re-coloured with the brand palette (e.g. #F05B4E).
 */
function MaskIcon({ src, color = BRAND_COLORS.primary, className = "w-4 h-4" }: { src: string; color?: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block ${className}`}
      style={{
        backgroundColor: color,
        WebkitMaskImage: `url(${src})`,
        maskImage: `url(${src})`,
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskPosition: "center",
        WebkitMaskSize: "contain",
        maskSize: "contain",
      }}
    />
  );
}

function getToken() {
  return localStorage.getItem("fishtokri_token") || "";
}
function getBase() {
  return import.meta.env.BASE_URL?.replace(/\/$/, "") || "";
}

function posCartLineKey(productId: string, inventoryBatchId?: string, bulkWeightKg?: number) {
  if (inventoryBatchId) return `${productId}::batch:${inventoryBatchId}`;
  return bulkWeightKg ? `${productId}::bulk:${Number(bulkWeightKg).toFixed(3)}` : productId;
}

function formatCartBulkWeight(weightKg: number): string {
  const grams = Math.round(weightKg * 1000);
  if (grams >= 1000) {
    const kg = grams / 1000;
    return `${Number.isInteger(kg) ? kg : Number(kg.toFixed(3))} kg`;
  }
  return `${grams} g`;
}

function getOrderItemWeightLabel(item: any): string {
  const bulkWeightKg = Number(item?.bulkWeightKg);
  if (Number.isFinite(bulkWeightKg) && bulkWeightKg > 0) return formatCartBulkWeight(bulkWeightKg);

  const fishWeightKg = Number(item?.fishWeightKg);
  if (Number.isFinite(fishWeightKg) && fishWeightKg > 0) return formatCartBulkWeight(fishWeightKg);

  const weightKgPerUnit = Number(item?.weightKgPerUnit);
  if (Number.isFinite(weightKgPerUnit) && weightKgPerUnit > 0) return formatCartBulkWeight(weightKgPerUnit);

  const minWeightKgPerUnit = Number(item?.weightMinKgPerUnit);
  const maxWeightKgPerUnit = Number(item?.weightMaxKgPerUnit);
  if (
    Number.isFinite(minWeightKgPerUnit) && minWeightKgPerUnit > 0 &&
    Number.isFinite(maxWeightKgPerUnit) && maxWeightKgPerUnit > 0
  ) {
    const minLabel = formatCartBulkWeight(minWeightKgPerUnit);
    const maxLabel = formatCartBulkWeight(maxWeightKgPerUnit);
    return minLabel === maxLabel ? minLabel : `${minLabel}–${maxLabel}`;
  }

  const unitWeight = String(item?.unit ?? "").match(/\d+(?:[.,]\d+)?\s*(?:kg|kgs|g|grams?|gm)\b/i)?.[0];
  if (unitWeight) return unitWeight.replace(/(\d)(kg|kgs|g|grams?|gm)\b/i, "$1 $2").replace(",", ".");

  const savedWeightLabel = String(item?.productWeightLabel ?? item?.netWeight ?? item?.weightLabel ?? "").trim();
  if (savedWeightLabel) return savedWeightLabel;

  return "";
}

function weightInGrams(value: string): number | null {
  const match = value.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|g|grams?)\b/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return amount * (/^kg/i.test(match[2]) ? 1000 : 1);
}

function itemNameIncludesWeight(name: string, weightLabel: string): boolean {
  const labelWeight = weightInGrams(weightLabel);
  if (labelWeight == null) return name.toLocaleLowerCase().includes(weightLabel.toLocaleLowerCase());
  return Array.from(name.matchAll(/(\d+(?:\.\d+)?)\s*(kg|kgs|g|grams?)\b/gi)).some((match) => {
    const amount = Number(match[1]);
    if (!Number.isFinite(amount) || amount <= 0) return false;
    const grams = amount * (/^kg/i.test(match[2]) ? 1000 : 1);
    return Math.abs(grams - labelWeight) < 1;
  });
}

// POS edit state can contain hydrated Mongo/React objects from legacy order
// data. Keep request serialization defensive: the API only needs the plain
// fields assembled in the payload, and a circular metadata reference must not
// prevent an otherwise valid order update from being sent.
function stringifyRequestBody(value: unknown): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(value, (_key, nestedValue) => {
    if (nestedValue && typeof nestedValue === "object") {
      if (seen.has(nestedValue)) return undefined;
      seen.add(nestedValue);
    }
    return nestedValue;
  });
}

type OrderExpiryTraceContext = {
  operation: string;
  tab?: string;
  page?: number;
  orderId?: string;
  orderNumber?: string;
  reason?: string;
};

function logOrderExpiryTrace(operation: string, details: Record<string, unknown> = {}) {
  const { operation: contextOperation, ...safeDetails } = details;
  console.info("[ORDER-EXPIRY-TRACE]", {
    timestamp: new Date().toISOString(),
    operation,
    ...(typeof contextOperation === "string" ? { contextOperation } : {}),
    ...safeDetails,
  });
}

function traceOrderSummary(order: any) {
  const deletedAtMs = order?.deletedAt ? new Date(order.deletedAt).getTime() : Number.NaN;
  return {
    id: String(order?._id ?? ""),
    orderNumber: String(order?.orderId ?? ""),
    paymentStatus: String(order?.paymentStatus ?? ""),
    orderStatus: String(order?.status ?? ""),
    isDeleted: order?.isDeleted === true,
    deletedAt: Number.isFinite(deletedAtMs) ? new Date(deletedAtMs).toISOString() : null,
    reason: String(order?.ftwPaymentCleanupReason ?? ""),
  };
}

function traceResponseBody(path: string, body: any) {
  if (path === "/api/orders" && Array.isArray(body?.orders)) {
    const ftwOrders = body.orders.filter((order: any) => isFtwOrder(order)).map(traceOrderSummary);
    return {
      total: Number(body.total) || 0,
      page: Number(body.page) || 0,
      pages: Number(body.pages) || 0,
      ftwOrders,
    };
  }
  return {
    success: typeof body?.success === "boolean" ? body.success : undefined,
    error: typeof body?.error === "string" ? body.error : undefined,
  };
}

async function apiFetch(path: string, opts: RequestInit = {}, trace?: OrderExpiryTraceContext) {
  const endpoint = path.split("?")[0];
  const method = String(opts.method ?? "GET").toUpperCase();
  const requestStartedAt = new Date().toISOString();
  if (trace) {
    logOrderExpiryTrace("api_request_started", {
      ...trace,
      endpoint,
      method,
      apiRequestTriggered: true,
      requestStartedAt,
    });
  }

  let res: Response;
  try {
    res = await fetch(`${getBase()}${path}`, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
        ...(opts.headers ?? {}),
      },
    });
  } catch (error: any) {
    if (trace) {
      const { operation: contextOperation, ...traceDetails } = trace;
      console.error("[ORDER-EXPIRY-TRACE]", {
        timestamp: new Date().toISOString(),
        operation: "api_request_failed",
        ...(contextOperation ? { contextOperation } : {}),
        ...traceDetails,
        endpoint,
        method,
        apiRequestTriggered: true,
        responseReceived: false,
        error: String(error?.name ?? "NetworkError"),
      });
    }
    throw error;
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: res.statusText }));
    if (trace) {
      const { operation: contextOperation, ...traceDetails } = trace;
      console.error("[ORDER-EXPIRY-TRACE]", {
        timestamp: new Date().toISOString(),
        operation: "api_response_failed",
        ...(contextOperation ? { contextOperation } : {}),
        ...traceDetails,
        endpoint,
        method,
        apiRequestTriggered: true,
        responseStatus: res.status,
        responseBody: traceResponseBody(endpoint, err),
      });
    }
    throw new Error(err.message ?? "Request failed");
  }
  const body = await res.json();
  if (trace) {
    logOrderExpiryTrace("api_response_received", {
      ...trace,
      endpoint,
      method,
      apiRequestTriggered: true,
      responseStatus: res.status,
      responseBody: traceResponseBody(endpoint, body),
    });
  }
  return body;
}

function OrderVoiceNotePlayer({ voiceNoteId, orderId }: { voiceNoteId: unknown; orderId: string }) {
  const id = typeof voiceNoteId === "string" ? voiceNoteId.trim() : "";
  const audioRef = useRef<HTMLAudioElement>(null);
  const [audioUrl, setAudioUrl] = useState("");
  const [audioExtension, setAudioExtension] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  }, [audioUrl]);

  if (!id) return null;

  const loadAudio = async () => {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${getBase()}/api/order-voice-notes/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.message || "Could not load this voice note.");
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error("This voice recording is empty.");
      const nextAudioUrl = URL.createObjectURL(blob);
      setAudioExtension(response.headers.get("X-Voice-Note-Extension") || "");
      setAudioUrl(nextAudioUrl);
      if (audioRef.current) {
        audioRef.current.src = nextAudioUrl;
        await audioRef.current.play().catch(() => undefined);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this voice note.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-2 flex flex-col items-start gap-1.5">
      <audio
        ref={audioRef}
        className={audioUrl ? "h-8 max-w-[260px]" : "hidden"}
        controls={Boolean(audioUrl)}
        preload="none"
        src={audioUrl || undefined}
      >
        Your browser does not support audio playback.
      </audio>
      {audioUrl ? (
        <>
          <a
            href={audioUrl}
            download={`${orderId.replace(/[^a-z0-9_-]/gi, "") || "order"}-voice-note${audioExtension}`}
            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
          >
            <Download className="h-3.5 w-3.5" />
            Download voice note
          </a>
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={loadAudio}
          disabled={loading}
          className="h-8 gap-1.5 px-2 text-xs"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mic className="h-3.5 w-3.5" />}
          {loading ? "Loading voice note…" : "Play voice note"}
        </Button>
      )}
      {error && <span className="max-w-[260px] text-xs text-red-600">{error}</span>}
    </div>
  );
}

// ─── STATUS CONFIG ─────────────────────────────────────────────────────────────
const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string; icon: any }> = {
  pending:   { label: "Pending",   color: "text-amber-600",   bg: "bg-amber-50 border-amber-200",   icon: Clock },
  confirmed: { label: "Confirmed", color: "text-blue-600",    bg: "bg-blue-50 border-blue-200",     icon: CheckCircle2 },
  out_for_delivery: { label: "Out for Delivery", color: "text-indigo-600", bg: "bg-indigo-50 border-indigo-200", icon: Truck },
  takeaway:  { label: "Takeaway",  color: "text-emerald-700", bg: "bg-emerald-50 border-emerald-200", icon: ShoppingBag },
  delivered: { label: "Delivered", color: "text-green-600",   bg: "bg-green-50 border-green-200",   icon: CheckCircle2 },
  cancelled: { label: "Cancelled", color: "text-red-600",     bg: "bg-red-50 border-red-200",       icon: XCircle },
};

const ACTIVE_STATUSES = ["pending", "confirmed", "out_for_delivery"];
const HISTORY_STATUSES = ["delivered", "cancelled"];
const ALL_STATUSES = Object.keys(STATUS_CONFIG);

// Takeaway orders are treated as completed and shown in History.
function isHistoryOrder(o: any) {
  return HISTORY_STATUSES.includes(o?.status) || o?.deliveryType === "takeaway";
}

// For takeaway orders that are still in the active flow (pending/confirmed/preparing/out_for_delivery),
// show a single "Takeaway" badge so it's clear there's no delivery involved. Once delivered or cancelled,
// the actual final status is shown.
function displayStatus(status: string, deliveryType?: string) {
  if (deliveryType === "takeaway" && ACTIVE_STATUSES.includes(status)) return "takeaway";
  return status;
}

const FTW_PAYMENT_TIMEOUT_MS = 10 * 60 * 1000;
const FTW_PAYMENT_FAILURE_GRACE_MS = 2 * 60 * 1000;

function isFtwOrder(order: any): boolean {
  return String(order?.orderId ?? "").trim().replace(/^#+/, "").toUpperCase().startsWith("FTW");
}

function isBorzoDispatchOrder(order: any): boolean {
  const orderId = String(order?.orderId ?? "").trim().replace(/^#+/, "").toUpperCase();
  const isFishTokriOrder = orderId.startsWith("FTS") || orderId.startsWith("FTW");
  return isFishTokriOrder && String(order?.deliveryType ?? "delivery").toLowerCase() !== "takeaway";
}

function isFtwPaymentOnHold(order: any): boolean {
  if (!isFtwOrder(order) || order?.isDeleted === true) return false;
  return ["pending", "failed"].includes(String(order?.paymentStatus ?? "").trim().toLowerCase());
}

function isFullyPaidStatus(status: unknown): boolean {
  return ["paid", "completed"].includes(String(status ?? "").trim().toLowerCase());
}

function isPaidForBorzoBatch(order: any): boolean {
  const total = Math.max(0, Number(order?.total) || 0);
  const paidAmount = Math.max(0, Number(order?.paidAmount) || 0);
  const markedPaid = isFullyPaidStatus(order?.paymentStatus);
  const dueAmount = order?.dueAmount === undefined
    ? (markedPaid ? 0 : Math.max(0, total - paidAmount))
    : Math.max(0, Number(order.dueAmount) || 0);
  return dueAmount <= 0 && (markedPaid || total === 0 || paidAmount >= total);
}

function borzoBatchGroupKey(order: any): string {
  const deliveryDate = order?.deliveryDate instanceof Date
    ? order.deliveryDate.toISOString().slice(0, 10)
    : String(order?.deliveryDate ?? "").trim().slice(0, 10);
  return [
    String(order?.subHubId ?? "").trim(),
    deliveryDate,
    String(order?.scheduleType ?? "instant").trim().toLowerCase(),
    String(order?.timeslotStart ?? "").trim().toLowerCase(),
    String(order?.timeslotEnd ?? "").trim().toLowerCase(),
  ].join("|");
}

function borzoBatchIneligibility(order: any): string {
  const orderNumber = String(order?.orderId ?? order?._id ?? "Order");
  const sourceId = orderNumber.trim().replace(/^#+/, "").toUpperCase();
  if (!sourceId.startsWith("FTS") && !sourceId.startsWith("FTW")) return "Only FTS/FTW orders can be batched.";
  if (String(order?.status ?? "").toLowerCase() !== "pending") return "Only pending orders can be batched.";
  if (String(order?.deliveryType ?? "delivery").toLowerCase() !== "delivery") return "Takeaway orders cannot be batched.";
  if (isFutureScheduledOrder(order)) {
    return isFuturePreorderOrder(order)
      ? "Preorders cannot be sent to Borzo before their delivery date."
      : "Next Day Orders cannot be sent to Borzo before their delivery date.";
  }
  if (order?.isExpress || String(order?.scheduleType ?? "").toLowerCase() === "express") return "Express orders cannot be batched.";
  if (isFtwPaymentOnHold(order)) return "Waiting for FTW payment.";
  if (!String(order?.subHubId ?? "").trim() || !borzoBatchGroupKey(order).split("|")[1]) return "A sub-hub and delivery date are required.";
  if (!isPaidForBorzoBatch(order)) return "Only fully paid orders can be batched; COD is not enabled.";
  if (["sending", "sent", "unknown"].includes(String(order?.borzoDispatch?.status ?? "").toLowerCase())) {
    return "A Borzo request is already in progress or has an uncertain result.";
  }
  return "";
}

function porterBatchIneligibility(order: any): string {
  const orderNumber = String(order?.orderId ?? order?._id ?? "Order");
  if (String(order?.status ?? "").toLowerCase() !== "pending") return "Only pending orders can be merged.";
  if (String(order?.deliveryType ?? "delivery").toLowerCase() !== "delivery") return "Takeaway orders cannot be merged.";
  if (isFtwPaymentOnHold(order)) return "Waiting for FTW payment.";
  if (!String(order?.subHubId ?? "").trim()) {
    return "A pickup sub-hub is required.";
  }
  const detail = order?.deliveryAddressDetail && typeof order.deliveryAddressDetail === "object"
    ? order.deliveryAddressDetail
    : {};
  const latitudeValue = detail.latitude ?? detail.lat ?? order?.deliveryLatitude ?? order?.latitude;
  const longitudeValue = detail.longitude ?? detail.lng ?? order?.deliveryLongitude ?? order?.longitude;
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  if (
    latitudeValue === undefined || latitudeValue === null || String(latitudeValue).trim() === "" ||
    longitudeValue === undefined || longitudeValue === null || String(longitudeValue).trim() === "" ||
    !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    !Number.isFinite(longitude) || longitude < -180 || longitude > 180
  ) return `${orderNumber} needs valid saved delivery coordinates before it can be merged.`;
  return "";
}

function paymentStatusLabel(status: unknown): string {
  const value = String(status ?? "").trim().toLowerCase();
  if (isFullyPaidStatus(value)) return "Paid";
  if (value === "partial") return "Partial";
  if (value === "pending") return "Awaiting UPI";
  if (value === "failed") return "Payment Failed";
  return "Unpaid";
}

function paymentStatusTone(status: unknown): string {
  const value = String(status ?? "").trim().toLowerCase();
  if (isFullyPaidStatus(value)) return "text-green-600";
  if (value === "partial" || value === "pending") return "text-amber-600";
  return "text-red-500";
}

function getFtwPaymentExpiryMs(order: any): number | null {
  const savedExpiry = order?.paymentExpiresAt ? new Date(order.paymentExpiresAt).getTime() : Number.NaN;
  if (Number.isFinite(savedExpiry)) return savedExpiry;
  const createdAt = order?.createdAt ? new Date(order.createdAt).getTime() : Number.NaN;
  return Number.isFinite(createdAt) ? createdAt + FTW_PAYMENT_TIMEOUT_MS : null;
}

function getFtwPaymentFailedCleanupMs(order: any): number | null {
  const failedAt = order?.paymentFailedAt ? new Date(order.paymentFailedAt).getTime() : Number.NaN;
  return Number.isFinite(failedAt) ? failedAt + FTW_PAYMENT_FAILURE_GRACE_MS : null;
}

function isFtwPaymentRestoreBlocked(order: any): boolean {
  if (!isFtwOrder(order)) return false;
  const status = String(order?.paymentStatus ?? "").trim().toLowerCase();
  if (status === "failed") return true;
  const expiryMs = getFtwPaymentExpiryMs(order);
  return status === "pending" && expiryMs !== null && expiryMs <= Date.now();
}

function FtwPaymentCountdown({ order, mongoServerNow }: { order: any; mongoServerNow?: string | Date | null }) {
  const failed = String(order?.paymentStatus ?? "").trim().toLowerCase() === "failed";
  const expiryMs = failed ? getFtwPaymentFailedCleanupMs(order) : getFtwPaymentExpiryMs(order);
  const parsedServerNow = mongoServerNow ? new Date(mongoServerNow).getTime() : Number.NaN;
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const timerStartedTraceRef = useRef<string | null>(null);
  const timerZeroTraceRef = useRef<string | null>(null);

  useEffect(() => {
    if (expiryMs === null) {
      setRemainingMs(null);
      return;
    }
    const serverStart = Number.isFinite(parsedServerNow) ? parsedServerNow : Date.now();
    const browserStart = Date.now();
    const traceKey = `${String(order?._id ?? order?.orderId ?? "unknown")}:${expiryMs}`;
    const expiryTimestamp = new Date(expiryMs).toISOString();
    if (timerStartedTraceRef.current !== traceKey) {
      timerStartedTraceRef.current = traceKey;
      logOrderExpiryTrace("timer_started", {
        orderId: String(order?._id ?? ""),
        orderNumber: String(order?.orderId ?? ""),
        paymentStatus: String(order?.paymentStatus ?? ""),
        orderStatus: String(order?.status ?? ""),
        expiryTimestamp,
        currentTimestamp: new Date().toISOString(),
        expiryConditionMet: expiryMs <= serverStart,
        apiRequestTriggered: false,
        requestSource: "browser-countdown-display-only",
      });
    }
    const update = () => {
      const currentTimestamp = serverStart + Date.now() - browserStart;
      const remaining = Math.max(0, expiryMs - currentTimestamp);
      setRemainingMs(remaining);
      if (remaining === 0 && timerZeroTraceRef.current !== traceKey) {
        timerZeroTraceRef.current = traceKey;
        logOrderExpiryTrace("timer_reached_zero", {
          orderId: String(order?._id ?? ""),
          orderNumber: String(order?.orderId ?? ""),
          paymentStatus: String(order?.paymentStatus ?? ""),
          orderStatus: String(order?.status ?? ""),
          expiryTimestamp,
          currentTimestamp: new Date(currentTimestamp).toISOString(),
          expiryConditionMet: true,
          apiRequestTriggered: false,
          requestSource: "browser-countdown-display-only",
        });
      }
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [expiryMs, parsedServerNow, order?._id, order?.orderId, order?.paymentStatus, order?.status]);

  const displayTime = remainingMs === null
    ? "—"
    : `${Math.floor(remainingMs / 60000)}:${String(Math.floor((remainingMs % 60000) / 1000)).padStart(2, "0")}`;
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${failed ? "text-red-600" : "text-amber-700"}`} aria-live="off">
      <Clock className="w-3 h-3" />
      {failed
        ? remainingMs === null
          ? "Payment failed · cleanup timer pending"
          : remainingMs === 0
            ? "Payment failed · cleanup due"
            : `Payment failed · cleanup in ${displayTime}`
        : remainingMs === 0
          ? "Payment window expired"
          : `Awaiting UPI · ${displayTime}`}
    </span>
  );
}

function ftwCleanupReasonLabel(reason: unknown): string {
  if (reason === "payment_timeout") return "Removed after payment timeout";
  if (reason === "payment_failed") return "Removed after payment failure";
  return "";
}

function StatusBadge({ status, deliveryType }: { status: string; deliveryType?: string }) {
  const eff = displayStatus(status, deliveryType);
  const cfg = STATUS_CONFIG[eff] ?? { label: eff, color: "text-gray-600", bg: "bg-gray-50 border-gray-200", icon: Clock };
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${cfg.color} ${cfg.bg}`}>
      <Icon className="w-3 h-3" />
      {cfg.label}
    </span>
  );
}

function porterStatusLabel(status: unknown): string {
  switch (String(status ?? "").trim().toLowerCase()) {
    case "queued": return "queued";
    case "running": return "running";
    case "ready_for_review": return "ready for review";
    case "failed": return "failed";
    case "booked": return "booked";
    case "cancelled": return "cancelled";
    default: return "not queued";
  }
}

function porterDispatchErrorMessage(dispatch: any): string {
  const message = String(dispatch?.errorMessage ?? "").trim();
  if (
    Number(dispatch?.orderCount) > 1 &&
    /^(?:Missing delivery coordinates|Missing or invalid delivery coordinates\.?)$/i.test(message)
  ) {
    return "The API sent two stops with valid coordinates, but the Windows worker rejected the payload before phone automation. Update and restart the worker; check that its log reports the multi-stop protocol version.";
  }
  return message;
}

const SOLID_STATUS_BG: Record<string, string> = {
  pending: "bg-amber-500",
  confirmed: "bg-blue-600",
  out_for_delivery: "bg-indigo-600",
  takeaway: "bg-emerald-600",
  delivered: "bg-green-600",
  cancelled: "bg-red-600",
};

function SolidStatusBadge({ status, deliveryType }: { status: string; deliveryType?: string }) {
  const eff = displayStatus(status, deliveryType);
  const cfg = STATUS_CONFIG[eff] ?? { label: eff };
  const bg = SOLID_STATUS_BG[eff] ?? "bg-gray-500";
  return (
    <span className={`inline-flex items-center text-[11px] font-semibold px-2.5 py-1 rounded-full text-white ${bg}`}>
      {cfg.label}
    </span>
  );
}

function modeDisplayLabel(mode: string, upiVariant?: string): string {
  const m = String(mode).trim().replace(/^custom_/i, "").toLowerCase();
  if (m === "upi" && upiVariant) return String(upiVariant).trim();
  if (m === "upi") return "UPI";
  if (m === "card") return "Card";
  if (m === "wallet") return "Wallet";
  if (m === "cash" || m === "cod" || m === "") return "COD";
  return m.toUpperCase();
}

function customPaymentModeKey(mode: string): string {
  return `custom_${String(mode).trim().toLowerCase()}`;
}

function combinedPaymentLabel(order: any): string {
  const pays: any[] = Array.isArray(order?.payments) ? order.payments : [];
  const modes = pays.map((p: any) => String(p?.mode || "").toLowerCase().trim()).filter(Boolean);
  const hasWallet = modes.includes("wallet");
  const nonWallet = [...new Set(modes.filter(m => m !== "wallet"))];

  if (hasWallet && nonWallet.length > 0) {
    const otherLabels = nonWallet.map(m => modeDisplayLabel(m, order?.upiVariant));
    return "Wallet + " + otherLabels.join(" + ");
  }
  // Fall back to paymentMode field
  const rawMode = String(order?.paymentMode || modes[0] || "").trim().replace(/^custom_/i, "").toLowerCase();
  return modeDisplayLabel(rawMode, order?.upiVariant);
}

/** Returns a stable key used by the payment-mode dropdown, including configured custom methods. */
function orderPaymentModeKey(order: any): string {
  const pays: any[] = Array.isArray(order?.payments) ? order.payments : [];
  const modes = pays.map((p: any) => String(p?.mode || "").toLowerCase().trim()).filter(Boolean);
  const hasWallet = modes.includes("wallet");
  const nonWallet = modes.filter(m => m !== "wallet");
  if (hasWallet && nonWallet.length > 0) {
    const other = nonWallet[0];
    if (other === "cash" || other === "cod") return "wallet+cod";
    if (other === "upi") return "wallet+upi";
    if (other === "card") return "wallet+card";
  }
  if (hasWallet) return "wallet";
  const rawValue = String(order?.paymentMode || modes[0] || "").trim();
  const raw = rawValue.toLowerCase();
  if (raw === "cash" || raw === "cod" || raw === "") return "cod";
  if (raw.startsWith("custom_")) return customPaymentModeKey(rawValue.slice("custom_".length));
  if (["upi", "card", "wallet", "bank_transfer", "other", "wallet+cod", "wallet+upi", "wallet+card"].includes(raw)) {
    return raw;
  }
  return customPaymentModeKey(rawValue);
}

function isUnpaidCodOrder(order: any): boolean {
  return Boolean(order) &&
    !isFtwOrder(order) &&
    String(order.paymentStatus ?? "").trim().toLowerCase() === "unpaid" &&
    orderPaymentModeKey(order) === "cod";
}

/** Does the given mode key involve a UPI leg? */
function modeHasUpi(modeKey: string): boolean {
  return modeKey === "upi" || modeKey === "wallet+upi";
}

function PaymentBadge({ order }: { order: any }) {
  return <span className="text-xs font-medium text-black">{combinedPaymentLabel(order)}</span>;
}

const CHANGE_PAYMENT_MODES = [
  { value: "cod",         label: "COD" },
  { value: "upi",         label: "UPI" },
  { value: "wallet",      label: "Wallet" },
  { value: "card",        label: "Card" },
  { value: "wallet+cod",  label: "Wallet + COD" },
  { value: "wallet+upi",  label: "Wallet + UPI" },
  { value: "wallet+card", label: "Wallet + Card" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "other", label: "Other" },
];

function formatTime12(t: string): string {
  const str = String(t).trim();
  // If the string already has an AM/PM suffix (12-hour format), parse and re-format it.
  const ampmMatch = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampmMatch) {
    const h = parseInt(ampmMatch[1], 10) % 12 || 12;
    return `${h}:${ampmMatch[2]} ${ampmMatch[3].toUpperCase()}`;
  }
  // Otherwise treat as 24-hour format.
  const m = str.match(/(\d{1,2}):(\d{2})/);
  if (!m) return str;
  let h = parseInt(m[1], 10);
  const min = m[2];
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${min} ${ampm}`;
}

function formatTimeSlot(o: any): string | null {
  const start = o?.timeslotStart;
  const end = o?.timeslotEnd;
  if (start && end) return `${formatTime12(start)} to ${formatTime12(end)}`;
  const label = o?.timeslotLabel;
  if (label) {
    const m = String(label).match(/\(([^)]+)\)/);
    if (m) return m[1].replace(/\s*[-–]\s*/, " to ");
    return label;
  }
  return null;
}

/** Returns today's date as YYYY-MM-DD in IST (UTC+5:30). */
function getTodayIST() {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const mo = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/** Returns tomorrow's date as YYYY-MM-DD in IST. */
function getTomorrowIST() {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  ist.setUTCDate(ist.getUTCDate() + 1);
  const y = ist.getUTCFullYear();
  const mo = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

function isAfterFivePMIST() {
  const hour = Number(new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date()));
  return hour >= 17;
}

function isFutureNextDayOrder(order: any) {
  const deliveryDate = String(order?.deliveryDate ?? "").trim().slice(0, 10);
  return order?.nextDayOrder === true &&
    /^\d{4}-\d{2}-\d{2}$/.test(deliveryDate) &&
    deliveryDate > getTodayIST();
}

function isFuturePreorderOrder(order: any) {
  const deliveryDate = String(order?.deliveryDate ?? "").trim().slice(0, 10);
  return String(order?.orderType ?? "").trim().toLowerCase() === "preorder" &&
    /^\d{4}-\d{2}-\d{2}$/.test(deliveryDate) &&
    deliveryDate > getTodayIST();
}

function isFutureScheduledOrder(order: any) {
  return isFutureNextDayOrder(order) || isFuturePreorderOrder(order);
}

const _DAY_NAMES_DOW = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/**
 * Returns true if the given day-of-week (0=Sun..6=Sat) is "on" in a timeslot's activeDays.
 * Handles both new {day,status}[] format and legacy number[] format.
 * Defaults to true (all days active) when activeDays is missing/empty.
 */
function isDayActive(activeDays: any[], dow: number): boolean {
  if (!Array.isArray(activeDays) || activeDays.length === 0) return true;
  if (typeof activeDays[0] === "object" && activeDays[0] !== null && "day" in activeDays[0]) {
    const dayName = _DAY_NAMES_DOW[dow];
    const entry = (activeDays as { day: string; status: string }[]).find((d) => d.day === dayName);
    return entry ? entry.status === "on" : true;
  }
  // Legacy: number array of active day indices
  return (activeDays as number[]).includes(dow);
}

function isProductAvailableForPreorder(product: any, date: string): boolean {
  let availability = product?.preorderAvailability;
  if (typeof availability === "string") {
    try {
      availability = JSON.parse(availability);
    } catch {
      availability = null;
    }
  }
  if (!availability || typeof availability !== "object") return true;

  const type = String(availability.type ?? "all");
  const usesDateRange = type === "date_range" || type === "date_range_and_weekdays";
  const usesWeekdays = type === "weekdays" || type === "date_range_and_weekdays";

  if (usesDateRange) {
    const startDate = String(availability.startDate ?? "");
    const endDate = String(availability.endDate ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return false;
    if (date < startDate || date > endDate) return false;
  }

  if (usesWeekdays) {
    const targetDow = /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? new Date(`${date}T00:00:00Z`).getUTCDay()
      : new Date().getDay();
    const weekdays = Array.isArray(availability.weekdays)
      ? availability.weekdays.map(Number)
      : [];
    if (!weekdays.includes(targetDow)) return false;
  }

  return type === "all" || usesDateRange || usesWeekdays;
}

function isProductTimeslotAllowedForPreorder(product: any, date: string, timeslotId: string): boolean {
  let availability = product?.preorderAvailability;
  if (typeof availability === "string") {
    try { availability = JSON.parse(availability); } catch { availability = null; }
  }
  const rules = availability?.timeslotIdsByWeekday;
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) return true;
  const dow = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(`${date}T00:00:00Z`).getUTCDay()
    : new Date().getDay();
  const rule = rules[String(dow)];
  return !Array.isArray(rule) || rule.map(String).includes(String(timeslotId));
}

function dateToISODate(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

function isPreorderOnlyProduct(product: any): boolean {
  // `preorderMode` is the current field. Keep legacy aliases so the POS does
  // not silently hide products created by an older admin build.
  const rawMode = product?.preorderMode ??
    product?.preOrderMode ??
    product?.preorderType ??
    product?.salesMode ??
    product?.sales_mode ??
    product?.productType ??
    "";
  const mode = String(
    rawMode,
  ).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (
    product?.preorderOnly === true ||
    product?.isPreorder === true ||
    product?.preorder === true
  ) {
    return true;
  }
  return [
    "preorder_only",
    "preorderonly",
    "preorder",
    "pre_order",
    "pre_order_only",
    "preorder_product",
  ].includes(mode);
}

function formatDate(d: any) {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatLifecycleTime(d: any) {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function formatDeliveryDate(d: any) {
  if (!d) return "—";
  // deliveryDate is stored as "YYYY-MM-DD" string — parse without timezone shift
  const s = String(d);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, day] = s.split("-");
    return `${day} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m)-1]} ${y}`;
  }
  return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function formatRupees(n: number) {
  return `₹${Number(n || 0).toLocaleString("en-IN")}`;
}

function orderTotal(items: any[]) {
  return (items ?? []).reduce((sum: number, item: any) =>
    sum + (Number(item.price) || 0) * (Number(item.quantity) || 1) +
    (Array.isArray(item.addOns)
      ? item.addOns.reduce((addOnSum: number, addOn: any) =>
        addOnSum + (Number(addOn.price) || 0) * (Number(addOn.quantity) || 1), 0)
      : 0), 0);
}

function orderLineCount(items: any[]) {
  return (items ?? []).reduce(
    (count: number, item: any) => count + 1 + (Array.isArray(item?.addOns) ? item.addOns.length : 0),
    0,
  );
}

function orderItemSummary(items: any[]) {
  return (items ?? []).flatMap((item: any) => [
    String(item?.name ?? ""),
    ...(Array.isArray(item?.addOns) ? item.addOns.map((addOn: any) => `+ ${String(addOn?.name ?? "")}`) : []),
  ]).filter(Boolean).join(", ");
}

// Returns the final amount payable for an order, honouring any saved
// `total` (which already accounts for coupon discounts and slot charges).
// A saved total of zero is valid, for example when a full discount was
// applied, so only fall back when the field is genuinely absent.
function effectiveOrderTotal(o: any): number {
  if (o?.total !== undefined && o?.total !== null && o?.total !== "") {
    const saved = Number(o.total);
    if (Number.isFinite(saved)) return Math.max(0, saved);
  }
  // Fallback for orders without a stored total: recompute from components.
  // Must mirror the detail-breakdown math so line items and grand total stay consistent.
  const items = Array.isArray(o?.items) ? o.items : [];
  const subtotal = orderTotal(items);
  const discount = Number(o?.discount) || 0;
  const slot = Number(o?.slotCharge) || 0;
  const delivery = Number(o?.deliveryCharge) || 0;
  const areaDelivery = Number(o?.areaDeliveryCharge) || 0;
  const instant = Number(o?.instantDeliveryCharge) || 0;
  return Math.max(0, subtotal - discount + slot + delivery + areaDelivery + instant);
}

function buildOrderDetailsCopyText(order: any): string {
  const items: any[] = Array.isArray(order?.items) ? order.items : [];
  const subtotal = Number(order?.subtotal) > 0 ? Number(order.subtotal) : orderTotal(items);
  const totalDiscount = Number(order?.discount) || 0;
  const extraDiscount = Number(order?.extraDiscount) || 0;
  const couponDiscount = Math.max(0, totalDiscount - extraDiscount);
  const slotCharge = Number(order?.slotCharge) || 0;
  const instantCharge = Number(order?.instantDeliveryCharge) || 0;
  const deliveryCharge = Number(order?.deliveryCharge) || 0;
  const areaDeliveryCharge = Number(order?.areaDeliveryCharge) || 0;
  const grandTotal = Math.max(
    0,
    subtotal - totalDiscount + slotCharge + instantCharge + deliveryCharge + areaDeliveryCharge,
  );
  const payments: any[] = Array.isArray(order?.payments) ? order.payments : [];
  const paymentStatus = String(order?.paymentStatus || "").toLowerCase();
  const isPaid = isFullyPaidStatus(paymentStatus);
  const paid = grandTotal === 0
    ? 0
    : isPaid
      ? (Number(order?.paidAmount) || payments.reduce((sum, payment) => sum + (Number(payment?.amount) || 0), 0) || grandTotal)
      : ["unpaid", "pending", "failed"].includes(paymentStatus)
        ? (Number(order?.paidAmount) || 0)
        : (Number(order?.paidAmount) || payments.reduce((sum, payment) => sum + (Number(payment?.amount) || 0), 0));
  const due = grandTotal === 0
    ? 0
    : isPaid
      ? 0
      : (Number(order?.dueAmount) || Math.max(0, grandTotal - paid));
  const customerName = String(
    order?.customerName || (order?.deliveryType === "takeaway" ? "Walk-in customer" : "—"),
  ).trim();
  const address = String(order?.address ?? "").trim();
  const deliveryArea = String(order?.deliveryArea ?? "").trim();
  const addressDetail = order?.deliveryAddressDetail && typeof order.deliveryAddressDetail === "object"
    ? order.deliveryAddressDetail
    : {};
  const additionalAddress = [
    addressDetail.building,
    addressDetail.street,
    addressDetail.landmark,
    addressDetail.area,
    addressDetail.cityArea,
    addressDetail.city,
    addressDetail.pincode,
    addressDetail.state,
  ].map((part) => String(part ?? "").trim()).filter(Boolean).join(", ");
  const lines = [
    `ORDER ${String(order?.orderId || formatOrderId(order))}`,
    `Status: ${String(order?.status ?? "—").replace(/_/g, " ")}`,
    `Placed: ${formatDate(order?.createdAt)}`,
  ];

  if (order?.orderType) lines.push(`Order type: ${String(order.orderType)}`);
  lines.push("", "CUSTOMER", `Name: ${customerName}`);
  if (order?.phone) lines.push(`Phone: ${String(order.phone)}`);
  if (address) lines.push(`Address: ${address}`);
  if (deliveryArea) lines.push(`Delivery area: ${deliveryArea}`);
  if (additionalAddress && additionalAddress !== address) lines.push(`Address details: ${additionalAddress}`);

  lines.push("", `ORDER ITEMS (${orderLineCount(items)})`);
  if (items.length === 0) lines.push("No items recorded.");
  items.forEach((item, index) => {
    const quantity = Number(item?.quantity) || 1;
    const unitPrice = Number(item?.price) || 0;
    const weightLabel = getOrderItemWeightLabel(item);
    const showWeight = weightLabel && !itemNameIncludesWeight(String(item?.name ?? ""), weightLabel);
    lines.push(`${index + 1}. ${String(item?.name ?? "Item")}${showWeight ? ` (${weightLabel})` : ""}`);
    lines.push(`   ${quantity} × ${formatRupees(unitPrice)} = ${formatRupees(unitPrice * quantity)}`);
    for (const detail of getOrderItemCuttingDetails(item)) {
      lines.push(`   Cutting${detail.label ? ` · ${detail.label}` : ""}: ${detail.methods.join(", ")}`);
    }
    for (const addOn of Array.isArray(item?.addOns) ? item.addOns : []) {
      const addOnQuantity = Number(addOn?.quantity) || 1;
      const addOnPrice = Number(addOn?.price) || 0;
      lines.push(`   + Add-on: ${String(addOn?.name ?? "Add-on")} (${String(addOn?.weight ?? addOn?.unit ?? "")})`);
      lines.push(`     ${addOnQuantity} × ${formatRupees(addOnPrice)} = ${formatRupees(addOnPrice * addOnQuantity)}`);
    }
  });

  lines.push("", "TOTALS", `Subtotal: ${formatRupees(subtotal)}`);
  if (couponDiscount > 0) {
    lines.push(`Coupon${order?.couponCode ? ` (${order.couponCode})` : ""}: − ${formatRupees(couponDiscount)}`);
  }
  if (extraDiscount > 0) {
    lines.push(
      `Extra discount${order?.extraDiscountType === "percentage" ? " (%)" : ""}: − ${formatRupees(extraDiscount)}`,
    );
  }
  if (slotCharge > 0) lines.push(`Delivery charge: + ${formatRupees(slotCharge)}`);
  if (areaDeliveryCharge > 0) lines.push(`Area delivery fee: + ${formatRupees(areaDeliveryCharge)}`);
  if (deliveryCharge > 0) lines.push(`${order?.isExpress ? "Porter charge" : "Delivery charge"}: + ${formatRupees(deliveryCharge)}`);
  if (instantCharge > 0) lines.push(`Instant delivery: + ${formatRupees(instantCharge)}`);
  lines.push(`Grand total: ${formatRupees(grandTotal)}`);
  if (Number(order?.walletUsed) > 0) {
    lines.push(`Wallet applied: − ${formatRupees(Number(order.walletUsed))}`);
    lines.push(`Amount due by cash/UPI: ${formatRupees(Math.max(0, grandTotal - Number(order.walletUsed)))}`);
  }

  lines.push(
    "",
    "PAYMENT",
    `Status: ${paymentStatusLabel(paymentStatus)}`,
    `Paid: ${formatRupees(paid)}`,
    `Due: ${formatRupees(due)}`,
  );
  if (payments.length > 0) {
    payments.forEach((payment) => {
      const mode = String(payment?.mode || "Payment").replace(/_/g, " ");
      const label = mode.toLowerCase() === "upi" && order?.upiVariant
        ? String(order.upiVariant).trim()
        : mode.replace(/\b\w/g, (letter) => letter.toUpperCase());
      lines.push(`${label}: ${formatRupees(Number(payment?.amount) || 0)}`);
    });
  } else if (order?.paymentMode) {
    lines.push(`Method: ${String(order.paymentMode)}${order?.upiVariant ? ` (${order.upiVariant})` : ""}`);
  }
  if (order?.upiTransactionId) lines.push(`UPI transaction ID: ${String(order.upiTransactionId)}`);

  if (order?.cancellationReason) {
    lines.push("", "CANCELLATION", `Reason: ${String(order.cancellationReason)}`);
  }
  return lines.join("\n");
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the textarea-based clipboard method.
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("Clipboard access was not available");
}

function formatOrderId(o: any, dailySeq?: number): string {
  const d = o?.createdAt ? new Date(o.createdAt) : null;
  const datePart = d
    ? `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`
    : "00000000";
  const seqStr = dailySeq != null ? String(dailySeq).padStart(2, "0") : "??";
  return `FT${datePart}${seqStr}`;
}

function numberToWords(n: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  function helper(x: number): string {
    if (x < 20) return ones[x];
    if (x < 100) return tens[Math.floor(x / 10)] + (x % 10 ? " " + ones[x % 10] : "");
    if (x < 1000) return ones[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " + helper(x % 100) : "");
    if (x < 100000) return helper(Math.floor(x / 1000)) + " Thousand" + (x % 1000 ? " " + helper(x % 1000) : "");
    if (x < 10000000) return helper(Math.floor(x / 100000)) + " Lakh" + (x % 100000 ? " " + helper(x % 100000) : "");
    return helper(Math.floor(x / 10000000)) + " Crore" + (x % 10000000 ? " " + helper(x % 10000000) : "");
  }
  const int = Math.floor(Math.abs(n));
  const dec = Math.round((Math.abs(n) - int) * 100);
  if (int === 0 && dec === 0) return "Zero Rupees";
  let result = int > 0 ? helper(int) + " Rupees" : "";
  if (dec > 0) result += (result ? " and " : "") + helper(dec) + " Paise";
  return result;
}


// ─── ADDRESS LABEL AUTO-NUMBERING ─────────────────────────────────────────────
function resolveAddressLabel(baseLabel: string, existingAddresses: any[]): string {
  const normalize = (lbl: string) => (lbl || "").replace(/\s+\d+$/, "").trim().toLowerCase();
  const base = normalize(baseLabel);
  const count = existingAddresses.filter((a) => normalize(a.label || "") === base).length;
  if (count === 0) return baseLabel;
  return `${baseLabel} ${count + 1}`;
}

function buildDisplayLabels(addresses: any[]): string[] {
  const normalize = (lbl: string) => (lbl || "").replace(/\s+\d+$/, "").trim().toLowerCase();
  const totalCounts: Record<string, number> = {};
  for (const a of addresses) {
    const raw = a?.label || "";
    const key = normalize(raw);
    totalCounts[key] = (totalCounts[key] ?? 0) + 1;
  }
  const seen: Record<string, number> = {};
  return addresses.map((a) => {
    const raw = (a?.label || "").replace(/\s+\d+$/, "").trim() || "Address";
    const key = normalize(raw);
    seen[key] = (seen[key] ?? 0) + 1;
    if (totalCounts[key] <= 1) return raw;
    return seen[key] === 1 ? raw : `${raw} ${seen[key]}`;
  });
}

// ─── ADDRESS FORMATTING ───────────────────────────────────────────────────────
function getAddressFields(a: any) {
  if (!a) return null;
  return {
    label: a.label || a.type || "",
    contactName: a.name || a.contactName || "",
    phone: a.phone || a.contactPhone || a.mobile || "",
    houseNo: a.houseNo || a.flatNo || a.house || a.apartment || "",
    building: a.building || a.buildingName || a.society || "",
    street: a.street || a.streetName || a.road || a.addressLine1 || "",
    area: a.area || a.locality || a.neighbourhood || "",
    cityArea: a.cityArea || a.city || a.area || "",
    landmark: a.landmark || "",
    city: a.city || "",
    state: a.state || "",
    pincode: a.pincode || a.zipCode || a.zip || "",
    instructions: a.instructions || a.deliveryInstructions || "",
    isDefault: !!a.isDefault,
    latitude: a.latitude,
    longitude: a.longitude,
  };
}

function validAddressCoordinates(address: any): { latitude: number | null; longitude: number | null } {
  const latitudeValue = address?.latitude;
  const longitudeValue = address?.longitude;
  if (latitudeValue === undefined || latitudeValue === null || String(latitudeValue).trim() === "" ||
    longitudeValue === undefined || longitudeValue === null || String(longitudeValue).trim() === "") {
    return { latitude: null, longitude: null };
  }
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { latitude: null, longitude: null };
  }
  return { latitude, longitude };
}

function PosMapButton({ hasPin, onClick, testId }: { hasPin: boolean; onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={hasPin ? "Map, location pin saved" : "Map"}
      onClick={onClick}
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
        hasPin
          ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
          : "border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100"
      }`}
    >
      <MapPin className="h-3.5 w-3.5" />
      Map
      {hasPin && <span className="text-[10px] font-medium">Pin set</span>}
    </button>
  );
}

function formatAddressLines(a: any): string[] {
  const f = getAddressFields(a);
  if (!f) return [];
  const lines = [
    [f.houseNo, f.building].filter(Boolean).join(", "),
    [f.street, f.area].filter(Boolean).join(", "),
    f.landmark ? `Landmark: ${f.landmark}` : "",
    [f.city, f.state, f.pincode].filter(Boolean).join(", "),
  ].filter(Boolean);
  // Fallbacks for legacy short-form addresses
  if (lines.length === 0) {
    const legacy = a?.address || a?.line1 || a?.fullAddress || "";
    if (legacy) lines.push(legacy);
    if (f.area && !legacy.includes(f.area)) lines.push(f.area);
  }
  return lines;
}

function formatAddressOneLine(a: any): string {
  return formatAddressLines(a).join(" · ");
}

function addMinutesToTimeStr(timeStr: string, mins: number): string {
  if (!mins || !timeStr) return timeStr;
  const match = timeStr.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return timeStr;
  const [, hStr, mStr, period] = match;
  let h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (period.toUpperCase() === "PM" && h !== 12) h += 12;
  if (period.toUpperCase() === "AM" && h === 12) h = 0;
  const total = h * 60 + m + mins;
  const newH = Math.floor(total / 60) % 24;
  const newM = total % 60;
  const newPeriod = newH >= 12 ? "PM" : "AM";
  const displayH = newH === 0 ? 12 : newH > 12 ? newH - 12 : newH;
  return `${displayH}:${String(newM).padStart(2, "0")} ${newPeriod}`;
}

// ─── FILTER DELIVERY PERSONS BY HUB ───────────────────────────────────────────
function getDeliveryPersonsForOrder(order: any, allPersons: any[]) {
  const orderSuperIds: string[] = [
    ...(Array.isArray(order.superHubIds) ? order.superHubIds : []),
    ...(order.superHubId ? [String(order.superHubId)] : []),
  ].map(String).filter(Boolean);

  const orderSubIds: string[] = [
    ...(Array.isArray(order.subHubIds) ? order.subHubIds : []),
    ...(order.subHubId ? [String(order.subHubId)] : []),
  ].map(String).filter(Boolean);

  if (orderSuperIds.length === 0 && orderSubIds.length === 0) {
    return { persons: allPersons, filtered: false };
  }

  const matched = allPersons.filter((p) => {
    const pSuperIds = (p.superHubIds ?? []).map(String);
    const pSubIds = (p.subHubIds ?? []).map(String);
    const matchesSuper = orderSuperIds.some((id) => pSuperIds.includes(id) || String(p.superHubId) === id);
    const matchesSub = orderSubIds.some((id) => pSubIds.includes(id) || String(p.subHubId) === id);
    return matchesSuper || matchesSub;
  });

  return { persons: matched, filtered: true };
}

// ─── HUB BADGE ─────────────────────────────────────────────────────────────────
function HubBadge({ person }: { person: any }) {
  const hubs = [
    ...(person.superHubNames ?? (person.superHubName ? [person.superHubName] : [])),
    ...(person.subHubNames ?? (person.subHubName ? [person.subHubName] : [])),
  ].filter(Boolean);

  if (hubs.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-blue-600 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded-full">
      <Building2 className="w-2.5 h-2.5" />
      {hubs[0]}{hubs.length > 1 ? ` +${hubs.length - 1}` : ""}
    </span>
  );
}

// ─── INLINE DELIVERY ASSIGN ───────────────────────────────────────────────────
function InlineDeliverySelect({
  order,
  persons,
  saving,
  onAssign,
}: {
  order: any;
  persons: any[];
  saving: boolean;
  onAssign: (orderId: string, personId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { persons: filtered, filtered: isFiltered } = getDeliveryPersonsForOrder(order, persons);
  const assigned = order.assignedDeliveryPersonId;
  const assignedName = order.assignedDeliveryPersonName;

  if (saving) {
    return (
      <div className="flex items-center gap-2 px-2 py-1.5">
        <div className="w-4 h-4 rounded-full border-2 border-orange-300 border-t-orange-600 animate-spin" />
        <span className="text-[11px] text-gray-400">Saving…</span>
      </div>
    );
  }

  // Porter/express orders show the Porter badge unless a real person is already
  // assigned as a fallback (in which case treat it like a normal dropdown).
  const isExpressOrder = !!order.isExpress || order.scheduleType === "express";
  const isPorterAssigned = assigned === "porter_delivery";
  const hasRealPerson = !!assigned && !isPorterAssigned;
  const isPorterLocked = isPorterAssigned || (isExpressOrder && !hasRealPerson);
  if (isPorterLocked) {
    return (
      <div className="flex items-center gap-1.5 rounded-full border border-orange-300 bg-orange-50 px-3 py-1 max-w-[130px]">
        <span className="text-xs font-semibold text-orange-700 truncate">Porter Deliv.</span>
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="flex items-center gap-2 rounded-full border border-black bg-white px-3 py-1 text-xs font-medium text-black w-full max-w-[130px] hover:bg-gray-50"
        >
          <span className="flex-1 text-left truncate leading-tight">
            {assigned ? assignedName || "Assigned" : "Unassigned"}
          </span>
          <ChevronDown className={`w-3 h-3 flex-shrink-0 text-black transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="p-0 w-64 shadow-md border border-gray-200 rounded-md overflow-hidden bg-white" align="start" sideOffset={6}>
        {/* Header */}
        <div className="px-3 py-2 border-b border-gray-200">
          <p className="text-[11px] font-semibold text-black uppercase tracking-wide">Assign Delivery Partner</p>
        </div>

        {/* Options list */}
        <div className="max-h-56 overflow-y-auto py-1">
          {/* Unassign option */}
          <button
            onClick={() => { onAssign(String(order._id), ""); setOpen(false); }}
            className="w-full flex items-center px-3 py-2 hover:bg-gray-50 transition-colors text-left"
          >
            <span className="text-xs font-medium text-black">Remove assignment</span>
            {!assigned && <Check className="w-3 h-3 text-black ml-auto" />}
          </button>

          {/* Divider */}
          <div className="mx-3 my-1 border-t border-gray-200" />

          {filtered.length === 0 ? (
            <div className="px-3 py-3 text-center">
              <p className="text-[11px] text-black">No partners for this hub</p>
            </div>
          ) : (
            filtered.map((p) => {
              const isSelected = assigned === p.id;
              const superHubs = (p.superHubNames ?? (p.superHubName ? [p.superHubName] : [])).filter(Boolean);
              const subHubs = (p.subHubNames ?? (p.subHubName ? [p.subHubName] : [])).filter(Boolean);
              return (
                <button
                  key={p.id}
                  onClick={() => { onAssign(String(order._id), p.id); setOpen(false); }}
                  className="w-full flex items-start gap-2 px-3 py-2 hover:bg-gray-50 transition-colors text-left"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-black truncate">{p.name}</p>
                    {p.phone && <p className="text-[11px] text-gray-500 truncate">{p.phone}</p>}
                    {superHubs.length > 0 && (
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className="text-[9px] font-bold text-blue-500 uppercase tracking-wide">Hub:</span>
                        <span className="text-[10px] text-gray-600 truncate">{superHubs.join(", ")}</span>
                      </div>
                    )}
                    {subHubs.length > 0 && (
                      <div className="flex items-center gap-1">
                        <span className="text-[9px] font-bold text-indigo-500 uppercase tracking-wide">Sub:</span>
                        <span className="text-[10px] text-gray-600 truncate">{subHubs.join(", ")}</span>
                      </div>
                    )}
                  </div>
                  {isSelected && <Check className="w-3.5 h-3.5 text-black flex-shrink-0 mt-0.5" />}
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function comboIncludeProductId(include: any): string {
  const raw = include?.productId ?? include?.id ?? "";
  return String(raw?.$oid ?? raw?._id ?? raw);
}

function comboAvailableQuantity(combo: any, products: any[]): number {
  const includes = Array.isArray(combo?.includes) ? combo.includes : [];
  if (includes.length === 0) return 0;
  return Math.max(0, Math.min(...includes.map((include: any) => {
    const product = products.find((item) => String(item._id) === comboIncludeProductId(include));
    if (!product) return 0;
    const quantityPerCombo = Math.max(1, Number(include.quantity) || 1);
    return Math.floor(Math.max(0, Number(product.quantity) || 0) / quantityPerCombo);
  })));
}

function normalizePosAddOnCategory(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("en-IN")
    .replace(/[\s_-]+/g, " ");
}

function getPosCompatibleAddOns(product: any, addOnProducts: any[]): any[] {
  const category = normalizePosAddOnCategory(product?.category);
  if (!category) return [];
  return addOnProducts.filter((addOn) =>
    addOn?.isEnabled !== false &&
    addOn?.isAvailable !== false &&
    (Array.isArray(addOn?.compatibleCategories) ? addOn.compatibleCategories : [])
      .some((compatibleCategory: unknown) => normalizePosAddOnCategory(compatibleCategory) === category),
  );
}

// ─── MAIN PAGE ─────────────────────────────────────────────────────────────────
export default function Orders() {
  const { toast } = useToast();
  const [location, setLocation] = useLocation();
  const isEditPage = location.startsWith("/orders/edit/");
  const editIdFromUrl = isEditPage ? location.replace("/orders/edit/", "") : "";
  const isCreatePage = location === "/orders/new" || location.endsWith("/orders/new") || isEditPage;

  const [activeTab, setActiveTab] = useState<"current" | "otherday" | "history" | "all" | "invoices" | "preorder" | "deleted">("current");
  const [invoiceOrder, setInvoiceOrder] = useState<any | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [deliveryTypeFilter, setDeliveryTypeFilter] = useState("");
  const [sortField, setSortField] = useState("createdAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [subHubFilter, setSubHubFilter] = useState("");
  const [filterSubHubs, setFilterSubHubs] = useState<{ id: string; name: string }[]>([]);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const knownSubHubsRef = useRef<Map<string, { id: string; name: string }>>(new Map());
  // Tracks FTW order IDs that currently have an in-flight UPI+RZPAY fix request.
  // Removed on completion (success or failure) so polls re-check until the DB confirms.
  const ftwInFlightRef = useRef<Set<string>>(new Set());

  // Paid orders client-side filter
  const [payFilter, setPayFilter] = useState(false);
  const [payModeFilter, setPayModeFilter] = useState("");

  // UPI Variants
  const [upiVariants, setUpiVariants] = useState<string[]>([]);
  const [managingUpiVariants, setManagingUpiVariants] = useState(false);
  const [upiVariantInput, setUpiVariantInput] = useState("");
  const [editingVariant, setEditingVariant] = useState<string | null>(null);
  const [editVariantValue, setEditVariantValue] = useState("");
  const [assigningVariantOrderId, setAssigningVariantOrderId] = useState<string | null>(null);
  const [changingPayModeOrderId, setChangingPayModeOrderId] = useState<string | null>(null);

  // Payment Types
  const [customPaymentTypes, setCustomPaymentTypes] = useState<string[]>([]);
  const [managingPaymentTypes, setManagingPaymentTypes] = useState(false);
  const [paymentTypeInput, setPaymentTypeInput] = useState("");
  const [editingPayType, setEditingPayType] = useState<string | null>(null);
  const [editPayTypeValue, setEditPayTypeValue] = useState("");

  // Pagination
  const [page, setPage] = useState(1);
  const LIMIT = 20;

  // Data
  const [orders, setOrders] = useState<any[]>([]);
  const orderExpiryListSnapshotRef = useRef<{ viewKey: string; tab: string; orders: any[] } | null>(null);
  const tracedDeletedOrdersRef = useRef<Map<string, string>>(new Map());
  const [deliveryProvider, setDeliveryProvider] = useState<"porter" | "borzo">("porter");
  const [porterActionJobId, setPorterActionJobId] = useState("");
  const [porterQueueStatus, setPorterQueueStatus] = useState<PorterQueueControlStatus | null>(null);
  const [resumingPorterQueue, setResumingPorterQueue] = useState(false);
  const [porterTrackingReference, setPorterTrackingReference] = useState("");
  const porterStatusLogRef = useRef<Map<string, string>>(new Map());
  const borzoAutoRefreshInFlightRef = useRef<Set<string>>(new Set());
  const borzoAutoRefreshNextAtRef = useRef<Map<string, number>>(new Map());
  const [mongoServerNow, setMongoServerNow] = useState<string | Date | null>(null);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [statsData, setStatsData] = useState<Record<string, number>>({});
  const [statsTotals, setStatsTotals] = useState<{ total?: number; currentTotal?: number; historyTotal?: number; todayTotal?: number; otherDayTotal?: number; preorderTotal?: number; deletedTotal?: number }>({});

  // Order alert is now handled globally in Layout (useGlobalOrderAlert)

  // Detail modal
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const copySelectedOrderDetails = async () => {
    if (!selectedOrder) return;
    try {
      await copyTextToClipboard(buildOrderDetailsCopyText(selectedOrder));
      toast({
        title: "Order details copied",
        description: "The formatted order details are ready to paste.",
      });
    } catch (error: any) {
      toast({
        title: "Could not copy order details",
        description: error?.message || "Clipboard access was not available.",
        variant: "destructive",
      });
    }
  };
  const [borzoDetailsOpen, setBorzoDetailsOpen] = useState(false);
  const [borzoProviderOrder, setBorzoProviderOrder] = useState<any>(null);
  const [borzoLocalCancellation, setBorzoLocalCancellation] = useState<any>(null);
  const [borzoRefreshing, setBorzoRefreshing] = useState(false);
  const [borzoRefreshError, setBorzoRefreshError] = useState("");
  const [borzoLastRefreshedAt, setBorzoLastRefreshedAt] = useState<string | Date | null>(null);
  const [editStatus, setEditStatus] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);

  const refreshBorzoDetails = useCallback(async (targetOrder: any, options: { quiet?: boolean } = {}) => {
    if (!targetOrder?._id) return;
    if (!options.quiet) {
      setBorzoRefreshing(true);
      setBorzoRefreshError("");
    }
    try {
      const result = await apiFetch(`/api/orders/${encodeURIComponent(String(targetOrder._id))}/borzo-refresh`, {
        method: "POST",
      });
      if (!options.quiet) {
        setBorzoProviderOrder(result.order ?? null);
        setBorzoLastRefreshedAt(result.fetchedAt ?? null);
        setBorzoLocalCancellation(result.localCancellation ?? null);
      }
      const updatedDispatch = {
        ...(targetOrder.borzoDispatch ?? {}),
        latestProviderOrder: result.order,
        lastProviderRefreshAt: result.fetchedAt,
        lastProviderHttpStatus: result.httpStatus,
        lastProviderRefreshError: null,
      };
      const locallyCancelledIds = new Set<string>(
        (result.localCancellation?.cancelledOrderIds ?? []).map((id: unknown) => String(id)),
      );
      const locallyDeliveredIds = new Set<string>(
        (result.localCompletion?.deliveredOrderIds ?? []).map((id: unknown) => String(id)),
      );
      const deliveredAt = result.localCompletion?.deliveredAt ?? result.fetchedAt ?? new Date().toISOString();
      setSelectedOrder((current: any) =>
        current?._id === targetOrder._id
          ? {
              ...current,
              ...(locallyCancelledIds.has(String(current._id))
                ? { status: "cancelled", cancellationReason: "Cancelled on Borzo" }
                : {}),
              ...(locallyDeliveredIds.has(String(current._id))
                ? { status: "delivered", deliveryDeliveredAt: deliveredAt }
                : {}),
              borzoDispatch: updatedDispatch,
            }
          : current,
      );
      setOrders((current) => current.map((entry) =>
        locallyCancelledIds.has(String(entry?._id))
          ? {
              ...entry,
              status: "cancelled",
              cancellationReason: entry.cancellationReason || "Cancelled on Borzo",
              ...(entry?._id === targetOrder._id ? { borzoDispatch: updatedDispatch } : {}),
            }
          : locallyDeliveredIds.has(String(entry?._id))
            ? {
                ...entry,
                status: "delivered",
                deliveryDeliveredAt: entry.deliveryDeliveredAt ?? deliveredAt,
                ...(entry?._id === targetOrder._id ? { borzoDispatch: updatedDispatch } : {}),
              }
          : entry?._id === targetOrder._id
            ? { ...entry, borzoDispatch: updatedDispatch }
          : entry,
      ));
    } catch (error: any) {
      if (!options.quiet) {
        setBorzoRefreshError(error?.message || "Could not refresh the order from Borzo.");
      }
    } finally {
      if (!options.quiet) setBorzoRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!borzoDetailsOpen || !selectedOrder) return;
    const savedDispatch = selectedOrder.borzoDispatch ?? {};
    setBorzoProviderOrder(savedDispatch.latestProviderOrder ?? null);
    setBorzoLocalCancellation(null);
    setBorzoLastRefreshedAt(savedDispatch.lastProviderRefreshAt ?? null);
    setBorzoRefreshError("");
    if (savedDispatch.borzoOrderId) void refreshBorzoDetails(selectedOrder);
  }, [
    borzoDetailsOpen,
    selectedOrder?._id,
    selectedOrder?.borzoDispatch?.borzoOrderId,
    refreshBorzoDetails,
  ]);

  // Check active Borzo orders automatically. The order list already refreshes
  // every few seconds; provider lookups are throttled per order to once/minute.
  // This lets a Borzo cancellation update the local order without opening its
  // details dialog, while keeping terminal orders out of the polling loop.
  useEffect(() => {
    const now = Date.now();
    const cooldownMs = 60_000;
    for (const order of orders) {
      const id = String(order?._id ?? "");
      const dispatch = order?.borzoDispatch ?? {};
      const status = String(order?.status ?? "").toLowerCase();
      const dispatchStatus = String(dispatch.status ?? "").toLowerCase();
      const borzoOrderId = String(dispatch.borzoOrderId ?? "").trim();
      if (!id || !/^\d+$/.test(borzoOrderId)) continue;
      if (!["pending", "confirmed", "out_for_delivery"].includes(status)) continue;
      if (!["sent", "unknown"].includes(dispatchStatus)) continue;
      if (borzoAutoRefreshInFlightRef.current.has(borzoOrderId)) continue;
      if ((borzoAutoRefreshNextAtRef.current.get(borzoOrderId) ?? 0) > now) continue;

      const lastRefreshAt = Date.parse(String(dispatch.lastProviderRefreshAt ?? ""));
      if (Number.isFinite(lastRefreshAt) && now - lastRefreshAt < cooldownMs) continue;

      borzoAutoRefreshInFlightRef.current.add(borzoOrderId);
      borzoAutoRefreshNextAtRef.current.set(borzoOrderId, now + cooldownMs);
      void refreshBorzoDetails(order, { quiet: true }).finally(() => {
        borzoAutoRefreshInFlightRef.current.delete(borzoOrderId);
      });
    }
  }, [orders, refreshBorzoDetails]);

  // Payment-on-deliver dialog
  const [deliverPayOpen, setDeliverPayOpen] = useState(false);
  const [deliverPayStatus, setDeliverPayStatus] = useState<"unpaid" | "paid">("paid");
  const [deliverPayEntries, setDeliverPayEntries] = useState<{ mode: string; amount: string; reference: string }[]>([]);

  // Delivery assignment
  const [deliveryPersons, setDeliveryPersons] = useState<any[]>([]);
  const [assigningDelivery, setAssigningDelivery] = useState(false);
  const [selectedDeliveryPersonId, setSelectedDeliveryPersonId] = useState("");
  const [inlineAssigningId, setInlineAssigningId] = useState<string | null>(null);
  const [showAllPersons, setShowAllPersons] = useState(false);
  const [showPorterFallback, setShowPorterFallback] = useState(false);

  // Edit order (full edit reuses the create form via /orders/edit/:id)
  const [editingOrderId, setEditingOrderId] = useState<string>("");
  const [editingOrder, setEditingOrder] = useState<any>(null);
  const [editForm, setEditForm] = useState({ customerName: "", phone: "", address: "", deliveryArea: "", notes: "", status: "" });
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete order (soft-delete → Deleted tab)
  const [deletingOrder, setDeletingOrder] = useState<any>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Restore order (from Deleted tab)
  const [restoringOrderId, setRestoringOrderId] = useState<string | null>(null);

  // Permanent deletion is available only from the Deleted tab.
  const [permanentlyDeletingOrder, setPermanentlyDeletingOrder] = useState<any>(null);
  const [confirmingPermanentDelete, setConfirmingPermanentDelete] = useState(false);

  // Accept / Reject order
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([]);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [rejectingOrder, setRejectingOrder] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [confirmingReject, setConfirmingReject] = useState(false);

  // Accept-order sub-hub picker (shown when a pending order has no subHubId)
  const [pendingAcceptOrder, setPendingAcceptOrder] = useState<any>(null);
  const [acceptPickSubHubId, setAcceptPickSubHubId] = useState("");
  const [acceptPickSubHubs, setAcceptPickSubHubs] = useState<{ id: string; name: string }[]>([]);
  const [loadingAcceptSubHubs, setLoadingAcceptSubHubs] = useState(false);

  // Create order
  // Create-order open state is driven by URL (/orders/new)
  const [creatingSaving, setCreatingSaving] = useState(false);
  const [customerMode, setCustomerMode] = useState<"existing" | "new">("existing");
  const [allCustomers, setAllCustomers] = useState<any[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState("");
  const [pasteDetailsOpen, setPasteDetailsOpen] = useState(false);
  const [pastedOrderText, setPastedOrderText] = useState("");
  const [applyingPastedOrder, setApplyingPastedOrder] = useState(false);
  const [currentInventoryDialogOpen, setCurrentInventoryDialogOpen] = useState(false);
  const [currentInventoryMessage, setCurrentInventoryMessage] = useState("");
  const [chosenCustomer, setChosenCustomer] = useState<any>(null);
  const [newCustomer, setNewCustomer] = useState({ name: "", phone: "", email: "", dateOfBirth: "" });
  const [orderItems, setOrderItems] = useState<{ name: string; price: string; quantity: string; unit: string }[]>([]);
  const [orderDeliveryType, setOrderDeliveryType] = useState<"delivery" | "takeaway">("delivery");
  const [orderAddressMode, setOrderAddressMode] = useState<"saved" | "new">("saved");
  const [selectedAddressIdx, setSelectedAddressIdx] = useState<number | null>(null);
  const [editedSavedAddress, setEditedSavedAddress] = useState({ label: "Home", name: "", phone: "", building: "", street: "", area: "", cityArea: "", landmark: "", pincode: "", city: "", state: "", latitude: null as number | null, longitude: null as number | null });
  const [newAddress, setNewAddress] = useState({
    label: "Home", name: "", phone: "",
    building: "", street: "", area: "", cityArea: "", city: "", pincode: "",
    latitude: null as number | null, longitude: null as number | null,
  });
  const [posMapOpen, setPosMapOpen] = useState(false);
  const [posMapTarget, setPosMapTarget] = useState<"saved" | "new" | null>(null);
  const [posMapDraft, setPosMapDraft] = useState({ latitude: null as number | null, longitude: null as number | null });
  const [posMapInitial, setPosMapInitial] = useState({ latitude: null as number | null, longitude: null as number | null });
  const [posMapDraftPincode, setPosMapDraftPincode] = useState("");
  const [posMapInitialPincode, setPosMapInitialPincode] = useState("");
  const [posMapLookingUpPincode, setPosMapLookingUpPincode] = useState(false);
  const [orderNotes, setOrderNotes] = useState("");
  const [posRightTab, setPosRightTab] = useState<"cart" | "details">("cart");

  // Hub & product picker state
  const [superHubs, setSuperHubs] = useState<any[]>([]);
  const [loadingSuperHubs, setLoadingSuperHubs] = useState(false);
  const [selectedSuperHubId, setSelectedSuperHubId] = useState<string>("");
  const [subHubs, setSubHubs] = useState<any[]>([]);
  const [loadingSubHubs, setLoadingSubHubs] = useState(false);
  const [selectedSubHubId, setSelectedSubHubId] = useState<string>("");
  const [subHubCityAreas, setSubHubCityAreas] = useState<any[]>([]);
  const [subHubProducts, setSubHubProducts] = useState<any[]>([]);
  const [subHubAddOnProducts, setSubHubAddOnProducts] = useState<any[]>([]);
  const [loadingPosAddOns, setLoadingPosAddOns] = useState(false);
  const [posAddOnLoadError, setPosAddOnLoadError] = useState("");
  const [subHubCombos, setSubHubCombos] = useState<any[]>([]);
  const [batchManagerProduct, setBatchManagerProduct] = useState<{
    productId: string;
    subHubId: string;
    superHubId?: string;
    name: string;
    shortCode?: string;
    unit?: string;
    inventoryMode: "standard" | "whole_fish" | "bulk_portions";
    fishPricePerKg?: number | null;
  } | null>(null);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [productSearch, setProductSearch] = useState("");
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [pickerCategory, setPickerCategory] = useState<string | null>(null);
  const [posProductMode, setPosProductMode] = useState<"normal" | "preorder">("normal");
  const [selectedProducts, setSelectedProducts] = useState<{
    productId: string;
    name: string;
    price: number;
    unit: string;
    quantity: number;
    isCombo?: boolean;
    inventoryBatchId?: string;
    batchNumber?: string;
    fishWeightKg?: number;
    bulkWeightKg?: number;
    bulkSourceWeightKg?: number;
    bulkPricePerKg?: number;
    bulkBaseName?: string;
    bulkWeightStepGrams?: string | number;
    posWeightOverride?: boolean;
    preorderWholeFishByKg?: boolean;
    cuttingMethods?: string[];
    addOns?: Array<{
      addOnProductId?: string;
      isAddOn?: boolean;
      name: string;
      description?: string;
      price: number;
      quantity: number;
      unit?: string;
      weight?: string;
      imageUrl?: string;
    }>;
    comboIncludes?: Array<{
      productId?: string;
      label?: string;
      quantity?: number;
      cuttingMethods?: string[];
    }>;
  }[]>([]);

  // Coupons / timeslots / scheduling
  const [coupons, setCoupons] = useState<any[]>([]);
  const [loadingCoupons, setLoadingCoupons] = useState(false);
  const [appliedCouponIds, setAppliedCouponIds] = useState<string[]>([]);
  const [couponCode, setCouponCode] = useState<string>("");
  const [couponError, setCouponError] = useState<string>("");
  const [timeslots, setTimeslots] = useState<any[]>([]);
  const [loadingTimeslots, setLoadingTimeslots] = useState(false);
  const [selectedTimeslotId, setSelectedTimeslotId] = useState<string>("");
  const [orderScheduleType, setOrderScheduleType] = useState<"instant" | "slot">("instant");
  const [orderDate, setOrderDate] = useState<string>(() => isAfterFivePMIST() ? getTomorrowIST() : getTodayIST());
  const [nextDayOrder, setNextDayOrder] = useState(() => isAfterFivePMIST());
  const [nextDayAutoEnabled, setNextDayAutoEnabled] = useState(() => isAfterFivePMIST());
  const [showPreorderDatePicker, setShowPreorderDatePicker] = useState(false);
  const [isExpressOrder, setIsExpressOrder] = useState(false);

  // Delivery charge override + extra discount
  const [deliveryChargeInput, setDeliveryChargeInput] = useState<string>("");
  const [extraDiscount, setExtraDiscount] = useState<string>("");
  const [extraDiscountType, setExtraDiscountType] = useState<"percentage" | "flat">("percentage");

  // Payment
  type PaymentEntry = { mode: string; amount: string; reference: string };
  const [paymentStatus, setPaymentStatus] = useState<"unpaid" | "partial" | "paid">("unpaid");
  const [preservedFtwCompletedEditOrderId, setPreservedFtwCompletedEditOrderId] = useState("");
  const [paymentEntries, setPaymentEntries] = useState<PaymentEntry[]>([]);
  const [mainPaymentMode, setMainPaymentMode] = useState<"upi" | "cash">("cash");
  const [useWallet, setUseWallet] = useState(false);
  // Takeaway orders default to "paid at pickup" — this flag lets the cashier mark
  // a takeaway order as unpaid when the customer didn't pay at the counter.
  const [takeawayUnpaid, setTakeawayUnpaid] = useState(false);
  // Tracks the walletUsed from the order being edited so the wallet UI remains
  // visible even though the customer's balance was already deducted when the
  // original order was placed.
  const [editingOrderWalletUsed, setEditingOrderWalletUsed] = useState(0);
  // The customer ID of the order being edited — wallet credit is only added
  // back when the chosen customer still matches the original order's customer.
  const [editingOrderCustomerId, setEditingOrderCustomerId] = useState("");
  // When populating from an existing order, skip the payment-recompute effect once
  // so the saved payment entries aren't overwritten by the derived logic.
  const skipPaymentRecomputeRef = useRef(false);
  const [savingAddress, setSavingAddress] = useState(false);
  const [savingTakeawayCustomer, setSavingTakeawayCustomer] = useState(false);
  // Track whether the new address form has been saved so the Save button hides
  // until the user makes a new change.
  const [newAddressSaved, setNewAddressSaved] = useState(false);
  // Stores the last-committed version of the saved address. Save/Cancel only
  // appear when editedSavedAddress differs from this baseline (i.e. user has
  // made a change). After saving, the baseline is updated so buttons hide.
  const emptyAddr = { label: "Home", name: "", phone: "", building: "", street: "", area: "", cityArea: "", landmark: "", pincode: "", city: "", state: "", latitude: null as number | null, longitude: null as number | null };
  const [originalSavedAddress, setOriginalSavedAddress] = useState(emptyAddr);

  const openPosMap = (target: "saved" | "new") => {
    const address = target === "saved" ? editedSavedAddress : newAddress;
    const coords = validAddressCoordinates(address);
    setPosMapTarget(target);
    setPosMapDraft(coords);
    setPosMapInitial(coords);
    setPosMapDraftPincode(address.pincode || "");
    setPosMapInitialPincode(address.pincode || "");
    setPosMapLookingUpPincode(false);
    setPosMapOpen(true);
  };

  const applyPosMapPin = () => {
    const addressUpdates = { ...posMapDraft, pincode: posMapDraftPincode };
    if (posMapTarget === "saved") {
      setEditedSavedAddress((address) => ({ ...address, ...addressUpdates }));
    } else if (posMapTarget === "new") {
      setNewAddress((address) => ({ ...address, ...addressUpdates }));
    }
    setPosMapOpen(false);
    setPosMapTarget(null);
  };

  const resetCreateForm = useCallback(() => {
    setCustomerMode("existing");
    setCustomerSearch(""); setChosenCustomer(null); setCustomerDropdownOpen(false);
    setNewCustomer({ name: "", phone: "", email: "", dateOfBirth: "" });
    setSavingTakeawayCustomer(false);
    setOrderItems([]);
    setOrderDeliveryType("delivery");
    setOrderAddressMode("saved"); setSelectedAddressIdx(null);
    setNewAddress({
      label: "Home", name: "", phone: "",
      building: "", street: "", area: "", cityArea: "", city: "", pincode: "",
      latitude: null, longitude: null,
    });
    setPosMapOpen(false);
    setPosMapTarget(null);
    setPosMapDraft({ latitude: null, longitude: null });
    setPosMapInitial({ latitude: null, longitude: null });
    setPosMapDraftPincode("");
    setPosMapInitialPincode("");
    setPosMapLookingUpPincode(false);
    setOrderNotes("");
    // Keep hub selection (super + sub) so the user doesn't have to re-pick every time.
    // Clear only the cart and per-order state.
    setSelectedProducts([]);
    setProductSearch(""); setProductPickerOpen(false);
    setPosProductMode("normal");
    setAppliedCouponIds([]); setCouponCode(""); setCouponError("");
    setSelectedTimeslotId("");
    setOrderScheduleType("instant");
    const autoNextDay = isAfterFivePMIST();
    setNextDayOrder(autoNextDay);
    setNextDayAutoEnabled(autoNextDay);
    setOrderDate(autoNextDay ? getTomorrowIST() : getTodayIST());
    setIsExpressOrder(false);
    setDeliveryChargeInput("");
    setExtraDiscount("");
    setExtraDiscountType("percentage");
    setPaymentStatus("unpaid");
    setPreservedFtwCompletedEditOrderId("");
    setPaymentEntries([]);
    setMainPaymentMode("cash");
    setUseWallet(false);
    setTakeawayUnpaid(false);
    setEditingOrderWalletUsed(0);
    setEditingOrderCustomerId("");
    setEditingOrderId("");
  }, []);

  // POS next-day mode turns on at 5 PM IST and resets at midnight. Date-based
  // Orders filters then move those orders into Current Orders automatically.
  useEffect(() => {
    if (!isCreatePage || editingOrderId) return;
    let lastIstDate = getTodayIST();
    const syncNextDayWindow = () => {
      const today = getTodayIST();
      const autoEnabled = isAfterFivePMIST() &&
        orderDeliveryType === "delivery" &&
        posProductMode === "normal";
      setNextDayAutoEnabled(autoEnabled);
      if (today !== lastIstDate) {
        lastIstDate = today;
        setNextDayOrder(autoEnabled);
        setOrderDate(autoEnabled ? getTomorrowIST() : today);
        setSelectedTimeslotId("");
      } else if (autoEnabled) {
        setNextDayOrder(true);
        setOrderDate(getTomorrowIST());
        setSelectedTimeslotId("");
      } else if (orderDeliveryType === "takeaway") {
        setNextDayOrder(false);
        setOrderDate(today);
      }
    };
    syncNextDayWindow();
    const intervalId = setInterval(syncNextDayWindow, 30_000);
    return () => clearInterval(intervalId);
  }, [isCreatePage, editingOrderId, orderDeliveryType, posProductMode]);

  useEffect(() => {
    if (!isCreatePage) return;
    if (DIRECT_ORDER_ONLY) {
      setOrderScheduleType("instant");
      setSelectedTimeslotId("");
      setIsExpressOrder(false);
      if (posProductMode === "preorder") {
        setOrderDeliveryType("delivery");
        setNextDayOrder(false);
        if (orderDate <= getTodayIST()) setOrderDate(getTomorrowIST());
      }
      return;
    }
    if (posProductMode === "preorder") {
      setOrderDeliveryType("delivery");
      setIsExpressOrder(false);
      setOrderScheduleType("slot");
      // Keep the saved slot when an existing preorder is being edited. New
      // preorder orders should start without a slot selected.
      if (!editingOrderId) setSelectedTimeslotId("");
      if (orderDate <= getTodayIST()) setOrderDate(getTomorrowIST());
    } else if (!editingOrderId) {
      setOrderScheduleType("slot");
      if (orderDate > getTomorrowIST()) setOrderDate(getTodayIST());
    }
  }, [posProductMode, isCreatePage, editingOrderId]);

  // When a customer is picked from the dropdown, immediately show them for
  // responsive UX, then re-fetch their document so activeCoupons / usedCoupons
  // are always up-to-date. This prevents exhausted coupons from showing.
  const handleSelectCustomer = useCallback((c: any) => {
    setChosenCustomer(c);
    setAppliedCouponIds([]); setCouponCode(""); setCouponError("");
    const addrs = Array.isArray(c.addresses) ? c.addresses : [];
    // When customer has multiple addresses, require explicit selection (null = unselected)
    // When only one address, auto-select it
    const defaultIdx = addrs.findIndex((a: any) => getAddressFields(a)?.isDefault);
    const initIdx = addrs.length === 0 ? null : addrs.length === 1 ? 0 : (defaultIdx >= 0 ? defaultIdx : null);
    setSelectedAddressIdx(initIdx);
    setOrderAddressMode(addrs.length ? "saved" : "new");
    if (initIdx !== null && addrs[initIdx]) {
      const f = getAddressFields(addrs[initIdx]);
      if (f) setEditedSavedAddress({
        label: f.label || "Home",
        name: f.contactName || "",
        phone: f.phone || "",
        building: [f.houseNo, f.building].filter(Boolean).join(", ") || "",
        street: f.street || "",
        area: f.area || "",
        cityArea: f.cityArea || f.city || f.area || "",
        landmark: f.landmark || "",
        pincode: f.pincode || "",
        city: f.city || "",
        state: f.state || "",
        ...validAddressCoordinates(addrs[initIdx]),
      });
    }
    setCustomerSearch("");
    setNewAddress((a: any) => ({ ...a, name: c.name || "", phone: c.phone || "", latitude: null, longitude: null }));
    // Fetch fresh customer data in the background to get current coupon usage
    if (c.id) {
      apiFetch(`/api/customers/${c.id}`)
        .then((d) => { if (d?.customer) setChosenCustomer(d.customer); })
        .catch(() => {}); // silently ignore; stale data is fine as fallback
    }
  }, []);

  // Debounced server-side customer search — fires when the POS search box changes.
  // Replaces the old bulk 100-customer local load; now searches all 2700+ customers instantly.
  const customerSearchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!isCreatePage) return;
    const q = customerSearch.trim();
    if (customerSearchDebounceRef.current) clearTimeout(customerSearchDebounceRef.current);
    if (!q) {
      setAllCustomers([]);
      return;
    }
    customerSearchDebounceRef.current = setTimeout(() => {
      setLoadingCustomers(true);
      apiFetch(`/api/customers/pos-search?q=${encodeURIComponent(q)}`)
        .then((d) => setAllCustomers(d.customers ?? []))
        .catch(() => setAllCustomers([]))
        .finally(() => setLoadingCustomers(false));
    }, 300);
    return () => { if (customerSearchDebounceRef.current) clearTimeout(customerSearchDebounceRef.current); };
  }, [isCreatePage, customerSearch]);

  // Load super-hubs when create-order modal opens
  useEffect(() => {
    if (!isCreatePage) return;
    if (superHubs.length === 0) {
      setLoadingSuperHubs(true);
      apiFetch(`/api/super-hubs`)
        .then((d) => setSuperHubs(d.superHubs ?? []))
        .catch(() => setSuperHubs([]))
        .finally(() => setLoadingSuperHubs(false));
    }
  }, [isCreatePage, superHubs.length]);

  // Refs to avoid wiping pre-populated edit-form values when super/sub-hub effects fire.
  const skipSubHubResetRef = useRef(false);
  const skipMenuResetRef = useRef(false);

  // Load sub-hubs when super-hub changes
  // Auto-select hub for super_hub users when only one option is available.
  const adminScope = useMemo(() => getCurrentAdminScope(), []);
  const refreshPorterQueueStatus = useCallback(async () => {
    if (adminScope.role !== "master_admin" || deliveryProvider !== "porter") {
      setPorterQueueStatus(null);
      return null;
    }
    try {
      const status = await apiFetch("/api/porter-jobs/setup") as PorterQueueControlStatus;
      setPorterQueueStatus(status);
      return status;
    } catch {
      return null;
    }
  }, [adminScope.role, deliveryProvider]);
  useEffect(() => {
    if (adminScope.role !== "master_admin" || deliveryProvider !== "porter") {
      setPorterQueueStatus(null);
      return;
    }
    void refreshPorterQueueStatus();
    const interval = window.setInterval(() => void refreshPorterQueueStatus(), 2_000);
    return () => window.clearInterval(interval);
  }, [adminScope.role, deliveryProvider, refreshPorterQueueStatus]);

  // Build a per-day sequential order number map from loaded orders
  const dailySeqMap = useMemo(() => {
    const map = new Map<string, number>();
    const sorted = [...orders].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const dayCounters = new Map<string, number>();
    for (const o of sorted) {
      const d = new Date(o.createdAt);
      const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
      const seq = (dayCounters.get(day) ?? 0) + 1;
      dayCounters.set(day, seq);
      map.set(String(o._id), seq);
    }
    return map;
  }, [orders]);

  useEffect(() => {
    if (selectedSuperHubId) return;
    if (superHubs.length === 0) return;
    setSelectedSuperHubId(superHubs[0].id);
  }, [superHubs, selectedSuperHubId]);
  useEffect(() => {
    if (selectedSubHubId) return;
    if (subHubs.length === 0) return;
    setSelectedSubHubId(subHubs[0].id);
  }, [subHubs, selectedSubHubId]);

  useEffect(() => {
    if (!selectedSuperHubId) { setSubHubs([]); setSelectedSubHubId(""); return; }
    setLoadingSubHubs(true);
    apiFetch(`/api/super-hubs/${selectedSuperHubId}/sub-hubs`)
      .then((d) => setSubHubs(d.subHubs ?? []))
      .catch(() => setSubHubs([]))
      .finally(() => setLoadingSubHubs(false));
    if (skipSubHubResetRef.current) {
      skipSubHubResetRef.current = false;
      return;
    }
    setSelectedSubHubId("");
    setSubHubProducts([]);
    setSubHubCombos([]);
    setSelectedProducts([]);
  }, [selectedSuperHubId]);

  // Load products and coupons when the selected sub-hub changes.
  useEffect(() => {
    if (!selectedSubHubId) {
      setSubHubProducts([]); setSubHubCombos([]); setCoupons([]); setTimeslots([]);
      setSubHubAddOnProducts([]);
      setSubHubCityAreas([]);
      setAppliedCouponIds([]); setSelectedTimeslotId("");
      return;
    }
    setLoadingProducts(true);
    apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/products`)
      .then((d) => setSubHubProducts(d.products ?? []))
      .catch(() => setSubHubProducts([]))
      .finally(() => setLoadingProducts(false));
    apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/combos`)
      .then((d) => setSubHubCombos(d.combos ?? []))
      .catch(() => setSubHubCombos([]));

    setLoadingCoupons(true);
    apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/coupons`)
      .then((d) => setCoupons(d.coupons ?? []))
      .catch(() => setCoupons([]))
      .finally(() => setLoadingCoupons(false));

    if (skipMenuResetRef.current) {
      skipMenuResetRef.current = false;
      return;
    }
    setSelectedProducts([]);
    setAppliedCouponIds([]); setCouponCode(""); setCouponError("");
    setSelectedTimeslotId("");
  }, [selectedSubHubId]);

  useEffect(() => {
    if (!selectedSubHubId) {
      setSubHubAddOnProducts([]);
      setPosAddOnLoadError("");
      setLoadingPosAddOns(false);
      return;
    }
    let active = true;
    setLoadingPosAddOns(true);
    setPosAddOnLoadError("");
    setSubHubAddOnProducts([]);
    apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/add-on-products`)
      .then((d) => {
        if (active) setSubHubAddOnProducts(Array.isArray(d.addOnProducts) ? d.addOnProducts : []);
      })
      .catch((error: any) => {
        if (!active) return;
        setSubHubAddOnProducts([]);
        setPosAddOnLoadError(error?.message || "Could not load add-on products.");
      })
      .finally(() => {
        if (active) setLoadingPosAddOns(false);
      });
    return () => { active = false; };
  }, [selectedSubHubId]);

  // Area/city charges are managed per sub-hub in MongoDB.
  useEffect(() => {
    if (!selectedSubHubId) {
      setSubHubCityAreas([]);
      return;
    }
    apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/city-areas`)
      .then((d) => setSubHubCityAreas(Array.isArray(d.cityAreas) ? d.cityAreas : []))
      .catch(() => setSubHubCityAreas([]));
  }, [selectedSubHubId]);

  // Reload slot availability whenever the delivery date changes. The API
  // returns capacity for this exact date, while activeDays is also evaluated
  // locally so future preorder dates behave like normal delivery dates.
  useEffect(() => {
    if (!TIMESLOT_FEATURE_ENABLED) {
      setTimeslots([]);
      setLoadingTimeslots(false);
      return;
    }
    if (!selectedSubHubId) {
      setTimeslots([]);
      return;
    }
    setLoadingTimeslots(true);
    const dateParam = orderDate ? `?deliveryDate=${encodeURIComponent(orderDate)}` : "";
    apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/timeslots${dateParam}`)
      .then((d) => setTimeslots(d.timeslots ?? []))
      .catch(() => setTimeslots([]))
      .finally(() => setLoadingTimeslots(false));
  }, [selectedSubHubId, orderDate]);

  // Sync editedSavedAddress (and the baseline) whenever the selected saved address changes.
  // Both are set together so Save/Cancel don't appear until the user edits something.
  useEffect(() => {
    if (selectedAddressIdx === null || !chosenCustomer) return;
    const a = (chosenCustomer.addresses ?? [])[selectedAddressIdx];
    const f = getAddressFields(a);
    if (!f) return;
    const fresh = {
      label: f.label || "Home",
      name: f.contactName || "",
      phone: f.phone || "",
      building: [f.houseNo, f.building].filter(Boolean).join(", ") || "",
      street: f.street || "",
      area: f.area || "",
      cityArea: f.cityArea || f.city || f.area || "",
      landmark: f.landmark || "",
      pincode: f.pincode || "",
      city: f.city || "",
      state: f.state || "",
      ...validAddressCoordinates(a),
    };
    setEditedSavedAddress(fresh);
    setOriginalSavedAddress(fresh);
  }, [selectedAddressIdx, chosenCustomer]);

  // Poll timeslot counts every 1 s while the create-order panel is open so
  // changes in the DB appear without a page refresh.
  useEffect(() => {
    if (!TIMESLOT_FEATURE_ENABLED || !isCreatePage || !selectedSubHubId) return;
    const id = setInterval(() => {
      const dateParam = orderDate ? `?deliveryDate=${encodeURIComponent(orderDate)}` : "";
      apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/timeslots${dateParam}`)
        .then((d) => setTimeslots(d.timeslots ?? []))
        .catch(() => {/* silent – keep existing list */});
    }, 1000);
    return () => clearInterval(id);
  }, [isCreatePage, selectedSubHubId, orderDate]);

  // Poll products every 1 s so stock/price changes in the DB appear without a page refresh.
  useEffect(() => {
    if (!isCreatePage || !selectedSubHubId) return;
    const id = setInterval(() => {
      apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/products`)
        .then((d) => setSubHubProducts(d.products ?? []))
        .catch(() => {/* silent – keep existing list */});
      apiFetch(`/api/sub-hubs/${selectedSubHubId}/menu/combos`)
        .then((d) => setSubHubCombos(d.combos ?? []))
        .catch(() => {/* silent – keep existing combos */});
    }, 1000);
    return () => clearInterval(id);
  }, [isCreatePage, selectedSubHubId]);

  const activeCoupons = useMemo(() => {
    const now = Date.now();
    const customerActiveCoupons: any[] = chosenCustomer?.activeCoupons ?? [];
    const customerUsedCoupons: any[] = chosenCustomer?.usedCoupons ?? [];
    return coupons.filter((c) => {
      if (c.isActive === false) return false;
      if (c.expiresAt && new Date(c.expiresAt).getTime() < now) return false;
      // If the coupon is restricted to specific customers, only show it for those customers
      const restrictedCustomers: string[] = Array.isArray(c.applicableCustomers)
        ? c.applicableCustomers.map((x: any) => String(x))
        : [];
      if (restrictedCustomers.length > 0) {
        // If no customer is selected yet, hide restricted coupons
        if (!chosenCustomer) return false;
        if (!restrictedCustomers.includes(String(chosenCustomer.id))) return false;
      }
      // Hide coupons the customer has already exhausted their usage limit for
      if (c.maxUsage != null && Number(c.maxUsage) > 0 && chosenCustomer) {
        const couponId = String(c._id);
        const activeEntry = customerActiveCoupons.find((ac: any) => String(ac.couponId) === couponId);
        const activeCount = activeEntry
          ? (activeEntry.usedCount != null ? Number(activeEntry.usedCount) : 1)
          : 0;
        const historicalCount = customerUsedCoupons.filter((uc: any) => String(uc.couponId) === couponId).length;
        if (activeCount + historicalCount >= Number(c.maxUsage)) return false;
      }
      return true;
    });
  }, [coupons, chosenCustomer]);

  const stockOf = useCallback((productId: string, inventoryBatchId?: string, bulkWeightKg?: number): number => {
    const p = subHubProducts.find((x) => String(x._id) === productId);
    if (p) {
      if (inventoryBatchId) {
        const batch = (Array.isArray(p.fishBatches) ? p.fishBatches : [])
          .find((item: any) => String(item.batchId) === String(inventoryBatchId));
        return Math.max(0, Number(batch?.quantity) || 0);
      }
      if (bulkWeightKg) {
        const option = (Array.isArray(p.bulkSaleOptions) ? p.bulkSaleOptions : [])
          .find((item: any) => Math.abs(Number(item.weightKg) - Number(bulkWeightKg)) < 0.0005);
        return Math.max(0, Number(option?.availableQuantity) || 0);
      }
      const q = Number(p.quantity);
      return Number.isFinite(q) ? q : Infinity;
    }
    const combo = subHubCombos.find((x) => String(x._id) === productId);
    if (combo) return comboAvailableQuantity(combo, subHubProducts);
    return Infinity;
  }, [subHubProducts, subHubCombos]);

  const adjustBulkWeight = (cartIndex: number, direction: -1 | 1) => {
    const line = selectedProducts[cartIndex];
    const currentWeightKg = Number(line?.bulkWeightKg);
    if (!line || !Number.isFinite(currentWeightKg) || currentWeightKg <= 0) return;

    const stepGrams = Math.floor(Number(line.bulkWeightStepGrams));
    if (!Number.isFinite(stepGrams) || stepGrams <= 0) {
      toast({ title: "Enter grams to adjust", variant: "destructive" });
      return;
    }
    const nextWeightKg = Math.round((currentWeightKg + direction * stepGrams / 1000) * 1000) / 1000;
    if (nextWeightKg <= 0) {
      toast({ title: "Weight must be at least 1 gram", variant: "destructive" });
      return;
    }

    const product = subHubProducts.find((item) => String(item._id) === line.productId);
    const otherSelectedKg = selectedProducts.reduce((total, item, index) => {
      if (index === cartIndex || item.productId !== line.productId || !Number(item.bulkWeightKg)) return total;
      return total + item.quantity * Number(item.bulkWeightKg);
    }, 0);
    const availableKg = Math.max(0, Number(product?.quantity) || 0);
    const requestedKg = otherSelectedKg + line.quantity * nextWeightKg;
    if (posProductMode !== "preorder" && !editingOrderId && requestedKg > availableKg + 1e-9) {
      toast({
        title: "Not enough stock",
        description: `This adjustment needs ${requestedKg.toFixed(3)} kg; only ${availableKg.toFixed(3)} kg is available.`,
        variant: "destructive",
      });
      return;
    }

    const pricePerKg = Number(line.bulkPricePerKg) > 0
      ? Number(line.bulkPricePerKg)
      : Number(line.price) / currentWeightKg;
    const nextName = `${line.bulkBaseName || line.name.replace(/\s+\([^)]*\)\s*$/, "")} (${formatCartBulkWeight(nextWeightKg)})`;
    setSelectedProducts((current) => current.map((item, index) => index === cartIndex
      ? {
          ...item,
          name: nextName,
          price: Math.round(nextWeightKg * pricePerKg),
          bulkWeightKg: nextWeightKg,
          posWeightOverride: true,
        }
      : item));
  };

  const setBulkWeightStep = (cartIndex: number, rawValue: string) => {
    setSelectedProducts((current) => current.map((item, index) => index === cartIndex
      ? { ...item, bulkWeightStepGrams: rawValue }
      : item));
  };

  const addPosAddOn = (cartIndex: number, addOn: any) => {
    const addOnProductId = String(addOn?._id ?? "");
    if (!addOnProductId) return;
    setSelectedProducts((current) => current.map((item, index) => {
      if (index !== cartIndex) return item;
      const addOns = Array.isArray(item.addOns) ? item.addOns : [];
      const existing = addOns.find((entry) => String(entry.addOnProductId ?? "") === addOnProductId);
      if (existing) {
        return {
          ...item,
          addOns: addOns.map((entry) => entry === existing
            ? { ...entry, quantity: Math.min(99, (Number(entry.quantity) || 1) + 1) }
            : entry),
        };
      }
      return {
        ...item,
        addOns: [...addOns, {
          addOnProductId,
          isAddOn: true,
          name: String(addOn.name ?? ""),
          description: String(addOn.description ?? ""),
          price: Number(addOn.price) || 0,
          quantity: 1,
          unit: String(addOn.weight ?? ""),
          weight: String(addOn.weight ?? ""),
          imageUrl: String(addOn.imageUrl ?? ""),
        }],
      };
    }));
  };

  const adjustPosAddOnQuantity = (cartIndex: number, addOnProductId: string, delta: number) => {
    setSelectedProducts((current) => current.map((item, index) => {
      if (index !== cartIndex) return item;
      const addOns = Array.isArray(item.addOns) ? item.addOns : [];
      const updatedAddOns = addOns
        .map((entry) => String(entry.addOnProductId ?? "") === addOnProductId
          ? { ...entry, quantity: (Number(entry.quantity) || 1) + delta }
          : entry)
        .filter((entry) => Number(entry.quantity) > 0);
      return { ...item, addOns: updatedAddOns };
    }));
  };

  const isCouponApplicable = useCallback((c: any): boolean => {
    const apProds = (Array.isArray(c.applicableProducts) ? c.applicableProducts : []).map((x: any) => String(x));
    const apCats = (Array.isArray(c.applicableCategories) ? c.applicableCategories : []).map((x: any) => String(x).toLowerCase());
    if (apProds.length === 0 && apCats.length === 0) return true;
    if (selectedProducts.length === 0) return false;
    for (const sp of selectedProducts) {
      if (apProds.includes(String(sp.productId))) return true;
      const prod = subHubProducts.find((x) => String(x._id) === sp.productId)
        ?? subHubCombos.find((x) => String(x._id) === sp.productId);
      const cat = String(prod?.category ?? "").toLowerCase();
      if ((cat && apCats.includes(cat)) || (sp.isCombo && apCats.includes("combos"))) return true;
    }
    return false;
  }, [selectedProducts, subHubProducts, subHubCombos]);

  const activeTimeslots = useMemo(() => {
    const todayISO = getTodayIST();
    const isToday = orderDate === todayISO;

    // Compute the actual weekday for the selected delivery date. This matters
    // for preorders because their date can be any future day, not just tomorrow.
    const now = new Date();
    const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
    const targetDow = /^\d{4}-\d{2}-\d{2}$/.test(orderDate)
      ? new Date(`${orderDate}T00:00:00Z`).getUTCDay()
      : istNow.getUTCDay();

    return timeslots.filter((t) => {
      if (t.isActive === false) return false;

      // Hide slots whose activeDays marks the target day as "off".
      if (!isDayActive(t.activeDays, targetDow)) return false;

      if (posProductMode === "preorder" && selectedProducts.length > 0) {
        const selectedProductIds = new Set(selectedProducts.map((item) => String(item.productId)));
        const preorderProducts = subHubProducts.filter((product) =>
          selectedProductIds.has(String(product._id)),
        );
        if (preorderProducts.length > 0 && !preorderProducts.every((product) =>
          isProductTimeslotAllowedForPreorder(product, orderDate, String(t._id)),
        )) return false;
      }

       // Hide slots that have hit their order limit for the selected date.
       // Future preorder dates use the exact-date count returned by the API.
      const limit = Number(t.orderLimit) || 0;
      if (limit > 0) {
         const booked = isToday
           ? Number(t.todaysOrderCount) || 0
           : orderDate === getTomorrowIST()
             ? Number(t.nextDayOrderCount) || 0
             : Number(t.orderCountForDate) || 0;
         if (booked >= limit) return false;
      }
      if (!isToday) return true;
      const match = (t.startTime ?? "").match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
      if (!match) return true;
      let h = parseInt(match[1], 10);
      const m = parseInt(match[2], 10);
      if (match[3].toUpperCase() === "PM" && h !== 12) h += 12;
      if (match[3].toUpperCase() === "AM" && h === 12) h = 0;
      const slotStartMins = h * 60 + m;
      const currentMins = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
      return slotStartMins > currentMins + 30;
    });
  }, [timeslots, orderDate, posProductMode, selectedProducts, subHubProducts]);

  // A slot selected for one date must never carry over to another date if
  // that slot is disabled, inactive, or full on the newly selected date.
  useEffect(() => {
    // Do not clear the saved slot while the date-specific slot request is
    // still in flight during edit-form initialization.
    if (
      selectedTimeslotId &&
      !loadingTimeslots &&
      timeslots.length > 0 &&
      !activeTimeslots.some((t) => String(t._id) === selectedTimeslotId)
    ) {
      setSelectedTimeslotId("");
    }
  }, [activeTimeslots, loadingTimeslots, selectedTimeslotId, timeslots.length]);

  const productsForMode = useMemo(() => {
    const products = subHubProducts.filter((p) =>
      p.isArchived !== true &&
      (posProductMode === "preorder"
        ? p.preorderOrderable !== false && isProductAvailableForPreorder(p, orderDate)
        : (typeof p.isAvailable === "boolean"
            ? p.isAvailable
            : !["unavailable", "out_of_stock"].includes(String(p.status ?? "available").toLowerCase())) &&
          !isPreorderOnlyProduct(p))
    );
    const combos = subHubCombos
      .filter((combo) => posProductMode === "preorder"
        ? combo.isArchived !== true && combo.preorderOrderable === true
        : combo.isActive !== false)
      .map((combo) => ({
        ...combo,
        category: "Combos",
        subCategory: "",
        shortCode: "",
        price: Number(combo.discountedPrice ?? combo.price) || 0,
        unit: combo.weight ?? "",
        quantity: comboAvailableQuantity(combo, subHubProducts),
        isCombo: true,
      }));
    return [...products, ...combos];
  }, [subHubProducts, subHubCombos, posProductMode, orderDate]);

  const currentInventoryRows = useMemo(() => {
    const rows: Array<{
      category: string;
      name: string;
      price: number;
      priceUnit: string;
      quantity: number;
      quantityUnit: string;
    }> = [];

    const normalSellableProducts = subHubProducts.filter((product) =>
      product.isArchived !== true &&
      (typeof product.isAvailable === "boolean"
        ? product.isAvailable
        : !["unavailable", "out_of_stock"].includes(String(product.status ?? "available").toLowerCase())) &&
      !isPreorderOnlyProduct(product),
    );

    for (const product of normalSellableProducts) {
      const category = String(product.category || "").trim() || "Other";
      const productName = String(product.name || "Product").trim();

      if (product.fishInventoryMode === "bulk_portions") {
        const options = Array.isArray(product.bulkSaleOptions) ? product.bulkSaleOptions : [];
        for (const option of options) {
          const quantity = Math.max(0, Number(option.availableQuantity) || 0);
          const weightKg = Number(option.weightKg);
          const price = Number(option.price) || 0;
          if (quantity <= 0 || !Number.isFinite(weightKg) || weightKg <= 0) continue;
          const weightLabel = String(option.weightLabel || `${weightKg} kg`);
          rows.push({
            category,
            name: `${productName} (${weightLabel} portion)`,
            price,
            priceUnit: "portion",
            quantity,
            quantityUnit: `${weightLabel} portions`,
          });
        }
        continue;
      }

      if (product.wholeFishInventory === true) {
        const batches = Array.isArray(product.fishBatches) ? product.fishBatches : [];
        for (const batch of batches) {
          const quantity = Math.max(0, Number(batch.quantity) || 0);
          const weightKg = Number(batch.weightKg);
          if (quantity <= 0 || !Number.isFinite(weightKg) || weightKg <= 0) continue;
          rows.push({
            category,
            name: `${productName} (${weightKg.toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg each)`,
            price: Number(batch.price) || 0,
            priceUnit: "fish",
            quantity,
            quantityUnit: quantity === 1 ? "fish" : "fish",
          });
        }
        continue;
      }

      const quantity = Math.max(0, Number(product.quantity) || 0);
      if (quantity <= 0) continue;
      const weight = String(product.variantLabel ?? product.netWeight ?? "").trim();
      const displayName = weight ? `${productName} (${weight})` : productName;
      const unit = String(product.unit || "unit").trim();
      rows.push({
        category,
        name: displayName,
        price: Number(product.price) || 0,
        priceUnit: unit,
        quantity,
        quantityUnit: unit,
      });
    }

    for (const combo of subHubCombos.filter((item) => item.isArchived !== true && item.isActive !== false)) {
      const quantity = comboAvailableQuantity(combo, subHubProducts);
      if (quantity <= 0) continue;
      rows.push({
        category: "Combos",
        name: String(combo.name || "Combo"),
        price: Number(combo.discountedPrice ?? combo.price) || 0,
        priceUnit: "combo",
        quantity,
        quantityUnit: quantity === 1 ? "combo" : "combos",
      });
    }

    return rows.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  }, [subHubProducts, subHubCombos]);

  const createCurrentInventoryMessage = useCallback(() => {
    const selectedHub = subHubs.find((hub) => String(hub.id) === selectedSubHubId);
    const lines = [
      "*Fresh Stock Xchange — Available Inventory*",
      ...(selectedHub?.name ? [`${selectedHub.name} · ${format(new Date(), "dd MMM yyyy, h:mm a")}`] : [format(new Date(), "dd MMM yyyy, h:mm a")]),
      "",
    ];
    if (currentInventoryRows.length === 0) {
      lines.push("No products are currently in stock.");
    } else {
      const grouped = new Map<string, typeof currentInventoryRows>();
      for (const row of currentInventoryRows) {
        const group = grouped.get(row.category) ?? [];
        group.push(row);
        grouped.set(row.category, group);
      }
      for (const [category, rows] of grouped) {
        lines.push(`*${category}*`);
        for (const row of rows) {
          const quantity = Number(row.quantity.toFixed(3)).toLocaleString("en-IN");
          lines.push(`• ${row.name} — ₹${row.price.toLocaleString("en-IN")} / ${row.priceUnit} — ${quantity} ${row.quantityUnit} available`);
        }
        lines.push("");
      }
    }
    lines.push("Order online: https://freshstockxchange.com/");
    setCurrentInventoryMessage(lines.join("\n"));
    setCurrentInventoryDialogOpen(true);
  }, [currentInventoryRows, selectedSubHubId, subHubs]);

  const copyCurrentInventoryMessage = useCallback(async () => {
    try {
      await copyTextToClipboard(currentInventoryMessage);
      toast({ title: "Inventory message copied", description: "Paste it into your WhatsApp group." });
    } catch (error: any) {
      toast({
        title: "Could not copy the inventory message",
        description: error?.message || "Select and copy the message text manually.",
        variant: "destructive",
      });
    }
  }, [currentInventoryMessage, toast]);

  const pastedOrder = useMemo(
    () => parseWhatsAppOrder(pastedOrderText, productsForMode, subHubCityAreas),
    [pastedOrderText, productsForMode, subHubCityAreas],
  );

  const applyPastedOrder = async () => {
    if (!pastedOrderText.trim()) return;
    if (!selectedSubHubId || loadingProducts) {
      toast({ title: "Select a sub-hub and wait for its products to load", variant: "destructive" });
      return;
    }
    setApplyingPastedOrder(true);
    try {
      const skipped: string[] = [];
      const mapLinks = [...new Set((pastedOrderText.match(/https?:\/\/[^\s<>"']+/gi) ?? [])
        .map((url) => url.replace(/[),.;]+$/, ""))
        .filter((url) => {
          try {
            const parsed = new URL(url);
            return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port &&
              ["maps.app.goo.gl", "goo.gl", "www.google.com", "maps.google.com", "www.google.co.in", "maps.google.co.in"].includes(parsed.hostname);
          } catch { return false; }
        }))];
      let mapCoordinates: { latitude: number; longitude: number } | null = null;
      let unresolvedMapLink = "";
      if (mapLinks.length === 1) {
        const mapLink = mapLinks[0];
        mapCoordinates = parseMapLinkCoordinates(mapLink);
        if (!mapCoordinates && ["maps.app.goo.gl", "goo.gl"].includes(new URL(mapLink).hostname)) {
          try {
            const result = await apiFetch("/api/location-search/expand-maps-link", { method: "POST", body: JSON.stringify({ url: mapLink }) });
            mapCoordinates = parseMapLinkCoordinates(result.url);
          } catch {
            // Preserve the link below so staff can place the pin manually.
          }
        }
        if (!mapCoordinates) {
          unresolvedMapLink = mapLink;
          skipped.push("Could not resolve the map link; it was saved in order notes so you can set the pin manually.");
        }
      } else if (mapLinks.length > 1) {
        unresolvedMapLink = mapLinks.join("\n");
        skipped.push("Multiple map links found; they were saved in order notes for manual pin selection.");
      }
      const phone = pastedOrder.phones.length === 1 ? pastedOrder.phones[0] : "";
      let customer: any = null;
      if (phone && !chosenCustomer && !customerSearch.trim() && !newCustomer.phone.trim()) {
        const result = await apiFetch(`/api/customers/pos-search?q=${encodeURIComponent(phone)}`);
        const matches = (result.customers ?? []).filter((entry: any) => String(entry.phone ?? "").replace(/\D/g, "").slice(-10) === phone);
        if (matches.length === 1) {
          customer = matches[0];
          handleSelectCustomer(customer);
        } else if (matches.length === 0) {
          setCustomerMode("existing");
          setCustomerSearch(phone);
          setNewCustomer((current) => ({ ...current, phone, name: current.name || pastedOrder.name, email: current.email || pastedOrder.email }));
        } else {
          skipped.push("Multiple customer records match the phone; select the correct customer manually.");
        }
      } else if (phone) {
        skipped.push("The existing customer selection was left unchanged.");
      }

      if (!chosenCustomer && !customer && !newCustomer.name.trim()) {
        setNewCustomer((current) => ({ ...current, name: current.name || pastedOrder.name, email: current.email || pastedOrder.email }));
      }
      if (pastedOrder.address && !newAddress.building.trim() && !newAddress.street.trim()) {
        setOrderAddressMode("new");
        setNewAddress((current) => ({
          ...current,
          name: current.name || customer?.name || pastedOrder.name,
          phone: current.phone || customer?.phone || phone,
          building: pastedOrder.address,
          pincode: current.pincode || pastedOrder.pincode,
          ...(pastedOrder.area ? { area: pastedOrder.area, cityArea: pastedOrder.area, city: pastedOrder.area } : {}),
        }));
      } else if (pastedOrder.address) {
        skipped.push("The existing address was left unchanged.");
      }
      if (mapCoordinates) {
        if ((orderAddressMode === "new" || Boolean(pastedOrder.address && !newAddress.building.trim() && !newAddress.street.trim())) &&
            newAddress.latitude === null && newAddress.longitude === null) {
          setNewAddress((current) => ({ ...current, ...mapCoordinates }));
        } else {
          unresolvedMapLink = mapLinks[0] || "";
          skipped.push("The existing address or pin was left unchanged; review the map link in order notes.");
        }
      }
      const existingIds = new Set(selectedProducts.map((item) => String(item.productId)));
      const additions = pastedOrder.items.filter((item) => !existingIds.has(item.productId));
      if (additions.length !== pastedOrder.items.length) skipped.push("Products already in the cart were left unchanged.");
      setSelectedProducts((current) => [...current, ...additions.map(({ line: _line, ...item }) => item)]);
      if (pastedOrder.cuttingInstructions.length || unresolvedMapLink) {
        setOrderNotes((current) => {
          const existingLines = new Set(current.split(/\r?\n/).map((line) => line.trim().toLowerCase()));
          const newLines = [...pastedOrder.cuttingInstructions, ...unresolvedMapLink.split("\n").filter(Boolean)]
            .filter((line) => !existingLines.has(line.trim().toLowerCase()));
          return [current.trim(), ...newLines].filter(Boolean).join("\n");
        });
      }
      setPosRightTab("details");
      setPasteDetailsOpen(false);
      setPastedOrderText("");
      toast({
        title: "Detected details added — review before placing the order",
        description: [...pastedOrder.warnings, ...skipped].join(" ") || "Check the customer, address, quantities and cutting methods.",
      });
    } catch (error: any) {
      toast({ title: "Could not check customer", description: error.message || "No details were applied. Try again.", variant: "destructive" });
    } finally {
      setApplyingPastedOrder(false);
    }
  };

  // A preorder date must be valid for every product already in the cart.
  // Before anything is selected, use the union of preorder product schedules
  // so the cashier can first choose a date on which at least one product can
  // be sold. Once products are selected, only those products participate in
  // the calendar and their schedules are intersected.
  const selectedPreorderProducts = useMemo(() => {
    const productsById = new Map(
      subHubProducts.map((product) => [String(product._id), product]),
    );
    const combosById = new Map(
      subHubCombos.map((combo) => [String(combo._id), combo]),
    );
    return selectedProducts
      .map((item) => productsById.get(String(item.productId)) ?? combosById.get(String(item.productId)))
      .filter((product): product is any => Boolean(product));
  }, [subHubProducts, subHubCombos, selectedProducts]);

  const preorderDateProducts = useMemo(() => {
    if (selectedProducts.length > 0) return selectedPreorderProducts;
    return [
      ...subHubProducts.filter((product) => product.isArchived !== true && product.preorderOrderable !== false),
      ...subHubCombos.filter((combo) => combo.preorderOrderable === true),
    ];
  }, [subHubProducts, subHubCombos, selectedPreorderProducts, selectedProducts.length]);

  const preorderDisabledDays = useMemo<Matcher[]>(() => {
    const tomorrow = new Date(`${getTomorrowIST()}T00:00:00`);
    return [
      { before: tomorrow },
      (date: Date) => {
        const isoDate = dateToISODate(date);
        if (preorderDateProducts.length === 0) return true;
        if (selectedProducts.length > 0) {
          // A missing product record must not accidentally make every date
          // look valid; all selected cart products must be represented.
          if (preorderDateProducts.length !== selectedProducts.length) return true;
          return !preorderDateProducts.every((product) => isProductAvailableForPreorder(product, isoDate));
        }
        return !preorderDateProducts.some((product) => isProductAvailableForPreorder(product, isoDate));
      },
    ];
  }, [preorderDateProducts, selectedProducts.length]);

  // A product may be in the cart when the preorder date changes. Keep the
  // cart aligned with the availability schedule configured on the product.
  useEffect(() => {
    if (posProductMode !== "preorder") return;
    setSelectedProducts((current) => {
      const next = current.filter((selected) => {
        const product = subHubProducts.find((item) => String(item._id) === String(selected.productId))
          ?? subHubCombos.find((item) => String(item._id) === String(selected.productId));
        return !product || isProductAvailableForPreorder(product, orderDate);
      });
      return next.length === current.length ? current : next;
    });
  }, [posProductMode, orderDate, subHubProducts, subHubCombos]);

  const productCategories = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of productsForMode) {
      const cat = String(p.category || "").trim() || "Uncategorized";
      map.set(cat, (map.get(cat) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [productsForMode]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    let list = productsForMode;
    if (pickerCategory) {
      const target = pickerCategory === "Uncategorized" ? "" : pickerCategory.toLowerCase();
      list = list.filter((p) => {
        const c = String(p.category ?? "").trim().toLowerCase();
        return target === "" ? c === "" : c === target;
      });
    }
    if (q) {
      list = list.filter((p) => {
        const fishSearchText = [
          ...(Array.isArray(p.fishBatches) ? p.fishBatches : [])
            .map((batch: any) => `${batch.weightKg ?? ""} ${batch.price ?? ""}`),
          ...(Array.isArray(p.bulkSaleOptions) ? p.bulkSaleOptions : [])
            .map((option: any) => `${option.weightLabel ?? ""} ${option.price ?? ""}`),
        ].join(" ");
        return [p.name, p.variantLabel, p.description, p.category, p.subCategory, p.shortCode, fishSearchText, ...(Array.isArray(p.tags) ? p.tags : [])]
          .some((v) => String(v ?? "").toLowerCase().includes(q));
      });
    }
    list = list.flatMap((product) => {
      if (product.fishInventoryMode === "bulk_portions") {
        const options = Array.isArray(product.bulkSaleOptions) ? product.bulkSaleOptions : [];
        return options.map((option: any) => {
          const weightKg = Number(option.weightKg);
          const weightLabel = String(option.weightLabel || `${weightKg} kg`);
          return {
            ...product,
            _id: `${String(product._id)}::bulk:${weightKg}`,
            posProductId: String(product._id),
            posBulkWeightKg: weightKg,
            posBulkWeightLabel: weightLabel,
            posBulkAverageWeightLabel: String(option.averageWeightLabel || `${weightKg} kg`),
            posBulkSharedStockKg: Math.max(0, Number(product.quantity) || 0),
            posDisplayName: `${product.name} (${weightLabel})`,
            price: Number(option.price) || 0,
            quantity: Math.max(0, Number(option.availableQuantity) || 0),
            unit: "pack",
          };
        });
      }
      if (product.wholeFishInventory !== true) return [product];
      if (posProductMode === "preorder") {
        const pricePerKg = Number(product.fishPricePerKg) > 0
          ? Number(product.fishPricePerKg)
          : Number(product.price) || 0;
        return [{
          ...product,
          _id: `${String(product._id)}::preorder-kg`,
          posProductId: String(product._id),
          posDisplayName: String(product.name ?? ""),
          posFishPreorderByKg: true,
          posFishPriceMissing: pricePerKg <= 0,
          price: pricePerKg,
          quantity: Math.max(0, Number(product.quantity) || 0),
          unit: "kg",
        }];
      }
      const fishBatches = Array.isArray(product.fishBatches) ? product.fishBatches : [];
      if (fishBatches.length === 0) {
        return [{
          ...product,
          _id: `${String(product._id)}::unpriced`,
          posProductId: String(product._id),
          posDisplayName: product.name,
          posFishUnavailable: Number(product.unpricedFishCount) > 0,
          posIncompleteFishCount: Math.max(0, Number(product.unpricedFishCount) || 0),
          quantity: 0,
          price: 0,
        }];
      }
      return fishBatches.map((batch: any) => {
        const weightKg = Number(batch.weightKg);
        const weightLabel = Number.isFinite(weightKg)
          ? weightKg.toLocaleString("en-IN", { maximumFractionDigits: 3 })
          : "";
        return {
          ...product,
          _id: `${String(product._id)}::${String(batch.batchId)}`,
          posProductId: String(product._id),
          posInventoryBatchId: String(batch.batchId),
          posFishBatchNumber: String(batch.batchNumber ?? ""),
          posFishWeightKg: weightKg,
          posDisplayName: `${product.name} (${weightLabel} kg)`,
          posFishUnavailable: false,
          posIncompleteFishCount: Math.max(0, Number(product.unpricedFishCount) || 0),
          price: Number(batch.price) || 0,
          quantity: Math.max(0, Number(batch.quantity) || 0),
          unit: "per fish",
        };
      });
    });
    // In-stock products first, then out-of-stock
    return [...list].sort((a, b) => {
      const aStock = Number(a.quantity) || 0;
      const bStock = Number(b.quantity) || 0;
      if (aStock > 0 && bStock <= 0) return -1;
      if (aStock <= 0 && bStock > 0) return 1;
      return 0;
    });
  }, [productsForMode, productSearch, pickerCategory]);

  const filteredCategories = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return productCategories;
    return productCategories.filter((c) => c.name.toLowerCase().includes(q));
  }, [productCategories, productSearch]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return allCustomers;
    return allCustomers.filter((c) =>
      [c.name, c.email, c.phone].some((v) => String(v ?? "").toLowerCase().includes(q))
    );
  }, [allCustomers, customerSearch]);

  const isNewCustomerEntry = useMemo(() => {
    const searchTrimmed = customerSearch.trim();
    if (!/^\d+$/.test(searchTrimmed)) return false;
    const digits = searchTrimmed.replace(/\D/g, "");
    if (digits.length !== 10) return false;
    const phoneMatches = allCustomers.filter((c: any) => (c.phone || "").replace(/\D/g, "").includes(digits));
    return phoneMatches.length === 0;
  }, [customerSearch, allCustomers]);

  const selectedAreaName = useMemo(() => {
    if (orderDeliveryType !== "delivery") return "";
    if (orderAddressMode === "saved" && chosenCustomer && selectedAddressIdx !== null) {
      return String(editedSavedAddress.cityArea || editedSavedAddress.city || editedSavedAddress.area || "").trim();
    }
    return String(newAddress.cityArea || newAddress.city || newAddress.area || "").trim();
  }, [orderDeliveryType, orderAddressMode, chosenCustomer, selectedAddressIdx, editedSavedAddress, newAddress]);

  const selectedAreaEntry = useMemo(
    () => subHubCityAreas.find((entry: any) => String(entry?.name ?? "").trim() === selectedAreaName) ?? null,
    [subHubCityAreas, selectedAreaName],
  );
  const selectedAreaCharge = orderDeliveryType === "delivery"
    ? Math.max(0, Number(selectedAreaEntry?.charge) || 0)
    : 0;

  const itemsSubtotal = useMemo(() => {
    const customSum = orderItems.reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 0), 0);
    const productSum = selectedProducts.reduce(
      (s, p) => s + (Number(p.price) || 0) * (Number(p.quantity) || 0) +
        (Array.isArray(p.addOns)
          ? p.addOns.reduce((addOnSum, addOn) =>
            addOnSum + (Number(addOn.price) || 0) * (Number(addOn.quantity) || 0), 0)
          : 0),
      0,
    );
    return customSum + productSum;
  }, [orderItems, selectedProducts]);

  const totalItemCount = useMemo(() => {
    const cust = orderItems.filter((it) => it.name.trim() && Number(it.quantity) > 0).length;
    const productsAndAddOns = selectedProducts.reduce(
      (count, product) => count + 1 + (Array.isArray(product.addOns) ? product.addOns.length : 0),
      0,
    );
    return cust + productsAndAddOns;
  }, [orderItems, selectedProducts]);

  const eligibleCoupons = useMemo(() => {
    if (totalItemCount === 0) return [];
    return activeCoupons.filter((coupon) =>
      itemsSubtotal >= (Number(coupon.minOrderAmount) || 0) &&
      isCouponApplicable(coupon)
    );
  }, [activeCoupons, itemsSubtotal, isCouponApplicable, totalItemCount]);

  useEffect(() => {
    if (loadingCoupons || coupons.length === 0) return;
    const eligibleIds = new Set(eligibleCoupons.map((coupon) => String(coupon._id)));
    setAppliedCouponIds((current) => current.filter((id) => eligibleIds.has(id)));
  }, [coupons.length, eligibleCoupons, loadingCoupons]);

  const appliedCoupons = useMemo(
    () => appliedCouponIds
      .map((id) => eligibleCoupons.find((c) => String(c._id) === id))
      .filter(Boolean) as any[],
    [eligibleCoupons, appliedCouponIds]
  );

  const couponDiscount = useMemo(() => {
    if (appliedCoupons.length === 0) return 0;
    let total = 0;
    for (const c of appliedCoupons) {
      const min = Number(c.minOrderAmount) || 0;
      if (itemsSubtotal < min) continue;
      if (!isCouponApplicable(c)) continue;
      const v = Number(c.discountValue) || 0;
      if (c.type === "percentage") {
        total += Math.round((itemsSubtotal * v) / 100);
      } else {
        total += v;
      }
    }
    return Math.min(itemsSubtotal, total);
  }, [appliedCoupons, itemsSubtotal, isCouponApplicable]);

  const selectedTimeslot = useMemo(
    () => activeTimeslots.find((t) => String(t._id) === selectedTimeslotId) || null,
    [activeTimeslots, selectedTimeslotId]
  );

  const slotExtraCharge = useMemo(
    () => DIRECT_ORDER_ONLY ? 0 : Number(selectedTimeslot?.extraCharge) || 0,
    [selectedTimeslot],
  );

  // Reset new-address "saved" flag whenever the user edits any field.
  useEffect(() => { setNewAddressSaved(false); }, [newAddress]);

  // Derive whether the user has changed anything vs the last-committed baseline.
  // Save/Cancel only appear when this is true.
  const savedAddrDirty = JSON.stringify(editedSavedAddress) !== JSON.stringify(originalSavedAddress);
  const posMapDraftChanged =
    posMapDraft.latitude !== posMapInitial.latitude ||
    posMapDraft.longitude !== posMapInitial.longitude ||
    posMapDraftPincode !== posMapInitialPincode;

  const effectiveDeliveryCharge = useMemo(() => {
    if (orderDeliveryType !== "delivery" || !isExpressOrder) return 0;
    const v = Number(deliveryChargeInput);
    return isNaN(v) || v < 0 ? 0 : v;
  }, [deliveryChargeInput, orderDeliveryType, isExpressOrder]);

  const extraDiscountAmount = useMemo(() => {
    const v = Number(extraDiscount);
    if (isNaN(v) || v < 0) return 0;
    if (extraDiscountType === "percentage") {
      const pct = Math.min(100, v);
      const base = Math.max(0, itemsSubtotal - couponDiscount);
      return Math.floor(base * pct / 100);
    }
    return Math.floor(v);
  }, [extraDiscount, extraDiscountType, itemsSubtotal, couponDiscount]);

  const newOrderTotal = useMemo(
    () => Math.max(0, itemsSubtotal - couponDiscount - extraDiscountAmount + slotExtraCharge + effectiveDeliveryCharge + selectedAreaCharge),
    [itemsSubtotal, couponDiscount, extraDiscountAmount, slotExtraCharge, effectiveDeliveryCharge, selectedAreaCharge]
  );

  const paidTotal = useMemo(
    () => paymentEntries.reduce((s, p) => s + (Number(p.amount) || 0), 0),
    [paymentEntries]
  );
  const dueAmount = Math.max(0, newOrderTotal - paidTotal);

  const PAYMENT_MODES = [
    { value: "cash", label: "Cash", Icon: Banknote },
    { value: "upi", label: "UPI", Icon: Smartphone },
    { value: "card", label: "Card", Icon: CreditCard },
    { value: "bank_transfer", label: "Bank Transfer", Icon: Landmark },
    { value: "other", label: "Other", Icon: Tag },
  ];

  // Recompute paymentStatus + paymentEntries whenever the user changes main mode, wallet toggle, or total
  useEffect(() => {
    // Skip once when we've just loaded an existing order — its saved entries take priority.
    if (skipPaymentRecomputeRef.current) {
      skipPaymentRecomputeRef.current = false;
      return;
    }
    // In edit mode, add back the wallet amount already used by this order
    // because the customer's balance was already debited when the order was placed.
    const rawWalletBal = Number(chosenCustomer?.walletBalance) || 0;
    const sameCustomerAsOrder = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId;
    const walletBal = rawWalletBal + (sameCustomerAsOrder ? editingOrderWalletUsed : 0);
    const walletApplied = useWallet && walletBal > 0 ? Math.min(walletBal, newOrderTotal) : 0;
    const remaining = Math.max(0, newOrderTotal - walletApplied);

    if (walletApplied > 0 && remaining > 0) {
      // Wallet covers part + remaining via main mode.
      if (mainPaymentMode === "upi") {
        // UPI is an immediate payment — wallet + UPI together cover the full total now → "paid".
        setPaymentStatus("paid");
        setPaymentEntries([
          { mode: "wallet", amount: String(walletApplied), reference: "" },
          { mode: "upi", amount: String(remaining), reference: "" },
        ]);
      } else {
        // Cash/COD: wallet is deducted now but cash is collected at delivery → "partial".
        // Only record the wallet entry as paid; the cash portion remains due.
        setPaymentStatus("partial");
        setPaymentEntries([
          { mode: "wallet", amount: String(walletApplied), reference: "" },
        ]);
      }
    } else if (walletApplied >= newOrderTotal && newOrderTotal > 0) {
      // Wallet covers everything
      setPaymentStatus("paid");
      setPaymentEntries([{ mode: "wallet", amount: String(walletApplied), reference: "" }]);
    } else if (mainPaymentMode === "upi") {
      setPaymentStatus("paid");
      setPaymentEntries([{ mode: "upi", amount: String(newOrderTotal || 0), reference: "" }]);
    } else {
      // Cash / COD
      setPaymentStatus("unpaid");
      setPaymentEntries([{ mode: "cash", amount: "0", reference: "" }]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainPaymentMode, useWallet, newOrderTotal, chosenCustomer?.walletBalance, editingOrderId, editingOrderWalletUsed]);

  // Takeaway "Unpaid" + wallet: if the wallet balance fully covers the total while
  // "Unpaid" is still selected, the order is no longer actually unpaid — it stays on
  // the Unpaid selector (grey/disabled in the UI) but is recorded as fully paid via
  // wallet in the payload builder below, instead of silently switching to Cash.

  const toggleCoupon = (id: string) => {
    setAppliedCouponIds((ids) => (ids.includes(id) ? [] : [id]));
    setCouponError("");
  };

  const applyCouponByCode = () => {
    const code = couponCode.trim().toUpperCase();
    if (!code) { setCouponError("Enter a coupon code"); return; }
    const match = activeCoupons.find((c) => String(c.code).toUpperCase() === code);
    if (!match) { setCouponError("Invalid or inactive coupon"); return; }
    if (!isCouponApplicable(match)) { setCouponError("Coupon not valid for the items in this order"); return; }
    const min = Number(match.minOrderAmount) || 0;
    if (itemsSubtotal < min) { setCouponError(`Min order ₹${min} required`); return; }
    const id = String(match._id);
    if (appliedCouponIds.includes(id)) { setCouponError("Coupon already applied"); return; }
    setAppliedCouponIds([id]);
    setCouponCode("");
    setCouponError("");
  };

  const handleSaveTakeawayCustomer = async () => {
    const name = newCustomer.name.trim();
    const phone = newCustomer.phone.replace(/\D/g, "").slice(0, 10);
    if (!name) {
      toast({
        title: "Name required to save customer",
        description: "Customer details are optional for takeaway. Skip the customer to place a walk-in order.",
        variant: "destructive",
      });
      return;
    }
    if (!/^\d{10}$/.test(phone)) {
      toast({
        title: "Phone required to save customer",
        description: "Enter a valid 10-digit phone, or skip the customer to place a walk-in order.",
        variant: "destructive",
      });
      return;
    }

    setSavingTakeawayCustomer(true);
    try {
      const response = await apiFetch("/api/customers", {
        method: "POST",
        body: JSON.stringify({
          name,
          phone,
          email: newCustomer.email.trim() || null,
          dateOfBirth: newCustomer.dateOfBirth || null,
          addresses: [],
        }),
      });
      const customer = response?.customer;
      if (!customer?.id) throw new Error("Customer was created but could not be loaded.");

      setChosenCustomer(customer);
      setAllCustomers((current) => [customer, ...current.filter((item: any) => String(item.id) !== String(customer.id))]);
      setCustomerMode("existing");
      setCustomerSearch("");
      setSelectedAddressIdx(null);
      setOrderAddressMode("new");
      setNewAddress((address) => ({ ...address, name, phone }));
      setNewAddressSaved(false);
      setNewCustomer({ name: "", phone: "", email: "", dateOfBirth: "" });
      toast({ title: "Customer saved", description: `${name} is ready for this takeaway order.` });
    } catch (err: any) {
      toast({ title: "Could not save customer", description: err.message, variant: "destructive" });
    } finally {
      setSavingTakeawayCustomer(false);
    }
  };

  const handleCreateOrder = async () => {
    // Validate customer
    let customerName = "";
    let phone = "";
    let email = "";
    let customerId: string | undefined;
    const isTakeawayOrder = orderDeliveryType === "takeaway";

    if (customerMode === "existing" && !isNewCustomerEntry) {
      if (!chosenCustomer) {
        if (!isTakeawayOrder) {
          toast({ title: "Select a customer", description: "Pick an existing customer or switch to 'New Customer'.", variant: "destructive" });
          return;
        }
        customerName = newCustomer.name.trim();
        phone = newCustomer.phone.trim();
        email = newCustomer.email.trim();
      } else {
        customerName = chosenCustomer.name?.trim() || "";
        // If customer account has no name, fall back to the name on the selected address
        if (!customerName) {
          if (orderAddressMode === "saved" && selectedAddressIdx !== null) {
            const a = (chosenCustomer.addresses ?? [])[selectedAddressIdx] as any;
            customerName = (a?.name || a?.contactName || "").trim();
          } else if (orderAddressMode === "new") {
            customerName = newAddress.name?.trim() || "";
          }
        }
        phone = chosenCustomer.phone || "";
        email = chosenCustomer.email || "";
        customerId = chosenCustomer.id;
      }
    } else if (isTakeawayOrder) {
      customerName = newCustomer.name.trim();
      phone = newCustomer.phone.trim();
      email = newCustomer.email.trim();
    } else {
      if (!newCustomer.name.trim()) {
        toast({ title: "Customer name required", variant: "destructive" });
        return;
      }
      const phoneTrim = newCustomer.phone.trim();
      if (!phoneTrim) {
        toast({ title: "Phone number required", description: "Phone is required for new customers.", variant: "destructive" });
        return;
      }
      if (!/^\d{10}$/.test(phoneTrim)) {
        toast({ title: "Invalid phone", description: "Phone must be a 10-digit number.", variant: "destructive" });
        return;
      }
      customerName = newCustomer.name.trim();
      phone = phoneTrim;
      email = newCustomer.email.trim();
    }

    // Validate hub
    if (!selectedSuperHubId || !selectedSubHubId) {
      toast({ title: "Select a hub", description: "Choose both super-hub and sub-hub to fulfil this order.", variant: "destructive" });
      return;
    }

    // Validate items (products + custom)
    const productItems = selectedProducts
      .filter((p) => p.quantity > 0)
      .map((p) => ({
        productId: p.productId,
        name: p.name,
        basePrice: Number(p.price) || 0,
        price: Number(p.price) || 0,
        quantity: p.quantity,
        unit: p.unit,
        ...(p.inventoryBatchId ? {
          inventoryBatchId: p.inventoryBatchId,
          batchNumber: p.batchNumber,
          fishWeightKg: p.fishWeightKg,
        } : {}),
        ...(p.bulkWeightKg ? {
          bulkWeightKg: p.bulkWeightKg,
          bulkSourceWeightKg: p.bulkSourceWeightKg ?? p.bulkWeightKg,
          ...(p.posWeightOverride ? { posWeightOverride: true } : {}),
        } : {}),
        cuttingMethods: Array.isArray(p.cuttingMethods) ? p.cuttingMethods : [],
        ...(Array.isArray(p.comboIncludes) ? {
          comboIncludes: p.comboIncludes.map((include) => ({
            productId: String(include.productId ?? ""),
            label: String(include.label ?? ""),
            quantity: Number(include.quantity) || 1,
            cuttingMethods: Array.isArray(include.cuttingMethods)
              ? include.cuttingMethods.map((method) => String(method))
              : [],
          })),
        } : {}),
        ...(Array.isArray(p.addOns) ? { addOns: p.addOns } : {}),
      }));
    const customItems = orderItems
      .map((it) => ({
        name: it.name.trim(),
        price: Number(it.price) || 0,
        quantity: Number(it.quantity) || 0,
        unit: it.unit.trim(),
      }))
      .filter((it) => it.name && it.quantity > 0);
    const cleanItems = [...productItems, ...customItems];
    if (cleanItems.length === 0) {
      toast({ title: "Add at least one item", description: "Pick a product from the sub-hub catalog or add a custom item.", variant: "destructive" });
      return;
    }

    // Resolve address for delivery
    let address = "";
    let deliveryArea = "";
    let deliveryAddressDetail: any = undefined;
    if (orderDeliveryType === "delivery") {
      if (chosenCustomer && orderAddressMode === "saved" && selectedAddressIdx !== null) {
        const f = editedSavedAddress;
        if (!selectedAreaEntry) {
          toast({ title: "Area/City required", description: "Choose an Area/City from this sub-hub's list.", variant: "destructive" });
          return;
        }
        if (!f.building.trim()) {
          toast({ title: "Building / Flat No required", description: "Enter the building or flat number for the delivery address.", variant: "destructive" });
          return;
        }
        if (!f.pincode || !/^\d{6}$/.test(f.pincode)) {
          toast({ title: "Pincode required", description: "Enter a valid 6-digit pincode for the delivery address.", variant: "destructive" });
          return;
        }
        address = [f.building, f.street, selectedAreaName, f.landmark, f.pincode].filter(Boolean).join(", ");
        deliveryArea = selectedAreaName;
        deliveryAddressDetail = { label: f.label, name: f.name, phone: f.phone, building: f.building, street: f.street, area: selectedAreaName, cityArea: selectedAreaName, city: selectedAreaName, landmark: f.landmark, pincode: f.pincode, state: f.state, ...validAddressCoordinates(f) };
      } else {
        const f = newAddress;
        if (!f.name.trim()) {
          toast({ title: "Recipient name required", description: "Enter the full name for the delivery address.", variant: "destructive" });
          return;
        }
        if (!f.phone || !/^\d{10}$/.test(f.phone)) {
          toast({ title: "Phone required", description: "Enter a valid 10-digit phone for the delivery address.", variant: "destructive" });
          return;
        }
        if (!f.building.trim()) {
          toast({ title: "Building / Flat No required", description: "Enter the building or flat number for the delivery address.", variant: "destructive" });
          return;
        }
        if (!selectedAreaEntry) {
          toast({ title: "Area/City required", description: "Choose an Area/City from this sub-hub's list.", variant: "destructive" });
          return;
        }
        if (!f.pincode || !/^\d{6}$/.test(f.pincode)) {
          toast({ title: "Pincode required", description: "Enter a valid 6-digit pincode for the delivery address.", variant: "destructive" });
          return;
        }
        address = [f.building.trim(), f.street.trim(), selectedAreaName, f.pincode.trim()].filter(Boolean).join(", ");
        deliveryArea = selectedAreaName;
        deliveryAddressDetail = {
          label: f.label,
          type: (f.label || "Home").toLowerCase(),
          name: f.name.trim(),
          phone: f.phone.trim(),
          building: f.building.trim(),
          street: f.street.trim(),
          area: selectedAreaName,
          cityArea: selectedAreaName,
          city: selectedAreaName,
          pincode: f.pincode.trim(),
          ...validAddressCoordinates(f),
        };
      }
      if (!address) {
        toast({ title: "Delivery address required", variant: "destructive" });
        return;
      }
    } else if (orderDeliveryType === "takeaway") {
      // Address is optional for takeaway — only resolve if something was filled in
      if (chosenCustomer && orderAddressMode === "saved" && selectedAddressIdx !== null) {
        const f = editedSavedAddress;
        if (f.building.trim()) {
          address = [f.building, f.street, f.area, f.landmark, f.city, f.state, f.pincode].filter(Boolean).join(", ");
          deliveryArea = f.area || f.city || "";
          deliveryAddressDetail = { label: f.label, name: f.name, phone: f.phone, building: f.building, street: f.street, area: f.area, landmark: f.landmark, pincode: f.pincode, city: f.city, state: f.state, ...validAddressCoordinates(f) };
        }
      } else if (newAddress.building.trim()) {
        address = formatAddressOneLine(newAddress);
        deliveryArea = newAddress.area || "";
        deliveryAddressDetail = { label: newAddress.label, type: (newAddress.label || "Home").toLowerCase(), name: newAddress.name.trim(), phone: newAddress.phone.trim(), building: newAddress.building.trim(), street: newAddress.street.trim(), area: newAddress.area.trim(), pincode: newAddress.pincode.trim(), ...validAddressCoordinates(newAddress) };
      }
    }

    const superHub = superHubs.find((h) => h.id === selectedSuperHubId);
    const subHub = subHubs.find((h) => h.id === selectedSubHubId);

    // Validate scheduling (only for delivery orders — takeaway is instant for today)
    if (orderDeliveryType === "delivery") {
      if (!isExpressOrder && orderScheduleType === "slot" && timeslots.length > 0) {
        if (activeTimeslots.length === 0) {
          toast({ title: "No common delivery slot", description: "The selected preorder products do not share an available timeslot for this date.", variant: "destructive" });
          return;
        }
        if (!selectedTimeslotId || !activeTimeslots.some((slot) => String(slot._id) === selectedTimeslotId)) {
          toast({ title: "Pick a delivery slot", description: "Please select a time slot available for every preorder product in this order.", variant: "destructive" });
          return;
        }
      }
      if (!orderDate) {
        toast({ title: "Pick a delivery date", variant: "destructive" });
        return;
      }
    }

    // Validate payment (takeaway orders are always paid at pickup — skip validation)
    // A fully discounted order has no payable amount, so stale payment
    // entries from the original order must not block saving the edit.
    if (newOrderTotal > 0 && orderDeliveryType !== "takeaway" && paymentStatus !== "unpaid") {
      const validEntries = paymentEntries.filter((p) => p.mode && Number(p.amount) > 0);
      if (validEntries.length === 0) {
        toast({ title: "Add payment details", description: "Enter at least one payment with mode and amount.", variant: "destructive" });
        return;
      }
      if (paymentStatus === "paid" && paidTotal !== newOrderTotal) {
        toast({ title: "Payment mismatch", description: `Total paid (${formatRupees(paidTotal)}) must equal order total (${formatRupees(newOrderTotal)}).`, variant: "destructive" });
        return;
      }
      if (paymentStatus === "partial" && (paidTotal <= 0 || paidTotal >= newOrderTotal)) {
        toast({ title: "Invalid partial payment", description: `Paid amount must be between ₹0 and ${formatRupees(newOrderTotal)}.`, variant: "destructive" });
        return;
      }
    }

    setCreatingSaving(true);
    try {
      const takeawayWalletEntry = paymentEntries.find((p) => p.mode === "wallet");
      const takeawayWalletAmount = Math.min(Number(takeawayWalletEntry?.amount) || 0, newOrderTotal);
      const takeawayRemaining = Math.max(0, newOrderTotal - takeawayWalletAmount);
      const payload: any = {
        customerId: customerId ?? null,
        customerName, phone, email,
        items: cleanItems,
        orderType: posProductMode === "preorder" ? "preorder" : "normal",
        nextDayOrder: orderDeliveryType === "delivery" && nextDayOrder,
        deliveryType: orderDeliveryType,
        address,
        deliveryArea,
        cityArea: orderDeliveryType === "delivery" ? selectedAreaName : "",
        cityAreaCharge: orderDeliveryType === "delivery" ? selectedAreaCharge : 0,
        deliveryAddressDetail,
        superHubId: selectedSuperHubId,
        superHubName: superHub?.name ?? "",
        subHubId: selectedSubHubId,
        subHubName: subHub?.name ?? "",
        notes: orderNotes.trim(),
        // On edits, omit status entirely so the backend keeps the existing stage.
        // On new orders, set the initial status based on delivery type.
        ...(!editingOrderId && { status: orderDeliveryType === "takeaway" ? "takeaway" : "pending" }),
        createCustomerIfMissing: customerMode === "new" || isNewCustomerEntry,
        newCustomerExtras: (customerMode === "new" || isNewCustomerEntry) ? {
          dateOfBirth: newCustomer.dateOfBirth.trim(),
        } : undefined,
        // Pricing breakdown
        subtotal: itemsSubtotal,
        discount: couponDiscount + extraDiscountAmount,
        extraDiscount: extraDiscountAmount,
        extraDiscountType: extraDiscountType,
        slotCharge: slotExtraCharge,
        deliveryCharge: effectiveDeliveryCharge,
        areaDeliveryCharge: orderDeliveryType === "delivery" ? selectedAreaCharge : 0,
        total: newOrderTotal,
        // Coupons (multi)
        couponId: appliedCoupons[0] ? String(appliedCoupons[0]._id) : undefined,
        couponCode: appliedCoupons[0]?.code,
        couponTitle: appliedCoupons[0]?.title,
        couponIds: appliedCoupons.map((c) => String(c._id)),
        couponCodes: appliedCoupons.map((c) => c.code),
        coupons: appliedCoupons.map((c) => ({
          id: String(c._id),
          code: c.code,
          title: c.title,
          type: c.type,
          discountValue: Number(c.discountValue) || 0,
          minOrderAmount: Number(c.minOrderAmount) || 0,
        })),
        // Payment — takeaway orders default to fully collected at pickup, so we force
        // "paid" and cover the whole total. Any wallet amount already allocated by the
        // payment-entries effect (based on the wallet toggle) is honored
        // first, and only the remainder is charged to the main payment mode — the wallet
        // portion must never be silently dropped in favor of cash/UPI for the full amount.
        // If the cashier explicitly marks the takeaway order as unpaid, nothing is charged
        // to cash/UPI — only a wallet amount already applied is collected (if any), and the
        // rest is left due. If the wallet balance happens to fully cover the total while
        // Unpaid is still selected, the order is recorded as fully paid via wallet instead
        // (the Unpaid button is greyed out in the UI in that case, but the cashier may not
        // have switched off it yet, so the payload still reflects the true payment state).
        paymentStatus: editingOrderId && preservedFtwCompletedEditOrderId === editingOrderId
          ? "completed"
          : orderDeliveryType === "takeaway"
            ? (takeawayUnpaid ? (takeawayWalletAmount >= newOrderTotal && newOrderTotal > 0 ? "paid" : takeawayWalletAmount > 0 ? "partial" : "unpaid") : "paid")
            : paymentStatus,
        paidAmount: orderDeliveryType === "takeaway" ? (takeawayUnpaid ? takeawayWalletAmount : newOrderTotal) : paidTotal,
        dueAmount: orderDeliveryType === "takeaway" ? (takeawayUnpaid ? Math.max(0, newOrderTotal - takeawayWalletAmount) : 0) : undefined,
        paymentMode: orderDeliveryType === "takeaway"
          ? (takeawayUnpaid
              ? (takeawayWalletAmount > 0 ? "wallet" : (mainPaymentMode || "cash"))
              : (takeawayWalletAmount >= newOrderTotal && newOrderTotal > 0 ? "wallet" : (mainPaymentMode || "cash")))
          : paymentEntries[0]?.mode,
        payments: orderDeliveryType === "takeaway"
          ? (takeawayUnpaid
              ? (takeawayWalletAmount > 0 ? [{ mode: "wallet", amount: takeawayWalletAmount, reference: "" }] : [])
              : [
                  ...(takeawayWalletAmount > 0 ? [{ mode: "wallet", amount: takeawayWalletAmount, reference: "" }] : []),
                  ...(takeawayRemaining > 0 ? [{ mode: mainPaymentMode || "cash", amount: takeawayRemaining, reference: "" }] : []),
                ])
          : paymentEntries
              .filter((p) => p.mode && Number(p.amount) > 0)
              .map((p) => ({
                mode: p.mode,
                amount: Number(p.amount) || 0,
                reference: p.reference?.trim() || "",
              })),
        // Schedule (takeaway is forced to instant fulfillment for today)
        isExpress: DIRECT_ORDER_ONLY ? false : isExpressOrder,
        scheduleType: DIRECT_ORDER_ONLY ? "instant" : orderDeliveryType === "takeaway" ? "instant" : isExpressOrder ? "express" : orderScheduleType,
        deliveryDate: DIRECT_ORDER_ONLY
          ? posProductMode === "preorder"
            ? orderDate
            : (orderDeliveryType === "delivery" && nextDayOrder ? getTomorrowIST() : editingOrderId ? orderDate || getTodayIST() : getTodayIST())
          : orderDeliveryType === "takeaway"
          ? getTodayIST()
          : orderDate,
        timeslotId: DIRECT_ORDER_ONLY ? null : (orderDeliveryType === "takeaway" || isExpressOrder) ? undefined : (selectedTimeslot ? String(selectedTimeslot._id) : undefined),
        timeslotLabel: DIRECT_ORDER_ONLY ? null : orderDeliveryType === "takeaway" ? undefined : isExpressOrder ? "Express order by Porter" : selectedTimeslot?.label,
        timeslotStart: DIRECT_ORDER_ONLY ? null : (orderDeliveryType === "takeaway" || isExpressOrder) ? undefined : selectedTimeslot?.startTime,
        timeslotEnd: DIRECT_ORDER_ONLY ? null : (orderDeliveryType === "takeaway" || isExpressOrder) ? undefined : selectedTimeslot?.endTime,
      };
      // The edit route is authoritative while the order/customer data is
      // loading. Fall back to its URL id so an edit can never become a new
      // order if React state has not finished settling.
      const activeEditingOrderId = editingOrderId || editIdFromUrl;
      const url = activeEditingOrderId ? `/api/orders/${activeEditingOrderId}` : "/api/orders";
      const method = activeEditingOrderId ? "PUT" : "POST";
      await apiFetch(url, { method, body: stringifyRequestBody(payload) });

      // If a saved address was used and may have been edited, sync it back to the customer record
      if (customerId && orderAddressMode === "saved" && selectedAddressIdx !== null && chosenCustomer) {
        try {
          const currentAddresses = Array.isArray(chosenCustomer.addresses) ? [...chosenCustomer.addresses] : [];
          const f = editedSavedAddress;
          const updatedAddr = {
            ...(currentAddresses[selectedAddressIdx] ?? {}),
            label: f.label,
            name: f.name,
            phone: f.phone,
            building: f.building,
            street: f.street,
            area: f.area,
            landmark: f.landmark,
            pincode: f.pincode,
            city: f.city,
            state: f.state,
            ...validAddressCoordinates(f),
          };
          currentAddresses[selectedAddressIdx] = updatedAddr;
          await apiFetch(`/api/customers/${customerId}`, {
            method: "PUT",
            body: JSON.stringify({ addresses: currentAddresses }),
          });
        } catch {
          // Non-fatal — address sync failure doesn't block the order
        }
      }

      toast({ title: editingOrderId ? "Order updated" : "Order created", description: `${customerName || (isTakeawayOrder ? "Walk-in customer" : "Customer")} · ${formatRupees(orderTotal(cleanItems))}` });
      // Play the order alert bell for manually created orders (POS),
      // the same way it fires for orders arriving via polling.
      if (!editingOrderId) playOrderAlertOnce();
      resetCreateForm();
      setLocation("/orders");
      load();
      loadStats();
    } catch (err: any) {
      toast({ title: editingOrderId || editIdFromUrl ? "Failed to update order" : "Failed to create order", description: err.message, variant: "destructive" });
    } finally {
      setCreatingSaving(false);
    }
  };

  useEffect(() => {
    apiFetch("/api/users?role=delivery_person&limit=100")
      .then((d) => setDeliveryPersons(d.users ?? []))
      .catch(() => {});
  }, []);

  // Load UPI variants + payment types on mount
  useEffect(() => {
    apiFetch("/api/upi-variants")
      .then((d) => setUpiVariants(d.variants ?? []))
      .catch(() => {});
    apiFetch("/api/payment-types")
      .then((d) => setCustomPaymentTypes(d.types ?? []))
      .catch(() => {});
  }, []);

  // UPI Variant management functions
  const assignUpiVariant = async (orderId: string, variant: string) => {
    const targetOrder = orders.find((order) => String(order._id) === orderId);
    if (isFtwPaymentOnHold(targetOrder)) return;
    setAssigningVariantOrderId(orderId);
    try {
      await apiFetch(`/api/orders/${orderId}`, { method: "PUT", body: JSON.stringify({ upiVariant: variant || null }) });
      setOrders((prev) => prev.map((o) => String(o._id) === orderId ? { ...o, upiVariant: variant || undefined } : o));
      setSelectedOrder((o: any) => o && String(o._id) === orderId ? { ...o, upiVariant: variant || undefined } : o);
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally { setAssigningVariantOrderId(null); }
  };

  const changePaymentMode = async (orderId: string, modeKey: string) => {
    const order = orders.find((o) => String(o._id) === orderId);
    if (!order) return;
    if (isFtwPaymentOnHold(order)) return;
    setChangingPayModeOrderId(orderId);
    try {
      const total = Number(order.total) || 0;
      // Preserve existing wallet amount when switching to a combo mode
      const existingWallet = (() => {
        const pays: any[] = Array.isArray(order.payments) ? order.payments : [];
        const wEntry = pays.find((p: any) => String(p?.mode || "").toLowerCase() === "wallet");
        return wEntry ? Number(wEntry.amount) || 0 : Number(order.walletUsed) || 0;
      })();

      let paymentMode = "";
      let walletUsed = 0;
      let payments: { mode: string; amount: number; reference: string }[] = [];

      switch (modeKey) {
        case "cod":
          paymentMode = "cash";
          payments = [{ mode: "cash", amount: total, reference: "" }];
          break;
        case "upi":
          paymentMode = "upi";
          payments = [{ mode: "upi", amount: total, reference: "" }];
          break;
        case "wallet":
          paymentMode = "wallet";
          walletUsed = total;
          payments = [{ mode: "wallet", amount: total, reference: "" }];
          break;
        case "card":
          paymentMode = "card";
          payments = [{ mode: "card", amount: total, reference: "" }];
          break;
        case "wallet+cod": {
          const wAmt = existingWallet > 0 ? Math.min(existingWallet, total) : 0;
          paymentMode = "wallet";
          walletUsed = wAmt;
          payments = [
            { mode: "wallet", amount: wAmt, reference: "" },
            { mode: "cash", amount: Math.max(0, total - wAmt), reference: "" },
          ];
          break;
        }
        case "wallet+upi": {
          const wAmt = existingWallet > 0 ? Math.min(existingWallet, total) : 0;
          paymentMode = "wallet";
          walletUsed = wAmt;
          payments = [
            { mode: "wallet", amount: wAmt, reference: "" },
            { mode: "upi", amount: Math.max(0, total - wAmt), reference: "" },
          ];
          break;
        }
        case "wallet+card": {
          const wAmt = existingWallet > 0 ? Math.min(existingWallet, total) : 0;
          paymentMode = "wallet";
          walletUsed = wAmt;
          payments = [
            { mode: "wallet", amount: wAmt, reference: "" },
            { mode: "card", amount: Math.max(0, total - wAmt), reference: "" },
          ];
          break;
        }
        default:
          if (modeKey.startsWith("custom_")) {
            const configuredName = customPaymentTypes.find((type) => customPaymentModeKey(type) === modeKey);
            paymentMode = configuredName || modeKey.slice("custom_".length);
            payments = [{ mode: paymentMode, amount: total, reference: "" }];
          } else {
            paymentMode = modeKey;
            payments = [{ mode: modeKey, amount: total, reference: "" }];
          }
      }

      await apiFetch(`/api/orders/${orderId}`, {
        method: "PUT",
        body: JSON.stringify({
          paymentMode,
          payments,
          walletUsed,
          paymentStatus: "paid",
          paidAmount: total,
          dueAmount: 0,
        }),
      });
      const updates = { paymentMode, payments, walletUsed, paymentStatus: "paid", paidAmount: total, dueAmount: 0 };
      setOrders((prev) => prev.map((o) => String(o._id) === orderId ? { ...o, ...updates } : o));
      setSelectedOrder((o: any) => o && String(o._id) === orderId ? { ...o, ...updates } : o);
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setChangingPayModeOrderId(null);
    }
  };

  const markCodOrderPaid = (order: any) => {
    const orderId = String(order?._id ?? "");
    const total = effectiveOrderTotal(order);
    if (!orderId || !isUnpaidCodOrder(order) || total <= 0) return;

    const orderLabel = String(order.orderId ?? "this order");
    if (!window.confirm(`Confirm that cash of ${formatRupees(total)} was collected for ${orderLabel}. Mark it as paid?`)) {
      return;
    }
    void changePaymentMode(orderId, "cod");
  };

  const addUpiVariant = async () => {
    const name = upiVariantInput.trim();
    if (!name) return;
    try {
      const d = await apiFetch("/api/upi-variants", { method: "POST", body: JSON.stringify({ name }) });
      setUpiVariants(d.variants ?? []);
      setUpiVariantInput("");
    } catch (err: any) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  const renameUpiVariant = async (oldName: string) => {
    const newName = editVariantValue.trim();
    if (!newName) return;
    try {
      const d = await apiFetch(`/api/upi-variants/${encodeURIComponent(oldName)}`, { method: "PUT", body: JSON.stringify({ newName }) });
      setUpiVariants(d.variants ?? []);
      setEditingVariant(null);
      setEditVariantValue("");
    } catch (err: any) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  const deleteUpiVariant = async (name: string) => {
    try {
      const d = await apiFetch(`/api/upi-variants/${encodeURIComponent(name)}`, { method: "DELETE" });
      setUpiVariants(d.variants ?? []);
    } catch (err: any) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  // Payment Types management functions
  const addPaymentType = async () => {
    const name = paymentTypeInput.trim();
    if (!name) return;
    try {
      const d = await apiFetch("/api/payment-types", { method: "POST", body: JSON.stringify({ name }) });
      setCustomPaymentTypes(d.types ?? []);
      setPaymentTypeInput("");
    } catch (err: any) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  const renamePaymentType = async (oldName: string) => {
    const newName = editPayTypeValue.trim();
    if (!newName) return;
    try {
      const d = await apiFetch(`/api/payment-types/${encodeURIComponent(oldName)}`, { method: "PUT", body: JSON.stringify({ newName }) });
      setCustomPaymentTypes(d.types ?? []);
      setEditingPayType(null);
      setEditPayTypeValue("");
    } catch (err: any) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  const deletePaymentType = async (name: string) => {
    try {
      const d = await apiFetch(`/api/payment-types/${encodeURIComponent(name)}`, { method: "DELETE" });
      setCustomPaymentTypes(d.types ?? []);
    } catch (err: any) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  // Client-side paid filter on top of loaded orders
  const displayedOrders = useMemo(() => {
    let list = orders;
    if (payFilter) {
      list = list.filter((o) => isFullyPaidStatus(o.paymentStatus));
      if (payModeFilter) {
        list = list.filter((o) => {
          const mode = String(o.paymentMode || "").toLowerCase();
          return mode === payModeFilter;
        });
      }
    }
    return list;
  }, [orders, payFilter, payModeFilter]);
  const hasFtwOrdersOnPage = displayedOrders.some(isFtwOrder);

  const selectedBatchOrders = useMemo(() => {
    const selected = new Set(batchSelectedIds);
    return orders.filter((order) => selected.has(String(order._id)));
  }, [orders, batchSelectedIds]);
  const selectedBatchGroup = selectedBatchOrders[0] ? borzoBatchGroupKey(selectedBatchOrders[0]) : "";
  const selectedPorterSubHubId = String(selectedBatchOrders[0]?.subHubId ?? "").trim();
  const getBatchSelectionDisabledReason = (order: any) => {
    if (deliveryProvider === "porter") {
      if (String(order?.status ?? "").toLowerCase() !== "pending") {
        return "Only pending orders can be selected for a Porter merge.";
      }
      if (selectedPorterSubHubId && String(order?.subHubId ?? "").trim() !== selectedPorterSubHubId) {
        return "A Porter merge can use only one pickup sub-hub.";
      }
      return "";
    }
    const reason = borzoBatchIneligibility(order);
    if (reason) return reason;
    if (deliveryProvider === "borzo" && selectedBatchGroup && borzoBatchGroupKey(order) !== selectedBatchGroup) {
      return "Selected orders must share the same sub-hub, delivery date, and delivery time window.";
    }
    return "";
  };
  const showBatchSelection =
    (deliveryProvider === "borzo" || deliveryProvider === "porter") &&
    !["history", "invoices", "deleted"].includes(activeTab);

  useEffect(() => {
    setBatchSelectedIds([]);
  }, [activeTab, page, search, statusFilter, deliveryTypeFilter, dateFrom, dateTo, subHubFilter, payFilter, payModeFilter, deliveryProvider]);

  // Persons to show in the modal (hub-filtered or all)
  const modalPersons = useMemo(() => {
    if (!selectedOrder) return deliveryPersons;
    const { persons, filtered } = getDeliveryPersonsForOrder(selectedOrder, deliveryPersons);
    if (showAllPersons || !filtered) return deliveryPersons;
    return persons;
  }, [selectedOrder, deliveryPersons, showAllPersons]);

  const modalFiltered = useMemo(() => {
    if (!selectedOrder) return false;
    const { filtered } = getDeliveryPersonsForOrder(selectedOrder, deliveryPersons);
    return filtered;
  }, [selectedOrder, deliveryPersons]);

  const modalFilteredCount = useMemo(() => {
    if (!selectedOrder) return deliveryPersons.length;
    const { persons } = getDeliveryPersonsForOrder(selectedOrder, deliveryPersons);
    return persons.length;
  }, [selectedOrder, deliveryPersons]);

  const effectiveStatus = useMemo(() => {
    if (activeTab === "deleted") return "";
    if (statusFilter) return statusFilter;
    if (activeTab === "current" || activeTab === "otherday") return ACTIVE_STATUSES.join(",");
    if (activeTab === "history") return HISTORY_STATUSES.join(",");
    if (activeTab === "invoices") return HISTORY_STATUSES.join(",");
    return "";
  }, [activeTab, statusFilter]);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const params = new URLSearchParams({
        q: search,
        sort: sortField,
        order: sortDir,
        page: String(page),
        limit: String(LIMIT),
      });
      if (activeTab === "deleted") {
        params.set("tab", "deleted");
      } else if (activeTab === "preorder") {
        params.set("orderType", "preorder");
      } else if (activeTab === "current" || activeTab === "otherday" || activeTab === "history" || activeTab === "invoices") {
        params.set("tab",
          activeTab === "invoices" ? "history" :
          activeTab === "otherday" ? "current" :
          activeTab
        );
        params.set("excludePreorders", "true");
      }
      if (activeTab === "current") params.set("deliveryDateFilter", "today");
      else if (activeTab === "otherday") params.set("deliveryDateFilter", "tomorrow");
      if (statusFilter && activeTab !== "deleted") {
        params.set("status", statusFilter);
      }
      if (deliveryTypeFilter) params.set("deliveryType", deliveryTypeFilter);
      // Only send date-range params when on the All Orders tab.
      if (activeTab === "all" && dateFrom) params.set("from", dateFrom);
      if (activeTab === "all" && dateTo) params.set("to", dateTo);
      if (subHubFilter) params.set("subHubId", subHubFilter);
      if (sourceFilter) params.set("source", sourceFilter);

      const listPath = `/api/orders?${params}`;
      const data = await apiFetch(listPath, {}, {
        operation: "orders_list_refresh",
        tab: activeTab,
        page,
      });
      const loadedOrders = data.orders ?? [];
      const ftwOrders = loadedOrders.filter((order: any) => isFtwOrder(order));
      const viewKey = `${activeTab}|${params.toString()}`;
      const previousSnapshot = orderExpiryListSnapshotRef.current;
      const loadedIds = new Set(ftwOrders.map((order: any) => String(order._id)));
      if (previousSnapshot?.viewKey === viewKey) {
        const missingFromResponse = previousSnapshot.orders.filter(
          (order: any) => !loadedIds.has(String(order._id)),
        );
        for (const missing of missingFromResponse) {
          logOrderExpiryTrace(activeTab === "deleted"
            ? "order_missing_from_deleted_list"
            : "order_removed_from_active_list", {
            ...traceOrderSummary(missing),
            tab: activeTab,
            currentTimestamp: new Date().toISOString(),
            isDeletedUpdated: missing.isDeleted === true,
            responseContainsOrder: false,
            responseTotal: Number(data.total) || 0,
          });
        }
      }
      for (const order of ftwOrders) {
        const summary = traceOrderSummary(order);
        if (activeTab === "deleted") {
          const visibilitySignature = `${summary.isDeleted}|${summary.deletedAt ?? ""}|${summary.reason}`;
          const previousSignature = tracedDeletedOrdersRef.current.get(summary.id);
          if (previousSignature !== visibilitySignature) {
            logOrderExpiryTrace("order_visible_in_deleted_section", {
              ...summary,
              tab: activeTab,
              currentTimestamp: new Date().toISOString(),
              isDeletedUpdated: summary.isDeleted,
              responseContainsOrder: true,
            });
            tracedDeletedOrdersRef.current.set(summary.id, visibilitySignature);
          }
        }
      }
      orderExpiryListSnapshotRef.current = {
        viewKey,
        tab: activeTab,
        orders: ftwOrders,
      };
      logOrderExpiryTrace("orders_list_refreshed", {
        tab: activeTab,
        page,
        currentTimestamp: new Date().toISOString(),
        total: Number(data.total) || 0,
        pageResultCount: loadedOrders.length,
        ftwOrderCount: ftwOrders.length,
        deletedOrderCount: activeTab === "deleted"
          ? ftwOrders.filter((order: any) => order.isDeleted === true).length
          : undefined,
      });
      const porterJobs = new Map<string, {
        dispatch: any;
        orderRefs: string[];
      }>();
      for (const order of loadedOrders) {
        const dispatch = order?.porterDispatch;
        if (!dispatch?.status) continue;
        const orderId = String(order.orderId ?? order._id ?? "");
        const jobId = String(dispatch.jobId ?? "");
        const groupKey = jobId || `order:${String(order._id ?? orderId)}`;
        const group = porterJobs.get(groupKey) ?? { dispatch, orderRefs: [] };
        group.orderRefs.push(orderId);
        porterJobs.set(groupKey, group);
      }
      for (const [groupKey, group] of porterJobs) {
        const { dispatch, orderRefs } = group;
        const jobId = String(dispatch.jobId ?? "");
        const updatedAt = String(dispatch.updatedAt ?? "");
        const errorMessage = String(dispatch.errorMessage ?? "").slice(0, 180);
        const signature = `${jobId}|${dispatch.status}|${updatedAt}|${errorMessage}`;
        const key = groupKey;
        if (porterStatusLogRef.current.get(key) !== signature) {
          console.info("[Porter][Browser] Job status changed", {
            jobId,
            orderRefs,
            orderCount: orderRefs.length,
            status: String(dispatch.status),
            updatedAt: updatedAt || null,
            error: errorMessage || undefined,
          });
          porterStatusLogRef.current.set(key, signature);
        }
      }
      setOrders(loadedOrders);
      setMongoServerNow(data.mongoServerNow ?? null);
      setTotal(data.total ?? 0);
      setPages(data.pages ?? 1);

      // Auto-apply UPI + RZPAY for eligible storefront orders. Provisional FTW
      // payment records must retain their checkout-provided fields unchanged.
      const ftwToFix: any[] = loadedOrders.filter((o: any) => {
        // Strip leading '#' — orderId may be stored as "#FTW..." or "FTW..."
        const oid = String(o.orderId ?? "").replace(/^#+/, "").toUpperCase();
        if (!oid.startsWith("FT") || oid.startsWith("FTS")) return false;
        if (ftwInFlightRef.current.has(String(o._id))) return false;
        const paymentStatus = String(o.paymentStatus ?? "").trim().toLowerCase();
        if (oid.startsWith("FTW") && ["pending", "failed"].includes(paymentStatus)) return false;
        // Only touch brand-new pending orders — leave historical orders untouched.
        if (String(o.status ?? "").toLowerCase() !== "pending") return false;
        if (isFullyPaidStatus(paymentStatus)) return false;
        const effectiveMode = orderPaymentModeKey(o);
        const alreadyUpi = effectiveMode === "upi";
        const needsVariant = alreadyUpi && String(o.upiVariant ?? "") !== "RZPAY";
        // Any non-UPI storefront order needs to be switched to UPI + RZPAY
        const needsUpiAndVariant = !alreadyUpi;
        return needsVariant || needsUpiAndVariant;
      });
      for (const o of ftwToFix) {
        ftwInFlightRef.current.add(String(o._id));
        const total = Number(o.total) || 0;
        (async () => {
          try {
            const effectiveMode = orderPaymentModeKey(o);
            const alreadyUpi = effectiveMode === "upi";
            if (!alreadyUpi) {
              // Switch to UPI payment mode first, then set variant below
              await apiFetch(`/api/orders/${String(o._id)}`, {
                method: "PUT",
                body: JSON.stringify({
                  paymentMode: "upi",
                  payments: [{ mode: "upi", amount: total, reference: "" }],
                }),
              });
              setOrders((prev) =>
                prev.map((ord) =>
                  String(ord._id) === String(o._id)
                    ? { ...ord, paymentMode: "upi", payments: [{ mode: "upi", amount: total, reference: "" }] }
                    : ord
                )
              );
            }
            // Set RZPAY variant if not already set
            if (String(o.upiVariant ?? "") !== "RZPAY") {
              await apiFetch(`/api/orders/${String(o._id)}`, {
                method: "PUT",
                body: JSON.stringify({ upiVariant: "RZPAY" }),
              });
              setOrders((prev) =>
                prev.map((ord) =>
                  String(ord._id) === String(o._id) ? { ...ord, upiVariant: "RZPAY" } : ord
                )
              );
            }
          } catch {
            // Non-fatal — will retry on next poll
          } finally {
            // Always clear in-flight flag so the next poll re-checks the DB value
            ftwInFlightRef.current.delete(String(o._id));
          }
        })();
      }

      // Accumulate unique sub-hubs from orders for the filter dropdown
      let changed = false;
      for (const o of loadedOrders) {
        if (o.subHubId && !knownSubHubsRef.current.has(String(o.subHubId))) {
          knownSubHubsRef.current.set(String(o.subHubId), { id: String(o.subHubId), name: o.subHubName ?? "Sub Hub" });
          changed = true;
        }
      }
      if (changed) setFilterSubHubs(Array.from(knownSubHubsRef.current.values()));
    } catch (err: any) {
      toast({ title: "Error loading orders", description: err.message, variant: "destructive" });
    } finally { setLoading(false); }
  }, [search, sortField, sortDir, page, activeTab, statusFilter, sourceFilter, deliveryTypeFilter, dateFrom, dateTo, subHubFilter, toast]);

  const loadStats = useCallback(async () => {
    try {
      const data = await apiFetch("/api/orders/stats");
      setStatsData(data.stats ?? {});
      setStatsTotals({
        total: data.total,
        currentTotal: data.currentTotal,
        historyTotal: data.historyTotal,
        todayTotal: data.todayTotal,
        otherDayTotal: data.otherDayTotal,
        preorderTotal: data.preorderTotal ?? 0,
        deletedTotal: data.deletedTotal ?? 0,
      });
    } catch { }
  }, []);

  useEffect(() => { loadStats(); }, [loadStats]);
  useEffect(() => { setPage(1); }, [activeTab, search, statusFilter, sourceFilter, deliveryTypeFilter, dateFrom, dateTo, sortField, sortDir, subHubFilter]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let active = true;
    apiFetch("/api/porter-jobs/provider")
      .then((result) => {
        if (active && (result.provider === "porter" || result.provider === "borzo")) {
          setDeliveryProvider(result.provider);
          console.info("[Porter][Browser] Delivery provider loaded", { provider: result.provider });
        }
      })
      .catch((error: any) => {
        console.error("[Porter][Browser] Provider lookup failed; using Porter default", {
          errorName: String(error?.name ?? "Error"),
        });
        if (active) setDeliveryProvider("porter");
      });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!selectedOrder?._id) return;
    const refreshed = orders.find((order) => String(order._id) === String(selectedOrder._id));
    if (!refreshed?.porterDispatch) return;
    if (JSON.stringify(refreshed.porterDispatch) !== JSON.stringify(selectedOrder.porterDispatch ?? null)) {
      setSelectedOrder((current: any) => current
        ? { ...current, porterDispatch: refreshed.porterDispatch }
        : current);
    }
  }, [orders, selectedOrder?._id, selectedOrder?.porterDispatch]);
  useEffect(() => {
    setPorterTrackingReference(String(selectedOrder?.porterDispatch?.trackingReference ?? ""));
  }, [selectedOrder?._id]);

  // Clear the delivery-date range filter when leaving the "All Orders" tab —
  // it only applies there, so stale values shouldn't bleed into other tabs.
  useEffect(() => {
    if (activeTab !== "all") {
      setDateFrom("");
      setDateTo("");
    }
  }, [activeTab]);

  useEffect(() => {
    const id = setInterval(() => { load(true); loadStats(); }, 5000);
    return () => clearInterval(id);
  }, [load, loadStats]);

  // ── Auto-promote "other day" orders when the date rolls over ─────────────
  // Every 30 s, check if the IST calendar date has changed since the last
  // check. When it does, refresh stats and switch from "otherday" → "current"
  // so that orders scheduled for the new "today" appear immediately.
  useEffect(() => {
    let lastDate = getTodayIST();
    const id = setInterval(() => {
      const today = getTodayIST();
      if (today !== lastDate) {
        lastDate = today;
        loadStats();
        setActiveTab((tab) => (tab === "otherday" ? "current" : tab));
      }
    }, 30_000);
    return () => clearInterval(id);
  }, [loadStats]);

  const handleStatusUpdate = async (
    targetOrder: any = selectedOrder,
    requestedStatus: string = editStatus,
    forcePorterReset = false,
  ) => {
    const orderToUpdate = targetOrder;
    const nextStatus = requestedStatus;
    if (!orderToUpdate || !nextStatus) return;
    if (forcePorterReset) {
      if (nextStatus !== "pending" || adminScope.role !== "master_admin") return;
      const orderCount = Math.max(1, Number(orderToUpdate.porterDispatch?.orderCount) || 1);
      const confirmed = window.confirm(
        `Force ${orderToUpdate.orderId ? `#${orderToUpdate.orderId}` : "this order"} back to Pending while Porter is running?\n\n` +
        `This cancels the ${orderCount > 1 ? `merged ${orderCount}-order ` : ""}Porter job and requests the Windows worker to stop. ` +
        `If a booking was already submitted on the phone, retrying may create a duplicate. Continue only if you have verified that no booking was submitted.`,
      );
      if (!confirmed) return;
    }
    if (isFtwPaymentOnHold(orderToUpdate)) {
      toast({ title: "Payment pending", description: "This FTW order is on hold until payment is completed.", variant: "destructive" });
      return;
    }

    // When cancelling via the status dropdown, open the reason dialog instead of
    // submitting directly — cancellation reason is required for the WhatsApp message.
    if (nextStatus === "cancelled") {
      setRejectingOrder(orderToUpdate);
      setRejectReason("");
      return;
    }

    // When marking as delivered, prompt for payment collection unless already fully paid.
    if (nextStatus === "delivered" && !isFullyPaidStatus(orderToUpdate.paymentStatus)) {
      const total = Number(orderToUpdate.total) > 0
        ? Number(orderToUpdate.total)
        : orderTotal(orderToUpdate.items);
      const alreadyPaid = Number(orderToUpdate.paidAmount) || 0;
      const due = Math.max(0, total - alreadyPaid);
      setSelectedOrder(orderToUpdate);
      setEditStatus("delivered");
      setDeliverPayStatus("paid");
      setDeliverPayEntries([
        { mode: "cash", amount: String(due), reference: "" },
      ]);
      setDeliverPayOpen(true);
      return;
    }

    setSavingStatus(true);
    try {
      const _waTemplateHint = (status: string): string => {
        if (status === "confirmed") return "fishtokri_order_confirmed";
        if (status === "out_for_delivery") {
          const mode = String(orderToUpdate.paymentMode ?? "").trim().toLowerCase();
          const isCashMode = mode === "cod" || mode === "cash" || mode === "";
          const dueAmount = Number(orderToUpdate.dueAmount ?? 0);
          return (isCashMode && dueAmount > 0)
            ? "fishtokri_out_for_delivery_cod_new"
            : "fishtokri_out_for_delivery";
        }
        if (status === "cancelled") return "fishtokri_order_cancelled";
        return "";
      };
      const waTemplate = _waTemplateHint(nextStatus);
      console.log(
        `[WhatsApp] Status change triggered → orderId=${orderToUpdate.orderId || orderToUpdate._id} ` +
        `customer=${orderToUpdate.customerName} phone=${orderToUpdate.phone} ` +
        `${orderToUpdate.status} → ${nextStatus}` +
        (waTemplate ? ` | WA template: ${waTemplate}` : " | no WA notification")
      );
      const updateResult = await apiFetch(`/api/orders/${orderToUpdate._id}`, {
        method: "PUT",
        body: JSON.stringify({
          status: nextStatus,
          ...(forcePorterReset ? { forcePorterReset: true } : {}),
        }),
      });
      logBorzoDispatchResult(String(orderToUpdate.orderId || orderToUpdate._id), updateResult.borzo);
      if (updateResult.borzo && !updateResult.borzo.success) {
        console.error(`[Borzo] ${orderToUpdate.orderId || orderToUpdate._id} was confirmed locally, but Borzo did not accept the order.`);
      }
      const movedOutOfDelivered =
        orderToUpdate.status === "delivered" &&
        nextStatus !== "delivered" &&
        nextStatus !== "cancelled";
      const borzoFailed = updateResult.borzo && !updateResult.borzo.success;
      const borzoWasSent = updateResult.borzo?.status === "sent";
      toast({
        title: borzoFailed ? "Order confirmed; Borzo submission failed" : "Order status updated",
        description: borzoFailed
          ? updateResult.borzo.error?.message ?? updateResult.borzo.message ?? "Check the browser console for Borzo details."
          : borzoWasSent
            ? `Borzo accepted order ${updateResult.borzo.borzoOrderId ?? ""} (status: ${updateResult.borzo.borzoOrderStatus ?? "new"}).`
            : movedOutOfDelivered
              ? "Previous payment info was cleared. Re-record payment when delivered again."
              : nextStatus === "pending" && deliveryProvider === "porter"
                ? updateResult.porterReset?.workerStopRequested === true
                  ? `Force update applied. ${Number(updateResult.porterReset?.orderCount) || 1} order(s) returned to Pending and the Windows worker was asked to stop. Verify the phone before retrying.`
                  : Number(updateResult.porterReset?.orderCount) > 1
                  ? `${updateResult.porterReset.orderCount} orders in the merged Porter booking were returned to Pending. Select them again to restart the route.`
                  : "Porter status reset. Accept again to start a fresh phone run."
                : undefined,
        ...(borzoFailed ? { variant: "destructive" as const } : {}),
      });
      setSelectedOrder((o: any) => {
        if (!o || String(o._id) !== String(orderToUpdate._id)) return o;
        const next: any = {
          ...o,
          status: nextStatus,
          ...(updateResult.order?.borzoDispatch ? { borzoDispatch: updateResult.order.borzoDispatch } : {}),
        };
        if (nextStatus === "pending") delete next.porterDispatch;
        if (movedOutOfDelivered) {
          const totalAmt = Number(o?.total) > 0 ? Number(o.total) : orderTotal(o?.items);
          next.payments = [];
          next.paymentStatus = "unpaid";
          next.paidAmount = 0;
          next.paymentMode = "";
          next.dueAmount = totalAmt;
        }
        return next;
      });
      load();
      loadStats();
    } catch (err: any) {
      if (nextStatus === "confirmed") {
        console.error(
          `[Borzo] Confirmation request for ${orderToUpdate.orderId || orderToUpdate._id} failed before a result was received. Check the order and matching Borzo account before retrying.`,
          err,
        );
      }
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally { setSavingStatus(false); }
  };

  const deliverPayPaidTotal = useMemo(
    () => deliverPayEntries.reduce((s, p) => s + (Number(p.amount) || 0), 0),
    [deliverPayEntries]
  );

  const handleDeliverWithPayment = async () => {
    if (!selectedOrder) return;
    const orderTotalAmount = Number(selectedOrder.total) > 0
      ? Number(selectedOrder.total)
      : orderTotal(selectedOrder.items);
    const existingPaid = Number(selectedOrder.paidAmount) || 0;
    const existingPayments: any[] = Array.isArray(selectedOrder.payments) ? selectedOrder.payments : [];
    const remainingDue = Math.max(0, orderTotalAmount - existingPaid);

    // This order is already fully settled — don't allow collecting (and duplicating) another payment.
    if (remainingDue <= 0 && deliverPayStatus !== "unpaid") {
      setSavingStatus(true);
      try {
        await apiFetch(`/api/orders/${selectedOrder._id}`, { method: "PUT", body: JSON.stringify({ status: "delivered" }) });
        toast({ title: "Marked as delivered", description: "Order was already fully paid — no new payment recorded." });
        setSelectedOrder((o: any) => ({ ...o, status: "delivered" }));
        setDeliverPayOpen(false);
        load();
        loadStats();
      } catch (err: any) {
        toast({ title: "Error", description: err.message, variant: "destructive" });
      } finally {
        setSavingStatus(false);
      }
      return;
    }

    if (deliverPayStatus !== "unpaid") {
      const validEntries = deliverPayEntries.filter((p) => p.mode && Number(p.amount) > 0);
      if (validEntries.length === 0) {
        toast({ title: "Add payment details", description: "Enter at least one payment with mode and amount.", variant: "destructive" });
        return;
      }
    }

    const newEntries = deliverPayStatus === "unpaid"
      ? []
      : deliverPayEntries.filter((p) => p.mode && Number(p.amount) > 0).map((p) => ({
          mode: p.mode,
          amount: Number(p.amount) || 0,
          reference: p.reference?.trim() || "",
        }));
    const mergedPayments = [...existingPayments, ...newEntries];

    // Wallet adjustment: difference between what was collected and what was outstanding.
    // Positive = credit customer wallet (overpaid). Negative = debit customer wallet (underpaid).
    const walletAdjustment = deliverPayStatus === "unpaid" ? 0 : (deliverPayPaidTotal - remainingDue);

    setSavingStatus(true);
    try {
      const payload: any = {
        status: "delivered",
        paymentStatus: deliverPayStatus === "unpaid" ? "unpaid" : "paid",
        paidAmount: deliverPayStatus === "unpaid" ? existingPaid : orderTotalAmount,
        paymentMode: mergedPayments[0]?.mode,
        payments: mergedPayments,
        ...(walletAdjustment !== 0 ? { walletAdjustment } : {}),
      };
      await apiFetch(`/api/orders/${selectedOrder._id}`, { method: "PUT", body: JSON.stringify(payload) });
      const walletMsg = walletAdjustment > 0
        ? ` ₹${walletAdjustment.toFixed(0)} credited to customer wallet.`
        : walletAdjustment < 0
        ? ` ₹${Math.abs(walletAdjustment).toFixed(0)} debited from customer wallet.`
        : "";
      toast({ title: "Marked as delivered", description: deliverPayStatus === "paid" ? `Payment recorded.${walletMsg}` : "No payment recorded." });
      setSelectedOrder((o: any) => ({
        ...o,
        status: "delivered",
        paymentStatus: deliverPayStatus === "unpaid" ? "unpaid" : "paid",
        paidAmount: deliverPayStatus === "unpaid" ? existingPaid : orderTotalAmount,
        dueAmount: deliverPayStatus === "unpaid" ? remainingDue : 0,
        payments: mergedPayments,
      }));
      setDeliverPayOpen(false);
      load();
      loadStats();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setSavingStatus(false);
    }
  };

  const updateLocalPorterOrder = useCallback((orderId: string, result: any) => {
    const dispatch = result?.order?.porterDispatch;
    if (!dispatch) return;
    setOrders((current) => current.map((order) =>
      String(order._id) === orderId ? { ...order, porterDispatch: dispatch } : order,
    ));
    setSelectedOrder((current: any) =>
      current && String(current._id) === orderId
        ? { ...current, porterDispatch: dispatch }
        : current,
    );
  }, []);

  const resumePorterQueue = async () => {
    if (adminScope.role !== "master_admin") {
      toast({
        title: "Master Admin required",
        description: "Only a Master Admin can resume the Porter queue after Stop.",
        variant: "destructive",
      });
      return false;
    }
    let status = porterQueueStatus;
    if (!status) status = await refreshPorterQueueStatus();
    if (!status) {
      toast({
        title: "Could not check Porter queue",
        description: "Refresh Orders or open Porter Setup and check the worker connection.",
        variant: "destructive",
      });
      return false;
    }
    if (!status.automationQueuePaused) return true;
    if (status.automationActive) {
      toast({
        title: "Porter is still stopping",
        description: "Wait for the worker to confirm the previous automation has stopped.",
        variant: "destructive",
      });
      return false;
    }
    if (
      !status.workerOnline ||
      !status.desiredWorkerRunning ||
      !status.scrcpyActive ||
      !status.phoneConnected ||
      !status.workerSupportsScriptCancel
    ) {
      toast({
        title: "Porter worker is not ready",
        description: "Keep the updated Windows worker and phone connected before resuming the queue.",
        variant: "destructive",
      });
      return false;
    }
    if (!window.confirm(
      "The Porter queue is paused after Stop. Return the phone to Porter Home and verify the previous booking was not submitted before resuming. The oldest queued job will start next.",
    )) return false;

    setResumingPorterQueue(true);
    try {
      await apiFetch("/api/porter-jobs/setup/resume", { method: "POST" });
      await refreshPorterQueueStatus();
      toast({
        title: "Porter queue resumed",
        description: "The oldest queued booking will start on the connected phone.",
      });
      return true;
    } catch (error: any) {
      toast({
        title: "Could not resume Porter queue",
        description: error.message || "Check Porter Setup and retry.",
        variant: "destructive",
      });
      await refreshPorterQueueStatus();
      return false;
    } finally {
      setResumingPorterQueue(false);
    }
  };

  const retryPorterJob = async (order: any) => {
    const jobId = String(order?.porterDispatch?.jobId ?? "");
    if (!jobId) return;
    if (!(await resumePorterQueue())) return;
    const orderId = String(order.orderId ?? order._id ?? "");
    console.info("[Porter][Browser] Retry requested", { orderId, jobId });
    setPorterActionJobId(jobId);
    try {
      const result = await apiFetch(`/api/porter-jobs/${encodeURIComponent(jobId)}/retry`, { method: "POST" });
      updateLocalPorterOrder(String(order._id), result);
      const status = String(result?.job?.status ?? "");
      console.info("[Porter][Browser] Retry response", {
        orderId,
        jobId,
        status,
        attempts: Number(result?.job?.attempts ?? 0),
      });
      toast({
        title: status === "queued" ? "Porter job queued again" : "Porter job still needs attention",
        description: status === "queued"
          ? "The PC worker will retry this booking."
          : result?.job?.errorMessage || "Check the saved delivery details.",
        ...(status !== "queued" ? { variant: "destructive" as const } : {}),
      });
      await load(true);
    } catch (error: any) {
      console.error("[Porter][Browser] Retry request failed", {
        orderId,
        jobId,
        errorName: String(error?.name ?? "Error"),
      });
      toast({ title: "Could not retry Porter job", description: error.message, variant: "destructive" });
    } finally {
      setPorterActionJobId("");
    }
  };

  const cancelPorterJob = async (order: any) => {
    const jobId = String(order?.porterDispatch?.jobId ?? "");
    if (!jobId) return;
    const jobStatus = String(order?.porterDispatch?.status ?? "");
    const stoppingRunningWorker = jobStatus === "running";
    if (!["queued", "running"].includes(jobStatus)) return;
    if (stoppingRunningWorker && adminScope.role !== "master_admin") {
      toast({ title: "Master Admin required", description: "Only a Master Admin can force-stop the Windows Porter worker.", variant: "destructive" });
      return;
    }
    const confirmed = window.confirm(stoppingRunningWorker
      ? "Stop only this running Porter automation and keep the Windows worker and phone connected? All orders in this job will return to Pending. After the worker confirms the stop, the queue will resume automatically and start the oldest queued job on the current phone screen. Stop does not return the phone to Home or undo a booking already submitted. Continue only if no booking was submitted and the phone is ready for the next job."
      : "Remove this Porter job from the queue? It will not be sent to the phone, and all selected orders will return to Pending.");
    if (!confirmed) return;

    console.info("[Porter][Browser] Stop requested", { jobId, jobStatus });
    setPorterActionJobId(jobId);
    try {
      const result = await apiFetch(`/api/porter-jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
      const workerStopRequested = result?.workerStopRequested === true;
      const automationCancelRequested = result?.automationCancelRequested === true;
      const affectedOrderCount = Math.max(1, Number(result?.affectedOrderCount) || 1);
      const affectedOrdersLabel = `${affectedOrderCount} ${affectedOrderCount === 1 ? "order" : "orders"}`;
      console.info("[Porter][Browser] Stop response", {
        jobId,
        status: String(result?.job?.status ?? result?.order?.porterDispatch?.status ?? "unknown"),
        affectedOrderCount,
        workerStopRequested,
        automationCancelRequested,
      });
      toast({
        title: automationCancelRequested
          ? "Automation stopped; phone connection kept open"
          : "Job removed; orders returned to Pending",
        description: automationCancelRequested
          ? `${affectedOrdersLabel} returned to Pending. The queue will resume automatically after the Windows worker acknowledges the stop. If it remains paused, use Resume queue here or in Porter Setup.`
          : `${affectedOrdersLabel} returned to Pending and can be selected for a new merge.`,
      });
      await Promise.all([load(true), refreshPorterQueueStatus()]);
    } catch (error: any) {
      console.error("[Porter][Browser] Stop request failed", {
        jobId,
        errorName: String(error?.name ?? "Error"),
      });
      toast({ title: "Could not stop Porter job", description: error.message, variant: "destructive" });
      await load(true);
    } finally {
      setPorterActionJobId("");
    }
  };

  const markPorterJobBooked = async (order: any) => {
    const jobId = String(order?.porterDispatch?.jobId ?? "");
    if (!jobId) return;
    const orderId = String(order.orderId ?? order._id ?? "");
    console.info("[Porter][Browser] Mark booked requested", { orderId, jobId });
    setPorterActionJobId(jobId);
    try {
      const result = await apiFetch(`/api/porter-jobs/${encodeURIComponent(jobId)}/booked`, {
        method: "POST",
        body: JSON.stringify({ trackingReference: porterTrackingReference }),
      });
      updateLocalPorterOrder(String(order._id), result);
      console.info("[Porter][Browser] Mark booked response", {
        orderId,
        jobId,
        status: String(result?.job?.status ?? result?.order?.porterDispatch?.status ?? "unknown"),
        hasTrackingReference: Boolean(porterTrackingReference.trim()),
      });
      setPorterTrackingReference("");
      toast({ title: "Porter booking marked as booked" });
      await load(true);
    } catch (error: any) {
      console.error("[Porter][Browser] Mark booked request failed", {
        orderId,
        jobId,
        errorName: String(error?.name ?? "Error"),
      });
      toast({ title: "Could not mark Porter booking", description: error.message, variant: "destructive" });
    } finally {
      setPorterActionJobId("");
    }
  };

  const acceptOrder = async (order: any, overrideSubHubId?: string, overrideSubHubName?: string) => {
    if (deliveryProvider === "porter" && batchSelectedIds.length > 1) {
      console.warn("[Porter][Browser] Individual Accept blocked while multiple orders are selected for a merge.", {
        selectedCount: batchSelectedIds.length,
      });
      toast({
        title: "Multiple orders are selected",
        description: "Use “Queue merged Porter booking” to accept them as one multi-stop route, or clear the selection to accept one order.",
        variant: "destructive",
      });
      return;
    }
    if (isFutureScheduledOrder(order)) {
      toast({
        title: isFuturePreorderOrder(order) ? "Preorder" : "Next Day Order",
        description: "This order can be accepted after its delivery date begins.",
        variant: "destructive",
      });
      return;
    }
    if (isFtwPaymentOnHold(order)) return;
    // If the order has no sub-hub yet, pause and show the sub-hub picker.
    const resolvedSubHubId = overrideSubHubId ?? order.subHubId ?? "";
    if (!resolvedSubHubId) {
      // Fetch available sub-hubs so the picker has options.
      setLoadingAcceptSubHubs(true);
      setPendingAcceptOrder(order);
      setAcceptPickSubHubId("");
      setAcceptPickSubHubs([]);
      try {
        // Use sub-hubs already loaded for the new-order form if available, otherwise fetch all.
        if (subHubs.length > 0) {
          setAcceptPickSubHubs(subHubs.map((h: any) => ({ id: String(h.id ?? h._id), name: h.name ?? "" })));
        } else {
          const superRes = await apiFetch("/api/super-hubs");
          const allSubs: { id: string; name: string }[] = [];
          for (const sh of superRes.superHubs ?? []) {
            const subRes = await apiFetch(`/api/super-hubs/${sh._id ?? sh.id}/sub-hubs`);
            for (const sub of subRes.subHubs ?? []) {
              allSubs.push({ id: String(sub.id ?? sub._id), name: sub.name ?? "" });
            }
          }
          setAcceptPickSubHubs(allSubs);
        }
      } catch {
        // If fetch fails, still show dialog — admin can't pick but we surface the issue.
      } finally {
        setLoadingAcceptSubHubs(false);
      }
      return;
    }

    const isPorter = !!order.isExpress || order.scheduleType === "express";
    if (deliveryProvider === "porter" && isPorter && !(await resumePorterQueue())) return;
    const orderId = String(order._id);
    setAcceptingId(orderId);
    try {
      const payload: Record<string, any> = { status: "confirmed" };
      if (isPorter) {
        payload.assignedDeliveryPersonId = "porter_delivery";
        payload.assignedDeliveryPersonName = "Porter Delivery";
      }
      if (overrideSubHubId) {
        payload.subHubId = overrideSubHubId;
        payload.subHubName = overrideSubHubName ?? "";
      }
      console.info("[Orders][Browser] Accept request started", {
        orderId: String(order.orderId || orderId),
        deliveryProvider,
      });
      const updateResult = await apiFetch(`/api/orders/${orderId}`, { method: "PUT", body: JSON.stringify(payload) });
      logBorzoDispatchResult(String(order.orderId || orderId), updateResult.borzo);
      if (updateResult.borzo && !updateResult.borzo.success) {
        console.error(`[Borzo] ${order.orderId || orderId} was confirmed locally, but Borzo did not accept the order.`);
      }
      const borzoFailed = updateResult.borzo && !updateResult.borzo.success;
      const borzoWasSent = updateResult.borzo?.status === "sent";
      const porterDispatch = updateResult.order?.porterDispatch;
      const porterFailed = deliveryProvider === "porter" && porterDispatch?.status === "failed";
      const porterQueued = deliveryProvider === "porter" && porterDispatch?.status === "queued";
      if (deliveryProvider === "porter") {
        console.info("[Porter][Browser] Accept response", {
          orderId: String(order.orderId || orderId),
          jobId: String(porterDispatch?.jobId ?? ""),
          jobStatus: String(porterDispatch?.status ?? "not-queued"),
          errorCategory: porterFailed
            ? String(porterDispatch?.errorMessage ?? "validation-failed").slice(0, 120)
            : undefined,
        });
      }
      toast({
        title: borzoFailed
          ? "Order confirmed; Borzo submission failed"
          : porterFailed
            ? "Order accepted; Porter needs attention"
            : "Order accepted",
        description: borzoFailed
          ? updateResult.borzo.error?.message ?? updateResult.borzo.message ?? "Check the browser console for Borzo details."
          : borzoWasSent
            ? `Borzo accepted order ${updateResult.borzo.borzoOrderId ?? ""} (status: ${updateResult.borzo.borzoOrderStatus ?? "new"}).`
            : porterFailed
              ? porterDispatch.errorMessage || "The Porter job failed validation."
              : porterQueued
                ? "Porter job queued. The PC worker will fill the booking; you will review and submit it on the phone."
            : isPorter
              ? "Status set to Confirmed and assigned to Porter Delivery."
              : "Status set to Confirmed.",
        ...(borzoFailed ? { variant: "destructive" as const } : {}),
      });
      setOrders((prev) => prev.map((o) => String(o._id) === orderId ? {
        ...o,
        ...payload,
        ...(updateResult.order?.borzoDispatch ? { borzoDispatch: updateResult.order.borzoDispatch } : {}),
        ...(porterDispatch ? { porterDispatch } : {}),
      } : o));
      if (porterDispatch) {
        setSelectedOrder((current: any) =>
          current && String(current._id) === orderId
            ? { ...current, porterDispatch }
            : current,
        );
      }
      loadStats();
    } catch (err: any) {
      console.error("[Orders][Browser] Accept request failed", {
        orderId: String(order.orderId || orderId),
        errorName: String(err?.name ?? "Error"),
      });
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setAcceptingId(null);
    }
  };

  const confirmOrdersAsBorzoBatch = async () => {
    const selected = orders.filter((order) => batchSelectedIds.includes(String(order._id)));
    if (selected.length < 2) {
      toast({ title: "Select at least two orders", description: "Choose two or more eligible paid delivery orders." });
      return;
    }
    const invalidSelection = selected.find((order) => borzoBatchIneligibility(order));
    if (invalidSelection) {
      toast({
        title: "Orders are no longer eligible",
        description: borzoBatchIneligibility(invalidSelection),
        variant: "destructive",
      });
      setBatchSelectedIds([]);
      await load();
      return;
    }
    if (selected.some((order) => borzoBatchGroupKey(order) !== borzoBatchGroupKey(selected[0]))) {
      toast({
        title: "Orders must share a delivery window",
        description: "Select orders from the same sub-hub, delivery date, and time window.",
        variant: "destructive",
      });
      return;
    }

    const documentIds = selected.map((order) => String(order._id));
    const orderNumbers = selected.map((order) => String(order.orderId || order._id));
    setBatchSubmitting(true);
    console.group(`[Borzo batch] Preparing one route for ${orderNumbers.length} orders`);
    console.info("Selected orders:", selected.map((order) => ({
      orderId: order.orderId,
      customer: order.customerName,
      phone: order.phone,
      deliveryAddress: order.address,
      deliveryAddressDetail: order.deliveryAddressDetail,
      subHub: order.subHubName,
      deliveryDate: order.deliveryDate,
      timeslotStart: order.timeslotStart,
      timeslotEnd: order.timeslotEnd,
      total: order.total,
      paymentStatus: order.paymentStatus,
    })));
    console.groupEnd();

    try {
      const result = await apiFetch("/api/orders/borzo-batch", {
        method: "POST",
        body: JSON.stringify({ orderIds: documentIds }),
      });
      logBorzoDispatchResult(
        `Batch ${result.batchId ?? ""} (${(result.sourceOrderIds ?? orderNumbers).join(", ")})`,
        result.borzo,
      );

      if (!result.borzo?.success) {
        const uncertain = result.borzo?.status === "unknown";
        console.error(
          `[Borzo batch] ${orderNumbers.join(", ")} were not confirmed because the single route was not accepted.`,
          result.borzo?.error,
        );
        if (uncertain) setBatchSelectedIds([]);
        await load();
        loadStats();
        toast({
          title: uncertain ? "Borzo result is uncertain" : "Borzo did not accept the batch",
          description: uncertain
            ? "Check the matching Borzo account before retrying. The selected orders remain unconfirmed."
            : result.borzo?.error?.message ?? "The orders remain pending; check the browser console for details.",
          variant: "destructive",
        });
        return;
      }

      const confirmationFailures: Array<{ orderId: string; error: string }> = [];
      const locallyConfirmed: string[] = [];
      for (let index = 0; index < documentIds.length; index += 1) {
        const documentId = documentIds[index];
        try {
          await apiFetch(`/api/orders/${encodeURIComponent(documentId)}`, {
            method: "PUT",
            body: JSON.stringify({ status: "confirmed" }),
          });
          locallyConfirmed.push(orderNumbers[index]);
        } catch (error: any) {
          confirmationFailures.push({
            orderId: orderNumbers[index],
            error: error?.message ?? "Local confirmation failed",
          });
        }
      }

      console.info("[Borzo batch] Local order confirmation results:", {
        batchId: result.batchId,
        borzoOrderId: result.borzo.borzoOrderId,
        confirmed: locallyConfirmed,
        failed: confirmationFailures,
        note: "The Borzo route was created once for the batch; retry local confirmation individually if needed. The saved batch dispatch prevents duplicate courier orders.",
      });
      setBatchSelectedIds([]);
      await load();
      loadStats();
      if (confirmationFailures.length > 0) {
        toast({
          title: "Borzo route created; some orders need confirmation",
          description: `${locallyConfirmed.length} confirmed; ${confirmationFailures.length} could not be updated. Use each order’s Accept button to retry local confirmation; no second Borzo job will be created.`,
          variant: "destructive",
        });
      } else {
        toast({
          title: "Orders confirmed as one Borzo route",
          description: `${orderNumbers.length} orders were sent together. Borzo route ${result.borzo.borzoOrderId ?? ""} has one pickup and separate customer stops.`,
        });
      }
    } catch (error: any) {
      console.error("[Borzo batch] Batch request failed before a result was received.", {
        orderIds: orderNumbers,
        error,
      });
      const message = error?.message ?? "The batch request failed.";
      const uncertain = /check the Borzo|uncertain|before retrying|result could not/i.test(message);
      if (uncertain) {
        setBatchSelectedIds([]);
        await load();
      }
      toast({
        title: uncertain ? "Check Borzo before retrying" : "Batch dispatch failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setBatchSubmitting(false);
    }
  };

  const mergeOrdersIntoPorterRun = async () => {
    const selected = batchSelectedIds
      .map((id) => orders.find((order) => String(order._id) === id))
      .filter(Boolean) as any[];
    if (selected.length < 2) {
      toast({ title: "Select at least two orders", description: "Choose two or more pending delivery orders with valid Porter details." });
      return;
    }
    const invalidSelection = selected.find((order) => porterBatchIneligibility(order));
    if (invalidSelection) {
      toast({
        title: "Orders are no longer eligible",
        description: porterBatchIneligibility(invalidSelection),
        variant: "destructive",
      });
      setBatchSelectedIds([]);
      await load();
      return;
    }
    const pickupSubHubId = String(selected[0]?.subHubId ?? "").trim();
    if (!pickupSubHubId || selected.some((order) => String(order?.subHubId ?? "").trim() !== pickupSubHubId)) {
      toast({
        title: "Orders need one pickup sub-hub",
        description: "Select pending delivery orders from the same sub-hub. Different delivery dates and times are allowed.",
        variant: "destructive",
      });
      return;
    }
    const orderIds = selected.map((order) => String(order._id));
    const orderNumbers = selected.map((order) => String(order.orderId || order._id));
    const clientTraceId = crypto.randomUUID();
    if (!(await resumePorterQueue())) return;
    setBatchSubmitting(true);
    try {
      console.info("[Porter][Browser] Merge submitted", {
        clientTraceId,
        selectedCount: orderIds.length,
        orderRefs: orderNumbers,
      });
      const result = await apiFetch("/api/porter-jobs/merge", {
        method: "POST",
        headers: { "X-Porter-Trace-Id": clientTraceId },
        body: JSON.stringify({ orderIds }),
      });
      const returnedOrderIds = Array.isArray(result?.orders)
        ? result.orders.map((order: any) => String(order?._id ?? ""))
        : [];
      const jobOrderCount = Number(result?.job?.orderCount);
      const hasAllSelectedOrders = orderIds.every((id) => returnedOrderIds.includes(id));
      console.info("[Porter][Browser] Merge response received", {
        clientTraceId,
        selectedCount: orderIds.length,
        jobId: String(result?.job?.id ?? ""),
        jobStatus: String(result?.job?.status ?? "unknown"),
        jobOrderCount,
        returnedOrderCount: returnedOrderIds.length,
        containsAllSelectedOrders: hasAllSelectedOrders,
      });
      if (
        jobOrderCount !== orderIds.length ||
        returnedOrderIds.length !== orderIds.length ||
        !hasAllSelectedOrders
      ) {
        setBatchSelectedIds([]);
        await load();
        throw new Error(
          `The server returned ${Number.isFinite(jobOrderCount) ? jobOrderCount : "an unknown number of"} orders for a ${orderIds.length}-order merge. Refresh Orders and check each Porter status before retrying.`,
        );
      }
      setBatchSelectedIds([]);
      await load();
      loadStats();
      toast({
        title: "Merged Porter booking queued",
        description: `${orderNumbers.length} orders were accepted as one Porter booking with ${orderNumbers.length} customer stops. The phone flow will stop at Review Booking for you to check.`,
      });
    } catch (error: any) {
      console.error("[Porter][Browser] Merge request failed", {
        clientTraceId,
        selectedCount: orderIds.length,
        orderRefs: orderNumbers,
        message: String(error?.message ?? "Request failed").slice(0, 300),
        errorName: String(error?.name ?? "Error"),
      });
      toast({
        title: "Could not merge Porter orders",
        description: error?.message ?? "Refresh the list and try again.",
        variant: "destructive",
      });
      await load();
      loadStats();
    } finally {
      setBatchSubmitting(false);
    }
  };

  const submitReject = async () => {
    if (!rejectingOrder) return;
    if (isFtwPaymentOnHold(rejectingOrder)) {
      toast({ title: "Payment pending", description: "This FTW order cannot be rejected before payment is completed.", variant: "destructive" });
      return;
    }
    const reason = rejectReason.trim();
    if (!reason) {
      toast({ title: "Reason required", description: "Please enter a reason for cancellation.", variant: "destructive" });
      return;
    }
    const orderId = String(rejectingOrder._id);
    setConfirmingReject(true);
    try {
      console.log(
        `[WhatsApp] submitReject → orderId=${rejectingOrder.orderId || orderId} customer=${rejectingOrder.customerName} phone=${rejectingOrder.phone} ` +
        `→ cancelled | WA template: fishtokri_order_cancelled | reason="${reason}"`
      );
      await apiFetch(`/api/orders/${orderId}`, {
        method: "PUT",
        body: JSON.stringify({ status: "cancelled", cancellationReason: reason }),
      });
      toast({ title: "Order cancelled", description: "Order has been cancelled." });
      setOrders((prev) => prev.map((o) => String(o._id) === orderId ? { ...o, status: "cancelled", cancellationReason: reason } : o));
      // Keep the detail panel in sync if this order is currently open.
      setSelectedOrder((o: any) => o && String(o._id) === orderId ? { ...o, status: "cancelled", cancellationReason: reason } : o);
      setEditStatus("cancelled");
      setRejectingOrder(null);
      setRejectReason("");
      load();
      loadStats();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setConfirmingReject(false);
    }
  };

  const inlineAssign = async (orderId: string, personId: string) => {
    const targetOrder = orders.find((order) => String(order._id) === orderId);
    if (isFtwPaymentOnHold(targetOrder)) return;
    setInlineAssigningId(orderId);
    try {
      const person = deliveryPersons.find((p) => p.id === personId);
      const payload = personId
        ? { assignedDeliveryPersonId: personId, assignedDeliveryPersonName: person?.name ?? "" }
        : { assignedDeliveryPersonId: "", assignedDeliveryPersonName: "" };
      const result = await apiFetch(`/api/orders/${orderId}`, { method: "PUT", body: JSON.stringify(payload) });
      const savedOrder = result?.order ?? {};
      toast({ title: personId ? `Assigned to ${person?.name}` : "Assignment removed" });
      setOrders((prev) => prev.map((o) => String(o._id) === orderId ? { ...o, ...payload, ...savedOrder } : o));
      if (selectedOrder && String(selectedOrder._id) === orderId) setSelectedOrder((o: any) => ({ ...o, ...payload, ...savedOrder }));
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally { setInlineAssigningId(null); }
  };

  const handleAssignDelivery = async () => {
    if (!selectedOrder) return;
    if (isFtwPaymentOnHold(selectedOrder)) return;
    setAssigningDelivery(true);
    const resolvedId = selectedDeliveryPersonId === "__none__" ? "" : selectedDeliveryPersonId;
    try {
      const person = deliveryPersons.find((p) => p.id === resolvedId);
      const payload = resolvedId
        ? { assignedDeliveryPersonId: resolvedId, assignedDeliveryPersonName: person?.name ?? "" }
        : { assignedDeliveryPersonId: "", assignedDeliveryPersonName: "" };
      const result = await apiFetch(`/api/orders/${selectedOrder._id}`, { method: "PUT", body: JSON.stringify(payload) });
      const savedOrder = result?.order ?? {};
      toast({ title: resolvedId ? `Assigned to ${person?.name}` : "Assignment removed" });
      setSelectedOrder((o: any) => ({ ...o, ...payload, ...savedOrder }));
      setOrders((prev) => prev.map((o) => String(o._id) === String(selectedOrder._id) ? { ...o, ...payload, ...savedOrder } : o));
      setSelectedDeliveryPersonId("");
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally { setAssigningDelivery(false); }
  };

  const populateCreateFormFromOrder = useCallback((o: any) => {
    setEditingOrderId(String(o._id));
    const ftwPaymentWasCompleted =
      isFtwOrder(o) && String(o.paymentStatus ?? "").trim().toLowerCase() === "completed";
    setPreservedFtwCompletedEditOrderId(ftwPaymentWasCompleted ? String(o._id) : "");
    // Restore the order mode before populating the shared POS form. The
    // default is "normal", which previously caused preorder edits to be saved
    // back as normal orders.
    setPosProductMode(String(o.orderType ?? "").toLowerCase() === "preorder" ? "preorder" : "normal");
    const savedNextDayOrder = o.nextDayOrder === true && String(o.deliveryDate ?? "").slice(0, 10) > getTodayIST();
    setNextDayOrder(savedNextDayOrder);
    setNextDayAutoEnabled(false);
    // Customer — if the order has a customerId, treat it as existing even if the
    // full customer list hasn't loaded yet (we'll re-resolve when it does).
    if (o.customerId) {
      const existing = (allCustomers ?? []).find((c) => String(c.id) === String(o.customerId));
      setCustomerMode("existing");
      setChosenCustomer(existing ?? {
        id: String(o.customerId),
        name: o.customerName ?? "",
        phone: o.phone ?? "",
        email: o.email ?? "",
        addresses: Array.isArray(o.customerAddresses) ? o.customerAddresses : [],
      });
      // Always fetch fresh customer data so the wallet balance shown in the edit
      // form reflects the current balance (e.g. after a prior wallet refund).
      apiFetch(`/api/customers/${o.customerId}`)
        .then((d) => {
          if (d?.customer) setChosenCustomer((current: any) =>
            String(current?.id ?? "") === String(o.customerId) ? d.customer : current);
        })
        .catch(() => {});
    } else {
      setCustomerMode("new");
      setNewCustomer({
        name: o.customerName ?? "",
        phone: o.phone ?? "",
        email: o.email ?? "",
        dateOfBirth: "",
      });
    }
    // Hub — flag the effects to preserve our pre-populated sub-hub / products / coupons.
    skipSubHubResetRef.current = true;
    skipMenuResetRef.current = true;
    // Seed the sub-hubs list with the order's sub-hub so the Select can render its label
    // immediately, before the async fetch returns the full list.
    if (o.subHubId) {
      setSubHubs((prev) => {
        if (prev.some((h: any) => String(h.id) === String(o.subHubId))) return prev;
        return [{ id: String(o.subHubId), name: o.subHubName ?? "Selected sub-hub", location: "" }, ...prev];
      });
    }
    setSelectedSuperHubId(o.superHubId ?? "");
    setSelectedSubHubId(o.subHubId ?? "");
    // Items
    const products = (o.items ?? [])
      .filter((it: any) => it && it.productId)
      .map((it: any) => ({
        productId: String(it.productId),
        name: it.name ?? "",
        price: Number(it.basePrice ?? it.price) || 0,
        unit: it.unit ?? "",
        quantity: Number(it.quantity) || 0,
        cuttingMethods: Array.isArray(it.cuttingMethods) ? it.cuttingMethods.map((method: any) => String(method)) : [],
        ...(Array.isArray(it.addOns) ? {
          addOns: it.addOns.map((addOn: any) => ({
            addOnProductId: String(addOn?.addOnProductId ?? ""),
            isAddOn: true,
            name: String(addOn?.name ?? ""),
            description: String(addOn?.description ?? ""),
            price: Number(addOn?.price) || 0,
            quantity: Number(addOn?.quantity) || 1,
            unit: String(addOn?.unit ?? addOn?.weight ?? ""),
            weight: String(addOn?.weight ?? addOn?.unit ?? ""),
            imageUrl: String(addOn?.imageUrl ?? ""),
          })),
        } : {}),
        ...(Array.isArray(it.comboIncludes) ? {
          comboIncludes: it.comboIncludes.map((include: any) => ({
            productId: String(include?.productId ?? ""),
            label: String(include?.label ?? ""),
            quantity: Number(include?.quantity) || 1,
            cuttingMethods: Array.isArray(include?.cuttingMethods)
              ? include.cuttingMethods.map((method: any) => String(method))
              : [],
          })),
        } : {}),
        ...(it.inventoryBatchId ? {
          inventoryBatchId: String(it.inventoryBatchId),
          batchNumber: it.batchNumber,
          fishWeightKg: it.fishWeightKg != null ? Number(it.fishWeightKg) : undefined,
        } : {}),
        ...(Number(it.bulkWeightKg) > 0 ? {
          bulkWeightKg: Number(it.bulkWeightKg),
          bulkSourceWeightKg: Number(it.bulkSourceWeightKg) > 0 ? Number(it.bulkSourceWeightKg) : Number(it.bulkWeightKg),
          bulkPricePerKg: (Number(it.basePrice ?? it.price) || 0) / Number(it.bulkWeightKg),
          bulkBaseName: String(it.name ?? "").replace(/\s+\([^)]*\)\s*$/, ""),
          bulkWeightStepGrams: "",
          posWeightOverride: it.posWeightOverride === true,
        } : {}),
      }));
    const customs = (o.items ?? [])
      .filter((it: any) => it && !it.productId)
      .map((it: any) => ({
        name: it.name ?? "",
        price: String(it.price ?? ""),
        quantity: String(it.quantity ?? "1"),
        unit: it.unit ?? "",
      }));
    setSelectedProducts(products);
    setOrderItems(customs);
    // Delivery
    const dt = o.deliveryType === "takeaway" ? "takeaway" : "delivery";
    setOrderDeliveryType(dt);
    if (dt === "delivery") {
      const d = o.deliveryAddressDetail || {};
      setOrderAddressMode("new");
      setSelectedAddressIdx(null);
      setNewAddress({
        label: d.label ?? "Home",
        name: d.name ?? d.contactName ?? "",
        phone: d.phone ?? o.phone ?? "",
        building: [d.houseNo, d.building].filter(Boolean).join(", ") || d.building || "",
        street: d.street ?? "",
        area: d.cityArea ?? d.city ?? d.area ?? o.cityArea ?? o.deliveryArea ?? "",
        cityArea: d.cityArea ?? d.city ?? o.cityArea ?? d.area ?? o.deliveryArea ?? "",
        city: d.city ?? d.cityArea ?? o.cityArea ?? "",
        pincode: d.pincode ?? "",
        ...validAddressCoordinates(d),
      });
    }
    setOrderNotes(o.notes ?? "");
    // Coupons
    const couponIds = Array.isArray(o.couponIds) && o.couponIds.length
      ? o.couponIds.map((x: any) => String(x))
      : (Array.isArray(o.coupons) ? o.coupons.map((c: any) => String(c.id ?? c._id ?? "")).filter(Boolean) : []);
    setAppliedCouponIds(couponIds);
    // Payment
    const savedPaymentStatus = String(o.paymentStatus ?? "").trim().toLowerCase();
    const ps: "paid" | "partial" | "unpaid" = savedPaymentStatus === "completed"
      ? "paid"
      : ["paid", "partial", "unpaid"].includes(savedPaymentStatus)
        ? savedPaymentStatus as "paid" | "partial" | "unpaid"
        : "unpaid";
    setPaymentStatus(ps);
    const pays = Array.isArray(o.payments) ? o.payments : [];
    setPaymentEntries(pays.map((p: any) => ({
      mode: p.mode ?? "",
      amount: String(p.amount ?? ""),
      reference: p.reference ?? "",
    })));
    // Restore wallet toggle + main payment mode from saved payments
    const walletEntry = pays.find((p: any) => String(p.mode || "").toLowerCase() === "wallet");
    const nonWalletEntry = pays.find((p: any) => String(p.mode || "").toLowerCase() !== "wallet");
    const hadWallet = !!walletEntry;
    if (hadWallet) {
      const nonWalletMode = nonWalletEntry ? String(nonWalletEntry.mode || "").toLowerCase() : "cash";
      setMainPaymentMode((nonWalletMode === "upi" ? "upi" : "cash") as "upi" | "cash");
    }
    // Remember the wallet amount from the original order. The customer's balance
    // is already deducted, so we add this back when computing the effective
    // balance for the edit UI so the wallet checkbox stays visible.
    // Also record the original customer ID — the credit is only valid while the
    // same customer is selected; switching customers resets the effective balance.
    setEditingOrderWalletUsed(Number(o.walletUsed) || (walletEntry ? Number(walletEntry.amount) || 0 : 0));
    setEditingOrderCustomerId(o.customerId ? String(o.customerId) : "");
    // Set the skip-ref BEFORE setUseWallet so the effect that fires won't overwrite entries
    skipPaymentRecomputeRef.current = true;
    setUseWallet(hadWallet);
    setTakeawayUnpaid(dt === "takeaway" && ps === "unpaid");
    // Restore legacy scheduling only when that feature is explicitly enabled.
    setOrderScheduleType(DIRECT_ORDER_ONLY ? "instant" : "slot");
    setIsExpressOrder(!DIRECT_ORDER_ONLY && (!!o.isExpress || o.scheduleType === "express"));
    if (o.deliveryDate) setOrderDate(String(o.deliveryDate).slice(0, 10));
    setSelectedTimeslotId(!DIRECT_ORDER_ONLY && o.timeslotId ? String(o.timeslotId) : "");
    // Restore any Express/Porter charge override + extra discount.
    const savedDeliveryCharge = Number(o.deliveryCharge);
    setDeliveryChargeInput(savedDeliveryCharge > 0 ? String(savedDeliveryCharge) : "");
    const savedExtraDiscount = Number(o.extraDiscount);
    const savedExtraDiscountType = o.extraDiscountType === "percentage" ? "percentage" : "flat";
    setExtraDiscountType(savedExtraDiscountType);
    if (savedExtraDiscount > 0 && savedExtraDiscountType === "percentage") {
      // The API stores the calculated discount amount, while the edit control
      // expects the original percentage input. Reconstruct it from the saved
      // subtotal and coupon discount so the toggle and value remain equivalent.
      const savedSubtotal = Number(o.subtotal) || (o.items ?? []).reduce(
        (sum: number, item: any) => sum + (Number(item?.price) || 0) * (Number(item?.quantity) || 1) +
          (Array.isArray(item?.addOns)
            ? item.addOns.reduce((addOnSum: number, addOn: any) =>
              addOnSum + (Number(addOn?.price) || 0) * (Number(addOn?.quantity) || 1), 0)
            : 0),
        0,
      );
      const savedCouponDiscount = Math.max(0, (Number(o.discount) || 0) - savedExtraDiscount);
      const percentageBase = Math.max(0, savedSubtotal - savedCouponDiscount);
      const savedPercentage = percentageBase > 0
        ? Math.round((savedExtraDiscount / percentageBase) * 10000) / 100
        : 0;
      setExtraDiscount(savedPercentage > 0 ? String(savedPercentage) : "");
    } else {
      setExtraDiscount(savedExtraDiscount > 0 ? String(savedExtraDiscount) : "");
    }
  }, [allCustomers]);

  const openEditOrder = (o: any) => {
    populateCreateFormFromOrder(o);
    setLocation(`/orders/edit/${o._id}`);
  };

  // When the customers list finishes loading after we've already pre-populated
  // a synthetic customer for an order being edited, swap in the real record so
  // saved addresses, etc. become available.
  useEffect(() => {
    if (!editingOrderId) return;
    if (!chosenCustomer?.id) return;
    if (Array.isArray(chosenCustomer.addresses) && chosenCustomer.addresses.length > 0) return;
    const real = (allCustomers ?? []).find((c) => String(c.id) === String(chosenCustomer.id));
    if (real && real !== chosenCustomer) {
      setChosenCustomer(real);
    }
  }, [allCustomers, editingOrderId, chosenCustomer]);

  // If user lands directly on /orders/edit/:id (e.g. via refresh), fetch and populate.
  useEffect(() => {
    if (!isEditPage || !editIdFromUrl) return;
    if (editingOrderId === editIdFromUrl) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await apiFetch(`/api/orders/${editIdFromUrl}`);
        const o = data?.order ?? data;
        if (!cancelled && o && o._id) populateCreateFormFromOrder(o);
      } catch {
        if (!cancelled) {
          toast({ title: "Order not found", variant: "destructive" });
          setLocation("/orders");
        }
      }
    })();
    return () => { cancelled = true; };
  }, [isEditPage, editIdFromUrl, editingOrderId, populateCreateFormFromOrder, setLocation, toast]);

  const handleSaveEdit = async () => {
    if (!editingOrder) return;
    setSavingEdit(true);
    try {
      await apiFetch(`/api/orders/${editingOrder._id}`, { method: "PUT", body: JSON.stringify(editForm) });
      toast({ title: "Order updated successfully" });
      setOrders((prev) => prev.map((o) => String(o._id) === String(editingOrder._id) ? { ...o, ...editForm } : o));
      if (selectedOrder && String(selectedOrder._id) === String(editingOrder._id)) {
        setSelectedOrder((o: any) => ({ ...o, ...editForm }));
      }
      setEditingOrder(null);
      loadStats();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally { setSavingEdit(false); }
  };

  const handleDeleteOrder = async () => {
    if (!deletingOrder) return;
    setConfirmingDelete(true);
    try {
      await apiFetch(`/api/orders/${deletingOrder._id}`, { method: "DELETE" }, {
        operation: "manual_soft_delete",
        orderId: String(deletingOrder._id),
        orderNumber: String(deletingOrder.orderId ?? ""),
        reason: "user_confirmed_delete",
      });
      logOrderExpiryTrace("order_removed_from_active_list", {
        ...traceOrderSummary(deletingOrder),
        tab: activeTab,
        currentTimestamp: new Date().toISOString(),
        isDeletedUpdated: true,
        responseContainsOrder: false,
        requestSource: "handleDeleteOrder",
      });
      toast({ title: "Order moved to Deleted", description: "You can restore it from the Deleted tab." });
      setOrders((prev) => prev.filter((o) => String(o._id) !== String(deletingOrder._id)));
      setTotal((t) => t - 1);
      if (selectedOrder && String(selectedOrder._id) === String(deletingOrder._id)) setSelectedOrder(null);
      setDeletingOrder(null);
      loadStats();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally { setConfirmingDelete(false); }
  };

  const handleRestoreOrder = async (order: any) => {
    setRestoringOrderId(String(order._id));
    try {
      await apiFetch(`/api/orders/${order._id}/restore`, { method: "POST" }, {
        operation: "restore",
        orderId: String(order._id),
        orderNumber: String(order.orderId ?? ""),
      });
      logOrderExpiryTrace("order_restored_from_deleted_section", {
        ...traceOrderSummary(order),
        tab: activeTab,
        currentTimestamp: new Date().toISOString(),
        isDeletedUpdated: false,
        responseContainsOrder: false,
        requestSource: "handleRestoreOrder",
      });
      toast({ title: "Order restored", description: "Inventory and wallet have been adjusted accordingly." });
      setOrders((prev) => prev.filter((o) => String(o._id) !== String(order._id)));
      setTotal((t) => Math.max(0, t - 1));
      loadStats();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally { setRestoringOrderId(null); }
  };

  const handlePermanentlyDeleteOrder = async () => {
    const order = permanentlyDeletingOrder;
    if (!order) return;
    setConfirmingPermanentDelete(true);
    try {
      console.error("[ORDER-EXPIRY-TRACE] PERMANENT DELETE initiated", {
        timestamp: new Date().toISOString(),
        orderId: String(order._id),
        orderNumber: String(order.orderId ?? ""),
        tab: activeTab,
        endpoint: `/api/orders/${String(order._id)}/permanent`,
        method: "DELETE",
        callingFunction: "handlePermanentlyDeleteOrder",
        requestSource: "user-confirmed-permanent-delete",
      });
      await apiFetch(`/api/orders/${order._id}/permanent`, { method: "DELETE" }, {
        operation: "permanent_delete",
        orderId: String(order._id),
        orderNumber: String(order.orderId ?? ""),
        reason: "user_confirmed_permanent_delete",
      });
      toast({
        title: "Order permanently deleted",
        description: `${order.orderId || "Order"} was removed from the orders database.`,
      });
      setOrders((prev) => prev.filter((o) => String(o._id) !== String(order._id)));
      setTotal((current) => Math.max(0, current - 1));
      if (selectedOrder && String(selectedOrder._id) === String(order._id)) setSelectedOrder(null);
      setPermanentlyDeletingOrder(null);
      if (orders.length === 1 && page > 1) setPage((current) => Math.max(1, current - 1));
      loadStats();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setConfirmingPermanentDelete(false);
    }
  };

  const clearFilters = () => {
    setSearch(""); setStatusFilter(""); setSourceFilter(""); setDeliveryTypeFilter("");
    setDateFrom(""); setDateTo(""); setSortField("createdAt"); setSortDir("desc");
    setSubHubFilter(""); setPayFilter(false); setPayModeFilter("");
  };

  const hasFilters = !!(search || statusFilter || sourceFilter || deliveryTypeFilter || dateFrom || dateTo || subHubFilter || payFilter);

  const totalAll = (statsTotals.total ?? 0) || (
    ACTIVE_STATUSES.reduce((s, k) => s + (statsData[k] ?? 0), 0) +
    HISTORY_STATUSES.reduce((s, k) => s + (statsData[k] ?? 0), 0) +
    (statsData.takeaway ?? 0)
  );
  const totalActive = statsTotals.currentTotal ?? ACTIVE_STATUSES.reduce((s, k) => s + (statsData[k] ?? 0), 0);
  const totalHistory = statsTotals.historyTotal ?? (HISTORY_STATUSES.reduce((s, k) => s + (statsData[k] ?? 0), 0) + (statsData.takeaway ?? 0));

  const invoiceCount = (statsData["delivered"] ?? 0) + (statsData["takeaway"] ?? 0);
  const totalToday = statsTotals.todayTotal ?? totalActive;
  const totalDeleted = statsTotals.deletedTotal ?? 0;
  const TABS = [
    { key: "current" as const, label: "Current Orders", count: totalToday, icon: Clock, color: "text-blue-600" },
    { key: "otherday" as const, label: "Next Day Orders", count: statsTotals.otherDayTotal ?? 0, icon: Calendar, color: "text-orange-600" },
    { key: "preorder" as const, label: "Preorders", count: statsTotals.preorderTotal ?? 0, icon: Calendar, color: "text-orange-600" },
    { key: "history" as const, label: "History", count: totalHistory, icon: CheckCircle2, color: "text-green-600" },
    { key: "all" as const, label: "All Orders", count: totalAll, icon: ClipboardList, color: "text-gray-600" },
    { key: "invoices" as const, label: "Order Invoices", count: invoiceCount, icon: FileText, color: "text-violet-600" },
    { key: "deleted" as const, label: "Deleted", count: totalDeleted, icon: Trash2, color: "text-red-600" },
  ];

  // Inject title + subtitle + Refresh into the global top bar via a portal.
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (isCreatePage) { setHeaderSlot(null); return; }
    setHeaderSlot(document.getElementById("page-header-slot"));
  }, [isCreatePage]);

  return (
    <div className="w-full bg-white">
      {headerSlot && createPortal(
        <>
          <h1 className="text-lg font-bold text-black truncate flex-shrink-0">Orders Management</h1>
          <div className="flex items-center flex-wrap gap-0 border-b border-transparent flex-1 min-w-0">
            {TABS.map(({ key, label, count }) => (
              <button
                key={key}
                onClick={() => { setActiveTab(key); setStatusFilter(""); }}
                className={`flex items-center gap-2 px-4 py-2 text-sm font-semibold border-b-2 transition-colors flex-shrink-0 ${
                  activeTab === key
                    ? "border-[#1A56DB] text-[#1A56DB]"
                    : "border-transparent text-black hover:text-[#1A56DB]"
                }`}
              >
                {label}
                <span className={`text-xs font-bold px-1.5 py-0.5 rounded-full ${activeTab === key ? "bg-[#1A56DB] text-white" : "bg-gray-100 text-black"}`}>{count}</span>
              </button>
            ))}
          </div>
          <button
            onClick={() => { load(); loadStats(); }}
            className="flex-shrink-0 p-1.5 rounded hover:bg-gray-100 transition-colors"
            title="Refresh"
          >
            <span
              className="block w-5 h-5"
              style={{
                backgroundColor: "#1A56DB",
                WebkitMaskImage: `url(${recycleIcon})`,
                maskImage: `url(${recycleIcon})`,
                WebkitMaskRepeat: "no-repeat",
                maskRepeat: "no-repeat",
                WebkitMaskPosition: "center",
                maskPosition: "center",
                WebkitMaskSize: "contain",
                maskSize: "contain",
              }}
            />
          </button>
        </>,
        headerSlot
      )}

      {!isCreatePage && (<>

      {/* Full-width content area (no card wrapper) */}
      <div className="bg-white">

        {/* Status pills + New Order button — same row */}
        <div className="flex items-center justify-between gap-2 py-2">
          {activeTab !== "invoices" ? (
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none flex-1">
              <button
                onClick={() => setStatusFilter("")}
                className="flex-shrink-0 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-semibold transition-all bg-[#162B4D] text-white shadow-sm"
              >
                All
                <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-white/20 text-white">
                  {totalAll}
                </span>
              </button>
              {ALL_STATUSES.map((s) => {
                const cfg = STATUS_CONFIG[s];
                const count = statsData[s] ?? 0;
                const solidBg = SOLID_STATUS_BG[s] ?? "bg-gray-500";
                return (
                  <button
                    key={s}
                    onClick={() => { setStatusFilter(s === statusFilter ? "" : s); setActiveTab("all"); }}
                    className={`flex-shrink-0 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-semibold transition-all ${solidBg} text-white shadow-sm ${statusFilter === s ? "ring-2 ring-white ring-offset-1" : "opacity-80 hover:opacity-100"}`}
                  >
                    {cfg.label}
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-white/25 text-white">
                      {count}
                    </span>
                  </button>
                );
              })}
              {/* Paid filter pill */}
              <button
                onClick={() => { setPayFilter((f) => !f); setPayModeFilter(""); setActiveTab("all"); setStatusFilter(""); }}
                className={`flex-shrink-0 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-semibold transition-all bg-green-600 text-white shadow-sm ${payFilter ? "ring-2 ring-white ring-offset-1 ring-offset-green-700" : "opacity-80 hover:opacity-100"}`}
              >
                Paid
              </button>
            </div>
          ) : (
            <div className="flex-1" />
          )}
          <button
            onClick={() => { resetCreateForm(); setLocation("/orders/new"); }}
            className="flex-shrink-0 flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-semibold bg-[#1A56DB] hover:bg-[#1447B4] text-white shadow-sm transition-colors"
          >
            <Plus className="w-3.5 h-3.5" /> New Order
          </button>
        </div>

        {/* Payment mode sub-filter — shown when Paid pill is active */}
        {payFilter && (
          <div className="flex items-center gap-1.5 flex-wrap py-1.5">
            <span className="text-xs text-gray-500 font-semibold mr-1">Mode:</span>
            {(["", "cash", "upi", "card", "bank_transfer", "other"] as const).map((val) => {
              const label = val === "" ? "All" : val === "bank_transfer" ? "Bank Transfer" : val.charAt(0).toUpperCase() + val.slice(1);
              return (
                <button
                  key={val}
                  onClick={() => setPayModeFilter(val)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${payModeFilter === val ? "bg-green-600 text-white border-green-600" : "bg-white text-gray-700 border-gray-200 hover:border-green-400"}`}
                >
                  {label}
                </button>
              );
            })}
            <button
              onClick={() => setManagingUpiVariants(true)}
              className="ml-2 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border border-gray-200 text-gray-500 hover:border-blue-400 hover:text-blue-600 transition-colors"
              title="Manage UPI type labels"
            >
              ⚙ UPI Types
            </button>
            <button
              onClick={() => setManagingPaymentTypes(true)}
              className="ml-1 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border border-gray-200 text-gray-500 hover:border-purple-400 hover:text-purple-600 transition-colors"
              title="Manage payment types"
            >
              ⚙ Payment Types
            </button>
          </div>
        )}

        {/* Toolbar */}
        <div className="py-2 flex flex-wrap gap-2 items-center bg-white">
          {/* Search — pill, reduced width */}
          <div className="relative w-52">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-black pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search..."
              className="pl-8 h-9 text-sm text-black placeholder:text-black/60 rounded-full"
            />
            {search && <button onClick={() => setSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-black hover:text-red-500"><X className="w-3.5 h-3.5" /></button>}
          </div>

          {/* Sub Hub filter */}
          {filterSubHubs.length > 0 && (
            <Select value={subHubFilter || "_all"} onValueChange={(v) => setSubHubFilter(v === "_all" ? "" : v)}>
              <SelectTrigger className="h-9 w-36 text-sm text-black rounded-full border-gray-200">
                <SelectValue placeholder="All Sub Hubs" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_all">All Sub Hubs</SelectItem>
                {filterSubHubs.map((h) => (
                  <SelectItem key={h.id} value={h.id}>{h.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {/* Status filter dropdown */}
          <Select value={statusFilter || "_all"} onValueChange={(v) => { setStatusFilter(v === "_all" ? "" : v); }}>
            <SelectTrigger className="h-9 w-36 text-sm text-black rounded-full border-gray-200">
              <SelectValue placeholder="All Statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="_all">All Statuses</SelectItem>
              {ALL_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>{STATUS_CONFIG[s].label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={sourceFilter || "_all"} onValueChange={(v) => setSourceFilter(v === "_all" ? "" : v)}>
            <SelectTrigger aria-label="Order source" className="h-9 w-36 text-sm text-black rounded-full border-gray-200">
              <SelectValue placeholder="All Sources" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="_all">All Sources</SelectItem>
              <SelectItem value="meta">Meta</SelectItem>
              <SelectItem value="direct">Direct</SelectItem>
              <SelectItem value="other">Other</SelectItem>
            </SelectContent>
          </Select>

          {/* Date range picker — only shown on the All Orders tab */}
          {activeTab === "all" && (
            <Popover open={showDatePicker} onOpenChange={setShowDatePicker}>
              <PopoverTrigger asChild>
                <button className={`flex-shrink-0 flex items-center gap-2 h-9 px-4 rounded-full border text-sm font-medium transition-colors ${dateFrom || dateTo ? "border-[#1A56DB] bg-blue-50 text-[#1A56DB]" : "border-gray-200 text-black hover:border-gray-300"}`}>
                  <Calendar className="w-3.5 h-3.5" />
                  {dateFrom && dateTo
                    ? `${dateFrom} – ${dateTo}`
                    : dateFrom
                    ? dateFrom
                    : "Delivery Date"}
                </button>
              </PopoverTrigger>
              <PopoverContent className="p-3 w-auto" align="start">
                <p className="text-xs font-semibold text-gray-500 mb-2 uppercase tracking-wide">Filter by Delivery Date</p>
                <DayPicker
                  mode="range"
                  selected={{
                    from: dateFrom ? new Date(dateFrom + "T00:00:00") : undefined,
                    to: dateTo ? new Date(dateTo + "T00:00:00") : undefined,
                  }}
                  onSelect={(range) => {
                    setDateFrom(range?.from ? format(range.from, "yyyy-MM-dd") : "");
                    setDateTo(range?.to ? format(range.to, "yyyy-MM-dd") : "");
                    if (range?.to) setShowDatePicker(false);
                  }}
                />
                {(dateFrom || dateTo) && (
                  <button
                    onClick={() => { setDateFrom(""); setDateTo(""); setShowDatePicker(false); }}
                    className="mt-1 w-full text-xs text-red-500 hover:text-red-600 font-medium py-1 rounded hover:bg-red-50 transition-colors"
                  >
                    Clear dates
                  </button>
                )}
              </PopoverContent>
            </Popover>
          )}

          {/* Clear all filters */}
          {hasFilters && (
            <button onClick={clearFilters} className="flex items-center gap-1 h-9 px-3 rounded-full border border-gray-200 text-sm text-black hover:border-red-300 hover:text-red-500 transition-colors">
              <X className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>

        {/* Results Count */}
        <div className="py-2 text-xs text-black">
          {loading ? "Loading..." : activeTab === "invoices"
            ? `${orders.filter(o => o.status !== "cancelled").length} invoice${orders.filter(o => o.status !== "cancelled").length !== 1 ? "s" : ""}`
            : payFilter
              ? `${displayedOrders.length} paid order${displayedOrders.length !== 1 ? "s" : ""}${payModeFilter ? ` · ${payModeFilter === "bank_transfer" ? "Bank Transfer" : payModeFilter.charAt(0).toUpperCase() + payModeFilter.slice(1)}` : ""} (from ${total} loaded)`
              : `${total} order${total !== 1 ? "s" : ""} found`}
          {statusFilter && activeTab !== "invoices" && !payFilter && <span className="ml-1">· filtered by <strong>{STATUS_CONFIG[statusFilter]?.label}</strong></span>}
        </div>

        {deliveryProvider === "porter" &&
          adminScope.role === "master_admin" &&
          porterQueueStatus?.automationQueuePaused && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="text-sm font-semibold text-amber-950">
                    {porterQueueStatus.automationActive ? "Porter automation is still stopping" : "Porter queue paused after Stop"}
                  </p>
                  <p className="text-xs text-amber-900">
                    {porterQueueStatus.automationActive
                      ? "Waiting for the worker to confirm the stop. The queue will resume automatically after confirmation."
                      : !porterQueueStatus.workerOnline ||
                          !porterQueueStatus.desiredWorkerRunning ||
                          !porterQueueStatus.scrcpyActive ||
                          !porterQueueStatus.phoneConnected ||
                          !porterQueueStatus.workerSupportsScriptCancel
                        ? "Reconnect the phone and use the updated Windows worker before resuming."
                        : "Automatic resume has not cleared the pause yet. Verify the phone is ready for the next job, then use Resume queue without reconnecting."}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={
                  resumingPorterQueue ||
                  porterQueueStatus.automationActive ||
                  !porterQueueStatus.workerOnline ||
                  !porterQueueStatus.desiredWorkerRunning ||
                  !porterQueueStatus.scrcpyActive ||
                  !porterQueueStatus.phoneConnected ||
                  !porterQueueStatus.workerSupportsScriptCancel
                }
                onClick={() => void resumePorterQueue()}
                className="shrink-0 bg-amber-700 text-white hover:bg-amber-800"
              >
                {resumingPorterQueue && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Resume queue
              </Button>
            </div>
          )}

        {showBatchSelection && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5">
            <div className="flex items-start gap-2">
              <Truck className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <div>
                <p className="text-sm font-semibold text-blue-950">
                  {deliveryProvider === "porter" ? "Merge orders into one Porter booking" : "Batch orders into one Borzo route"}
                </p>
                <p className="text-xs text-blue-800">
                  {deliveryProvider === "porter"
                    ? batchSelectedIds.length > 1
                      ? "Date and time schedules are ignored for this merge. All selected stops will be sent together in one Porter booking."
                      : "Any pending delivery orders from the same sub-hub can be merged regardless of date or time; valid delivery details are required."
                    : "Select paid pending delivery orders from the same sub-hub, date, and time window. COD is not included."}
                </p>
              </div>
              {batchSelectedIds.length > 0 && (
                <span className="ml-1 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-blue-800">
                  {batchSelectedIds.length} selected
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {batchSelectedIds.length > 0 && (
                <button
                  type="button"
                  disabled={batchSubmitting}
                  onClick={() => setBatchSelectedIds([])}
                  className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-gray-600 hover:bg-white disabled:opacity-50"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                  data-testid={deliveryProvider === "porter" ? "button-porter-merge" : "button-borzo-batch"}
                disabled={batchSelectedIds.length < 2 || batchSubmitting}
                onClick={() => void (deliveryProvider === "porter" ? mergeOrdersIntoPorterRun() : confirmOrdersAsBorzoBatch())}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {batchSubmitting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Truck className="h-3.5 w-3.5" />}
                {batchSubmitting
                  ? (deliveryProvider === "porter" ? "Queueing Porter merge…" : "Sending batch…")
                  : (deliveryProvider === "porter" ? "Queue merged Porter booking" : "Confirm as one Borzo route")}
              </button>
            </div>
          </div>
        )}

        {/* Orders Table / Invoices List */}
        {activeTab === "invoices" ? (
          loading ? (
            <div className="p-4 space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}</div>
          ) : orders.filter(o => o.status !== "cancelled").length === 0 ? (
            <div className="py-20 text-center">
              <FileText className="w-12 h-12 text-gray-200 mx-auto mb-3" />
              <p className="text-gray-400 font-medium">No completed orders to invoice</p>
              <p className="text-xs text-gray-300 mt-1">Delivered and takeaway orders will appear here</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50/80 border-b border-gray-100 text-xs font-semibold text-gray-400 uppercase tracking-wide">
                    <th className="px-4 py-3 text-left">Invoice #</th>
                    <th className="px-4 py-3 text-left">Customer</th>
                    <th className="px-4 py-3 text-left">Source</th>
                    <th className="px-4 py-3 text-left">Items</th>
                    <th className="px-4 py-3 text-left">Total</th>
                    <th className="px-4 py-3 text-left">Hub</th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-left">Date</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {orders.filter(o => o.status !== "cancelled").map((o, idx) => {
                    const tot = effectiveOrderTotal(o);
                    const invNo = o.orderId || ("INV-" + String(o._id).slice(-6).toUpperCase());
                    return (
                      <tr key={String(o._id)} className="hover:bg-violet-50/30 transition-colors">
                        <td className="px-4 py-3">
                          <span className="font-mono text-xs font-semibold text-violet-700 bg-violet-50 border border-violet-100 px-2 py-1 rounded-lg">{invNo}</span>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#162B4D] text-sm">{o.customerName || (o.deliveryType === "takeaway" ? "Walk-in customer" : "—")}</p>
                          <p className="text-xs text-gray-400">{o.phone}</p>
                        </td>
                        <td className="px-4 py-3">
                          {orderSource(o).source || "—"}
                          {orderSource(o).campaign && <p className="text-xs text-gray-500">{orderSource(o).campaign}</p>}
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-[#162B4D] font-medium text-sm">{orderLineCount(o.items ?? [])} item{orderLineCount(o.items ?? []) !== 1 ? "s" : ""}</p>
                          <p className="text-xs text-gray-400 truncate max-w-[130px]">{orderItemSummary(o.items ?? [])}</p>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-bold text-[#162B4D]">{formatRupees(tot)}</span>
                          {o.paymentStatus && (
                            <p className={`text-[10px] font-semibold mt-0.5 ${paymentStatusTone(o.paymentStatus)}`}>
                              {paymentStatusLabel(o.paymentStatus)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {o.subHubName
                            ? <span className="text-xs text-gray-500">{o.subHubName}</span>
                            : <span className="text-gray-300 text-xs">—</span>}
                        </td>
                        <td className="px-4 py-3"><StatusBadge status={o.status} deliveryType={o.deliveryType} /></td>
                        <td className="px-4 py-3 text-xs text-gray-400 whitespace-nowrap">{formatDate(o.createdAt)}</td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            size="sm"
                            onClick={() => setInvoiceOrder(o)}
                            className="h-8 gap-1.5 text-xs bg-violet-600 hover:bg-violet-700 text-white"
                          >
                            <FileText className="w-3.5 h-3.5" /> Invoice
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : (<>
        {loading ? (
          <div className="p-4 space-y-2">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}</div>
        ) : orders.length === 0 ? (
          <div className="py-20 text-center">
            <ClipboardList className="w-12 h-12 text-gray-200 mx-auto mb-3" />
            <p className="text-gray-400 font-medium">No orders found</p>
            {hasFilters && <button onClick={clearFilters} className="mt-2 text-sm text-[#1A56DB] hover:underline font-semibold">Clear filters</button>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-white border-b border-gray-200 text-xs font-semibold text-black uppercase tracking-wide">
                  {showBatchSelection && <th className="px-2 py-4 text-center">{deliveryProvider === "porter" ? "Merge" : "Batch"}</th>}
                  <th className="px-3 py-4 text-center">Customer</th>
                  <th className="px-3 py-4 text-center">Source</th>
                  <th className="px-3 py-4 text-center">Items</th>
                  {hasFtwOrdersOnPage && <th className="px-3 py-4 text-left">Notes</th>}
                  <th className="px-3 py-4 text-center">Total</th>
                  <th className="px-3 py-4 text-center">Payment</th>
                  <th className="px-3 py-4 text-center">Sub Hub</th>
                  {TIMESLOT_FEATURE_ENABLED && <th className="px-3 py-4 text-center">Time Slot</th>}
                  <th className="px-3 py-4 text-center">Location</th>
                  <th className="px-3 py-4 text-center">Status</th>
                  <th className="px-3 py-4 text-center">Operations</th>
                  <th className="px-3 py-4 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {displayedOrders.map((o) => {
                  const total = effectiveOrderTotal(o);
                  const items: any[] = Array.isArray(o.items) ? o.items : [];
                  const slot = TIMESLOT_FEATURE_ENABLED ? formatTimeSlot(o) : null;
                  const batchOrderId = String(o._id);
                  const batchDisabledReason = getBatchSelectionDisabledReason(o);
                  const batchChecked = batchSelectedIds.includes(batchOrderId);
                  return (
                    <tr key={String(o._id)} className="hover:bg-gray-50 transition-colors">
                      {showBatchSelection && (
                        <td className="px-2 py-4 text-center">
                          <input
                            type="checkbox"
                            data-testid={`${deliveryProvider === "porter" ? "checkbox-porter-merge" : "checkbox-borzo-batch"}-${batchOrderId}`}
                            aria-label={`Add ${o.orderId || "order"} to ${deliveryProvider === "porter" ? "Porter merge" : "Borzo batch"}`}
                            checked={batchChecked}
                            disabled={(!batchChecked && !!batchDisabledReason) || batchSubmitting}
                            title={batchDisabledReason || (deliveryProvider === "porter" ? "Select this order for a multi-stop Porter booking" : "Select this order for a grouped Borzo route")}
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => {
                              setBatchSelectedIds((current) => event.target.checked
                                ? [...current, batchOrderId]
                                : current.filter((id) => id !== batchOrderId));
                            }}
                            className="h-4 w-4 cursor-pointer accent-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
                          />
                        </td>
                      )}
                      <td className="px-3 py-4">
                        <p className="font-semibold text-black text-sm">{o.customerName || (o.deliveryType === "takeaway" ? "Walk-in customer" : "—")}</p>
                        <p className="text-xs text-black">{o.phone}</p>
                        <p className="text-xs text-black mt-1 whitespace-nowrap">Placed: {formatDate(o.createdAt)}</p>
                        {o.deliveryDate && (
                          <p className="text-xs text-[#364F9F] font-semibold whitespace-nowrap">Delivery: {formatDeliveryDate(o.deliveryDate)}</p>
                        )}
                        {o.orderId && (
                          <p className="text-[10px] font-mono font-bold text-[#364F9F] mt-0.5">{o.orderId}</p>
                        )}
                        {isFtwPaymentOnHold(o) && (
                          <div className="mt-1.5">
                            <FtwPaymentCountdown order={o} mongoServerNow={mongoServerNow} />
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-4 text-sm text-black">
                        {orderSource(o).source || "—"}
                        {orderSource(o).campaign && <p className="text-xs text-gray-500">{orderSource(o).campaign}</p>}
                      </td>
                      <td className="px-3 py-4">
                       {items.length === 0 ? (
                          <span className="text-sm text-black">—</span>
                        ) : (
                          <div className="space-y-0.5 max-w-[220px]">
                            {items.map((it: any, i: number) => {
                              const cuttingDetails = getOrderItemCuttingDetails(it);
                              const itemWeightLabel = getOrderItemWeightLabel(it);
                              return (
                                <div
                                  key={i}
                                  data-testid={`text-order-item-${String(o._id)}-${i}`}
                                  className="max-w-[220px] break-words text-sm text-black leading-snug"
                                >
                                  <p title={`${it.name}${itemWeightLabel && !itemNameIncludesWeight(String(it.name ?? ""), itemWeightLabel) ? ` · ${itemWeightLabel}` : ""} × ${Number(it.quantity) || 1}`}>
                                    <span className="font-medium">{it.name}</span>
                                    {itemWeightLabel && !itemNameIncludesWeight(String(it.name ?? ""), itemWeightLabel) && (
                                      <span className="text-gray-600"> · {itemWeightLabel}</span>
                                    )}
                                    <span> × {Number(it.quantity) || 1}</span>
                                  </p>
                                  {cuttingDetails.map((detail, detailIndex) => (
                                    <span
                                      key={`${detail.label}-${detailIndex}`}
                                      data-testid={`text-order-item-cutting-${String(o._id)}-${i}-${detailIndex}`}
                                      className="block text-[10px] text-gray-600 break-words"
                                    >
                                      Cut{detail.label ? ` · ${detail.label}` : ""}: {detail.methods.join(", ")}
                                    </span>
                                  ))}
                                  {(Array.isArray(it.addOns) ? it.addOns : []).map((addOn: any, addOnIndex: number) => (
                                    <span
                                      key={`${String(addOn.addOnProductId ?? addOn.name)}-${addOnIndex}`}
                                      data-testid={`text-order-addon-${String(o._id)}-${i}-${addOnIndex}`}
                                      className="block break-words pl-2 text-[10px] font-medium text-emerald-700"
                                    >
                                      + {addOn.name} × {Number(addOn.quantity) || 1}
                                    </span>
                                  ))}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      {hasFtwOrdersOnPage && (
                        <td className="px-3 py-4 align-top">
                          {isFtwOrder(o) ? (
                            <>
                              {typeof o.notes === "string" && o.notes.trim() ? (
                                <p
                                  className="max-w-[240px] text-sm font-medium text-gray-700 whitespace-pre-wrap break-words"
                                  title={o.notes.trim()}
                                  style={{
                                    display: "-webkit-box",
                                    WebkitBoxOrient: "vertical",
                                    WebkitLineClamp: 3,
                                    overflow: "hidden",
                                  }}
                                >
                                  {o.notes.trim()}
                                </p>
                              ) : (
                                <span className="text-sm text-gray-400">{o.voiceNoteId ? "Voice note attached" : "—"}</span>
                              )}
                              {o.voiceNoteId && (
                                <OrderVoiceNotePlayer voiceNoteId={o.voiceNoteId} orderId={String(o.orderId ?? "")} />
                              )}
                            </>
                          ) : (
                            <span className="text-sm text-gray-400">—</span>
                          )}
                        </td>
                      )}
                      <td className="px-3 py-4">
                        <span className="font-bold text-black text-sm">{formatRupees(total)}</span>
                        {(Number(o.slotCharge) > 0) && <p className="text-xs text-orange-600">+{formatRupees(Number(o.slotCharge))} delivery</p>}
                        {(Number(o.deliveryCharge) > 0) && <p className="text-xs text-orange-600">+{formatRupees(Number(o.deliveryCharge))} {o.isExpress ? "porter" : "delivery"}</p>}
                        {(Number(o.areaDeliveryCharge) > 0) && <p className="text-xs text-orange-600">+{formatRupees(Number(o.areaDeliveryCharge))} area delivery</p>}
                        {(Number(o.instantDeliveryCharge) > 0) && <p className="text-xs text-orange-600">+{formatRupees(Number(o.instantDeliveryCharge))} instant</p>}
                        {(() => {
                          const pays: any[] = Array.isArray(o.payments) ? o.payments : [];
                          const walletEntry = pays.find((p: any) => String(p?.mode || "").toLowerCase() === "wallet");
                          const walletAmt = walletEntry ? Number(walletEntry.amount) || 0 : 0;
                          return walletAmt > 0 ? <p className="text-xs text-[#364F9F] font-medium">−{formatRupees(walletAmt)} wallet</p> : null;
                        })()}
                      </td>
                      <td className="px-3 py-4">
                        {/* Payment mode change dropdown */}
                        <select
                          value={orderPaymentModeKey(o)}
                          disabled={isFtwPaymentOnHold(o) || changingPayModeOrderId === String(o._id)}
                          onChange={(e) => changePaymentMode(String(o._id), e.target.value)}
                          className="text-[10px] border border-gray-200 rounded px-1.5 py-0.5 text-gray-700 bg-white cursor-pointer hover:border-blue-300 transition-colors max-w-[120px] font-medium"
                        >
                          {CHANGE_PAYMENT_MODES.map((m) => (
                            <option key={m.value} value={m.value}>{m.label}</option>
                          ))}
                          {customPaymentTypes.map((t) => (
                            <option key={customPaymentModeKey(t)} value={customPaymentModeKey(t)}>{t}</option>
                          ))}
                        </select>
                        {/* UPI variant sub-dropdown for UPI and Wallet+UPI modes */}
                        {modeHasUpi(orderPaymentModeKey(o)) && (
                          <div className="mt-1">
                            <select
                              value={o.upiVariant || ""}
                              disabled={isFtwPaymentOnHold(o) || assigningVariantOrderId === String(o._id)}
                              onChange={(e) => assignUpiVariant(String(o._id), e.target.value)}
                              className="text-[10px] border border-gray-200 rounded px-1.5 py-0.5 text-gray-600 bg-white cursor-pointer hover:border-blue-300 transition-colors max-w-[120px]"
                            >
                              <option value="">— type —</option>
                              {upiVariants.map((v) => <option key={v} value={v}>{v}</option>)}
                            </select>
                          </div>
                        )}
                        {o.paymentStatus && (
                          <p className={`mt-1 text-[10px] font-semibold ${paymentStatusTone(o.paymentStatus)}`}>
                            {paymentStatusLabel(o.paymentStatus)}
                          </p>
                        )}
                        {activeTab === "deleted" && ftwCleanupReasonLabel(o.ftwPaymentCleanupReason) && (
                          <p className="mt-1 max-w-[150px] text-[10px] font-semibold text-gray-500">
                            {ftwCleanupReasonLabel(o.ftwPaymentCleanupReason)}
                          </p>
                        )}
                        {activeTab !== "deleted" && total > 0 && isUnpaidCodOrder(o) && (
                          <button
                            type="button"
                            data-testid={`button-mark-cod-paid-${String(o._id)}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              markCodOrderPaid(o);
                            }}
                            disabled={changingPayModeOrderId === String(o._id)}
                            className="mt-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 transition-colors hover:border-emerald-300 hover:bg-emerald-100 disabled:cursor-wait disabled:opacity-60"
                          >
                            {changingPayModeOrderId === String(o._id) ? "Saving…" : "Mark paid"}
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-4">
                        {o.subHubName
                          ? <span className="text-sm font-medium text-black">{o.subHubName}</span>
                          : <span className="text-sm text-black">—</span>}
                      </td>
                      {TIMESLOT_FEATURE_ENABLED && <td className="px-3 py-4">
                        {isFtwPaymentOnHold(o) ? (
                          <span className="text-sm text-gray-400 italic">On hold</span>
                        ) : isFtwPaymentOnHold(o) ? (
                          <span className="text-sm text-gray-400 italic">On hold</span>
                        ) : o.deliveryType === "takeaway" ? (
                          <span className="text-sm text-black italic">Takeaway</span>
                        ) : slot ? (
                          <span className="text-sm font-medium text-black whitespace-nowrap">{slot}</span>
                        ) : (
                          <span className="text-sm text-black">—</span>
                        )}
                      </td>}
                      <td className="px-3 py-4">
                        {o.deliveryArea
                          ? <span className="text-sm text-black">{o.deliveryArea}</span>
                          : <span className="text-sm text-black">—</span>}
                      </td>
                      <td className="px-4 py-4"><SolidStatusBadge status={o.status} deliveryType={o.deliveryType} /></td>
                      <td className="px-4 py-4">
                        {activeTab === "deleted" ? (
                          <span className="text-sm text-gray-400 italic">Deleted</span>
                        ) : isFtwPaymentOnHold(o) ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="text-xs font-semibold text-amber-700">On hold</span>
                            <span className="text-[10px] text-gray-500">Waiting for payment</span>
                          </div>
                        ) : o.status === "pending" ? (
                          <div className="flex flex-col items-start gap-1">
                            {isFutureScheduledOrder(o) && (
                              <span className="text-[10px] font-semibold text-orange-700">
                                {isFuturePreorderOrder(o) ? "Preorder · not ready" : "Next day · not ready"}
                              </span>
                            )}
                            <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={acceptingId === String(o._id) || isFutureScheduledOrder(o)}
                              title={isFutureScheduledOrder(o) ? "This order can be accepted when its delivery date begins." : "Accept order"}
                              onClick={() => acceptOrder(o)}
                              className="inline-flex items-center justify-center h-7 px-3 rounded-full text-xs font-semibold bg-green-600 hover:bg-green-700 text-white disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              {isFuturePreorderOrder(o) ? "Preorder" : isFutureNextDayOrder(o) ? "Next day" : "Accept"}
                            </button>
                            {o.deliveryType !== "takeaway" && (
                              <button
                                type="button"
                                disabled={savingStatus || isFutureScheduledOrder(o) || isFtwPaymentOnHold(o)}
                                title={
                                  isFutureScheduledOrder(o)
                                    ? "This order can only be completed when its delivery date begins."
                                    : "Mark delivered directly without accepting or creating a Borzo job."
                                }
                                aria-label={`Mark ${o.orderId || "order"} delivered directly without Borzo`}
                                onClick={() => void handleStatusUpdate(o, "delivered")}
                                className="inline-flex items-center justify-center h-7 px-2.5 rounded-full text-xs font-semibold border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                Delivered
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={acceptingId === String(o._id)}
                              onClick={() => { setRejectingOrder(o); setRejectReason(""); }}
                              className="inline-flex items-center justify-center h-7 px-3 rounded-full text-xs font-semibold bg-red-600 hover:bg-red-700 text-white disabled:opacity-60"
                            >
                              Reject
                            </button>
                            </div>
                          </div>
                        ) : o.status === "cancelled" ? (
                          <div className="flex flex-col">
                            <span className="text-sm font-semibold text-red-600">Rejected</span>
                            {o.cancellationReason && (
                              <span className="text-xs text-black truncate max-w-[180px]" title={o.cancellationReason}>
                                {o.cancellationReason}
                              </span>
                            )}
                          </div>
                        ) : o.deliveryType === "takeaway" ? (
                          <span className="text-sm text-gray-400 italic">Not required</span>
                        ) : o.assignedDeliveryPersonName ? (
                          <span className="text-sm font-medium text-orange-700">{o.assignedDeliveryPersonName}</span>
                        ) : (
                          <span className="text-sm text-gray-300 italic">—</span>
                        )}
                        {o.porterDispatch && (
                          <div className="mt-2 max-w-[220px] rounded-md border border-blue-100 bg-blue-50 px-2 py-1.5 text-left">
                            <p className={`text-[11px] font-bold ${
                              o.porterDispatch.status === "failed" ? "text-red-700" :
                              o.porterDispatch.status === "ready_for_review" ? "text-emerald-800" :
                              "text-blue-800"
                            }`}>
                              Porter{Number(o.porterDispatch.orderCount) > 1 ? ` · ${o.porterDispatch.orderCount} stops` : ""}: {porterStatusLabel(o.porterDispatch.status)}
                            </p>
                            {o.porterDispatch.errorMessage && (
                              <p className="mt-0.5 text-[10px] text-red-700 break-words">
                                {porterDispatchErrorMessage(o.porterDispatch)}
                              </p>
                            )}
                            {o.porterDispatch.status === "failed" && o.porterDispatch.jobId && (
                              <button
                                type="button"
                                disabled={porterActionJobId === String(o.porterDispatch.jobId)}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void retryPorterJob(o);
                                }}
                                className="mt-1 rounded bg-white px-2 py-1 text-[10px] font-bold text-blue-700 border border-blue-200 disabled:opacity-50"
                              >
                                {porterActionJobId === String(o.porterDispatch.jobId) ? "Retrying…" : "Retry"}
                              </button>
                            )}
                            {o.porterDispatch.jobId &&
                              ["queued", "running"].includes(String(o.porterDispatch.status)) &&
                              (o.porterDispatch.status === "queued"
                                ? adminScope.role !== "delivery_person"
                                : adminScope.role === "master_admin") && (
                                <button
                                  type="button"
                                  title={o.porterDispatch.status === "running"
                                    ? "Stop current automation and keep the phone connected"
                                    : "Remove this job from the Porter queue"}
                                  disabled={porterActionJobId === String(o.porterDispatch.jobId)}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    void cancelPorterJob(o);
                                  }}
                                  className="mt-1 rounded border border-red-200 bg-white px-2 py-1 text-[10px] font-bold text-red-700 disabled:opacity-50"
                                >
                                  {porterActionJobId === String(o.porterDispatch.jobId) ? "Stopping…" : "Stop"}
                                </button>
                              )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            title="View"
                            onClick={() => {
                              setSelectedOrder(o);
                              setEditStatus(displayStatus(o.status, o.deliveryType));
                              setSelectedDeliveryPersonId(o.assignedDeliveryPersonId ?? "");
                              setShowAllPersons(false);
                              setShowPorterFallback(false);
                            }}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-md hover:bg-blue-50 transition-colors"
                          >
                            <MaskIcon src={iconView} color="#1A56DB" className="w-[18px] h-[18px]" />
                          </button>
                          {activeTab === "deleted" ? (
                            <>
                              <button
                                title={isFtwPaymentRestoreBlocked(o) ? "Failed or expired FTW payment orders cannot be restored" : "Restore Order"}
                                aria-label={`Restore order ${o.orderId || o._id}`}
                                data-testid={`button-restore-order-${String(o._id)}`}
                                onClick={() => handleRestoreOrder(o)}
                                disabled={restoringOrderId === String(o._id) || isFtwPaymentRestoreBlocked(o)}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-md hover:bg-emerald-50 transition-colors disabled:opacity-50"
                              >
                                <RotateCcw className="w-[18px] h-[18px] text-emerald-600" />
                              </button>
                              <button
                                title="Permanently Delete Order"
                                aria-label={`Permanently delete order ${o.orderId || o._id}`}
                                data-testid={`button-permanent-delete-order-${String(o._id)}`}
                                onClick={() => setPermanentlyDeletingOrder(o)}
                                disabled={confirmingPermanentDelete}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-md hover:bg-red-50 transition-colors disabled:opacity-50"
                              >
                                <Trash className="w-[18px] h-[18px] text-red-600" />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                title="Edit"
                                onClick={() => openEditOrder(o)}
                                disabled={isFtwPaymentOnHold(o)}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-md hover:bg-blue-50 transition-colors disabled:opacity-40"
                              >
                                <MaskIcon src={iconEdit} color="#1A56DB" className="w-[18px] h-[18px]" />
                              </button>
                              <button
                                title="Invoice"
                                onClick={() => setInvoiceOrder(o)}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-md hover:bg-violet-50 transition-colors"
                              >
                                <FileText className="w-[18px] h-[18px] text-violet-600" />
                              </button>
                              <button
                                title={isFtwPaymentOnHold(o) ? "Payment orders are removed automatically after their cleanup deadline" : "Move to Deleted"}
                                onClick={() => setDeletingOrder(o)}
                                disabled={isFtwPaymentOnHold(o)}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-md hover:bg-red-50 transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <MaskIcon src={iconDelete} color="#1A56DB" className="w-[18px] h-[18px]" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        </>)}

        {/* Pagination */}
        {pages > 1 && (
          <div className="flex items-center justify-between py-3 border-t border-gray-100 bg-white">
            <p className="text-xs text-black">Page {page} of {pages} · {total} total</p>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="h-7 w-7 p-0">
                <ChevronLeft className="w-3.5 h-3.5" />
              </Button>
              {Array.from({ length: Math.min(pages, 7) }).map((_, i) => {
                const pg = i + 1;
                return (
                  <Button
                    key={pg}
                    variant={pg === page ? "default" : "outline"}
                    size="sm"
                    onClick={() => setPage(pg)}
                    className={`h-7 w-7 p-0 text-xs ${pg === page ? "bg-[#1A56DB] border-[#1A56DB]" : ""}`}
                  >
                    {pg}
                  </Button>
                );
              })}
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)} className="h-7 w-7 p-0">
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>
      </>)}

      {/* Invoice Modal */}
      {invoiceOrder && <InvoiceModal order={invoiceOrder} onClose={() => setInvoiceOrder(null)} />}

      {/* Edit Order Modal */}
      <Dialog open={!!editingOrder} onOpenChange={(o) => { if (!o) setEditingOrder(null); }}>
        <DialogContent className="sm:max-w-[480px]">
          {editingOrder && (
            <>
              <DialogHeader>
                <DialogTitle className="text-[#162B4D] flex items-center gap-2">
                  <Pencil className="w-4 h-4" />
                  Edit Order
                </DialogTitle>
              </DialogHeader>
              <div className="space-y-4 pt-1">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-gray-500">Customer Name</Label>
                    <Input
                      value={editForm.customerName}
                      onChange={(e) => setEditForm((f) => ({ ...f, customerName: e.target.value }))}
                      className="h-9 text-sm"
                      placeholder="Customer name"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-gray-500">Phone</Label>
                    <Input
                      value={editForm.phone}
                      onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                      className="h-9 text-sm"
                      placeholder="Phone number"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-gray-500">Delivery Address</Label>
                  <Input
                    value={editForm.address}
                    onChange={(e) => setEditForm((f) => ({ ...f, address: e.target.value }))}
                    className="h-9 text-sm"
                    placeholder="Full address"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-gray-500">Delivery Area</Label>
                  <Input
                    value={editForm.deliveryArea}
                    onChange={(e) => setEditForm((f) => ({ ...f, deliveryArea: e.target.value }))}
                    className="h-9 text-sm"
                    placeholder="Area / locality"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-gray-500">Status</Label>
                  <Select value={editForm.status} onValueChange={(v) => setEditForm((f) => ({ ...f, status: v }))}>
                    <SelectTrigger disabled={isFtwPaymentOnHold(editingOrder)} className="h-9 text-sm"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {ALL_STATUSES.map((s) => (
                        <SelectItem key={s} value={s}>{STATUS_CONFIG[s].label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-gray-500">Notes</Label>
                  <Input
                    value={editForm.notes}
                    onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                    className="h-9 text-sm"
                    placeholder="Order notes"
                  />
                </div>
              </div>
              <DialogFooter className="gap-2 pt-2">
                <Button variant="outline" onClick={() => setEditingOrder(null)} className="h-9">Cancel</Button>
                <Button
                  onClick={handleSaveEdit}
                  disabled={savingEdit}
                  className="bg-emerald-600 hover:bg-emerald-700 h-9 text-white"
                >
                  {savingEdit ? "Saving..." : "Save Changes"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog (soft-delete → Deleted tab) */}
      <Dialog open={!!deletingOrder} onOpenChange={(o) => { if (!o && !confirmingDelete) setDeletingOrder(null); }}>
        <DialogContent className="sm:max-w-[400px]">
          {deletingOrder && (
            <>
              <DialogHeader>
                <DialogTitle className="text-red-600 flex items-center gap-2">
                  <Trash2 className="w-4 h-4" />
                  Move to Deleted
                </DialogTitle>
              </DialogHeader>
              <div className="py-2 space-y-3">
                <p className="text-sm text-gray-600">
                  Move this order for{" "}
                  <span className="font-semibold text-[#162B4D]">{deletingOrder.customerName}</span>{" "}
                  to the Deleted section?
                </p>
                <div className="bg-amber-50 border border-amber-100 rounded-xl p-3 space-y-1">
                  <p className="text-xs text-amber-700 font-medium flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Inventory and wallet will be released. You can restore it later from the Deleted tab.
                  </p>
                  <p className="text-xs text-gray-500">
                    {Array.isArray(deletingOrder.items) ? deletingOrder.items.length : 0} item(s) ·{" "}
                    {formatRupees(effectiveOrderTotal(deletingOrder))} ·{" "}
                    <StatusBadge status={deletingOrder.status} deliveryType={deletingOrder.deliveryType} />
                  </p>
                </div>
              </div>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setDeletingOrder(null)} disabled={confirmingDelete} className="h-9">Cancel</Button>
                <Button
                  onClick={handleDeleteOrder}
                  disabled={confirmingDelete}
                  className="bg-red-600 hover:bg-red-700 h-9 text-white"
                >
                  {confirmingDelete ? "Moving..." : "Move to Deleted"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Permanent delete confirmation (only available for orders in Deleted) */}
      <Dialog
        open={!!permanentlyDeletingOrder}
        onOpenChange={(open) => {
          if (!open && !confirmingPermanentDelete) setPermanentlyDeletingOrder(null);
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          {permanentlyDeletingOrder && (
            <>
              <DialogHeader>
                <DialogTitle className="text-red-700 flex items-center gap-2">
                  <Trash className="w-4 h-4" />
                  Permanently Delete Order
                </DialogTitle>
              </DialogHeader>
              <div className="py-2 space-y-3">
                <p className="text-sm text-gray-700" data-testid="text-permanent-delete-warning">
                  Permanently delete{" "}
                  <span className="font-semibold text-[#162B4D]">
                    {permanentlyDeletingOrder.orderId || "this order"}
                  </span>
                  ? Its order record will be removed from MongoDB and cannot be restored.
                </p>
                <p className="text-xs text-gray-500">
                  Related inventory movement history will remain for audit.
                </p>
              </div>
              <DialogFooter className="gap-2">
                <Button
                  variant="outline"
                  data-testid="button-cancel-permanent-delete"
                  onClick={() => setPermanentlyDeletingOrder(null)}
                  disabled={confirmingPermanentDelete}
                  className="h-9"
                >
                  Cancel
                </Button>
                <Button
                  data-testid="button-confirm-permanent-delete"
                  onClick={handlePermanentlyDeleteOrder}
                  disabled={confirmingPermanentDelete}
                  className="bg-red-600 hover:bg-red-700 h-9 text-white"
                >
                  {confirmingPermanentDelete ? "Deleting..." : "Delete Permanently"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Accept Order — Sub Hub Picker (shown when pending order has no subHubId) */}
      <Dialog open={!!pendingAcceptOrder} onOpenChange={(o) => { if (!o) { setPendingAcceptOrder(null); setAcceptPickSubHubId(""); setAcceptPickSubHubs([]); } }}>
        <DialogContent className="sm:max-w-[420px]">
          {pendingAcceptOrder && (
            <>
              <DialogHeader>
                <DialogTitle className="text-[#162B4D] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-green-600" />
                  Assign Sub Hub to Accept Order
                </DialogTitle>
              </DialogHeader>
              <div className="py-2 space-y-3">
                <p className="text-sm text-gray-700">
                  Order for <span className="font-semibold text-[#162B4D]">{pendingAcceptOrder.customerName}</span> has no sub hub assigned.
                  Select a sub hub to confirm and deduct inventory correctly.
                </p>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-black">Sub Hub <span className="text-red-500">*</span></Label>
                  {loadingAcceptSubHubs ? (
                    <p className="text-xs text-gray-400 py-2">Loading sub hubs…</p>
                  ) : acceptPickSubHubs.length === 0 ? (
                    <p className="text-xs text-red-500 py-2">No sub hubs found. Please assign a sub hub manually from the order detail panel first.</p>
                  ) : (
                    <select
                      value={acceptPickSubHubId}
                      onChange={(e) => setAcceptPickSubHubId(e.target.value)}
                      className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#162B4D]/20"
                    >
                      <option value="">— Select sub hub —</option>
                      {acceptPickSubHubs.map((h) => (
                        <option key={h.id} value={h.id}>{h.name}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="bg-amber-50 border border-amber-100 rounded-xl p-3">
                  <p className="text-xs text-amber-700 font-medium flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                    Without a sub hub, inventory will not be deducted when this order is confirmed.
                  </p>
                </div>
              </div>
              <DialogFooter className="gap-2">
                <Button
                  variant="outline"
                  onClick={() => { setPendingAcceptOrder(null); setAcceptPickSubHubId(""); setAcceptPickSubHubs([]); }}
                  className="h-9"
                >
                  Cancel
                </Button>
                <Button
                  disabled={!acceptPickSubHubId}
                  onClick={() => {
                    const sub = acceptPickSubHubs.find((h) => h.id === acceptPickSubHubId);
                    const order = pendingAcceptOrder;
                    setPendingAcceptOrder(null);
                    setAcceptPickSubHubId("");
                    setAcceptPickSubHubs([]);
                    acceptOrder(order, acceptPickSubHubId, sub?.name ?? "");
                  }}
                  className="bg-green-600 hover:bg-green-700 h-9 text-white gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Assign &amp; Accept
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject Order Dialog — captures cancellation reason */}
      <Dialog open={!!rejectingOrder} onOpenChange={(o) => { if (!o && !confirmingReject) { setRejectingOrder(null); setRejectReason(""); } }}>
        <DialogContent className="sm:max-w-[440px]">
          {rejectingOrder && (
            <>
              <DialogHeader>
                <DialogTitle className="text-red-600 flex items-center gap-2">
                  <XCircle className="w-4 h-4" />
                  Reject Order
                </DialogTitle>
              </DialogHeader>
              <div className="py-2 space-y-3">
                <p className="text-sm text-black">
                  Reject the order for{" "}
                  <span className="font-semibold">{rejectingOrder.customerName}</span>?
                  This will mark the order as <span className="font-semibold">Cancelled</span>.
                </p>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-black">Reason for cancellation <span className="text-red-500">*</span></Label>
                  <Textarea
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="e.g. Item out of stock, customer requested cancellation, address unreachable..."
                    className="text-sm min-h-[90px]"
                    autoFocus
                  />
                  <p className="text-[11px] text-black">This reason will be saved with the order.</p>
                </div>
              </div>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => { setRejectingOrder(null); setRejectReason(""); }} disabled={confirmingReject} className="h-9">Cancel</Button>
                <Button
                  onClick={submitReject}
                  disabled={confirmingReject || !rejectReason.trim()}
                  className="bg-red-600 hover:bg-red-700 h-9 text-white gap-1.5"
                >
                  <XCircle className="w-4 h-4" />
                  {confirmingReject ? "Rejecting..." : "Reject Order"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* UPI Variants Management Modal */}
      <Dialog open={managingUpiVariants} onOpenChange={(o) => { if (!o) { setManagingUpiVariants(false); setEditingVariant(null); setUpiVariantInput(""); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">Manage UPI Types</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            {/* Existing variants list */}
            {upiVariants.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-3">No UPI types yet. Add one below.</p>
            ) : (
              <ul className="space-y-1.5">
                {upiVariants.map((v) => (
                  <li key={v} className="flex items-center gap-2">
                    {editingVariant === v ? (
                      <>
                        <input
                          autoFocus
                          value={editVariantValue}
                          onChange={(e) => setEditVariantValue(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") renameUpiVariant(v); if (e.key === "Escape") { setEditingVariant(null); setEditVariantValue(""); } }}
                          className="flex-1 border border-blue-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
                        />
                        <button onClick={() => renameUpiVariant(v)} className="text-xs font-semibold text-blue-600 hover:text-blue-800 px-2 py-1 rounded hover:bg-blue-50">Save</button>
                        <button onClick={() => { setEditingVariant(null); setEditVariantValue(""); }} className="text-xs text-gray-400 hover:text-gray-600 px-1 py-1">✕</button>
                      </>
                    ) : (
                      <>
                        <span className="flex-1 text-sm font-medium text-gray-800">{v}</span>
                        <button
                          onClick={() => { setEditingVariant(v); setEditVariantValue(v); }}
                          className="text-xs text-gray-400 hover:text-blue-600 px-2 py-1 rounded hover:bg-blue-50 transition-colors"
                        >Edit</button>
                        <button
                          onClick={() => deleteUpiVariant(v)}
                          className="text-xs text-gray-400 hover:text-red-600 px-2 py-1 rounded hover:bg-red-50 transition-colors"
                        >Delete</button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {/* Add new variant */}
            <div className="flex items-center gap-2 pt-1 border-t border-gray-100">
              <input
                value={upiVariantInput}
                onChange={(e) => setUpiVariantInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addUpiVariant(); }}
                placeholder="e.g. Paytm, GPay, PhonePe…"
                className="flex-1 border border-gray-200 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
              <button
                onClick={addUpiVariant}
                disabled={!upiVariantInput.trim()}
                className="px-3 py-1.5 rounded text-sm font-semibold bg-[#1A56DB] text-white hover:bg-[#1447B4] disabled:opacity-50 transition-colors"
              >Add</button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setManagingUpiVariants(false); setEditingVariant(null); setUpiVariantInput(""); }} className="h-9">Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Payment Types Dialog */}
      <Dialog open={managingPaymentTypes} onOpenChange={(o) => { if (!o) { setManagingPaymentTypes(false); setEditingPayType(null); setPaymentTypeInput(""); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">Manage Payment Types</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <p className="text-xs text-gray-400">Default types (COD, UPI, Wallet, Card, Wallet+COD, Wallet+UPI, Wallet+Card) are always available. Add custom types below.</p>
            {customPaymentTypes.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-3">No custom payment types yet. Add one below.</p>
            ) : (
              <ul className="space-y-1.5">
                {customPaymentTypes.map((t) => (
                  <li key={t} className="flex items-center gap-2">
                    {editingPayType === t ? (
                      <>
                        <input
                          autoFocus
                          value={editPayTypeValue}
                          onChange={(e) => setEditPayTypeValue(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") renamePaymentType(t); if (e.key === "Escape") { setEditingPayType(null); setEditPayTypeValue(""); } }}
                          className="flex-1 border border-purple-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-purple-400"
                        />
                        <button onClick={() => renamePaymentType(t)} className="text-xs font-semibold text-purple-600 hover:text-purple-800 px-2 py-1 rounded hover:bg-purple-50">Save</button>
                        <button onClick={() => { setEditingPayType(null); setEditPayTypeValue(""); }} className="text-xs text-gray-400 hover:text-gray-600 px-1 py-1">✕</button>
                      </>
                    ) : (
                      <>
                        <span className="flex-1 text-sm font-medium text-gray-800">{t}</span>
                        <button onClick={() => { setEditingPayType(t); setEditPayTypeValue(t); }} className="text-xs text-gray-400 hover:text-purple-600 px-2 py-1 rounded hover:bg-purple-50 transition-colors">Edit</button>
                        <button onClick={() => deletePaymentType(t)} className="text-xs text-gray-400 hover:text-red-600 px-2 py-1 rounded hover:bg-red-50 transition-colors">Delete</button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center gap-2 pt-1 border-t border-gray-100">
              <input
                value={paymentTypeInput}
                onChange={(e) => setPaymentTypeInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addPaymentType(); }}
                placeholder="e.g. Cheque, Gift Card…"
                className="flex-1 border border-gray-200 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-purple-400"
              />
              <button
                onClick={addPaymentType}
                disabled={!paymentTypeInput.trim()}
                className="px-3 py-1.5 rounded text-sm font-semibold bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50 transition-colors"
              >Add</button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setManagingPaymentTypes(false); setEditingPayType(null); setPaymentTypeInput(""); }} className="h-9">Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Order Page — Full-screen POS (portal bypasses layout header+sidebar) */}
      {isCreatePage && createPortal(
      <div className="fixed inset-0 z-50 flex flex-col bg-white overflow-hidden" style={{ fontFamily: "'Poppins', sans-serif" }}>

        {/* ══ TOP HEADER ══ */}
        <div className="flex-shrink-0 bg-[#364F9F] flex items-center gap-3 px-4 h-14">
          <button
            onClick={() => { if (!creatingSaving) { setLocation("/orders"); resetCreateForm(); } }}
            disabled={creatingSaving}
            className="flex items-center gap-1.5 text-white transition-colors flex-shrink-0"
          >
            <ChevronLeft className="w-5 h-5" />
            <span className="text-sm font-medium hidden sm:inline">Orders</span>
          </button>
          <div className="w-px h-5 bg-white/20 flex-shrink-0" />
          <h1 className="text-base font-bold text-white flex-shrink-0">
            {editingOrderId ? "Edit Order" : "New Order"}
          </h1>
          <button type="button" onClick={() => setPasteDetailsOpen(true)} className="rounded-full border border-white/40 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/15 whitespace-nowrap">
            Paste details
          </button>
          {/* Hub selectors */}
          <div className="flex items-center gap-2 flex-1 min-w-0 ml-2">
            <Select value={selectedSuperHubId} onValueChange={(v) => { if (!loadingSuperHubs) setSelectedSuperHubId(v); }}>
              <SelectTrigger className={`h-8 text-xs rounded-full px-3 w-auto max-w-[140px] border-none shadow-none text-white [&>svg]:text-white [&_span]:!text-white transition-colors font-semibold ${selectedSuperHubId ? "bg-[#F05B4E] hover:bg-[#e04a3d]" : "bg-white/20 hover:bg-white/30"}`}>
                <SelectValue placeholder={loadingSuperHubs ? "Loading..." : "Super Hub"} />
              </SelectTrigger>
              <SelectContent>
                {superHubs.map((h) => (
                  <SelectItem key={h.id} value={h.id}><span className="text-sm">{h.name}</span></SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ChevronRight className="w-3.5 h-3.5 text-white flex-shrink-0" />
            <Select value={selectedSubHubId} onValueChange={(v) => { if (selectedSuperHubId && !loadingSubHubs) setSelectedSubHubId(v); }}>
              <SelectTrigger className={`h-8 text-xs rounded-full px-3 w-auto max-w-[140px] border-none shadow-none text-white [&>svg]:text-white [&_span]:!text-white transition-colors font-semibold ${selectedSubHubId ? "bg-[#F05B4E] hover:bg-[#e04a3d]" : "bg-white/20 hover:bg-white/30"}`}>
                <SelectValue placeholder={!selectedSuperHubId ? "Sub Hub" : loadingSubHubs ? "Loading..." : "Sub Hub"} />
              </SelectTrigger>
              <SelectContent>
                {subHubs.map((h) => (
                  <SelectItem key={h.id} value={h.id}><span className="text-sm">{h.name}</span></SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {/* Delivery / Takeaway pill toggle */}
          <div className="flex items-center gap-1 flex-shrink-0 bg-white/10 rounded-full p-0.5">
            <button
              type="button"
              onClick={() => {
                setPosProductMode("normal");
                setSelectedProducts([]);
                setPickerCategory(null);
                setProductSearch("");
                setSelectedTimeslotId("");
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${posProductMode === "normal" ? "bg-white text-[#364F9F] shadow-sm" : "text-white hover:bg-white/10"}`}
            >
              Normal
            </button>
            <button
              type="button"
              onClick={() => {
                setPosProductMode("preorder");
                setNextDayOrder(false);
                setOrderDeliveryType("delivery");
                setOrderDate(getTomorrowIST());
                setSelectedProducts([]);
                setPickerCategory(null);
                setProductSearch("");
                setSelectedTimeslotId("");
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${posProductMode === "preorder" ? "bg-[#F05B4E] text-white shadow-sm" : "text-white hover:bg-white/10"}`}
            >
              Preorder
            </button>
          </div>
          <div className="w-px h-6 bg-white/20 flex-shrink-0" />
          <div className="flex items-center gap-1 flex-shrink-0 bg-white/10 rounded-full p-0.5">
            <button
              type="button"
              onClick={() => {
                setOrderDeliveryType("delivery");
                if (!editingOrderId && posProductMode === "normal" && isAfterFivePMIST()) {
                  setNextDayOrder(true);
                  setNextDayAutoEnabled(true);
                  setOrderDate(getTomorrowIST());
                }
              }}
              className={`px-4 py-1.5 rounded-full text-sm font-semibold transition-all ${orderDeliveryType === "delivery" ? "bg-[#F05B4E] text-white shadow-sm" : "text-white"}`}
            >
              Delivery
            </button>
            <button
              type="button"
              disabled={posProductMode === "preorder"}
              onClick={() => {
                setOrderDeliveryType("takeaway");
                setNextDayOrder(false);
                setNextDayAutoEnabled(false);
                setOrderDate(getTodayIST());
              }}
              className={`px-4 py-1.5 rounded-full text-sm font-semibold transition-all ${posProductMode === "preorder" ? "text-white/30 cursor-not-allowed" : orderDeliveryType === "takeaway" ? "bg-[#F05B4E] text-white shadow-sm" : "text-white"}`}
            >
              Takeaway
            </button>
          </div>
          <div className={`flex h-8 flex-shrink-0 items-center gap-2 rounded-full border px-3 text-xs font-semibold transition-colors ${
            nextDayOrder
              ? "border-[#69D84F]/50 bg-[#69D84F]/15 text-white"
              : "border-white/15 bg-white/10 text-white"
          } ${orderDeliveryType === "takeaway" || posProductMode === "preorder" ? "opacity-60" : ""}`}>
            <span className="whitespace-nowrap">Next day</span>
            <Switch
              aria-label="Next day order"
              checked={nextDayOrder}
              disabled={orderDeliveryType === "takeaway" || posProductMode === "preorder" || (!editingOrderId && nextDayAutoEnabled)}
              title={
                orderDeliveryType === "takeaway"
                  ? "Next day is only available for delivery orders."
                  : posProductMode === "preorder"
                    ? "Preorders use their own delivery date."
                    : nextDayAutoEnabled && !editingOrderId
                      ? "Automatically enabled from 5 PM to midnight India time."
                      : "Mark this delivery for tomorrow."
              }
              onCheckedChange={(nextValue) => {
                if (!editingOrderId && nextDayAutoEnabled) return;
                setNextDayOrder(nextValue);
                setOrderDate(nextValue ? getTomorrowIST() : getTodayIST());
                setSelectedTimeslotId("");
              }}
              className="h-5 w-9 border-0 bg-white/35 shadow-none data-[state=checked]:bg-[#69D84F] data-[state=unchecked]:bg-white/35 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#364F9F] disabled:cursor-not-allowed disabled:opacity-100"
            />
          </div>
          {nextDayOrder && (
            <span className="hidden xl:inline text-[11px] font-semibold text-white/90 whitespace-nowrap">
              Delivery: {formatDeliveryDate(getTomorrowIST())}
            </span>
          )}
        </div>

        <Dialog open={pasteDetailsOpen} onOpenChange={setPasteDetailsOpen}>
          <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Paste WhatsApp order details</DialogTitle>
              <DialogDescription>Review the detected details. Nothing is submitted automatically, and uncertain details must be checked manually.</DialogDescription>
            </DialogHeader>
            <Textarea
              value={pastedOrderText}
              onChange={(event) => setPastedOrderText(event.target.value)}
              placeholder="Paste the customer’s WhatsApp message here..."
              className="min-h-36"
              aria-label="WhatsApp order text"
            />
            {pastedOrderText.trim() && (
              <div className="space-y-2 rounded-lg border bg-gray-50 p-3 text-sm">
                <p><strong>Phone:</strong> {pastedOrder.phones.join(", ") || "Not detected"}</p>
                <p><strong>Name:</strong> {pastedOrder.name || "Not detected"}</p>
                <p><strong>Address:</strong> {pastedOrder.address || "Not detected"}</p>
                <p><strong>Pincode:</strong> {pastedOrder.pincode || "Not detected"} · <strong>Area:</strong> {pastedOrder.area || "Select manually"}</p>
                <p><strong>Products:</strong> {pastedOrder.items.length ? pastedOrder.items.map((item) => `${item.name} × ${item.quantity} ${item.unit}${item.cuttingMethods.length ? ` (${item.cuttingMethods[0]})` : ""}`).join(", ") : "No safe matches — select manually"}</p>
                {pastedOrder.cuttingInstructions.length > 0 && <p><strong>Added to order notes:</strong> {pastedOrder.cuttingInstructions.join(" · ")}</p>}
                {pastedOrder.warnings.map((warning, index) => <p key={index} className="text-amber-800">{warning}</p>)}
                <p className="text-xs text-gray-500">Check the original message for anything not detected. Google Maps links are checked when you fill the POS.</p>
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setPasteDetailsOpen(false)}>Cancel</Button>
              <Button type="button" onClick={() => void applyPastedOrder()} disabled={!pastedOrderText.trim() || applyingPastedOrder || !selectedSubHubId || loadingProducts} className="bg-[#1A56DB] text-white hover:bg-[#1447B4] hover:text-white">
                {applyingPastedOrder ? "Checking customer…" : "Fill POS details"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={currentInventoryDialogOpen} onOpenChange={setCurrentInventoryDialogOpen}>
          <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Current inventory WhatsApp message</DialogTitle>
              <DialogDescription>
                This uses in-stock products and prices from the selected POS hub, including each available weight or fish batch.
              </DialogDescription>
            </DialogHeader>
            <Textarea
              value={currentInventoryMessage}
              readOnly
              className="min-h-[320px] font-mono text-sm leading-relaxed"
              aria-label="Current inventory WhatsApp message"
              data-testid="textarea-current-inventory-message"
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCurrentInventoryDialogOpen(false)} data-testid="button-close-inventory-message">
                Close
              </Button>
              <Button type="button" onClick={() => void copyCurrentInventoryMessage()} className="bg-[#1A56DB] text-white hover:bg-[#1447B4]" data-testid="button-copy-inventory-message">
                <Copy className="mr-2 h-4 w-4" />
                Copy message
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ══ MAIN BODY — 3 columns ══ */}
        <div className="flex flex-1 min-h-0 overflow-hidden">

          {/* ── LEFT: CATEGORIES ── */}
          <div className="w-44 flex-shrink-0 bg-[#364F9F] flex flex-col overflow-hidden">
            <div className="px-4 pt-4 pb-2 flex-shrink-0">
              <p className="text-[11px] font-bold text-white/50 uppercase tracking-widest">Categories</p>
            </div>
            <div className="flex-1 overflow-y-auto pb-4">
              <button
                onClick={() => setPickerCategory(null)}
                className={`w-full flex items-center gap-2 px-4 py-2.5 text-sm font-medium transition-all text-left ${
                  !pickerCategory ? "bg-[#F05B4E] text-white" : "text-white hover:bg-white/10"
                }`}
              >
                <span className="truncate flex-1">All Items</span>
                <span className={`text-[11px] font-bold min-w-[20px] h-5 px-1.5 rounded-full flex-shrink-0 flex items-center justify-center ${!pickerCategory ? "bg-[#162B4D] text-white" : "bg-[#F05B4E] text-white"}`}>{productsForMode.length}</span>
              </button>
              {loadingProducts ? (
                <div className="px-4 py-6 text-xs text-white/40 text-center">Loading...</div>
              ) : filteredCategories.map((cat) => (
                <button
                  key={cat.name}
                  onClick={() => setPickerCategory(cat.name)}
                  className={`w-full flex items-center gap-2 px-4 py-2.5 text-sm font-medium transition-all text-left ${
                    pickerCategory === cat.name ? "bg-[#F05B4E] text-white" : "text-white hover:bg-white/10"
                  }`}
                >
                  <span className="truncate flex-1 capitalize">{cat.name}</span>
                  <span className={`text-[11px] font-bold min-w-[20px] h-5 px-1.5 rounded-full flex-shrink-0 flex items-center justify-center ${pickerCategory === cat.name ? "bg-[#162B4D] text-white" : "bg-[#F05B4E] text-white"}`}>{cat.count}</span>
                </button>
              ))}
              {!loadingProducts && productCategories.length === 0 && selectedSubHubId && (
                <p className="px-4 py-4 text-xs text-white/30 text-center">No products loaded</p>
              )}
              {!selectedSubHubId && (
                <p className="px-4 py-4 text-xs text-white/30 text-center">Select a hub to load menu</p>
              )}
            </div>
          </div>

          {/* ── CENTER: PRODUCTS GRID ── */}
          <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-gray-50">
            {/* Search bar */}
            <div className="px-4 py-3 border-b border-gray-200 bg-white flex-shrink-0 flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <Input
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder={pickerCategory ? `Search in ${pickerCategory}...` : "Search menu items..."}
                  className="pl-9 h-9 text-sm bg-gray-50 border-gray-200 focus:bg-white"
                />
                {productSearch && (
                  <button onClick={() => setProductSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <span className="text-xs text-gray-400 flex-shrink-0 whitespace-nowrap font-medium">
                {filteredProducts.length} item{filteredProducts.length !== 1 ? "s" : ""}
                {pickerCategory ? ` in ${pickerCategory}` : ""}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={createCurrentInventoryMessage}
                disabled={!selectedSubHubId || loadingProducts}
                className="h-9 flex-shrink-0 gap-1.5 border-[#1A56DB]/30 px-2.5 text-[#1A56DB] hover:bg-blue-50 sm:px-3"
                data-testid="button-current-inventory-message"
              >
                <Copy className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">WhatsApp inventory</span>
                <span className="sm:hidden">Inventory</span>
              </Button>
            </div>

            {/* Product grid */}
            <div className="flex-1 overflow-y-auto p-4">
              {!selectedSubHubId ? (
                <div className="flex flex-col items-center justify-center h-full text-center">
                  <div className="w-16 h-16 rounded-2xl bg-[#162B4D]/10 flex items-center justify-center mb-4">
                    <Building2 className="w-7 h-7 text-[#162B4D]/40" />
                  </div>
                  <p className="text-base font-semibold text-gray-600">Select a hub to view menu</p>
                  <p className="text-sm text-gray-400 mt-1">Use the hub dropdowns in the top bar</p>
                </div>
              ) : loadingProducts ? (
                <div className="grid grid-cols-4 gap-3">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <Skeleton key={i} className="h-36 rounded-xl" />
                  ))}
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-40 text-center">
                  <Package className="w-10 h-10 text-gray-200 mb-3" />
                  <p className="text-sm font-medium text-gray-500">
                    {posProductMode === "preorder" ? "No products available for preorder" : "No products found"}
                  </p>
                  {posProductMode === "preorder" && (
                    <p className="text-xs text-gray-400 mt-1 max-w-xs">
                      Try another future delivery date or check whether products are archived or manually unavailable.
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-3">
                  {filteredProducts.map((p) => {
                    const pid = String(p.posProductId ?? p._id);
                    const inventoryBatchId = p.posInventoryBatchId ? String(p.posInventoryBatchId) : undefined;
                    const bulkWeightKg = Number(p.posBulkWeightKg) > 0 ? Number(p.posBulkWeightKg) : undefined;
                    const displayName = p.posDisplayName ?? (p.variantLabel ? `${p.name} (${p.variantLabel})` : p.name);
                    const compatibleAddOns = p.isCombo ? [] : getPosCompatibleAddOns(p, subHubAddOnProducts);
                    const cartItemIndex = selectedProducts.findIndex((sp) => {
                      if (sp.productId !== pid) return false;
                      if (inventoryBatchId) return sp.inventoryBatchId === inventoryBatchId;
                      if (bulkWeightKg) {
                        const selectedWeight = Number(sp.bulkWeightKg);
                        return !sp.inventoryBatchId
                          && sp.posWeightOverride !== true
                          && selectedWeight > 0
                          && Math.abs(selectedWeight - bulkWeightKg) < 0.0005;
                      }
                      return !sp.inventoryBatchId && !sp.bulkWeightKg;
                    });
                    const cartItem = cartItemIndex >= 0 ? selectedProducts[cartItemIndex] : undefined;
                    const stock = Number(p.quantity) || 0;
                    const isPreorder = posProductMode === "preorder";
                    const outOfStock = !isPreorder && stock <= 0;
                    const lowStock = !isPreorder && stock > 0 && stock <= 5;
                    const selectedBulkKg = bulkWeightKg
                      ? selectedProducts
                          .filter((item) => item.productId === pid && Number(item.bulkWeightKg) > 0)
                          .reduce((total, item) => total + item.quantity * Number(item.bulkWeightKg), 0)
                      : 0;
                    const sharedBulkStockKg = Number(p.posBulkSharedStockKg) || 0;
                    const atMax = !isPreorder && (bulkWeightKg
                      ? selectedBulkKg + bulkWeightKg > sharedBulkStockKg + 1e-9
                      : cartItem ? cartItem.quantity >= stock : false);
                    const canAdd = !outOfStock && !(p.posFishPreorderByKg && p.posFishPriceMissing);
                    const quantityStep = cartItem?.preorderWholeFishByKg === true ? 0.5 : 1;
                    return (
                      <div
                        key={String(p._id)}
                        className={`relative rounded-xl border-2 transition-all select-none flex flex-col ${
                          !canAdd
                            ? "border-gray-100 bg-gray-50 opacity-40 cursor-not-allowed"
                            : cartItem
                              ? "border-[#1A56DB] bg-blue-50/60 shadow-md shadow-blue-100"
                              : "border-gray-200 bg-white hover:border-[#1A56DB]/60 hover:shadow-md cursor-pointer"
                        }`}
                        onClick={() => {
                          if (!isPreorder && outOfStock) {
                            toast({
                              title: p.posFishUnavailable ? "Fish details required" : "Out of stock",
                              description: p.posFishUnavailable
                                ? `Add a fish weight and total price for ${p.name} in Stock Adjustment.`
                                : `${displayName} is unavailable.`,
                              variant: "destructive",
                            });
                            return;
                          }
                          if (p.posFishPreorderByKg && p.posFishPriceMissing) {
                            toast({
                              title: "Fish rate required",
                              description: `Set a price per kilogram for ${p.name} before adding it as a preorder.`,
                              variant: "destructive",
                            });
                            return;
                          }
                          if (atMax) { toast({ title: "Stock limit reached", description: `Only ${stock} available.`, variant: "destructive" }); return; }
                          setSelectedProducts((prev) => {
                            const existingIndex = prev.findIndex((sp) => {
                              if (sp.productId !== pid) return false;
                              if (inventoryBatchId) return sp.inventoryBatchId === inventoryBatchId;
                              if (bulkWeightKg) {
                                const selectedWeight = Number(sp.bulkWeightKg);
                                return !sp.inventoryBatchId
                                  && sp.posWeightOverride !== true
                                  && selectedWeight > 0
                                  && Math.abs(selectedWeight - bulkWeightKg) < 0.0005;
                              }
                              return !sp.inventoryBatchId && !sp.bulkWeightKg;
                            });
                            if (existingIndex >= 0) {
                              const increment = p.posFishPreorderByKg ? 0.5 : 1;
                              return prev.map((sp, index) => index === existingIndex ? { ...sp, quantity: sp.quantity + increment } : sp);
                            }
                            return [...prev, {
                              productId: pid,
                              name: p.posFishPreorderByKg ? `${displayName} (per kg)` : displayName,
                              price: Number(p.price) || 0,
                              unit: p.unit ?? "",
                              quantity: 1,
                              cuttingMethods: [],
                              isCombo: Boolean(p.isCombo),
                              ...(p.posFishPreorderByKg ? { preorderWholeFishByKg: true } : {}),
                              ...(bulkWeightKg ? {
                                bulkWeightKg,
                                bulkSourceWeightKg: bulkWeightKg,
                                bulkPricePerKg: Number(p.fishPricePerKg) > 0
                                  ? Number(p.fishPricePerKg)
                                  : (Number(p.price) || 0) / bulkWeightKg,
                                bulkBaseName: String(p.name ?? displayName),
                                bulkWeightStepGrams: "",
                                posWeightOverride: false,
                              } : {}),
                              ...(inventoryBatchId ? {
                                inventoryBatchId,
                                batchNumber: String(p.posFishBatchNumber ?? ""),
                                fishWeightKg: Number(p.posFishWeightKg),
                              } : {}),
                            }];
                          });
                        }}
                      >
                        {p.imageUrl && (
                          <img src={p.imageUrl} alt="" className="w-full h-20 object-cover rounded-t-[10px]" />
                        )}
                        <div className="p-2.5 flex flex-col flex-1">
                          <p className="text-sm font-medium text-[#162B4D] leading-snug line-clamp-2 min-h-[2.5rem]">{displayName}</p>
                          {compatibleAddOns.length > 0 && (
                            <p
                              data-testid={`text-pos-addons-available-${pid}`}
                              className="text-[10px] font-semibold text-emerald-700 leading-4"
                            >
                              {compatibleAddOns.length} add-on{compatibleAddOns.length === 1 ? "" : "s"} available
                            </p>
                          )}
                          <p className="text-xs text-gray-400 uppercase tracking-wide truncate h-4">
                            {p.posFishWeightKg != null
                              ? `${p.posFishWeightKg} kg · whole fish${p.posIncompleteFishCount > 0 ? ` · ${p.posIncompleteFishCount} need details` : ""}`
                              : p.posBulkWeightKg != null
                                ? `${p.posBulkWeightLabel} portion${
                                    p.posBulkAverageWeightLabel !== p.posBulkWeightLabel
                                      ? ` · avg ${p.posBulkAverageWeightLabel}`
                                      : ""
                                  }${isPreorder ? " · preorder" : ` · ${stock} available`}`
                                : p.posFishPreorderByKg
                                  ? "Whole fish preorder · priced per kg"
                                : p.category || "\u00A0"}
                          </p>
                          <div className="flex items-center justify-between mt-auto pt-1.5 gap-1">
                            <div className="min-w-0 flex-1">
                              {isPreorder ? (
                                <>
                                  {p.posFishPriceMissing
                                    ? <p className="text-[10px] font-semibold text-amber-600">Rate per kg needed</p>
                                    : <p className="text-[10px] font-medium text-blue-600">Preorder · no stock limit</p>}
                                  {!p.posFishPriceMissing && (
                                    <p className="text-sm font-semibold text-[#1A56DB]">
                                      ₹{Number(p.price).toLocaleString("en-IN")}
                                      {bulkWeightKg ? " / portion" : p.unit ? ` / ${p.unit}` : ""}
                                    </p>
                                  )}
                                </>
                              )
                                : p.posFishUnavailable
                                ? <p className="text-[10px] font-semibold text-amber-600">Needs weight + price</p>
                                : p.posFishWeightKg == null && p.posBulkWeightKg == null
                                  ? <p className="text-[10px] font-medium text-gray-400">No fish in stock</p>
                                  : <p className="text-sm font-semibold text-[#1A56DB]">₹{Number(p.price).toLocaleString("en-IN")}</p>}
                              {lowStock && !outOfStock && <p className="text-[10px] font-medium text-amber-500 leading-none">Only {stock} left</p>}
                              {outOfStock && <p className="text-[10px] font-bold text-red-500 leading-none">Out of stock</p>}
                            </div>
                            {cartItem ? (
                              <div className="flex items-center bg-[#1A56DB] rounded-lg overflow-hidden shadow-sm flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                                <button
                                  className="w-6 h-6 flex items-center justify-center text-white hover:bg-[#1447B4] font-bold text-sm"
                                  onClick={(e) => { e.stopPropagation(); setSelectedProducts((arr) => cartItem.quantity <= quantityStep ? arr.filter((_, index) => index !== cartItemIndex) : arr.map((x, index) => index === cartItemIndex ? { ...x, quantity: x.quantity - quantityStep } : x)); }}
                                >−</button>
                                <span className="text-xs font-bold text-white min-w-[16px] text-center">{cartItem.quantity}</span>
                                <button
                                  className="w-6 h-6 flex items-center justify-center text-white hover:bg-[#1447B4] font-bold text-sm disabled:opacity-40"
                                  disabled={atMax}
                                  onClick={(e) => { e.stopPropagation(); if (!atMax) setSelectedProducts((arr) => arr.map((x, index) => index === cartItemIndex ? { ...x, quantity: x.quantity + quantityStep } : x)); }}
                                >+</button>
                              </div>
                            ) : canAdd && (
                              <div className="w-6 h-6 rounded-full bg-[#1A56DB] flex items-center justify-center shadow-sm flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                                <Plus className="w-3.5 h-3.5 text-white" />
                              </div>
                            )}
                          </div>
                        </div>
                        {!p.isCombo && posProductMode !== "preorder" && (
                          <button
                            type="button"
                            aria-label={`Manage batches for ${p.name}`}
                            title="Manage stock batches"
                            onClick={(event) => {
                              event.stopPropagation();
                              setBatchManagerProduct({
                                productId: pid,
                                subHubId: selectedSubHubId,
                                superHubId: selectedSuperHubId,
                                name: String(p.name ?? displayName),
                                shortCode: p.shortCode ? String(p.shortCode) : undefined,
                                unit: String(p.unit ?? ""),
                                inventoryMode: p.fishInventoryMode === "whole_fish" || p.wholeFishInventory === true
                                  ? "whole_fish"
                                  : p.fishInventoryMode === "bulk_portions" ? "bulk_portions" : "standard",
                                fishPricePerKg: Number(p.fishPricePerKg) > 0 ? Number(p.fishPricePerKg) : null,
                              });
                            }}
                            className="absolute right-2 top-2 z-10 inline-flex h-7 items-center gap-1 rounded-md border border-gray-200 bg-white/95 px-2 text-[10px] font-semibold text-[#364F9F] shadow-sm hover:bg-blue-50"
                          >
                            <Pencil className="h-3 w-3" />
                            Batches
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* ── RIGHT: ORDER PANEL — split: customer/schedule | cart ── */}
          <div className="w-[600px] flex-shrink-0 border-l border-gray-200 bg-white flex flex-row overflow-hidden">

            {/* ── Left half: Customer + Address + Schedule ── */}
            <div className="w-[320px] flex-shrink-0 border-r border-gray-200 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto">

              {/* Customer — phone-search UX */}
              <div className="px-4 pt-3 pb-3 border-b border-gray-100">
                <p className="text-sm font-normal text-gray-900 flex items-center gap-1.5 mb-2">
                  <img src="/icon-customer.png" className="w-4 h-4 object-contain" alt="" />
                  Customer
                  {orderDeliveryType === "takeaway" && <span className="text-[10px] font-medium text-gray-400">(optional)</span>}
                </p>
                {orderDeliveryType === "takeaway" && !chosenCustomer && (
                  <p className="mb-2 text-[11px] text-gray-400">Leave blank to place a walk-in order.</p>
                )}

                {/* ── State A: customer already selected ── */}
                {chosenCustomer ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50">
                      <div className="w-8 h-8 rounded-full bg-[#162B4D] flex items-center justify-center text-white text-sm font-bold flex-shrink-0">{chosenCustomer.name?.charAt(0).toUpperCase() || "?"}</div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-[#162B4D] truncate">{chosenCustomer.name}</p>
                        <p className="text-xs text-gray-400">{chosenCustomer.phone}</p>
                      </div>
                      <button onClick={() => { setChosenCustomer(null); setSelectedAddressIdx(null); setCustomerSearch(""); setNewCustomer({ name: "", phone: "", email: "", dateOfBirth: "" }); }} className="text-gray-300 hover:text-red-400 flex-shrink-0 p-0.5"><X className="w-3.5 h-3.5" /></button>
                    </div>
                    {(() => {
                      const effBal = (Number(chosenCustomer.walletBalance) || 0) + (editingOrderId && editingOrderCustomerId && String(chosenCustomer.id) === editingOrderCustomerId ? editingOrderWalletUsed : 0);
                      // If wallet is negative, that debt is also owed — fold it into pending due
                      const walletDebt = effBal < 0 ? Math.abs(effBal) : 0;
                      const totalDue = (Number(chosenCustomer.totalDue) || 0) + walletDebt;
                      return (
                        <>
                          {effBal > 0 && (
                            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-blue-100 bg-blue-50">
                              <Wallet className="w-3 h-3 text-blue-500 flex-shrink-0" />
                              <span className="text-xs font-semibold text-blue-700">Fresh Stock Xchange Wallet: ₹{effBal.toLocaleString("en-IN")}</span>
                            </div>
                          )}
                          {totalDue > 0 && (
                            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50">
                              <svg className="w-3 h-3 text-red-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>
                              <span className="text-xs font-semibold text-red-700">Pending dues: ₹{totalDue.toLocaleString("en-IN")}</span>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>

                ) : orderDeliveryType === "takeaway" && customerMode === "new" ? (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#1A56DB] flex items-center gap-1.5">
                      <UserPlus className="w-3.5 h-3.5" /> New customer
                    </p>
                    <p className="text-[11px] text-gray-400">
                      Customer details are optional for this order. Enter a name and phone only if you want to save a customer profile.
                    </p>
                    <Input
                      value={newCustomer.name}
                      onChange={(e) => setNewCustomer((customer) => ({ ...customer, name: e.target.value }))}
                      placeholder="Full name (for customer profile)"
                      className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0"
                    />
                    <Input
                      value={newCustomer.phone}
                      onChange={(e) => setNewCustomer((customer) => ({ ...customer, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))}
                      placeholder="10-digit phone (for customer profile)"
                      className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0"
                      inputMode="numeric"
                      maxLength={10}
                    />
                    <Input
                      value={newCustomer.email}
                      onChange={(e) => setNewCustomer((customer) => ({ ...customer, email: e.target.value }))}
                      placeholder="Email (optional)"
                      className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0"
                      type="email"
                    />
                    <Input
                      value={newCustomer.dateOfBirth}
                      onChange={(e) => setNewCustomer((customer) => ({ ...customer, dateOfBirth: e.target.value }))}
                      placeholder="Date of birth (optional)"
                      className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0"
                      type="date"
                    />
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleSaveTakeawayCustomer()}
                        disabled={savingTakeawayCustomer}
                        className="flex-1 h-8 rounded-lg bg-[#1A56DB] text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
                      >
                        {savingTakeawayCustomer ? "Saving…" : "Save customer"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomerMode("existing");
                          setCustomerSearch("");
                          setNewCustomer({ name: "", phone: "", email: "", dateOfBirth: "" });
                        }}
                        disabled={savingTakeawayCustomer}
                        className="h-8 rounded-lg border border-gray-200 px-3 text-xs font-semibold text-gray-500 hover:bg-gray-50 disabled:opacity-50"
                      >
                        Skip customer
                      </button>
                    </div>
                  </div>
                ) : (() => {
                  const searchTrimmed = customerSearch.trim();
                  const isPhoneOnly = /^\d+$/.test(searchTrimmed);
                  const digits = searchTrimmed.replace(/\D/g, "").slice(0, 10);
                  const phoneMatches = isPhoneOnly && digits.length > 0
                    ? allCustomers.filter((c: any) => (c.phone || "").replace(/\D/g, "").includes(digits))
                    : [];
                  const nameMatches = !isPhoneOnly && searchTrimmed.length > 1
                    ? allCustomers.filter((c: any) => (c.name || "").toLowerCase().includes(searchTrimmed.toLowerCase()))
                    : [];
                  const allMatches = isPhoneOnly ? phoneMatches : nameMatches;
                  const isComplete = isPhoneOnly && digits.length === 10;
                  const noMatch = isComplete && phoneMatches.length === 0;

                  return (
                    <>
                      {/* Phone / Name search input */}
                      <div className="relative">
                        <Phone className="absolute left-0 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                        <Input
                          value={customerSearch}
                          onChange={(e) => {
                            let val = e.target.value;
                            const isAllDigits = /^\d*$/.test(val);
                            if (isAllDigits) {
                              val = val.slice(0, 10);
                              setNewCustomer((n) => ({ ...n, phone: val }));
                              setNewAddress((a) => ({ ...a, phone: val }));
                            }
                            setCustomerSearch(val);
                          }}
                          placeholder="Search by name or phone…"
                          className="pl-6 h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                        />
                        {customerSearch.length > 0 && (
                          <button onClick={() => { setCustomerSearch(""); setNewCustomer({ name: "", phone: "", email: "", dateOfBirth: "" }); }} className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-300 hover:text-gray-500"><X className="w-3.5 h-3.5" /></button>
                        )}
                      </div>
                      {orderDeliveryType === "takeaway" && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomerMode("new");
                            setChosenCustomer(null);
                            setCustomerSearch("");
                            setNewCustomer({ name: "", phone: "", email: "", dateOfBirth: "" });
                          }}
                          className="mt-2 flex items-center gap-1.5 rounded-md border border-[#1A56DB]/20 px-2.5 py-1.5 text-xs font-semibold text-[#1A56DB] hover:bg-blue-50"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Add new customer
                        </button>
                      )}

                      {/* Matching existing customers */}
                      {!noMatch && allMatches.length > 0 && (
                        <div className="mt-1.5 border border-gray-200 rounded-lg overflow-hidden">
                          {allMatches.slice(0, 4).map((c: any) => (
                            <button key={c.id} type="button"
                              onClick={() => handleSelectCustomer(c)}
                              className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-blue-50 transition-colors text-left border-b border-gray-100 last:border-0"
                            >
                              <div className="w-7 h-7 rounded-full bg-gray-100 flex items-center justify-center text-xs font-bold text-gray-600 flex-shrink-0">{c.name?.charAt(0).toUpperCase() || "?"}</div>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-semibold text-[#162B4D] truncate">{c.name}</p>
                                <p className="text-xs text-gray-400">{c.phone}</p>
                              </div>
                              <Check className="w-3.5 h-3.5 text-gray-300 flex-shrink-0" />
                            </button>
                          ))}
                        </div>
                      )}

                      {/* New customer form — appears automatically when 10 digits entered and no match */}
                      {noMatch && (
                        <div className="mt-2 space-y-1.5">
                          <p className="text-xs font-semibold text-[#1A56DB] flex items-center gap-1.5"><UserPlus className="w-3.5 h-3.5" />New customer — fill in details</p>
                          <Input value={newCustomer.name} onChange={(e) => { setNewCustomer((n) => ({ ...n, name: e.target.value })); setNewAddress((a) => ({ ...a, name: e.target.value })); }} placeholder="Full name *" className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                          <Input value={newCustomer.email} onChange={(e) => setNewCustomer((n) => ({ ...n, email: e.target.value }))} placeholder="Email (optional)" className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" type="email" />
                          <Input value={newCustomer.dateOfBirth} onChange={(e) => setNewCustomer((n) => ({ ...n, dateOfBirth: e.target.value }))} placeholder="Date of birth (optional)" className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" type="date" />
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              {/* Delivery Address */}
              {orderDeliveryType === "delivery" && (
                <div className="px-4 pt-3 pb-3 border-b border-gray-100">
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="min-w-0">
                      <p className="text-sm font-normal text-gray-900 flex items-center gap-1.5"><img src="/icon-address.png" className="w-4 h-4 object-contain" alt="" />Address</p>
                      <span className="mt-1 inline-flex max-w-full px-2 py-0.5 rounded-full text-[10px] font-semibold border border-blue-200 text-blue-700 bg-blue-50 whitespace-nowrap" data-testid="badge-area-city-charge">
                        {selectedAreaEntry ? `Delivery fee +₹${selectedAreaCharge}` : "Select area/city"}
                      </span>
                    </div>
                    {chosenCustomer && Array.isArray(chosenCustomer.addresses) && chosenCustomer.addresses.length > 0 && (
                      <div className="flex items-center gap-0.5 bg-gray-100 rounded-full p-0.5 flex-shrink-0">
                        <button onClick={() => setOrderAddressMode("saved")} className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${orderAddressMode === "saved" ? "bg-[#1A56DB] text-white shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>Saved</button>
                        <button onClick={() => setOrderAddressMode("new")} className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${orderAddressMode === "new" ? "bg-[#1A56DB] text-white shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>New</button>
                      </div>
                    )}
                  </div>
                  {chosenCustomer && orderAddressMode === "saved" && Array.isArray(chosenCustomer.addresses) && chosenCustomer.addresses.length > 0 ? (
                    <div className="space-y-2">
                      {/* Address selector tabs — always shown for saved addresses */}
                      <div className="flex gap-1.5 flex-wrap">
                        {(() => {
                          const displayLabels = buildDisplayLabels(chosenCustomer.addresses);
                          return chosenCustomer.addresses.map((a: any, i: number) => (
                            <button key={i} type="button" onClick={() => setSelectedAddressIdx(i)}
                              className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${selectedAddressIdx === i ? "bg-[#1A56DB] text-white border-[#1A56DB]" : "border-gray-200 text-gray-500 bg-white hover:bg-gray-50"}`}>
                              {displayLabels[i]}
                            </button>
                          ));
                        })()}
                      </div>
                      {/* Prompt to select address when none chosen yet */}
                      {selectedAddressIdx === null ? (
                        <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-amber-200 bg-amber-50">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                          <span className="text-xs font-medium text-amber-700">Select an address above to continue</span>
                        </div>
                      ) : (
                        /* Full editable form for the selected address */
                        <div className="space-y-0">
                          <div className="grid grid-cols-2 gap-x-2 gap-y-0">
                            <Input value={editedSavedAddress.name} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, name: e.target.value }))} placeholder="Recipient name" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                            <Input value={editedSavedAddress.phone} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))} placeholder="Phone" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" inputMode="numeric" />
                            <Input value={editedSavedAddress.building} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, building: e.target.value }))} placeholder="Building / Flat *" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                            <Input value={editedSavedAddress.street} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, street: e.target.value }))} placeholder="Street / Landmark" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                            <Select
                              value={subHubCityAreas.some((entry: any) => entry.name === editedSavedAddress.cityArea) ? editedSavedAddress.cityArea : ""}
                              onValueChange={(cityArea) => setEditedSavedAddress((a) => ({ ...a, area: cityArea, cityArea, city: cityArea }))}
                            >
                              <SelectTrigger className="h-8 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none px-0 text-sm" data-testid="select-pos-saved-area-city">
                                <SelectValue placeholder={subHubCityAreas.length ? "Area/City *" : "No area/cities configured"} />
                              </SelectTrigger>
                              <SelectContent className="max-h-64">
                                {subHubCityAreas.map((entry: any) => <SelectItem key={entry.name} value={entry.name}>{entry.name}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            <Input value={editedSavedAddress.pincode} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) }))} placeholder="Pincode *" className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" inputMode="numeric" />
                          </div>
                          <div className="flex justify-end pt-2">
                            <PosMapButton
                              testId="button-pos-map-saved-delivery"
                              hasPin={editedSavedAddress.latitude !== null && editedSavedAddress.longitude !== null}
                              onClick={() => openPosMap("saved")}
                            />
                          </div>
                          {/* Save / Cancel — only shown when user has changed something vs the original */}
                          {savedAddrDirty && (
                            <div className="flex gap-2 pt-2">
                              <button
                                type="button"
                                disabled={savingAddress}
                                onClick={async () => {
                                  if (!chosenCustomer?.id) return;
                                  setSavingAddress(true);
                                  try {
                                    const currentAddresses = Array.isArray(chosenCustomer.addresses) ? [...chosenCustomer.addresses] : [];
                                    const f = editedSavedAddress;
                                    currentAddresses[selectedAddressIdx] = { ...(currentAddresses[selectedAddressIdx] ?? {}), label: f.label, name: f.name, phone: f.phone, building: f.building, street: f.street, area: f.cityArea || f.area, cityArea: f.cityArea || f.area, landmark: f.landmark, pincode: f.pincode, city: f.cityArea || f.city || f.area, state: f.state, ...validAddressCoordinates(f) };
                                    await apiFetch(`/api/customers/${chosenCustomer.id}`, { method: "PUT", body: JSON.stringify({ addresses: currentAddresses }) });
                                    // Update baseline — makes dirty = false, buttons hide immediately
                                    setOriginalSavedAddress({ ...editedSavedAddress });
                                    setChosenCustomer((c: any) => ({ ...c, addresses: currentAddresses }));
                                    toast({ title: "Address saved" });
                                  } catch {
                                    toast({ title: "Failed to save address", variant: "destructive" });
                                  } finally {
                                    setSavingAddress(false);
                                  }
                                }}
                                className="flex-1 h-7 rounded-lg bg-[#1A56DB] text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
                              >
                                {savingAddress ? "Saving…" : "Save Address"}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  // Revert to the baseline — makes dirty = false, buttons hide
                                  setEditedSavedAddress({ ...originalSavedAddress });
                                }}
                                className="flex-1 h-7 rounded-lg border border-gray-200 text-gray-500 text-xs font-semibold hover:bg-gray-50 transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex gap-1.5">
                        {["Home", "Work", "Other"].map((lbl) => (
                          <button key={lbl} type="button" onClick={() => setNewAddress((a) => ({ ...a, label: lbl }))} className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${newAddress.label === lbl ? "bg-[#1A56DB] text-white border-[#1A56DB]" : "border-gray-200 text-gray-500 bg-white hover:bg-gray-50"}`}>{lbl}</button>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-0">
                        <Input value={newAddress.name} onChange={(e) => setNewAddress((a) => ({ ...a, name: e.target.value }))} placeholder="Recipient name *" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                        <Input value={newAddress.phone} onChange={(e) => setNewAddress((a) => ({ ...a, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))} placeholder="Phone *" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" inputMode="numeric" />
                        <Input value={newAddress.building} onChange={(e) => setNewAddress((a) => ({ ...a, building: e.target.value }))} placeholder="Building / Flat *" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                        <Input value={newAddress.street} onChange={(e) => setNewAddress((a) => ({ ...a, street: e.target.value }))} placeholder="Street / Landmark" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                            <Select
                              value={subHubCityAreas.some((entry: any) => entry.name === newAddress.cityArea) ? newAddress.cityArea : ""}
                              onValueChange={(cityArea) => setNewAddress((a) => ({ ...a, area: cityArea, cityArea, city: cityArea }))}
                            >
                              <SelectTrigger className="h-8 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none px-0 text-sm" data-testid="select-pos-new-area-city">
                                <SelectValue placeholder={subHubCityAreas.length ? "Area/City *" : "No area/cities configured"} />
                              </SelectTrigger>
                              <SelectContent className="max-h-64">
                                {subHubCityAreas.map((entry: any) => <SelectItem key={entry.name} value={entry.name}>{entry.name}</SelectItem>)}
                              </SelectContent>
                            </Select>
                        <Input value={newAddress.pincode} onChange={(e) => setNewAddress((a) => ({ ...a, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) }))} placeholder="Pincode *" className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" inputMode="numeric" />
                      </div>
                      <div className="flex justify-end">
                        <PosMapButton
                          testId="button-pos-map-new-delivery"
                          hasPin={newAddress.latitude !== null && newAddress.longitude !== null}
                          onClick={() => openPosMap("new")}
                        />
                      </div>
                      {/* Save to Profile / Clear buttons for new address — Save hides once saved, reappears on edit */}
                      <div className="flex gap-2 pt-1">
                        {chosenCustomer?.id ? (
                          newAddressSaved ? (
                            <p className="flex-1 text-xs font-semibold text-emerald-600 text-center py-1">✓ Saved to profile</p>
                          ) : (
                            <button
                              type="button"
                              disabled={savingAddress || !newAddress.building.trim() || !newAddress.area.trim() || !newAddress.pincode.trim()}
                              onClick={async () => {
                                if (!chosenCustomer?.id) return;
                                setSavingAddress(true);
                                try {
                                  const currentAddresses = Array.isArray(chosenCustomer.addresses) ? [...chosenCustomer.addresses] : [];
                                  const resolvedLabel = resolveAddressLabel(newAddress.label || "Home", currentAddresses);
                                   const entry = { label: resolvedLabel, name: newAddress.name, phone: newAddress.phone, building: newAddress.building, street: newAddress.street, area: newAddress.cityArea || newAddress.area, cityArea: newAddress.cityArea || newAddress.area, city: newAddress.cityArea || newAddress.city, pincode: newAddress.pincode, ...validAddressCoordinates(newAddress) };
                                  const updated = [...currentAddresses, entry];
                                  await apiFetch(`/api/customers/${chosenCustomer.id}`, { method: "PUT", body: JSON.stringify({ addresses: updated }) });
                                  setChosenCustomer((c: any) => ({ ...c, addresses: updated }));
                                  setNewAddressSaved(true);
                                  toast({ title: "Address saved to profile" });
                                } catch {
                                  toast({ title: "Failed to save address", variant: "destructive" });
                                } finally {
                                  setSavingAddress(false);
                                }
                              }}
                              className="flex-1 h-7 rounded-lg bg-[#1A56DB] text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
                            >
                              {savingAddress ? "Saving…" : "Save to Profile"}
                            </button>
                          )
                        ) : isNewCustomerEntry && (
                          newAddressSaved ? (
                            <p className="flex-1 text-xs font-semibold text-emerald-600 text-center py-1">✓ Address added to order</p>
                          ) : (
                            <button
                              type="button"
                              disabled={!newAddress.building.trim()}
                              onClick={() => setNewAddressSaved(true)}
                              className="flex-1 h-7 rounded-lg bg-[#1A56DB] text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
                            >
                              Save
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => { setNewAddress({ label: "Home", name: "", phone: "", building: "", street: "", area: "", cityArea: "", city: "", pincode: "", latitude: null, longitude: null }); setNewAddressSaved(false); }}
                          className="flex-1 h-7 rounded-lg border border-gray-200 text-gray-500 text-xs font-semibold hover:bg-gray-50 transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Optional address for takeaway */}
              {orderDeliveryType === "takeaway" && (chosenCustomer || customerMode === "new" || isNewCustomerEntry) && (
                <div className="px-4 pt-3 pb-3 border-b border-gray-100">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-normal text-gray-900 flex items-center gap-1.5">
                      <img src="/icon-address.png" className="w-4 h-4 object-contain" alt="" />
                      Address <span className="text-xs text-gray-400 font-normal ml-1">(optional)</span>
                    </p>
                    {chosenCustomer && Array.isArray(chosenCustomer.addresses) && chosenCustomer.addresses.length > 0 && (
                      <div className="flex items-center gap-0.5 bg-gray-100 rounded-full p-0.5">
                        <button onClick={() => setOrderAddressMode("saved")} className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${orderAddressMode === "saved" ? "bg-[#1A56DB] text-white shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>Saved</button>
                        <button onClick={() => setOrderAddressMode("new")} className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${orderAddressMode === "new" ? "bg-[#1A56DB] text-white shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>New</button>
                      </div>
                    )}
                  </div>
                  {chosenCustomer && orderAddressMode === "saved" && Array.isArray(chosenCustomer.addresses) && chosenCustomer.addresses.length > 0 ? (
                    <div className="space-y-2">
                      <div className="flex gap-1.5 flex-wrap">
                        {(() => {
                          const displayLabels = buildDisplayLabels(chosenCustomer.addresses);
                          return chosenCustomer.addresses.map((a: any, i: number) => (
                            <button key={i} type="button" onClick={() => setSelectedAddressIdx(i)}
                              className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${selectedAddressIdx === i ? "bg-[#1A56DB] text-white border-[#1A56DB]" : "border-gray-200 text-gray-500 bg-white hover:bg-gray-50"}`}>
                              {displayLabels[i]}
                            </button>
                          ));
                        })()}
                      </div>
                      {selectedAddressIdx !== null && (
                        <div className="space-y-0">
                          <div className="grid grid-cols-2 gap-x-2 gap-y-0">
                            <Input value={editedSavedAddress.name} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, name: e.target.value }))} placeholder="Recipient name" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                            <Input value={editedSavedAddress.phone} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))} placeholder="Phone" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" inputMode="numeric" />
                            <Input value={editedSavedAddress.building} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, building: e.target.value }))} placeholder="Building / Flat" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                            <Input value={editedSavedAddress.street} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, street: e.target.value }))} placeholder="Street / Landmark" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                            <Select value={subHubCityAreas.some((entry: any) => entry.name === editedSavedAddress.cityArea) ? editedSavedAddress.cityArea : ""} onValueChange={(cityArea) => setEditedSavedAddress((a) => ({ ...a, area: cityArea, cityArea, city: cityArea }))}>
                              <SelectTrigger className="h-8 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none px-0 text-sm" data-testid="select-pos-saved-takeaway-area-city"><SelectValue placeholder="Area/City" /></SelectTrigger>
                              <SelectContent className="max-h-64">{subHubCityAreas.map((entry: any) => <SelectItem key={entry.name} value={entry.name}>{entry.name}</SelectItem>)}</SelectContent>
                            </Select>
                            <Input value={editedSavedAddress.pincode} onChange={(e) => setEditedSavedAddress((a) => ({ ...a, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) }))} placeholder="Pincode" className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" inputMode="numeric" />
                          </div>
                          <div className="flex justify-end pt-2">
                            <PosMapButton
                              testId="button-pos-map-saved-takeaway"
                              hasPin={editedSavedAddress.latitude !== null && editedSavedAddress.longitude !== null}
                              onClick={() => openPosMap("saved")}
                            />
                          </div>
                          {savedAddrDirty && (
                            <div className="flex gap-2 pt-2">
                              <button
                                type="button"
                                disabled={savingAddress}
                                onClick={async () => {
                                  if (!chosenCustomer?.id) return;
                                  setSavingAddress(true);
                                  try {
                                    const currentAddresses = Array.isArray(chosenCustomer.addresses) ? [...chosenCustomer.addresses] : [];
                                    const f = editedSavedAddress;
                                    currentAddresses[selectedAddressIdx] = { ...(currentAddresses[selectedAddressIdx] ?? {}), label: f.label, name: f.name, phone: f.phone, building: f.building, street: f.street, area: f.cityArea || f.area, cityArea: f.cityArea || f.area, landmark: f.landmark, pincode: f.pincode, city: f.cityArea || f.city || f.area, state: f.state, ...validAddressCoordinates(f) };
                                    await apiFetch(`/api/customers/${chosenCustomer.id}`, { method: "PUT", body: JSON.stringify({ addresses: currentAddresses }) });
                                    setOriginalSavedAddress({ ...editedSavedAddress });
                                    setChosenCustomer((c: any) => ({ ...c, addresses: currentAddresses }));
                                    toast({ title: "Address saved" });
                                  } catch {
                                    toast({ title: "Failed to save address", variant: "destructive" });
                                  } finally {
                                    setSavingAddress(false);
                                  }
                                }}
                                className="flex-1 h-7 rounded-lg bg-[#1A56DB] text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
                              >
                                {savingAddress ? "Saving…" : "Save Address"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditedSavedAddress({ ...originalSavedAddress })}
                                className="flex-1 h-7 rounded-lg border border-gray-200 text-gray-500 text-xs font-semibold hover:bg-gray-50 transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex gap-1.5">
                        {["Home", "Work", "Other"].map((lbl) => (
                          <button key={lbl} type="button" onClick={() => setNewAddress((a) => ({ ...a, label: lbl }))} className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${newAddress.label === lbl ? "bg-[#1A56DB] text-white border-[#1A56DB]" : "border-gray-200 text-gray-500 bg-white hover:bg-gray-50"}`}>{lbl}</button>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-0">
                        <Input value={newAddress.name} onChange={(e) => setNewAddress((a) => ({ ...a, name: e.target.value }))} placeholder="Recipient name" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                        <Input value={newAddress.phone} onChange={(e) => setNewAddress((a) => ({ ...a, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))} placeholder="Phone" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" inputMode="numeric" />
                        <Input value={newAddress.building} onChange={(e) => setNewAddress((a) => ({ ...a, building: e.target.value }))} placeholder="Building / Flat" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                        <Input value={newAddress.street} onChange={(e) => setNewAddress((a) => ({ ...a, street: e.target.value }))} placeholder="Street / Landmark" className="h-8 text-sm col-span-2 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" />
                        <Select value={subHubCityAreas.some((entry: any) => entry.name === newAddress.cityArea) ? newAddress.cityArea : ""} onValueChange={(cityArea) => setNewAddress((a) => ({ ...a, area: cityArea, cityArea, city: cityArea }))}>
                          <SelectTrigger className="h-8 border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none px-0 text-sm" data-testid="select-pos-new-takeaway-area-city"><SelectValue placeholder="Area/City" /></SelectTrigger>
                          <SelectContent className="max-h-64">{subHubCityAreas.map((entry: any) => <SelectItem key={entry.name} value={entry.name}>{entry.name}</SelectItem>)}</SelectContent>
                        </Select>
                        <Input value={newAddress.pincode} onChange={(e) => setNewAddress((a) => ({ ...a, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) }))} placeholder="Pincode" className="h-8 text-sm border-0 border-b border-gray-300 rounded-none bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 px-0" inputMode="numeric" />
                      </div>
                      <div className="flex justify-end">
                        <PosMapButton
                          testId="button-pos-map-new-takeaway"
                          hasPin={newAddress.latitude !== null && newAddress.longitude !== null}
                          onClick={() => openPosMap("new")}
                        />
                      </div>
                      <div className="flex gap-2 pt-1">
                        {chosenCustomer?.id ? (
                          newAddressSaved ? (
                            <p className="flex-1 text-xs font-semibold text-emerald-600 text-center py-1">✓ Saved to profile</p>
                          ) : (
                            <button
                              type="button"
                              disabled={savingAddress || !newAddress.building.trim()}
                              onClick={async () => {
                                if (!chosenCustomer?.id) return;
                                setSavingAddress(true);
                                try {
                                  const currentAddresses = Array.isArray(chosenCustomer.addresses) ? [...chosenCustomer.addresses] : [];
                                  const resolvedLabel = resolveAddressLabel(newAddress.label || "Home", currentAddresses);
                                   const entry = { label: resolvedLabel, name: newAddress.name, phone: newAddress.phone, building: newAddress.building, street: newAddress.street, area: newAddress.cityArea || newAddress.area, cityArea: newAddress.cityArea || newAddress.area, city: newAddress.cityArea || newAddress.city, pincode: newAddress.pincode, ...validAddressCoordinates(newAddress) };
                                  const updated = [...currentAddresses, entry];
                                  await apiFetch(`/api/customers/${chosenCustomer.id}`, { method: "PUT", body: JSON.stringify({ addresses: updated }) });
                                  setChosenCustomer((c: any) => ({ ...c, addresses: updated }));
                                  setNewAddressSaved(true);
                                  toast({ title: "Address saved to profile" });
                                } catch {
                                  toast({ title: "Failed to save address", variant: "destructive" });
                                } finally {
                                  setSavingAddress(false);
                                }
                              }}
                              className="flex-1 h-7 rounded-lg bg-[#1A56DB] text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
                            >
                              {savingAddress ? "Saving…" : "Save to Profile"}
                            </button>
                          )
                        ) : isNewCustomerEntry && (
                          newAddressSaved ? (
                            <p className="flex-1 text-xs font-semibold text-emerald-600 text-center py-1">✓ Address added to order</p>
                          ) : (
                            <button
                              type="button"
                              disabled={!newAddress.building.trim()}
                              onClick={() => setNewAddressSaved(true)}
                              className="flex-1 h-7 rounded-lg bg-[#1A56DB] text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
                            >
                              Save
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => { setNewAddress({ label: "Home", name: "", phone: "", building: "", street: "", area: "", cityArea: "", city: "", pincode: "", latitude: null, longitude: null }); setNewAddressSaved(false); }}
                          className="flex-1 h-7 rounded-lg border border-gray-200 text-gray-500 text-xs font-semibold hover:bg-gray-50 transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {DIRECT_ORDER_ONLY && posProductMode === "preorder" && orderDeliveryType === "delivery" && (
                <div className="px-4 pt-3 pb-3">
                  <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
                    <label className="block text-xs font-semibold text-orange-800 mb-1.5">
                      Preorder delivery date
                    </label>
                    <Popover open={showPreorderDatePicker} onOpenChange={setShowPreorderDatePicker}>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className="w-full h-9 rounded-lg border border-orange-200 bg-white px-3 text-left text-sm text-gray-700 hover:bg-orange-50 focus:outline-none focus:ring-2 focus:ring-orange-300"
                        >
                          {formatDeliveryDate(orderDate)}
                        </button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-2" align="start">
                        <DayPicker
                          mode="single"
                          selected={orderDate ? new Date(`${orderDate}T00:00:00`) : undefined}
                          defaultMonth={orderDate ? new Date(`${orderDate}T00:00:00`) : new Date(`${getTomorrowIST()}T00:00:00`)}
                          disabled={preorderDisabledDays}
                          onSelect={(date) => {
                            if (!date) return;
                            setOrderDate(dateToISODate(date));
                            setSelectedTimeslotId("");
                            setShowPreorderDatePicker(false);
                          }}
                        />
                      </PopoverContent>
                    </Popover>
                    <p className="text-[11px] text-orange-700 mt-1.5">
                      Select a date after today. Preorder stock is not reserved when the order is placed; no time slot is selected.
                    </p>
                  </div>
                </div>
              )}
              {/* Legacy schedule controls remain available behind the scheduling feature flag. */}
              {!DIRECT_ORDER_ONLY && orderDeliveryType === "delivery" && (
                <div className="px-4 pt-3 pb-3">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-normal text-gray-900 flex items-center gap-1.5"><img src="/icon-schedule.png" className="w-4 h-4 object-contain" alt="" />Schedule</p>
                    {/* Normal / Express toggle */}
                    <div className="flex rounded-lg border border-gray-200 overflow-hidden text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => { setIsExpressOrder(false); }}
                        className={`px-3 py-1.5 transition-all ${!isExpressOrder ? "bg-[#1A56DB] text-white" : "bg-white text-gray-500 hover:bg-gray-50"}`}
                      >Normal</button>
                      <button
                        type="button"
                        disabled={posProductMode === "preorder"}
                        onClick={() => { if (posProductMode !== "preorder") { setIsExpressOrder(true); setSelectedTimeslotId(""); } }}
                        className={`px-3 py-1.5 transition-all border-l border-gray-200 ${posProductMode === "preorder" ? "bg-gray-50 text-gray-300 cursor-not-allowed" : isExpressOrder ? "bg-orange-500 text-white" : "bg-white text-gray-500 hover:bg-gray-50"}`}
                      >Express</button>
                    </div>
                  </div>
                  {isExpressOrder ? (
                    <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-orange-200 bg-orange-50">
                      <Zap className="w-3.5 h-3.5 text-orange-500 flex-shrink-0" />
                      <span className="text-xs font-semibold text-orange-700">Express order by Porter</span>
                    </div>
                  ) : (
                    <>
                      {posProductMode === "preorder" ? (
                        <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
                          <label className="block text-xs font-semibold text-orange-800 mb-1.5">
                            Future delivery date
                          </label>
                          <Popover open={showPreorderDatePicker} onOpenChange={setShowPreorderDatePicker}>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className="w-full h-9 rounded-lg border border-orange-200 bg-white px-3 text-left text-sm text-gray-700 hover:bg-orange-50 focus:outline-none focus:ring-2 focus:ring-orange-300"
                              >
                                {formatDeliveryDate(orderDate)}
                              </button>
                            </PopoverTrigger>
                            <PopoverContent className="w-auto p-2" align="start">
                              <DayPicker
                                mode="single"
                                selected={orderDate ? new Date(`${orderDate}T00:00:00`) : undefined}
                                defaultMonth={orderDate ? new Date(`${orderDate}T00:00:00`) : new Date(`${getTomorrowIST()}T00:00:00`)}
                                disabled={preorderDisabledDays}
                                onSelect={(date) => {
                                  if (!date) return;
                                  setOrderDate(dateToISODate(date));
                                  setSelectedTimeslotId("");
                                  setShowPreorderDatePicker(false);
                                }}
                              />
                            </PopoverContent>
                          </Popover>
                          <p className="text-[11px] text-orange-700 mt-1.5">
                            Choose a delivery slot available for the selected date.
                          </p>
                        </div>
                      ) : nextDayOrder ? (
                        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5">
                          <p className="text-xs font-semibold text-blue-800">
                            Next Day Order · delivery on {formatDeliveryDate(getTomorrowIST())}
                          </p>
                          <p className="mt-1 text-[11px] text-blue-700">
                            It will appear under Current Orders after midnight India time.
                          </p>
                        </div>
                      ) : (
                        <>
                          {/* Today / Tomorrow selector — only these two days are bookable */}
                          <div className="flex gap-2 mb-2">
                            {[
                              { label: "Today", value: getTodayIST() },
                              { label: "Tomorrow", value: getTomorrowIST() },
                            ].map(({ label, value }) => {
                              const isSelected = orderDate === value;
                              return (
                                <button
                                  key={value}
                                  type="button"
                                  onClick={() => { setOrderDate(value); setSelectedTimeslotId(""); }}
                                  className={`flex-1 h-9 rounded-lg border text-sm font-semibold transition-all ${
                                    isSelected
                                      ? "border-[#1A56DB] bg-blue-50 text-[#1A56DB]"
                                      : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </>
                      )}
                      {orderScheduleType === "slot" && (
                        loadingTimeslots ? <p className="text-xs text-gray-400">Loading slots...</p>
                        : activeTimeslots.length === 0 ? <p className="text-xs text-amber-600 flex items-center gap-1"><Zap className="w-3 h-3" />No slots available for this date</p>
                        : (
                          <div className="grid grid-cols-2 gap-1.5">
                            {activeTimeslots.map((t) => {
                              const id = String(t._id);
                              const isSelected = selectedTimeslotId === id;
                              const extra = Number(t.extraCharge) || 0;
                              const displayStart = t.startTime ?? "";
                              const displayEnd = t.endTime ?? "";
                              return (
                                <button key={id} type="button" onClick={() => setSelectedTimeslotId(id)}
                                  className={`flex items-center justify-between px-3 py-2 rounded-lg border text-left transition-all ${isSelected ? "border-[#1A56DB] bg-blue-50" : "border-gray-200 bg-white hover:border-gray-300"}`}
                                >
                                  <span className={`text-xs font-semibold ${isSelected ? "text-[#1A56DB]" : "text-[#162B4D]"}`}>
                                    {displayStart}–{displayEnd}{extra > 0 ? ` +₹${extra}` : ""}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )
                       )}
                    </>
                  )}
                </div>
              )}
            </div>
            </div>{/* end left half */}

            {/* ── Right half: Punched Orders / Cart ── */}
            <div className="flex-1 flex flex-col overflow-hidden bg-white">
              <div className="px-3 pt-3 pb-2 border-b border-gray-100 flex-shrink-0 flex items-center justify-between">
                <p className="text-sm font-normal text-gray-900 flex items-center gap-1.5"><img src="/icon-order.png" className="w-4 h-4 object-contain" alt="" />Order</p>
                {selectedProducts.length > 0 && (
                  <span className="text-[11px] font-bold text-[#F05B4E]">{totalItemCount} item{totalItemCount !== 1 ? "s" : ""}</span>
                )}
              </div>
              {posAddOnLoadError && (
                <p
                  role="alert"
                  data-testid="status-pos-addon-load-error"
                  className="mx-3 mt-2 rounded-md border border-red-200 bg-red-50 px-2 py-1.5 text-[10px] text-red-700"
                >
                  Add-on options could not be loaded: {posAddOnLoadError}
                </p>
              )}
              <div className="flex-1 overflow-y-auto">
                {selectedProducts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-center px-4">
                    <div className="w-12 h-12 rounded-2xl bg-gray-200 flex items-center justify-center mb-2">
                      <ShoppingBag className="w-5 h-5 text-gray-400" />
                    </div>
                    <p className="text-sm font-medium text-gray-400">Cart is empty</p>
                    <p className="text-xs text-gray-300 mt-0.5">Tap products to add</p>
                  </div>
                ) : (
                  <div className="px-3 py-2 space-y-0">
                    {selectedProducts.map((p, cartIndex) => {
                      const lineKey = posCartLineKey(p.productId, p.inventoryBatchId, p.bulkWeightKg);
                      const cartCatalogProduct = subHubProducts.find((product) => String(product._id) === p.productId);
                      const compatibleAddOns = p.isCombo ? [] : getPosCompatibleAddOns(cartCatalogProduct, subHubAddOnProducts);
                      const selectedAddOns = Array.isArray(p.addOns) ? p.addOns : [];
                      const compatibleAddOnIds = new Set(compatibleAddOns.map((addOn) => String(addOn._id)));
                      const unavailableSelectedAddOns = loadingPosAddOns ? [] : selectedAddOns.filter((addOn) =>
                        !compatibleAddOnIds.has(String(addOn.addOnProductId ?? "")),
                      );
                      const catalogCuttingMethods = subHubProducts.find((product) => String(product._id) === p.productId)?.cuttingMethods;
                      const availableCuttingMethods = Array.from(new Set([
                        ...(Array.isArray(catalogCuttingMethods) ? catalogCuttingMethods : []),
                        ...(Array.isArray(p.cuttingMethods) ? p.cuttingMethods : []),
                      ].map((method) => String(method).trim()).filter(Boolean)));
                      const selectedCuttingMethod = Array.isArray(p.cuttingMethods) ? String(p.cuttingMethods[0] ?? "") : "";
                      const stock = stockOf(p.productId, p.inventoryBatchId, p.bulkWeightKg);
                      const bulkWeightKg = Number(p.bulkWeightKg) > 0 ? Number(p.bulkWeightKg) : 0;
                      const selectedBulkKg = bulkWeightKg
                        ? selectedProducts
                            .filter((item) => item.productId === p.productId && Number(item.bulkWeightKg) > 0)
                            .reduce((total, item) => total + item.quantity * Number(item.bulkWeightKg), 0)
                        : 0;
                      const sharedStockKg = Number(
                        subHubProducts.find((product) => String(product._id) === p.productId)?.quantity,
                      ) || 0;
                    const atMax = posProductMode !== "preorder" && (bulkWeightKg
                        ? selectedBulkKg + bulkWeightKg > sharedStockKg + 1e-9
                        : p.quantity >= stock);
                    const quantityStep = p.preorderWholeFishByKg === true ? 0.5 : 1;
                      const gramStep = Math.floor(Number(p.bulkWeightStepGrams));
                      const canAdjustBulkWeight = Number.isFinite(gramStep) && gramStep > 0;
                      return (
                        <div key={`${lineKey}::${cartIndex}`} className="py-2 border-b border-gray-100 last:border-0">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-semibold text-[#162B4D] leading-tight truncate">{p.name}</p>
                              <p className="text-[11px] text-gray-400">₹{Number(p.price).toLocaleString("en-IN")}{bulkWeightKg ? " / pack" : p.unit ? ` / ${p.unit}` : ""}</p>
                            </div>
                            <div className="flex items-center bg-white rounded-md border border-gray-200 overflow-hidden flex-shrink-0">
                              <button onClick={() => setSelectedProducts((arr) => p.quantity <= quantityStep ? arr.filter((_, index) => index !== cartIndex) : arr.map((item, index) => index === cartIndex ? { ...item, quantity: item.quantity - quantityStep } : item))} className="w-6 h-6 flex items-center justify-center text-gray-500 hover:bg-gray-100 font-bold">−</button>
                              <span className="text-xs font-bold text-gray-700 min-w-[18px] text-center">{p.quantity}</span>
                              <button disabled={atMax} onClick={() => { if (!atMax) setSelectedProducts((arr) => arr.map((item, index) => index === cartIndex ? { ...item, quantity: item.quantity + quantityStep } : item)); }} className="w-6 h-6 flex items-center justify-center text-gray-500 hover:bg-gray-100 font-bold disabled:opacity-30">+</button>
                            </div>
                            <span className="text-xs font-bold text-[#162B4D] w-12 text-right flex-shrink-0">₹{(Number(p.price) * p.quantity).toLocaleString("en-IN")}</span>
                          </div>
                          {availableCuttingMethods.length > 0 && (
                            <div className="mt-2 rounded-md bg-gray-50 px-2 py-1.5">
                              <p className="text-[10px] font-semibold text-gray-500 mb-1">
                                Cutting method (optional) · choose one
                              </p>
                              <div className="flex flex-wrap gap-x-2 gap-y-1">
                                <label className="inline-flex items-center gap-1 text-[10px] text-gray-700 cursor-pointer">
                                  <input
                                    type="radio"
                                    name={`cutting-method-${lineKey}-${cartIndex}`}
                                    value=""
                                    checked={!selectedCuttingMethod}
                                    onChange={() => setSelectedProducts((current) => current.map((item, index) =>
                                      index === cartIndex ? { ...item, cuttingMethods: [] } : item,
                                    ))}
                                    className="h-3 w-3 accent-[#1A56DB]"
                                  />
                                  <span>None</span>
                                </label>
                                {availableCuttingMethods.map((method) => (
                                  <label key={method} className="inline-flex items-center gap-1 text-[10px] text-gray-700 cursor-pointer">
                                    <input
                                      type="radio"
                                      name={`cutting-method-${lineKey}-${cartIndex}`}
                                      value={method}
                                      checked={selectedCuttingMethod === method}
                                      onChange={() => setSelectedProducts((current) => current.map((item, index) =>
                                        index === cartIndex ? { ...item, cuttingMethods: [method] } : item,
                                      ))}
                                      className="h-3 w-3 accent-[#1A56DB]"
                                    />
                                    <span>{method}</span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          )}
                          {(loadingPosAddOns || compatibleAddOns.length > 0 || unavailableSelectedAddOns.length > 0) && (
                            <div
                              data-testid={`section-pos-addons-${lineKey}`}
                              className="mt-2 rounded-md border border-emerald-100 bg-emerald-50/50 px-2 py-2"
                            >
                              <p className="mb-1.5 text-[10px] font-semibold text-emerald-800">Add-ons · quantity is separate</p>
                              {loadingPosAddOns ? (
                                <p className="text-[10px] text-gray-500">Loading compatible add-ons…</p>
                              ) : (
                              <div className="space-y-1.5">
                                {compatibleAddOns.map((addOn) => {
                                  const addOnId = String(addOn._id);
                                  const selectedAddOn = selectedAddOns.find((entry) =>
                                    String(entry.addOnProductId ?? "") === addOnId,
                                  );
                                  const addOnQuantity = Number(selectedAddOn?.quantity) || 1;
                                  return (
                                    <div
                                      key={addOnId}
                                      data-testid={`row-pos-addon-${lineKey}-${addOnId}`}
                                      className="flex items-center justify-between gap-2 rounded bg-white px-2 py-1.5"
                                    >
                                      <div className="min-w-0">
                                        <p className="truncate text-[10px] font-semibold text-[#162B4D]">{addOn.name}</p>
                                        <p className="text-[10px] text-gray-500">
                                          ₹{(Number(addOn.price) || 0).toLocaleString("en-IN")}
                                          {addOn.weight ? ` · ${addOn.weight}` : ""}
                                        </p>
                                      </div>
                                      {selectedAddOn ? (
                                        <div className="flex flex-shrink-0 items-center overflow-hidden rounded border border-emerald-200">
                                          <button
                                            type="button"
                                            data-testid={`button-pos-addon-decrease-${lineKey}-${addOnId}`}
                                            aria-label={`Remove one ${addOn.name}`}
                                            onClick={() => adjustPosAddOnQuantity(cartIndex, addOnId, -1)}
                                            className="h-6 w-6 bg-white text-sm font-bold text-gray-600 hover:bg-emerald-50"
                                          >−</button>
                                          <span
                                            data-testid={`text-pos-addon-quantity-${lineKey}-${addOnId}`}
                                            className="min-w-5 text-center text-[10px] font-bold text-emerald-800"
                                          >{addOnQuantity}</span>
                                          <button
                                            type="button"
                                            data-testid={`button-pos-addon-increase-${lineKey}-${addOnId}`}
                                            aria-label={`Add one ${addOn.name}`}
                                            disabled={addOnQuantity >= 99}
                                            onClick={() => adjustPosAddOnQuantity(cartIndex, addOnId, 1)}
                                            className="h-6 w-6 bg-white text-sm font-bold text-gray-600 hover:bg-emerald-50 disabled:opacity-40"
                                          >+</button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          data-testid={`button-pos-addon-add-${lineKey}-${addOnId}`}
                                          onClick={() => addPosAddOn(cartIndex, addOn)}
                                          className="flex-shrink-0 rounded border border-emerald-300 px-2 py-1 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-50"
                                        >Add</button>
                                      )}
                                    </div>
                                  );
                                })}
                                {unavailableSelectedAddOns.map((addOn, addOnIndex) => {
                                  const addOnId = String(addOn.addOnProductId ?? "");
                                  return (
                                    <div
                                      key={`${addOnId || addOn.name}-${addOnIndex}`}
                                      className="flex items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50 px-2 py-1.5"
                                    >
                                      <p className="min-w-0 truncate text-[10px] text-amber-800">
                                        {addOn.name} is no longer available for this product.
                                      </p>
                                      <button
                                        type="button"
                                        data-testid={`button-pos-addon-remove-unavailable-${lineKey}-${addOnIndex}`}
                                        onClick={() => {
                                          setSelectedProducts((current) => current.map((item, index) =>
                                            index === cartIndex
                                              ? { ...item, addOns: (Array.isArray(item.addOns) ? item.addOns : []).filter((_, indexInItem) => indexInItem !== selectedAddOns.indexOf(addOn)) }
                                              : item,
                                          ));
                                        }}
                                        className="flex-shrink-0 text-[10px] font-semibold text-amber-900 underline"
                                      >Remove</button>
                                    </div>
                                  );
                                })}
                              </div>
                              )}
                            </div>
                          )}
                          {bulkWeightKg > 0 && (
                            <div className="mt-1.5 space-y-1">
                              <p className="text-[10px] font-semibold text-[#162B4D]">Current: {Math.round(bulkWeightKg * 1000).toLocaleString("en-IN")} g</p>
                              <div className="flex items-center gap-1 text-[10px]">
                                <button
                                  type="button"
                                  aria-label={`Reduce ${p.name} by the entered gram amount`}
                                  title="Reduce this cart item's weight"
                                  onClick={() => adjustBulkWeight(cartIndex, -1)}
                                  disabled={!canAdjustBulkWeight}
                                  className="h-5 w-5 flex-shrink-0 rounded border border-gray-200 text-gray-600 hover:bg-gray-100 font-bold disabled:cursor-not-allowed disabled:opacity-40"
                                >−</button>
                                <Input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  maxLength={6}
                                  aria-label="Grams to add or reduce"
                                  value={p.bulkWeightStepGrams ?? ""}
                                  onChange={(event) => setBulkWeightStep(cartIndex, event.target.value.replace(/\D/g, ""))}
                                  className="h-6 w-16 flex-shrink-0 rounded border border-gray-300 bg-white px-1 text-center text-xs"
                                />
                                <span className="text-gray-500">g</span>
                                <button
                                  type="button"
                                  aria-label={`Add the entered gram amount to ${p.name}`}
                                  title="Add this weight to the cart item"
                                  onClick={() => adjustBulkWeight(cartIndex, 1)}
                                  disabled={!canAdjustBulkWeight}
                                  className="h-5 w-5 flex-shrink-0 rounded border border-gray-200 text-gray-600 hover:bg-gray-100 font-bold disabled:cursor-not-allowed disabled:opacity-40"
                                >+</button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* ── Coupon section ── */}
              <div className="flex-shrink-0 border-t border-gray-100 px-3 py-3">
                <p className="text-sm font-normal text-gray-900 flex items-center gap-1.5 mb-1.5"><img src="/icon-coupon.png" className="w-4 h-4 object-contain" alt="" />Coupon</p>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Tag className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-gray-400" />
                    <Input value={couponCode} onChange={(e) => { setCouponCode(e.target.value.toUpperCase()); setCouponError(""); }} placeholder="Enter code" className="pl-7 h-7 text-xs" />
                  </div>
                  <Button type="button" variant="outline" onClick={applyCouponByCode} disabled={!couponCode.trim()} className="h-7 text-xs px-2.5">Apply</Button>
                </div>
                {couponError && <p className="text-[11px] text-red-500 mt-1">{couponError}</p>}
                {totalItemCount > 0 && !loadingCoupons && eligibleCoupons.length > 0 && (
                  <div className="mt-1.5 divide-y divide-gray-100 border border-gray-100 rounded-lg overflow-hidden">
                    {eligibleCoupons.slice(0, 5).map((c) => {
                      const cid = String(c._id);
                      const isApplied = appliedCouponIds.includes(cid);
                      const label = c.type === "percentage" ? `${Number(c.discountValue)}% OFF` : `₹${Number(c.discountValue)} OFF`;
                      return (
                        <div key={cid} className="flex items-center justify-between px-2.5 py-1.5">
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-[#162B4D]">{c.code}</span>
                            <span className="text-[11px] text-gray-400 ml-1.5">{label}</span>
                          </div>
                          {isApplied ? (
                            <button onClick={() => setAppliedCouponIds((ids) => ids.filter((id) => id !== cid))} className="text-[11px] font-semibold text-red-500 hover:text-red-600 flex-shrink-0 ml-2">Remove</button>
                          ) : (
                            <button onClick={() => toggleCoupon(cid)} className="text-[11px] font-semibold text-emerald-600 hover:text-emerald-700 flex-shrink-0 ml-2 transition-colors">Apply</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* ── Payment ── */}
              <div className="flex-shrink-0 border-t border-gray-100 px-3 py-2">
                <p className="text-sm font-normal text-gray-900 flex items-center gap-1.5 mb-2"><img src="/icon-payment.png" className="w-4 h-4 object-contain" alt="" />Payment</p>
                {/* Main mode: UPI or Cash (+ Unpaid for takeaway) */}
                <div className="flex items-center gap-2 mb-2">
                  <button type="button"
                    onClick={() => { setMainPaymentMode("upi"); setTakeawayUnpaid(false); }}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl border-2 text-sm font-semibold transition-all ${mainPaymentMode === "upi" && !takeawayUnpaid ? "border-[#1A56DB] bg-[#1A56DB] text-white shadow-sm" : "border-gray-200 text-gray-500 hover:bg-blue-50 hover:border-blue-300"}`}
                  >
                    <Smartphone className="w-4 h-4" />
                    UPI
                  </button>
                  <button type="button"
                    onClick={() => { setMainPaymentMode("cash"); setTakeawayUnpaid(false); }}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl border-2 text-sm font-semibold transition-all ${mainPaymentMode === "cash" && !takeawayUnpaid ? "border-amber-400 bg-amber-50 text-amber-700 shadow-sm" : "border-gray-200 text-gray-500 hover:bg-amber-50 hover:border-amber-300"}`}
                  >
                    <Banknote className="w-4 h-4" />
                    Cash
                  </button>
                  {orderDeliveryType === "takeaway" && (() => {
                    const sameCustomer = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId;
                    const walletBal = (Number(chosenCustomer?.walletBalance) || 0) + (sameCustomer ? editingOrderWalletUsed : 0);
                    const walletApplied = useWallet ? Math.min(walletBal, newOrderTotal) : 0;
                    const walletFullyCovers = newOrderTotal > 0 && walletApplied >= newOrderTotal;
                    return (
                      <button type="button"
                        disabled={walletFullyCovers}
                        onClick={() => setTakeawayUnpaid(true)}
                        title={walletFullyCovers ? "Wallet balance covers the full order — this order is fully paid" : undefined}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl border-2 text-sm font-semibold transition-all ${walletFullyCovers ? "border-gray-200 bg-gray-100 text-gray-400 cursor-not-allowed" : takeawayUnpaid ? "border-red-400 bg-red-50 text-red-700 shadow-sm" : "border-gray-200 text-gray-500 hover:bg-red-50 hover:border-red-300"}`}
                      >
                        <Tag className="w-4 h-4" />
                        Unpaid
                      </button>
                    );
                  })()}
                </div>
                {takeawayUnpaid && orderDeliveryType === "takeaway" && (() => {
                  const sameCustomer = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId;
                  const walletBal = (Number(chosenCustomer?.walletBalance) || 0) + (sameCustomer ? editingOrderWalletUsed : 0);
                  const walletApplied = useWallet ? Math.min(walletBal, newOrderTotal) : 0;
                  const remaining = Math.max(0, newOrderTotal - walletApplied);
                  const walletFullyCovers = newOrderTotal > 0 && walletApplied >= newOrderTotal;
                  return (
                    <p className={`text-[11px] mb-2 ${walletFullyCovers ? "text-emerald-600 font-medium" : "text-red-500"}`}>
                      {walletFullyCovers
                        ? `₹${walletApplied.toLocaleString("en-IN")} from wallet · This order will count as fully paid via wallet.`
                        : walletApplied > 0
                          ? `₹${walletApplied.toLocaleString("en-IN")} from wallet · ₹${remaining.toLocaleString("en-IN")} stays due until collected.`
                          : "Order will be recorded as unpaid — full amount stays due until collected."}
                    </p>
                  );
                })()}
                {/* Wallet checkbox — shown when customer has balance OR edit mode already used wallet (same customer) */}
                {(() => {
                  const sameCustomer = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId;
                  const effBal = (Number(chosenCustomer?.walletBalance) || 0) + (sameCustomer ? editingOrderWalletUsed : 0);
                  return effBal > 0;
                })() && (() => {
                  const sameCustomer = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId;
                  const walletBal = (Number(chosenCustomer?.walletBalance) || 0) + (sameCustomer ? editingOrderWalletUsed : 0);
                  const walletApplied = Math.min(walletBal, newOrderTotal);
                  const remaining = Math.max(0, newOrderTotal - walletApplied);
                  const isTakeawayUnpaid = orderDeliveryType === "takeaway" && takeawayUnpaid;
                  return (
                    <label className={`flex items-start gap-2.5 px-3 py-2 rounded-xl border-2 cursor-pointer transition-all ${useWallet ? "border-[#364F9F] bg-blue-50" : "border-gray-200 hover:border-blue-300 hover:bg-blue-50/40"}`}>
                      <input
                        type="checkbox"
                        checked={useWallet}
                        onChange={(e) => setUseWallet(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[#364F9F] cursor-pointer flex-shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className={`text-sm font-semibold ${useWallet ? "text-[#364F9F]" : "text-gray-700"}`}>Use Fresh Stock Xchange Wallet</span>
                          <span className={`text-xs font-bold tabular-nums ${useWallet ? "text-[#364F9F]" : "text-gray-500"}`}>₹{walletBal.toLocaleString("en-IN")}</span>
                        </div>
                        {useWallet && (
                          <p className="text-[11px] text-[#364F9F]/70 mt-0.5">
                            {walletApplied >= newOrderTotal
                              ? `₹${walletApplied.toLocaleString("en-IN")} from wallet · Order fully covered`
                              : isTakeawayUnpaid
                                ? `₹${walletApplied.toLocaleString("en-IN")} from wallet · ₹${remaining.toLocaleString("en-IN")} due at pickup`
                                : `₹${walletApplied.toLocaleString("en-IN")} from wallet · ₹${remaining.toLocaleString("en-IN")} via ${mainPaymentMode === "upi" ? "UPI" : "Cash"}`}
                          </p>
                        )}
                      </div>
                    </label>
                  );
                })()}
              </div>

              {/* ── Notes ── */}
              <div className="flex-shrink-0 border-t border-gray-100 px-3 py-2">
                <Textarea value={orderNotes} onChange={(e) => setOrderNotes(e.target.value)} placeholder="Order notes (optional)..." className="text-xs min-h-[28px] max-h-[32px] resize-none bg-gray-50 border-gray-200 w-full" rows={1} />
              </div>

              {/* ── Totals + CTA ── */}
              <div className="flex-shrink-0 border-t border-gray-100 px-3 py-2 space-y-1">
                <div className="flex justify-between text-xs text-gray-400">
                  <span>Subtotal</span>
                  <span>₹{itemsSubtotal.toLocaleString("en-IN")}</span>
                </div>
                {couponDiscount > 0 && (
                  <div className="flex justify-between text-xs text-emerald-600 font-medium">
                    <span>Coupon discount</span>
                    <span>−₹{couponDiscount.toLocaleString("en-IN")}</span>
                  </div>
                )}
                {/* Extra discount input */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-emerald-600 font-medium whitespace-nowrap">Extra discount</span>
                    <div className="flex rounded overflow-hidden border border-emerald-200 text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() => { setExtraDiscountType("percentage"); setExtraDiscount(""); }}
                        className={`px-1.5 py-0.5 transition-colors ${extraDiscountType === "percentage" ? "bg-emerald-500 text-white" : "bg-white text-emerald-600 hover:bg-emerald-50"}`}
                      >%</button>
                      <button
                        type="button"
                        onClick={() => { setExtraDiscountType("flat"); setExtraDiscount(""); }}
                        className={`px-1.5 py-0.5 transition-colors ${extraDiscountType === "flat" ? "bg-emerald-500 text-white" : "bg-white text-emerald-600 hover:bg-emerald-50"}`}
                      >₹</button>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <span className="text-xs text-emerald-600 font-medium">−</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={extraDiscount}
                      placeholder="0"
                      onChange={(e) => {
                        const val = e.target.value.replace(/[^0-9]/g, "");
                        const num = Number(val);
                        if (extraDiscountType === "percentage") {
                          if (num > 100) return;
                        } else {
                          const maxDiscount = Math.max(0, itemsSubtotal - couponDiscount + slotExtraCharge + effectiveDeliveryCharge + selectedAreaCharge);
                          if (num > maxDiscount) return;
                        }
                        setExtraDiscount(val);
                      }}
                      className="w-12 text-right text-xs font-semibold text-emerald-600 border-0 border-b border-emerald-300 bg-transparent outline-none focus:border-emerald-500 py-0.5 px-0"
                    />
                    <span className="text-xs text-emerald-600 font-medium">{extraDiscountType === "percentage" ? "%" : "₹"}</span>
                  </div>
                </div>
                {extraDiscount !== "" && extraDiscountType === "percentage" && extraDiscountAmount > 0 && (
                  <div className="flex justify-end">
                    <span className="text-[10px] text-emerald-500">= −₹{extraDiscountAmount.toLocaleString("en-IN")}</span>
                  </div>
                )}
                {slotExtraCharge > 0 && (
                  <div className="flex justify-between text-xs text-[#1A56DB] font-medium">
                    <span>Delivery charge</span>
                    <span>+₹{slotExtraCharge.toLocaleString("en-IN")}</span>
                  </div>
                )}
                {orderDeliveryType === "delivery" && (
                  <div className="flex justify-between text-xs text-gray-500 font-medium">
                    <span>Delivery fee</span>
                    <span className="font-semibold text-emerald-600" data-testid="text-area-delivery-fee">
                      {selectedAreaEntry ? `+${formatRupees(selectedAreaCharge)}` : "Select Area/City"}
                    </span>
                  </div>
                )}
                {/* Porter fee remains separate from the Area/City delivery fee. */}
                {orderDeliveryType === "delivery" && isExpressOrder && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-orange-600 font-medium whitespace-nowrap">Porter charge</span>
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-orange-600 font-medium">+₹</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={deliveryChargeInput}
                        placeholder="0"
                        onChange={(e) => setDeliveryChargeInput(e.target.value.replace(/[^0-9]/g, ""))}
                        className="w-16 text-right text-xs font-semibold text-orange-600 border-0 border-b border-orange-300 bg-transparent outline-none focus:border-orange-500 py-0.5 px-0"
                        data-testid="input-porter-charge"
                      />
                    </div>
                  </div>
                )}
                {useWallet && (() => { const sc = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId; return (Number(chosenCustomer?.walletBalance) || 0) + (sc ? editingOrderWalletUsed : 0); })() > 0 && (() => {
                  const sameCustomer = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId;
                  const effBal = (Number(chosenCustomer?.walletBalance) || 0) + (sameCustomer ? editingOrderWalletUsed : 0);
                  const walletApplied = Math.min(effBal, newOrderTotal);
                  return (
                    <div className="flex justify-between text-xs text-[#364F9F] font-medium">
                      <span>Wallet applied</span>
                      <span>−₹{walletApplied.toLocaleString("en-IN")}</span>
                    </div>
                  );
                })()}
                <div className="flex justify-between items-center pt-1 border-t border-gray-100">
                  <span className="text-sm font-bold text-[#162B4D]">Total</span>
                  {useWallet && (() => { const sc = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId; return (Number(chosenCustomer?.walletBalance) || 0) + (sc ? editingOrderWalletUsed : 0); })() > 0 ? (() => {
                    const sameCustomer = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId;
                    const effBal = (Number(chosenCustomer?.walletBalance) || 0) + (sameCustomer ? editingOrderWalletUsed : 0);
                    const walletApplied = Math.min(effBal, newOrderTotal);
                    const finalAmt = Math.max(0, newOrderTotal - walletApplied);
                    return (
                      <div className="text-right">
                        <span className="text-xl font-extrabold text-[#162B4D]">₹{finalAmt.toLocaleString("en-IN")}</span>
                        <span className="block text-[10px] text-gray-400 font-normal">+₹{walletApplied.toLocaleString("en-IN")} via wallet</span>
                      </div>
                    );
                  })() : (
                    <span className="text-xl font-extrabold text-[#162B4D]">₹{newOrderTotal.toLocaleString("en-IN")}</span>
                  )}
                </div>
                <Button
                  onClick={handleCreateOrder}
                  disabled={creatingSaving || totalItemCount === 0}
                  className="w-full h-9 bg-[#F05B4E] hover:bg-[#d94a3e] text-white font-bold text-sm rounded-xl gap-2 disabled:opacity-50"
                >
                  {(() => {
                    if (creatingSaving) return editingOrderId ? "Saving..." : "Creating...";
                    if (editingOrderId) return <><Pencil className="w-4 h-4" />Save Changes</>;
                    if (orderDeliveryType === "takeaway" && takeawayUnpaid) {
                      const sameCustomer = editingOrderId && editingOrderCustomerId && String(chosenCustomer?.id) === editingOrderCustomerId;
                      const effBal = (Number(chosenCustomer?.walletBalance) || 0) + (sameCustomer ? editingOrderWalletUsed : 0);
                      const walletApplied = useWallet ? Math.min(effBal, newOrderTotal) : 0;
                      const dueAmt = Math.max(0, newOrderTotal - walletApplied);
                      if (newOrderTotal > 0 && walletApplied >= newOrderTotal) {
                        return <><Zap className="w-4 h-4" />Checkout (Wallet — Fully Paid)</>;
                      }
                      return walletApplied > 0
                        ? <><ShoppingBag className="w-4 h-4" />Place Order · ₹{dueAmt.toLocaleString("en-IN")} due</>
                        : <><ShoppingBag className="w-4 h-4" />Place Order (Unpaid)</>;
                    }
                    const walletApplied = useWallet ? Math.min(Number(chosenCustomer?.walletBalance) || 0, newOrderTotal) : 0;
                    const nonWalletAmt = Math.max(0, newOrderTotal - walletApplied);
                    if (paymentStatus === "paid") {
                      return nonWalletAmt > 0
                        ? <><Zap className="w-4 h-4" />Checkout · ₹{nonWalletAmt.toLocaleString("en-IN")}</>
                        : <><Zap className="w-4 h-4" />Checkout (Wallet)</>;
                    }
                    if (paymentStatus === "partial") {
                      return <><ShoppingBag className="w-4 h-4" />Place Order · ₹{nonWalletAmt.toLocaleString("en-IN")} due</>;
                    }
                    return <><ShoppingBag className="w-4 h-4" />Place Order (Cash)</>;
                  })()}
                </Button>
              </div>

            </div>{/* end right half */}

          </div>{/* end right panel */}

        </div>{/* end 3-col body */}

        <Dialog
          open={posMapOpen}
          onOpenChange={(open) => {
            setPosMapOpen(open);
            if (!open) {
              setPosMapTarget(null);
              setPosMapLookingUpPincode(false);
            }
          }}
        >
          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Map</DialogTitle>
              <DialogDescription className="text-xs text-gray-600">
                Set an optional pin for this customer address. The written address remains the delivery address.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <AddressCoordinatePicker
                latitude={posMapDraft.latitude}
                longitude={posMapDraft.longitude}
                onPincodeChange={setPosMapDraftPincode}
                onPincodeLookupStateChange={setPosMapLookingUpPincode}
                onChange={(coordinates) => setPosMapDraft({
                  latitude: coordinates?.latitude ?? null,
                  longitude: coordinates?.longitude ?? null,
                })}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                data-testid="button-pos-map-cancel"
                onClick={() => {
                  setPosMapOpen(false);
                  setPosMapTarget(null);
                }}
              >
                Cancel
              </Button>
              <Button data-testid="button-pos-map-save" onClick={applyPosMapPin} disabled={!posMapDraftChanged || posMapLookingUpPincode}>
                Save pin
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>,
      document.body
      )}

      {batchManagerProduct && (
        <PosBatchManagerDialog
          product={batchManagerProduct}
          onClose={() => setBatchManagerProduct(null)}
          onSaved={async () => {
            const updatedProductId = batchManagerProduct.productId;
            setSelectedProducts((current) => current.filter((item) => item.productId !== updatedProductId));
            try {
              const result = await apiFetch(`/api/sub-hubs/${encodeURIComponent(batchManagerProduct.subHubId)}/menu/products`);
              setSubHubProducts(result.products ?? []);
            } catch (error: any) {
              toast({
                title: "Batch saved",
                description: error?.message || "Refresh the POS to reload current stock.",
                variant: "destructive",
              });
            }
          }}
        />
      )}


      {/* Order Detail Sheet — slides in from the right */}
      <Sheet open={!!selectedOrder} onOpenChange={(o) => { if (!o) { setSelectedOrder(null); setShowAllPersons(false); setBorzoDetailsOpen(false); } }}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-[560px] p-0 flex flex-col gap-0 bg-white"
          style={{ fontFamily: "'Poppins', sans-serif" }}
        >
          {selectedOrder && (
            <>
              {/* ── Header ── */}
              <SheetHeader className="px-6 pt-6 pb-5 bg-white border-b border-gray-100">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <SheetTitle className="text-[10px] font-semibold text-black uppercase tracking-widest mb-1.5">
                      Order Details
                    </SheetTitle>
                    <p className="text-2xl font-extrabold text-[#364F9F] tracking-tight leading-none">
                      {selectedOrder.orderId || formatOrderId(selectedOrder, dailySeqMap.get(String(selectedOrder._id)))}
                    </p>
                    <p className="text-sm font-medium text-black mt-2">Placed: {formatDate(selectedOrder.createdAt)}</p>
                  </div>
                  <div className="flex flex-col items-end gap-2 flex-shrink-0">
                    <SolidStatusBadge status={selectedOrder.status} deliveryType={selectedOrder.deliveryType} />
                    <span className="text-xl font-extrabold text-[#F05B4E]">
                      {formatRupees((() => {
                        const _s = Number(selectedOrder.subtotal) > 0 ? Number(selectedOrder.subtotal) : orderTotal(selectedOrder.items);
                        const _g = Math.max(0,
                          _s
                          - (Number(selectedOrder.discount) || 0)
                          + (Number(selectedOrder.slotCharge) || 0)
                          + (Number(selectedOrder.instantDeliveryCharge) || 0)
                          + (Number(selectedOrder.deliveryCharge) || 0)
                          + (Number(selectedOrder.areaDeliveryCharge) || 0)
                        );
                        return _g > 0 ? _g : _s;
                      })())}
                    </span>
                  </div>
                </div>
              </SheetHeader>

              {/* ── Scrollable body ── */}
              <div className="flex-1 overflow-y-auto divide-y divide-gray-100">

                {/* ── 1. CUSTOMER ── */}
                <div className="px-6 py-6">
                  <div className="flex items-center gap-2.5 mb-5">
                    <MaskIcon src={iconUser} color="#364F9F" className="w-[20px] h-[20px]" />
                    <span className="text-xs font-bold text-[#364F9F] uppercase tracking-widest">Customer</span>
                  </div>
                  <div className="flex items-start gap-4">
                    <div className="w-14 h-14 rounded-full bg-[#EEF1F9] flex items-center justify-center flex-shrink-0 border-2 border-[#364F9F]/25">
                      <span className="text-lg font-extrabold text-[#364F9F]">
                        {(selectedOrder.customerName || (selectedOrder.deliveryType === "takeaway" ? "Walk-in customer" : "?")).trim().charAt(0).toUpperCase()}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0 space-y-2.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-extrabold text-black text-[18px] leading-tight">{selectedOrder.customerName || (selectedOrder.deliveryType === "takeaway" ? "Walk-in customer" : "—")}</p>
                        {selectedOrder.orderId && (
                          <span className="font-mono text-[11px] font-bold text-[#364F9F] bg-[#EEF1F9] px-2 py-0.5 rounded-md">{selectedOrder.orderId}</span>
                        )}
                      </div>
                      {selectedOrder.phone && (
                        <a href={`tel:${selectedOrder.phone}`} className="flex items-center gap-2.5 text-sm font-semibold text-black hover:text-[#364F9F] transition-colors">
                          <MaskIcon src={iconPhoneCall} color="#364F9F" className="w-[18px] h-[18px] flex-shrink-0" />
                          <span>{selectedOrder.phone}</span>
                        </a>
                      )}
                      {selectedOrder.address && (
                        <div className="flex items-start gap-2.5 text-sm font-semibold text-black">
                          <MaskIcon src={iconPin} color="#F05B4E" className="w-[18px] h-[18px] flex-shrink-0 mt-0.5" />
                          <span className="leading-snug">
                            {selectedOrder.address}
                            {selectedOrder.deliveryArea && (
                              <span className="block text-sm font-medium text-black mt-0.5">{selectedOrder.deliveryArea}</span>
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* ── 2. ORDER ITEMS ── */}
                <div className="px-6 py-6">
                  <div className="flex items-center justify-between mb-5">
                    <div className="flex items-center gap-2.5">
                      <MaskIcon src={iconGrocery} color="#364F9F" className="w-[20px] h-[20px]" />
                      <span className="text-xs font-bold text-[#364F9F] uppercase tracking-widest">Order Items</span>
                    </div>
                    <span className="text-sm font-bold text-black">
                      {orderLineCount(selectedOrder.items ?? [])} item{orderLineCount(selectedOrder.items ?? []) !== 1 ? "s" : ""}
                    </span>
                  </div>
                  <ul className="space-y-4">
                    {(selectedOrder.items ?? []).map((item: any, i: number) => {
                      const qty = Number(item.quantity || 1);
                      const lineTotal = Number(item.price) * qty;
                      const weightLabel = getOrderItemWeightLabel(item);
                      const showWeight = weightLabel && !itemNameIncludesWeight(String(item.name ?? ""), weightLabel);
                      const cuttingDetails = getOrderItemCuttingDetails(item);
                      return (
                        <li key={i} className="space-y-2">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-black text-base">{item.name}</p>
                              {showWeight && (
                                <p className="text-sm font-semibold text-[#364F9F] mt-0.5">Weight: {weightLabel}</p>
                              )}
                              {cuttingDetails.map((detail, detailIndex) => (
                                <p
                                  key={`${detail.label}-${detailIndex}`}
                                  data-testid={`text-order-item-cutting-detail-${String(selectedOrder._id)}-${i}-${detailIndex}`}
                                  className="text-sm text-[#364F9F] mt-0.5"
                                >
                                  Cutting{detail.label ? ` · ${detail.label}` : ""}: {detail.methods.join(", ")}
                                </p>
                              ))}
                              <p className="text-sm font-medium text-black mt-0.5">{qty} × {formatRupees(Number(item.price))}</p>
                            </div>
                            <span className="font-extrabold text-black text-base whitespace-nowrap">{formatRupees(lineTotal)}</span>
                          </div>
                          {(Array.isArray(item.addOns) ? item.addOns : []).map((addOn: any, addOnIndex: number) => {
                            const addOnQuantity = Number(addOn.quantity) || 1;
                            return (
                              <div
                                key={`${String(addOn.addOnProductId ?? addOn.name)}-${addOnIndex}`}
                                data-testid={`text-order-addon-detail-${String(selectedOrder._id)}-${i}-${addOnIndex}`}
                                className="ml-3 flex items-start justify-between gap-3 border-l-2 border-emerald-200 pl-3"
                              >
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-emerald-800">Add-on: {addOn.name}</p>
                                  <p className="text-xs text-gray-600">
                                    {addOnQuantity} × {formatRupees(Number(addOn.price))}
                                    {addOn.weight ? ` · ${addOn.weight}` : ""}
                                  </p>
                                </div>
                                <span className="text-sm font-bold text-emerald-800 whitespace-nowrap">
                                  {formatRupees((Number(addOn.price) || 0) * addOnQuantity)}
                                </span>
                              </div>
                            );
                          })}
                        </li>
                      );
                    })}
                  </ul>
                  {(() => {
                    const subtotal = Number(selectedOrder.subtotal) > 0 ? Number(selectedOrder.subtotal) : orderTotal(selectedOrder.items);
                    const totalDiscount = Number(selectedOrder.discount) || 0;
                    const extraDiscountAmt = Number(selectedOrder.extraDiscount) || 0;
                    const couponOnlyDiscount = Math.max(0, totalDiscount - extraDiscountAmt);
                    const slot = Number(selectedOrder.slotCharge) || 0;
                    const instant = Number(selectedOrder.instantDeliveryCharge) || 0;
                    // Always compute grand total from line-item components rather than
                    // the stored `total` field, which consumer-placed orders sometimes
                    // store as subtotal+slot (omitting coupon discount), causing a phantom
                    // delivery charge equal to the coupon amount to appear via the old
                    // gap-inference logic. Trust only what is explicitly stored.
                    const storedDelivery = Number(selectedOrder.deliveryCharge) || 0;
                    const delivery = storedDelivery; // absent or 0 = free; never infer
                    const areaDelivery = Number(selectedOrder.areaDeliveryCharge) || 0;
                    const grand = Math.max(0, subtotal - totalDiscount + slot + instant + delivery + areaDelivery);
                    const pays: any[] = Array.isArray(selectedOrder.payments) ? selectedOrder.payments : [];
                    const walletPay = pays.find((p: any) => String(p?.mode || "").toLowerCase() === "wallet");
                    // Prefer wallet payment entry; fall back to the top-level walletUsed field
                    // (set at order creation) so orders that store wallet in the field rather
                    // than a payments[] entry still show the correct "Amount due (cash/UPI)".
                    const walletUsed = walletPay ? Number(walletPay.amount) || 0 : (Number(selectedOrder.walletUsed) || 0);
                    return (
                      <div className="mt-5 pt-4 border-t border-gray-100 space-y-2.5">
                        <div className="flex justify-between text-sm font-semibold text-black">
                          <span>Subtotal</span>
                          <span>{formatRupees(subtotal)}</span>
                        </div>
                        {couponOnlyDiscount > 0 && (
                          <div className="flex justify-between text-sm font-semibold">
                            <span className="text-emerald-600">Coupon{selectedOrder.couponCode ? ` (${selectedOrder.couponCode})` : ""}</span>
                            <span className="text-emerald-600">− {formatRupees(couponOnlyDiscount)}</span>
                          </div>
                        )}
                        {extraDiscountAmt > 0 && (
                          <div className="flex justify-between text-sm font-semibold">
                            <span className="text-emerald-600">
                              Extra discount{selectedOrder.extraDiscountType === "percentage" ? " (%)" : ""}
                            </span>
                            <span className="text-emerald-600">− {formatRupees(extraDiscountAmt)}</span>
                          </div>
                        )}
                        {slot > 0 && (
                          <div className="flex justify-between text-sm font-semibold text-black">
                            <span>Delivery charge</span>
                            <span>+ {formatRupees(slot)}</span>
                          </div>
                        )}
                        {areaDelivery > 0 && (
                          <div className="flex justify-between text-sm font-semibold text-black">
                            <span>Area delivery fee</span>
                            <span>+ {formatRupees(areaDelivery)}</span>
                          </div>
                        )}
                        {delivery > 0 && (
                          <div className="flex justify-between text-sm font-semibold text-orange-600">
                            <span>{selectedOrder.isExpress ? "Porter charge" : "Delivery charge"}</span>
                            <span>+ {formatRupees(delivery)}</span>
                          </div>
                        )}
                        {instant > 0 && (
                          <div className="flex justify-between text-sm font-semibold text-orange-600">
                            <span>Instant delivery</span>
                            <span>+ {formatRupees(instant)}</span>
                          </div>
                        )}
                        <div className="flex justify-between items-center pt-3 border-t border-gray-100">
                          <span className="font-extrabold text-black text-base">Grand Total</span>
                          <span className="font-extrabold text-[#F05B4E] text-xl">{formatRupees(grand)}</span>
                        </div>
                        {walletUsed > 0 && (
                          <div className="flex justify-between text-sm font-semibold text-[#364F9F]">
                            <span>Wallet applied</span>
                            <span>− {formatRupees(walletUsed)}</span>
                          </div>
                        )}
                        {walletUsed > 0 && (
                          <div className="flex justify-between items-center pt-2 border-t border-dashed border-gray-200">
                            <span className="text-sm font-bold text-black">Amount due (cash/UPI)</span>
                            <span className="text-sm font-extrabold text-black">{formatRupees(Math.max(0, grand - walletUsed))}</span>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* ── 3. PAYMENT ── */}
                {(() => {
                  const pays: any[] = Array.isArray(selectedOrder.payments) ? selectedOrder.payments : [];
                  const status = String(selectedOrder.paymentStatus || "").toLowerCase();
                  // Recompute grand total from components (same formula as the breakdown
                  // block above) so both sections agree and neither trusts the stored
                  // `total` field, which consumer orders sometimes save incorrectly.
                  const _sub = Number(selectedOrder.subtotal) > 0 ? Number(selectedOrder.subtotal) : orderTotal(selectedOrder.items);
                  const _grand = Math.max(0,
                    _sub
                    - (Number(selectedOrder.discount) || 0)
                    + (Number(selectedOrder.slotCharge) || 0)
                    + (Number(selectedOrder.instantDeliveryCharge) || 0)
                    + (Number(selectedOrder.deliveryCharge) || 0)
                    + (Number(selectedOrder.areaDeliveryCharge) || 0)
                  );
                   // For unpaid or pending orders, never fall back to summing payments[] —
                   // those entries may represent intended checkout methods, not collected cash.
                   const isPaid = isFullyPaidStatus(status);
                   const paid = _grand === 0
                     ? 0
                      : isPaid
                        ? (Number(selectedOrder.paidAmount) || pays.reduce((s, p) => s + (Number(p?.amount) || 0), 0) || _grand)
                        : ["unpaid", "pending", "failed"].includes(status)
                       ? (Number(selectedOrder.paidAmount) || 0)
                       : (Number(selectedOrder.paidAmount) || pays.reduce((s, p) => s + (Number(p?.amount) || 0), 0));
                   const due = _grand === 0
                     ? 0
                      : isPaid ? 0 : (Number(selectedOrder.dueAmount) || Math.max(0, _grand - paid));
                  if (!pays.length && !status && !paid) return null;
                   const statusStyle = isPaid
                     ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                     : status === "partial" || status === "pending"
                       ? "bg-amber-50 text-amber-700 border-amber-200"
                       : "bg-red-50 text-red-600 border-red-200";
                   const statusLabel = paymentStatusLabel(status);
                  return (
                    <div className="px-6 py-6">
                      <div className="flex items-center justify-between mb-5">
                        <div className="flex items-center gap-2.5">
                          <MaskIcon src={iconWallet} color="#364F9F" className="w-[20px] h-[20px]" />
                          <span className="text-xs font-bold text-[#364F9F] uppercase tracking-widest">Payment</span>
                        </div>
                        <span className={`text-xs font-bold px-3 py-1 rounded-full border ${statusStyle}`}>{statusLabel}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-3 mb-4">
                        <div className="bg-[#EEF1F9] rounded-xl px-4 py-3">
                          <p className="text-xs font-bold tracking-wider text-black mb-1">PAID</p>
                          <p className="text-lg font-extrabold text-black">{formatRupees(paid)}</p>
                        </div>
                        <div className="bg-[#EEF1F9] rounded-xl px-4 py-3">
                          <p className="text-xs font-bold tracking-wider text-black mb-1">DUE</p>
                          <p className={`text-lg font-extrabold ${due > 0 ? "text-[#F05B4E]" : "text-emerald-600"}`}>{formatRupees(due)}</p>
                        </div>
                      </div>
                      {pays.length > 0 && (
                        <div className="space-y-2">
                          {pays.map((p, i) => {
                            const modeStr = String(p?.mode || "").toLowerCase();
                            const meta = PAYMENT_MODES.find((m) => m.value === modeStr);
                            const label = (modeStr === "upi" && selectedOrder?.upiVariant)
                              ? String(selectedOrder.upiVariant).trim()
                              : meta?.label || (p?.mode ? String(p.mode) : "Payment");
                            return (
                              <div key={i} className="flex items-center justify-between py-2.5 border-t border-gray-100">
                                <span className="text-sm font-semibold text-black">{label}</span>
                                <span className="text-sm font-bold text-black">{formatRupees(Number(p?.amount) || 0)}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {selectedOrder.upiTransactionId && (
                        <div className="mt-3 pt-3 border-t border-gray-100">
                          <p className="text-xs font-bold tracking-wider text-[#364F9F] mb-1">UPI TRANSACTION ID</p>
                          <p className="text-sm font-mono font-semibold text-black break-all">{selectedOrder.upiTransactionId}</p>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* ── 4. DELIVERY & HUB ── */}
                <div className="px-6 py-6">
                  <div className="flex items-center gap-2.5 mb-5">
                    <MaskIcon src={iconMotorbike} color="#364F9F" className="w-[20px] h-[20px]" />
                    <span className="text-xs font-bold text-[#364F9F] uppercase tracking-widest">Delivery & Hub</span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
                    <div>
                      <p className="text-xs font-bold tracking-wider text-black mb-1">TYPE</p>
                      <p className="font-bold text-black capitalize">{selectedOrder.deliveryType ?? "—"}</p>
                    </div>
                    <div>
                      <p className="text-xs font-bold tracking-wider text-black mb-1">DELIVERY DATE</p>
                      <p className="font-bold text-black">{formatDeliveryDate(selectedOrder.deliveryDate) || formatDate(selectedOrder.createdAt)}</p>
                    </div>
                    {TIMESLOT_FEATURE_ENABLED && selectedOrder.timeslotLabel && (
                      <div className="col-span-2">
                        <p className="text-xs font-bold tracking-wider text-black mb-1">TIME SLOT</p>
                        <p className="font-bold text-black">{selectedOrder.timeslotLabel}</p>
                      </div>
                    )}
                    {selectedOrder.superHubName && (
                      <div>
                        <p className="text-xs font-bold tracking-wider text-black mb-1">SUPER HUB</p>
                        <p className="font-bold text-black">{selectedOrder.superHubName}</p>
                      </div>
                    )}
                    {selectedOrder.subHubName && (
                      <div>
                        <p className="text-xs font-bold tracking-wider text-black mb-1">SUB HUB</p>
                        <p className="font-bold text-black">{selectedOrder.subHubName}</p>
                      </div>
                    )}
                    {(selectedOrder.notes || selectedOrder.voiceNoteId) && (
                      <div className="col-span-2 pt-3 border-t border-gray-100">
                        <p className="text-xs font-bold tracking-wider text-black mb-1">CUSTOMER NOTES</p>
                        {selectedOrder.notes && (
                          <p className="text-sm font-medium text-black italic">"{selectedOrder.notes}"</p>
                        )}
                        {selectedOrder.voiceNoteId && (
                          <OrderVoiceNotePlayer
                            voiceNoteId={selectedOrder.voiceNoteId}
                            orderId={String(selectedOrder.orderId ?? "")}
                          />
                        )}
                      </div>
                    )}
                  </div>
                  {isBorzoDispatchOrder(selectedOrder) && (
                    <div className="mt-5 border-t border-gray-100 pt-4">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setBorzoDetailsOpen(true)}
                        className="h-10 w-full justify-center gap-2 rounded-xl border-[#364F9F]/30 font-bold text-[#364F9F] hover:bg-[#EEF1F9]"
                        data-testid="button-borzo-order-details"
                      >
                        <Truck className="h-4 w-4" />
                        Borzo order details
                        <span className="ml-auto rounded-full bg-[#EEF1F9] px-2 py-0.5 text-[10px] uppercase">
                          {selectedOrder.borzoDispatch?.status ?? "not submitted"}
                        </span>
                      </Button>
                    </div>
                  )}
                  {selectedOrder.porterDispatch && (
                    <div
                      role="status"
                      className={`mt-5 rounded-xl border p-4 ${
                        selectedOrder.porterDispatch.status === "failed"
                          ? "border-red-200 bg-red-50"
                          : selectedOrder.porterDispatch.status === "ready_for_review"
                            ? "border-emerald-200 bg-emerald-50"
                            : "border-blue-200 bg-blue-50"
                      }`}
                    >
                      <p className="text-sm font-extrabold text-black">
                        Porter{Number(selectedOrder.porterDispatch.orderCount) > 1 ? ` · ${selectedOrder.porterDispatch.orderCount} stops` : ""}: {porterStatusLabel(selectedOrder.porterDispatch.status)}
                      </p>
                      {selectedOrder.porterDispatch.status === "ready_for_review" && (
                        <>
                          <p className="mt-1 text-sm font-semibold text-emerald-900">
                            Porter booking is filled in on the phone. Check the details and press Book 2 Wheeler yourself.
                          </p>
                          <Input
                            value={porterTrackingReference}
                            onChange={(event) => setPorterTrackingReference(event.target.value)}
                            placeholder="Optional tracking link or booking reference"
                            maxLength={300}
                            className="mt-3 bg-white"
                            aria-label="Porter tracking link or booking reference"
                          />
                          <Button
                            type="button"
                            onClick={() => void markPorterJobBooked(selectedOrder)}
                            disabled={porterActionJobId === String(selectedOrder.porterDispatch.jobId ?? "")}
                            className="mt-3 w-full bg-emerald-700 text-white hover:bg-emerald-800"
                          >
                            {porterActionJobId === String(selectedOrder.porterDispatch.jobId ?? "")
                              ? "Saving…"
                              : "Mark as booked"}
                          </Button>
                        </>
                      )}
                      {selectedOrder.porterDispatch.status === "failed" && (
                        <>
                          <p className="mt-1 text-sm font-medium text-red-800">
                            {porterDispatchErrorMessage(selectedOrder.porterDispatch) || "The Porter job failed."}
                          </p>
                          {selectedOrder.porterDispatch.jobId && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => void retryPorterJob(selectedOrder)}
                              disabled={porterActionJobId === String(selectedOrder.porterDispatch.jobId)}
                              className="mt-3 w-full border-red-300 text-red-800"
                            >
                              {porterActionJobId === String(selectedOrder.porterDispatch.jobId) ? "Retrying…" : "Retry Porter job"}
                            </Button>
                          )}
                        </>
                      )}
                      {selectedOrder.porterDispatch.status === "queued" && (
                        <div className="mt-3 flex items-center justify-between gap-3">
                          <p className="text-sm font-medium text-blue-900">Waiting for your PC worker to pick it up.</p>
                          {selectedOrder.porterDispatch.jobId && adminScope.role !== "delivery_person" && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => void cancelPorterJob(selectedOrder)}
                              disabled={porterActionJobId === String(selectedOrder.porterDispatch.jobId)}
                              className="shrink-0"
                            >
                              Stop
                            </Button>
                          )}
                        </div>
                      )}
                      {selectedOrder.porterDispatch.status === "running" && (
                        <div className="mt-2 space-y-2">
                          <p className="text-sm font-medium text-blue-900">
                            The PC worker is filling the booking on the phone. It will not press Book.
                          </p>
                          {adminScope.role === "master_admin" && selectedOrder.porterDispatch.jobId && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => void cancelPorterJob(selectedOrder)}
                              disabled={porterActionJobId === String(selectedOrder.porterDispatch.jobId)}
                              className="w-full border-red-300 text-red-800 hover:bg-red-50"
                            >
                              {porterActionJobId === String(selectedOrder.porterDispatch.jobId) ? "Stopping…" : "Stop automation"}
                            </Button>
                          )}
                        </div>
                      )}
                      {selectedOrder.porterDispatch.status === "cancelled" && (
                        <p className="mt-2 text-sm font-medium text-amber-800">
                          {selectedOrder.porterDispatch.errorMessage || "Porter job stopped. Return the phone to Home before retrying."}
                        </p>
                      )}
                      {selectedOrder.porterDispatch.status === "booked" && selectedOrder.porterDispatch.trackingReference && (
                        <p className="mt-2 break-all text-sm font-semibold text-black">
                          Reference: {selectedOrder.porterDispatch.trackingReference}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* ── 5. DELIVERY TIMELINE ── */}
                <div className="px-6 py-6">
                  <div className="flex items-center gap-2.5 mb-5">
                    <Clock className="w-5 h-5 text-[#364F9F]" />
                    <span className="text-xs font-bold text-[#364F9F] uppercase tracking-widest">Delivery Timeline</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {[
                      { label: "ASSIGNED AT", value: selectedOrder.deliveryAssignedAt, color: "text-[#364F9F]", bg: "bg-[#EEF1F9]" },
                      { label: "PICKED UP AT", value: selectedOrder.deliveryPickedUpAt, color: "text-indigo-700", bg: "bg-indigo-50" },
                      { label: "DELIVERED AT", value: selectedOrder.deliveryDeliveredAt, color: "text-emerald-700", bg: "bg-emerald-50" },
                    ].map((event) => (
                      <div key={event.label} className={`rounded-xl px-3 py-3 ${event.bg}`}>
                        <p className="text-[10px] font-bold tracking-wider text-black/50 mb-1">{event.label}</p>
                        <p className={`text-sm font-bold ${event.value ? event.color : "text-black/30"}`}>
                          {formatLifecycleTime(event.value)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* ── 6. DELIVERY PARTNER ── */}
                {selectedOrder.deliveryType === "takeaway" ? (
                  <div className="px-6 py-6">
                    <div className="flex items-center gap-2.5 mb-5">
                      <MaskIcon src={iconGroup} color="#364F9F" className="w-[20px] h-[20px]" />
                      <span className="text-xs font-bold text-[#364F9F] uppercase tracking-widest">Pickup</span>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-full bg-emerald-50 flex items-center justify-center flex-shrink-0">
                        <ShoppingBag className="w-5 h-5 text-emerald-600" />
                      </div>
                      <div>
                        <p className="text-base font-bold text-black">Takeaway order</p>
                        <p className="text-sm font-medium text-black mt-0.5">Customer picks up from {selectedOrder.pickupLocation || selectedOrder.subHubName || "the store"}.</p>
                      </div>
                    </div>
                  </div>
                ) : DELIVERY_PARTNER_ASSIGNMENT_ENABLED && selectedOrder.isExpress ? (
                  <div className="px-6 py-6">
                    <div className="flex items-center gap-2.5 mb-5">
                      <MaskIcon src={iconGroup} color="#364F9F" className="w-[20px] h-[20px]" />
                      <span className="text-xs font-bold text-[#364F9F] uppercase tracking-widest">Delivery Partner</span>
                    </div>
                    <div className="space-y-3">
                      {/* ── Case A: a real (non-Porter) team member is already assigned as fallback ── */}
                      {selectedOrder.assignedDeliveryPersonId && selectedOrder.assignedDeliveryPersonId !== "porter_delivery" ? (
                        <>
                          <div className="flex items-center gap-3 px-4 py-3 bg-[#EEF1F9] rounded-xl">
                            <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center flex-shrink-0 border border-[#364F9F]/20">
                              <MaskIcon src={iconMotorbike} color="#364F9F" className="w-[18px] h-[18px]" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-extrabold text-black truncate">{selectedOrder.assignedDeliveryPersonName}</p>
                              <p className="text-xs font-semibold text-black mt-0.5">Assigned (express fallback)</p>
                            </div>
                            <button
                              onClick={() => { setSelectedDeliveryPersonId("__none__"); setTimeout(() => handleAssignDelivery(), 0); }}
                              disabled={assigningDelivery}
                              className="text-xs font-bold text-red-600 hover:bg-red-600 hover:text-white border border-red-200 bg-white px-3 py-1.5 rounded-lg transition-colors"
                            >
                              Remove
                            </button>
                          </div>
                          <Button
                            onClick={async () => {
                              setAssigningDelivery(true);
                              try {
                                const payload = { assignedDeliveryPersonId: "porter_delivery", assignedDeliveryPersonName: "Porter Delivery" };
                                await apiFetch(`/api/orders/${selectedOrder._id}`, { method: "PUT", body: JSON.stringify(payload) });
                                toast({ title: "Switched to Porter Delivery" });
                                setSelectedOrder((o: any) => ({ ...o, ...payload }));
                                setOrders((prev) => prev.map((o) => String(o._id) === String(selectedOrder._id) ? { ...o, ...payload } : o));
                                setShowPorterFallback(false);
                              } catch (err: any) {
                                toast({ title: "Error", description: err.message, variant: "destructive" });
                              } finally { setAssigningDelivery(false); }
                            }}
                            disabled={assigningDelivery}
                            variant="outline"
                            className="w-full h-10 text-orange-700 border-orange-300 font-semibold rounded-xl"
                          >
                            Switch back to Porter Delivery
                          </Button>
                        </>
                      ) : (
                        <>
                          {/* ── Porter badge ── */}
                          <div className="flex items-center gap-3 px-4 py-3 bg-orange-50 border border-orange-200 rounded-xl">
                            <div className="w-10 h-10 rounded-full bg-orange-100 flex items-center justify-center flex-shrink-0">
                              <MaskIcon src={iconMotorbike} color="#EA580C" className="w-[18px] h-[18px]" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-extrabold text-orange-800">Porter Delivery</p>
                              <p className="text-xs font-semibold text-orange-600 mt-0.5">Express order — handled by Porter</p>
                            </div>
                          </div>

                          {!showPorterFallback ? (
                            <>
                              {selectedOrder.assignedDeliveryPersonId !== "porter_delivery" && (
                                <Button
                                  onClick={async () => {
                                    setAssigningDelivery(true);
                                    try {
                                      const payload = { assignedDeliveryPersonId: "porter_delivery", assignedDeliveryPersonName: "Porter Delivery" };
                                      await apiFetch(`/api/orders/${selectedOrder._id}`, { method: "PUT", body: JSON.stringify(payload) });
                                      toast({ title: "Assigned to Porter Delivery" });
                                      setSelectedOrder((o: any) => ({ ...o, ...payload }));
                                      setOrders((prev) => prev.map((o) => String(o._id) === String(selectedOrder._id) ? { ...o, ...payload } : o));
                                    } catch (err: any) {
                                      toast({ title: "Error", description: err.message, variant: "destructive" });
                                    } finally { setAssigningDelivery(false); }
                                  }}
                                  disabled={assigningDelivery}
                                  className="w-full bg-orange-500 hover:bg-orange-600 h-11 text-white font-bold rounded-xl"
                                >
                                  {assigningDelivery ? "Saving..." : "Confirm Porter Delivery"}
                                </Button>
                              )}
                              {selectedOrder.assignedDeliveryPersonId === "porter_delivery" && (
                                <p className="text-xs font-semibold text-orange-600 text-center">✓ Assigned to Porter Delivery</p>
                              )}
                              {/* Fallback trigger */}
                              <button
                                onClick={() => { setShowPorterFallback(true); setSelectedDeliveryPersonId(""); }}
                                className="w-full text-xs font-semibold text-gray-500 hover:text-gray-800 underline underline-offset-2 text-center py-1 transition-colors"
                              >
                                Porter not available? Assign from your team instead
                              </button>
                            </>
                          ) : (
                            <>
                              {/* ── Fallback: assign a registered delivery person ── */}
                              <div className="flex items-start gap-2 px-3 py-2.5 bg-amber-50 border border-amber-100 rounded-xl">
                                <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                                <p className="text-sm font-semibold text-black">Assigning a team member will replace Porter for this express order.</p>
                              </div>
                              {modalFiltered && (
                                <div className="flex items-center justify-between">
                                  <p className="text-sm font-semibold text-black">
                                    Showing <strong>{showAllPersons ? deliveryPersons.length : modalFilteredCount}</strong> partner{(showAllPersons ? deliveryPersons.length : modalFilteredCount) !== 1 ? "s" : ""}{!showAllPersons ? " from this hub" : ""}.
                                  </p>
                                  <button onClick={() => setShowAllPersons((v) => !v)} className="text-xs font-bold text-[#F05B4E] hover:underline">
                                    {showAllPersons ? "Show hub-only" : "Show all"}
                                  </button>
                                </div>
                              )}
                              <div className="flex gap-2">
                                <Select value={selectedDeliveryPersonId} onValueChange={setSelectedDeliveryPersonId}>
                                  <SelectTrigger className="h-11 flex-1 text-sm rounded-xl font-semibold">
                                    <SelectValue placeholder="Select delivery partner..." />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {modalPersons.length === 0 && (
                                      <div className="py-4 text-center text-sm font-semibold text-black">No delivery partners {modalFiltered && !showAllPersons ? "for this hub" : "available"}</div>
                                    )}
                                    {modalPersons.map((p) => {
                                      const hubs = [
                                        ...(p.superHubNames ?? (p.superHubName ? [p.superHubName] : [])),
                                        ...(p.subHubNames ?? (p.subHubName ? [p.subHubName] : [])),
                                      ].filter(Boolean);
                                      return (
                                        <SelectItem key={p.id} value={p.id}>
                                          <div className="flex flex-col">
                                            <span className="font-bold text-black">{p.name}</span>
                                            <div className="flex items-center gap-2 text-xs font-semibold text-black">
                                              {p.phone && <span>{p.phone}</span>}
                                              {hubs.length > 0 && <span>· {hubs.slice(0, 2).join(", ")}{hubs.length > 2 ? ` +${hubs.length - 2}` : ""}</span>}
                                            </div>
                                          </div>
                                        </SelectItem>
                                      );
                                    })}
                                  </SelectContent>
                                </Select>
                                <Button
                                  onClick={async () => { await handleAssignDelivery(); setShowPorterFallback(false); }}
                                  disabled={assigningDelivery || !selectedDeliveryPersonId}
                                  className="bg-[#364F9F] hover:bg-[#2C418A] h-11 px-5 text-white font-bold rounded-xl"
                                >
                                  {assigningDelivery ? "Saving..." : "Assign"}
                                </Button>
                              </div>
                              <button
                                onClick={() => { setShowPorterFallback(false); setSelectedDeliveryPersonId(""); setShowAllPersons(false); }}
                                className="w-full text-xs font-semibold text-gray-400 hover:text-gray-700 underline underline-offset-2 text-center py-1 transition-colors"
                              >
                                Cancel — keep Porter
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ) : DELIVERY_PARTNER_ASSIGNMENT_ENABLED ? (
                  <div className="px-6 py-6">
                    <div className="flex items-center justify-between mb-5">
                      <div className="flex items-center gap-2.5">
                        <MaskIcon src={iconGroup} color="#364F9F" className="w-[20px] h-[20px]" />
                        <span className="text-xs font-bold text-[#364F9F] uppercase tracking-widest">Delivery Partner</span>
                      </div>
                      {modalFiltered && (
                        <button onClick={() => setShowAllPersons((v) => !v)} className="text-xs font-bold text-[#F05B4E] hover:underline">
                          {showAllPersons ? "Show hub-only" : "Show all"}
                        </button>
                      )}
                    </div>
                    <div className="space-y-3">
                      {selectedOrder.assignedDeliveryPersonName && (
                        <div className="flex items-center gap-3 px-4 py-3 bg-[#EEF1F9] rounded-xl">
                          <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center flex-shrink-0 border border-[#364F9F]/20">
                            <MaskIcon src={iconMotorbike} color="#364F9F" className="w-[18px] h-[18px]" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-extrabold text-black truncate">{selectedOrder.assignedDeliveryPersonName}</p>
                            <p className="text-xs font-semibold text-black mt-0.5">Currently assigned</p>
                          </div>
                          <button
                            onClick={() => { setSelectedDeliveryPersonId("__none__"); setTimeout(() => handleAssignDelivery(), 0); }}
                            disabled={assigningDelivery || isFtwPaymentOnHold(selectedOrder)}
                            className="text-xs font-bold text-red-600 hover:bg-red-600 hover:text-white border border-red-200 bg-white px-3 py-1.5 rounded-lg transition-colors"
                          >
                            Remove
                          </button>
                        </div>
                      )}
                      {modalFiltered && !showAllPersons && (
                        <p className="text-sm font-semibold text-black">
                          Showing <strong>{modalFilteredCount}</strong> partner{modalFilteredCount !== 1 ? "s" : ""} from this order's hub.
                        </p>
                      )}
                      {showAllPersons && (
                        <div className="flex items-start gap-2 px-3 py-2.5 bg-amber-50 border border-amber-100 rounded-xl">
                          <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                          <p className="text-sm font-semibold text-black">Showing all partners. For best practice, assign hub-specific partners only.</p>
                        </div>
                      )}
                      <div className="flex gap-2">
                        <Select value={selectedDeliveryPersonId} onValueChange={setSelectedDeliveryPersonId}>
                          <SelectTrigger disabled={isFtwPaymentOnHold(selectedOrder)} className="h-11 flex-1 text-sm rounded-xl font-semibold">
                            <SelectValue placeholder="Select delivery partner..." />
                          </SelectTrigger>
                          <SelectContent>
                            {modalPersons.length === 0 && (
                              <div className="py-4 text-center text-sm font-semibold text-black">No delivery partners {modalFiltered && !showAllPersons ? "for this hub" : "available"}</div>
                            )}
                            {modalPersons.map((p) => {
                              const hubs = [
                                ...(p.superHubNames ?? (p.superHubName ? [p.superHubName] : [])),
                                ...(p.subHubNames ?? (p.subHubName ? [p.subHubName] : [])),
                              ].filter(Boolean);
                              return (
                                <SelectItem key={p.id} value={p.id}>
                                  <div className="flex flex-col">
                                    <span className="font-bold text-black">{p.name}</span>
                                    <div className="flex items-center gap-2 text-xs font-semibold text-black">
                                      {p.phone && <span>{p.phone}</span>}
                                      {hubs.length > 0 && <span>· {hubs.slice(0, 2).join(", ")}{hubs.length > 2 ? ` +${hubs.length - 2}` : ""}</span>}
                                    </div>
                                  </div>
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                        <Button
                          onClick={handleAssignDelivery}
                          disabled={assigningDelivery || !selectedDeliveryPersonId || isFtwPaymentOnHold(selectedOrder)}
                          className="bg-[#364F9F] hover:bg-[#2C418A] h-11 px-5 text-white font-bold rounded-xl"
                        >
                          {assigningDelivery ? "Saving..." : "Assign"}
                        </Button>
                      </div>
                      {deliveryPersons.length === 0 && (
                        <p className="text-sm font-semibold text-black italic">No delivery persons found. Add them via Admin Users.</p>
                      )}
                    </div>
                  </div>
                ) : null}

                {/* ── 6. UPDATE STATUS ── */}
                <div className="px-6 py-6">
                  <div className="flex items-center justify-between mb-5">
                    <div className="flex items-center gap-2.5">
                      <MaskIcon src={iconClipboardCheck} color="#364F9F" className="w-[20px] h-[20px]" />
                      <span className="text-xs font-bold text-[#364F9F] uppercase tracking-widest">Change Order Status</span>
                    </div>
                    <SolidStatusBadge status={selectedOrder.status} deliveryType={selectedOrder.deliveryType} />
                  </div>
                  <div className="space-y-3">
                    {isFtwPaymentOnHold(selectedOrder) && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 space-y-1">
                        <p className={`text-sm font-bold ${String(selectedOrder.paymentStatus ?? "").trim().toLowerCase() === "pending" ? "text-amber-800" : "text-red-700"}`}>
                          {String(selectedOrder.paymentStatus ?? "").trim().toLowerCase() === "pending"
                            ? "FTW payment is pending. Order actions are on hold."
                            : "FTW payment failed. Order actions remain on hold during the cleanup grace period."}
                        </p>
                        <FtwPaymentCountdown order={selectedOrder} mongoServerNow={mongoServerNow} />
                      </div>
                    )}
                    {selectedOrder.isDeleted === true && ftwCleanupReasonLabel(selectedOrder.ftwPaymentCleanupReason) && (
                      <p className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm font-semibold text-gray-600">
                        {ftwCleanupReasonLabel(selectedOrder.ftwPaymentCleanupReason)}
                      </p>
                    )}
                    {(() => {
                      const isTakeaway = selectedOrder.deliveryType === "takeaway";
                      const isPreorder = String(selectedOrder.orderType ?? "").toLowerCase() === "preorder";
                      const nextDayBlocked = isFutureNextDayOrder(selectedOrder);
                      const preorderBlocked = isFuturePreorderOrder(selectedOrder);
                      // Future next-day orders and preorders cannot progress until
                      // their delivery date begins.
                      const isOtherDay = !!(
                        !isPreorder &&
                        selectedOrder.deliveryDate &&
                        selectedOrder.deliveryDate !== "" &&
                        selectedOrder.deliveryDate === getTomorrowIST()
                      );
                      const otherDayBlocked = new Set(nextDayBlocked || preorderBlocked
                        ? ["confirmed", "out_for_delivery", "delivered"]
                        : ["out_for_delivery", "delivered"]);
                      const statusOptions = isTakeaway
                        ? ["takeaway", "cancelled"]
                        : ALL_STATUSES.filter((s) =>
                          s !== "takeaway" &&
                          !((nextDayBlocked || preorderBlocked || isOtherDay) && otherDayBlocked.has(s))
                        );
                      const blocked = (nextDayBlocked || preorderBlocked || isOtherDay) && otherDayBlocked.has(editStatus);
                      const forcePorterPending =
                        adminScope.role === "master_admin" &&
                        selectedOrder.status !== "pending" &&
                        editStatus === "pending" &&
                        selectedOrder.porterDispatch?.status === "running";
                      return (
                        <>
                          <div className="flex gap-2">
                            <Select value={editStatus} onValueChange={setEditStatus}>
                              <SelectTrigger
                                aria-label="Choose order status"
                                disabled={isFtwPaymentOnHold(selectedOrder)}
                                className="h-11 flex-1 rounded-xl border-2 border-gray-200 bg-white text-sm font-semibold text-[#162B4D] shadow-sm focus:ring-2 focus:ring-[#364F9F]/20"
                              >
                                <SelectValue placeholder="Choose a status" />
                              </SelectTrigger>
                              <SelectContent>
                                {statusOptions.map((s) => {
                                  return (
                                    <SelectItem key={s} value={s}>
                                      <span className="flex items-center gap-2 font-semibold">
                                        {STATUS_CONFIG[s].label}
                                      </span>
                                    </SelectItem>
                                  );
                                })}
                              </SelectContent>
                            </Select>
                            <Button
                              onClick={() => void handleStatusUpdate()}
                              disabled={savingStatus || blocked || forcePorterPending || isFtwPaymentOnHold(selectedOrder) || editStatus === displayStatus(selectedOrder.status, selectedOrder.deliveryType)}
                              className="bg-[#F05B4E] hover:bg-[#D94A3D] h-11 px-5 text-white font-bold rounded-xl"
                            >
                              {savingStatus ? "Saving..." : "Save status"}
                            </Button>
                          </div>
                          {forcePorterPending && (
                            <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2">
                              <p className="text-xs font-medium text-red-800">
                                Porter is still running. Force update cancels the merged job and asks the Windows worker to stop. Verify that no booking was submitted before retrying.
                              </p>
                              <Button
                                type="button"
                                variant="destructive"
                                onClick={() => void handleStatusUpdate(selectedOrder, "pending", true)}
                                disabled={savingStatus || blocked || isFtwPaymentOnHold(selectedOrder)}
                                className="w-full"
                              >
                                {savingStatus ? "Stopping worker..." : "Force update to Pending"}
                              </Button>
                            </div>
                          )}
                          {selectedOrder.status === "pending" && selectedOrder.deliveryType !== "takeaway" && editStatus === "delivered" && (
                            <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
                              Direct delivery skips acceptance and Borzo dispatch. Use this for orders delivered by your own porter.
                            </p>
                          )}
                          {(isOtherDay || nextDayBlocked || preorderBlocked) && (
                            <p className="text-sm font-semibold text-orange-700 bg-orange-50 border border-orange-100 rounded-lg px-3 py-2.5">
                              This order is scheduled for <strong>{selectedOrder.deliveryDate}</strong>. {nextDayBlocked || preorderBlocked ? "It cannot be accepted or dispatched before the delivery day." : "Out for Delivery and Delivered are only available on the delivery day."}
                            </p>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>

              </div>

              {/* ── Footer ── */}
              <SheetFooter className="px-6 py-4 bg-white border-t border-gray-100 flex-row sm:justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  data-testid="button-copy-order-details"
                  onClick={() => void copySelectedOrderDetails()}
                  className="h-10 px-5 rounded-xl border-[#364F9F]/30 text-[#364F9F] font-bold hover:bg-[#EEF1F9]"
                >
                  <Copy className="mr-2 h-4 w-4" />
                  Copy details
                </Button>
                <Button
                  variant="outline"
                  onClick={() => { setSelectedOrder(null); setShowAllPersons(false); }}
                  className="h-10 px-6 rounded-xl border-gray-200 text-black font-bold hover:bg-gray-50"
                >
                  Close
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      <BorzoOrderDetailsDialog
        open={borzoDetailsOpen}
        onOpenChange={setBorzoDetailsOpen}
        order={selectedOrder}
        providerOrder={borzoProviderOrder}
        localCancellation={borzoLocalCancellation}
        refreshing={borzoRefreshing}
        refreshError={borzoRefreshError}
        lastRefreshedAt={borzoLastRefreshedAt}
        onRefresh={() => void refreshBorzoDetails(selectedOrder)}
      />

      {/* Payment-on-deliver dialog */}
      <Dialog open={deliverPayOpen} onOpenChange={(open) => { if (!savingStatus) setDeliverPayOpen(open); }}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              Mark as Delivered
            </DialogTitle>
          </DialogHeader>

          {selectedOrder && (() => {
            const orderTotalValue = Number(selectedOrder.total) > 0
              ? Number(selectedOrder.total)
              : orderTotal(selectedOrder.items);
            const existingPaid = Number(selectedOrder.paidAmount) || 0;
            const remainingDue = Math.max(0, orderTotalValue - existingPaid);
            const newPaidTotal = existingPaid + (deliverPayStatus === "unpaid" ? 0 : deliverPayPaidTotal);
            const newDue = Math.max(0, orderTotalValue - newPaidTotal);

            return (
              <div className="space-y-4">
                <div className="px-3 py-2 bg-gray-50 rounded-xl space-y-1">
                  <div className="flex items-center justify-between text-[12px] text-gray-500">
                    <span>Order Total</span>
                    <span className="font-semibold text-gray-700">{formatRupees(orderTotalValue)}</span>
                  </div>
                  {existingPaid > 0 && (
                    <div className="flex items-center justify-between text-[12px] text-emerald-600">
                      <span>Already Paid</span>
                      <span>{formatRupees(existingPaid)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[12px] text-amber-600">
                    <span>Outstanding</span>
                    <span className="font-semibold">{formatRupees(remainingDue)}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Payment Status</p>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { v: "unpaid", label: "Unpaid", color: "amber" },
                      { v: "paid", label: "Fully Paid", color: "emerald" },
                    ] as const).map((opt) => {
                      const active = deliverPayStatus === opt.v;
                      const colorMap: Record<string, string> = {
                        amber: active ? "border-amber-300 bg-amber-50 text-amber-800" : "border-gray-200 text-gray-500 hover:bg-gray-50",
                        emerald: active ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-gray-200 text-gray-500 hover:bg-gray-50",
                      };
                      return (
                        <button
                          key={opt.v}
                          type="button"
                          onClick={() => {
                            setDeliverPayStatus(opt.v);
                            if (opt.v === "unpaid") {
                              setDeliverPayEntries([]);
                            } else if (deliverPayEntries.length === 0) {
                              setDeliverPayEntries([
                                { mode: "cash", amount: String(remainingDue), reference: "" },
                              ]);
                            } else if (opt.v === "paid") {
                              setDeliverPayEntries((arr) =>
                                arr.length === 1 ? [{ ...arr[0], amount: String(remainingDue) }] : arr
                              );
                            }
                          }}
                          className={`h-9 rounded-xl border text-xs font-semibold transition-colors ${colorMap[opt.color]}`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {deliverPayStatus !== "unpaid" && (
                  <div className="space-y-2">
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Collected Payment</p>
                    {deliverPayEntries.map((entry, idx) => {
                      const ModeIcon = (PAYMENT_MODES.find((m) => m.value === entry.mode)?.Icon) || Tag;
                      return (
                        <div
                          key={idx}
                          className="grid grid-cols-12 gap-2 items-center p-2 rounded-xl border border-gray-100 bg-gray-50/40"
                        >
                          <div className="col-span-5 relative">
                            <ModeIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
                            <select
                              value={entry.mode}
                              onChange={(e) =>
                                setDeliverPayEntries((arr) =>
                                  arr.map((p, i) => (i === idx ? { ...p, mode: e.target.value } : p))
                                )
                              }
                              className="w-full h-9 pl-8 pr-2 text-sm border border-gray-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1A56DB]/30"
                            >
                              {PAYMENT_MODES.map((m) => (
                                <option key={m.value} value={m.value}>{m.label}</option>
                              ))}
                            </select>
                          </div>
                          <div className="col-span-6 relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">₹</span>
                            <Input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              value={entry.amount}
                              onChange={(e) =>
                                setDeliverPayEntries((arr) =>
                                  arr.map((p, i) => (i === idx ? { ...p, amount: e.target.value } : p))
                                )
                              }
                              placeholder="Amount"
                              className="pl-6 h-9 text-sm"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => setDeliverPayEntries((arr) => arr.filter((_, i) => i !== idx))}
                            disabled={deliverPayEntries.length === 1}
                            className="col-span-1 h-9 flex items-center justify-center text-gray-400 hover:text-red-500 disabled:opacity-30 disabled:cursor-not-allowed"
                            aria-label="Remove payment"
                          >
                            <Trash className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}

                    <div className="flex items-center justify-between gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          setDeliverPayEntries((arr) => [
                            ...arr,
                            {
                              mode: "cash",
                              amount: "",
                              reference: "",
                            },
                          ])
                        }
                        className="h-8 text-xs gap-1"
                      >
                        <Plus className="w-3 h-3" /> Add payment
                      </Button>
                      <div className="text-[11px] text-gray-500 flex items-center gap-3">
                        <span>Collecting: <span className="font-semibold text-gray-700">{formatRupees(deliverPayPaidTotal)}</span></span>
                        <span>New due: <span className="font-semibold text-emerald-600">{formatRupees(0)}</span></span>
                      </div>
                    </div>
                    {(() => {
                      const adj = deliverPayPaidTotal - remainingDue;
                      if (adj === 0) return null;
                      return (
                        <div className={`mt-2 px-3 py-2 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 ${adj > 0 ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                          <span>{adj > 0 ? "+" : "−"}</span>
                          <span>₹{Math.abs(adj).toFixed(0)}</span>
                          <span className="font-normal">{adj > 0 ? "will be credited to customer wallet" : "will be debited from customer wallet"}</span>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            );
          })()}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDeliverPayOpen(false)} disabled={savingStatus} className="h-9">
              Cancel
            </Button>
            <Button
              onClick={handleDeliverWithPayment}
              disabled={savingStatus}
              className="bg-emerald-600 hover:bg-emerald-700 text-white h-9"
            >
              {savingStatus ? "Saving..." : "Mark as Delivered"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
