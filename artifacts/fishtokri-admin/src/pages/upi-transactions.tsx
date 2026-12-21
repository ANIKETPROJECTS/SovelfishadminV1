import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  Banknote,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  CreditCard,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  WalletCards,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";

type PhonePeTransaction = {
  merchantId: string;
  transactionId: string;
  providerReferenceId: string;
  merchantOrderId?: string;
  amount: number;
  paymentState: string;
  paymentMode?: string;
  paymentModes?: unknown;
  transactionDate: number;
  transactionLevelSettlement?: unknown;
  instrumentLevelSettlementDetails?: unknown;
  refundTransactionDetails?: unknown;
};

type Cursor = { timestamp: number; transactionId: string };
type TransactionsResponse = {
  items?: PhonePeTransaction[];
  totalResult?: number;
  searchAfter?: Cursor;
  configured?: false;
  message?: string;
};

const PAGE_SIZE = 25;
const STATUS_FILTERS = ["all", "completed", "pending", "failed", "refunded"] as const;

function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateStartEpoch(value: string) {
  if (!value) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  return Math.floor(new Date(year, month - 1, day).getTime() / 1000);
}

function dateEndEpoch(value: string) {
  const start = dateStartEpoch(value);
  return start === undefined ? undefined : start + 86_399;
}

function formatRupees(paise: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((Number(paise) || 0) / 100);
}

function formatDate(timestamp?: number) {
  if (!timestamp || !Number.isFinite(Number(timestamp))) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(timestamp));
}

function prettyLabel(value: string) {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function stateTone(value: string) {
  const status = value.toLowerCase();
  if (/(success|complete|captur|settled)/.test(status)) return "border-[#C8E8D5] bg-[#EFF8F1] text-[#246443]";
  if (/(refund)/.test(status)) return "border-[#D9D0EC] bg-[#F5F1FA] text-[#635080]";
  if (/(fail|declin|error)/.test(status)) return "border-[#F0D0CB] bg-[#FBF0EE] text-[#A64D42]";
  if (/(pend|initiated|processing)/.test(status)) return "border-[#EBDDB7] bg-[#FAF5E8] text-[#85662D]";
  return "border-[#D9E1E7] bg-[#F2F5F6] text-[#5E6D78]";
}

function readableValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function DetailValue({ label, value }: { label: string; value: unknown }) {
  if (value === undefined || value === null || value === "") return null;
  const isComplex = typeof value === "object";
  return (
    <div className="min-w-0">
      <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77848B]">{label}</p>
      {isComplex ? (
        <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all rounded-md bg-[#F2F6F4] p-2.5 font-mono text-[11px] leading-relaxed text-[#35454B]">
          {readableValue(value)}
        </pre>
      ) : (
        <p className="break-words text-sm font-medium text-[#293A40]">{readableValue(value)}</p>
      )}
    </div>
  );
}

export default function UpiTransactions() {
  const today = useMemo(() => dateInputValue(new Date()), []);
  const initialFrom = useMemo(() => {
    const date = new Date();
    date.setDate(date.getDate() - 6);
    return dateInputValue(date);
  }, []);
  const [fromDate, setFromDate] = useState(initialFrom);
  const [toDate, setToDate] = useState(today);
  const [appliedDates, setAppliedDates] = useState({ from: initialFrom, to: today });
  const [items, setItems] = useState<PhonePeTransaction[]>([]);
  const [totalResult, setTotalResult] = useState(0);
  const [status, setStatus] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [expandedId, setExpandedId] = useState("");
  const cursors = useRef<Array<Cursor | undefined>>([undefined]);
  const requestId = useRef(0);

  const loadPage = useCallback(async (pageIndex: number, dates = appliedDates, cursorOverride?: Cursor) => {
    const thisRequest = ++requestId.current;
    setLoading(true);
    setError("");
    setConfigured(null);
    const query = new URLSearchParams({ size: String(PAGE_SIZE) });
    const from = dateStartEpoch(dates.from);
    const to = dateEndEpoch(dates.to);
    if (from !== undefined) query.set("from", String(from));
    if (to !== undefined) query.set("to", String(to));
    const cursor = cursorOverride ?? cursors.current[pageIndex];
    if (cursor) {
      query.set("searchAfterTimestamp", String(cursor.timestamp));
      query.set("searchAfterTransactionId", cursor.transactionId);
    }
    try {
      const result = await apiFetch(`/api/phonepe-transactions?${query.toString()}`) as TransactionsResponse;
      if (thisRequest !== requestId.current) return;
      if (result?.configured === false) {
        setConfigured(false);
        setItems([]);
        setTotalResult(0);
        setError(result.message || "PhonePe Business credentials are not configured.");
        setPage(0);
        return;
      }
      setConfigured(true);
      setItems(Array.isArray(result.items) ? result.items : []);
      setTotalResult(Number(result.totalResult) || 0);
      setPage(pageIndex);
      setExpandedId("");
      if (result.searchAfter) cursors.current[pageIndex + 1] = result.searchAfter;
      else cursors.current.length = pageIndex + 1;
    } catch (err) {
      if (thisRequest !== requestId.current) return;
      setItems([]);
      setTotalResult(0);
      setConfigured(true);
      setError(err instanceof Error ? err.message : "Could not load PhonePe transactions.");
    } finally {
      if (thisRequest === requestId.current) setLoading(false);
    }
  }, [appliedDates]);

  useEffect(() => {
    cursors.current = [undefined];
    void loadPage(0, appliedDates);
  }, [loadPage, appliedDates]);

  useEffect(() => {
    if (page !== 0 || configured !== true) return;
    const timer = window.setInterval(() => {
      void loadPage(0);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [page, configured, loadPage]);

  const visibleItems = useMemo(() => {
    const term = search.trim().toLowerCase();
    return items.filter((transaction) => {
      const normalizedState = String(transaction.paymentState || "unknown").toLowerCase();
      const matchesStatus = status === "all" ||
        (status === "completed" ? /(success|complete|captur|settled)/.test(normalizedState) : normalizedState.includes(status));
      const searchable = [
        transaction.transactionId,
        transaction.providerReferenceId,
        transaction.merchantId,
        transaction.merchantOrderId,
        transaction.paymentMode,
        readableValue(transaction.paymentModes),
      ].filter(Boolean).join(" ").toLowerCase();
      return matchesStatus && (!term || searchable.includes(term));
    });
  }, [items, search, status]);

  const amountOnPage = visibleItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const hasNext = Boolean(cursors.current[page + 1]);
  const rangeStart = totalResult === 0 ? 0 : page * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE + items.length, totalResult);
  const invalidDates = Boolean(fromDate && toDate && fromDate > toDate);

  const applyDates = () => {
    if (invalidDates) {
      setError("Choose a start date that is on or before the end date.");
      return;
    }
    cursors.current = [undefined];
    setAppliedDates({ from: fromDate, to: toDate });
  };

  const resetFilters = () => {
    setSearch("");
    setStatus("all");
    setFromDate(initialFrom);
    setToDate(today);
    cursors.current = [undefined];
    setAppliedDates({ from: initialFrom, to: today });
  };

  return (
    <main className="min-h-full space-y-5 bg-[#F5F7F4] text-[#23343A]">
      <header className="flex flex-col justify-between gap-4 border-b border-[#DCE5DF] pb-5 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-[#628074]">
            <span className="h-px w-6 bg-[#92B3A3]" />
            Payments / PhonePe Business
          </div>
          <h1 className="font-['Space_Grotesk'] text-3xl font-bold tracking-tight text-[#1F3438] sm:text-[34px]">UPI Transactions</h1>
          <p className="mt-1.5 max-w-xl text-sm text-[#6E7C7D]">A read-only ledger of payment activity, settlement records, and refunds.</p>
        </div>
        <Button
          onClick={() => void loadPage(page)}
          disabled={loading}
          variant="outline"
          data-testid="button-refresh-transactions"
          className="h-10 gap-2 self-start border-[#C8D5CD] bg-[#FBFCFA] px-4 text-[#334B43] hover:bg-[#EEF4EF] sm:self-auto"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Refresh ledger
        </Button>
      </header>

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="relative overflow-hidden rounded-xl border border-[#D7E2DA] bg-[#FBFCFA] p-4">
          <span className="absolute right-0 top-0 h-full w-1 bg-[#4F846A]" />
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#788982]">Transactions in range</p>
          <div className="mt-2 flex items-end justify-between">
            <p className="font-['Space_Grotesk'] text-3xl font-bold tabular-nums text-[#203B34]" data-testid="text-total-transactions">{totalResult.toLocaleString("en-IN")}</p>
            <span className="mb-1 text-xs text-[#7F8D86]">all matching records</span>
          </div>
        </div>
        <div className="relative overflow-hidden rounded-xl border border-[#D7E2DA] bg-[#FBFCFA] p-4">
          <span className="absolute right-0 top-0 h-full w-1 bg-[#809A8D]" />
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#788982]">Loaded page value</p>
          <div className="mt-2 flex items-end justify-between">
            <p className="font-['Space_Grotesk'] text-3xl font-bold tabular-nums text-[#203B34]">{formatRupees(amountOnPage)}</p>
            <span className="mb-1 text-xs text-[#7F8D86]">{visibleItems.length} shown</span>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-[#D7E2DA] bg-[#FBFCFA] p-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#EAF1EC] text-[#527461]"><ShieldCheck className="h-5 w-5" /></div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#788982]">Data source</p>
            <p className="mt-1 text-sm font-semibold text-[#354C42]">PhonePe Business API</p>
            <p className="mt-0.5 text-[11px] text-[#87948D]">Read-only · refreshes every minute</p>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[#D6E0D9] bg-[#FBFCFA] shadow-[0_8px_24px_rgba(37,62,50,0.04)]">
        <div className="border-b border-[#E0E8E2] px-4 py-4 sm:px-5">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#203B34] text-[#F1F4E9]">
                <Banknote className="h-[18px] w-[18px]" />
              </div>
              <div>
                <h2 className="font-['Space_Grotesk'] text-lg font-bold text-[#263A39]">Transaction ledger</h2>
                <p className="mt-0.5 text-xs text-[#81908A]">
                  {loading ? "Checking the connected account…" : totalResult > 0 ? `Records ${rangeStart.toLocaleString("en-IN")}–${rangeEnd.toLocaleString("en-IN")} of ${totalResult.toLocaleString("en-IN")}` : "No records in this date range"}
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="relative min-w-0 sm:w-60">
                <span className="sr-only">Search loaded transaction records</span>
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#87968E]" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Transaction or reference ID"
                  data-testid="input-transaction-search"
                  className="h-9 border-[#D7E1DA] bg-white pl-9 text-xs placeholder:text-[#A0AAA4]"
                />
              </label>
              <label className="relative">
                <span className="sr-only">Filter transactions by status</span>
                <select
                  value={status}
                  onChange={(event) => setStatus(event.target.value)}
                  data-testid="select-transaction-status"
                  className="h-9 w-full appearance-none rounded-md border border-[#D7E1DA] bg-white py-2 pl-3 pr-9 text-xs font-semibold text-[#52635B] sm:w-40"
                >
                  {STATUS_FILTERS.map((option) => <option key={option} value={option}>{option === "all" ? "Every status" : prettyLabel(option)}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#87968E]" />
              </label>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3 rounded-lg bg-[#F2F6F2] p-3 sm:flex-row sm:items-end">
            <div className="flex items-center gap-2 pb-1 text-xs font-semibold text-[#62756A]">
              <CalendarDays className="h-4 w-4" />
              Date range
            </div>
            <label className="space-y-1 text-[10px] font-bold uppercase tracking-wide text-[#839087]">
              From
              <Input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} data-testid="input-date-from" className="h-9 w-full border-[#D4DFD7] bg-white text-xs sm:w-40" />
            </label>
            <label className="space-y-1 text-[10px] font-bold uppercase tracking-wide text-[#839087]">
              To
              <Input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} data-testid="input-date-to" className="h-9 w-full border-[#D4DFD7] bg-white text-xs sm:w-40" />
            </label>
            <Button onClick={applyDates} disabled={loading || invalidDates} data-testid="button-apply-date-range" size="sm" className="h-9 bg-[#355F4C] px-4 text-xs font-semibold text-white hover:bg-[#294C3C]">
              Search dates
            </Button>
            <p className="pb-1 text-[11px] text-[#88948D] sm:ml-auto">Dates are sent to PhonePe in epoch seconds.</p>
          </div>
          {invalidDates && <p className="mt-2 text-xs font-medium text-[#A64D42]">Start date must be before end date.</p>}
          <p className="mt-2 text-[11px] text-[#8B9690]">Status and text search narrow the currently loaded page. Use pagination to inspect additional records.</p>
        </div>

        {loading ? (
          <div className="space-y-0" aria-label="Loading transaction ledger">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="flex items-center gap-4 border-b border-[#EDF1EE] px-5 py-4">
                <div className="h-9 w-9 animate-pulse rounded-lg bg-[#E8EEE9]" />
                <div className="flex-1 space-y-2"><div className="h-3 w-40 animate-pulse rounded bg-[#E8EEE9]" /><div className="h-2.5 w-56 animate-pulse rounded bg-[#EEF2EF]" /></div>
                <div className="hidden h-3 w-24 animate-pulse rounded bg-[#E8EEE9] sm:block" />
                <div className="h-4 w-20 animate-pulse rounded bg-[#E8EEE9]" />
              </div>
            ))}
          </div>
        ) : configured === false ? (
          <div className="flex min-h-64 flex-col items-center justify-center px-5 py-10 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E5D8BD] bg-[#F9F4E8] text-[#8F713A]"><Smartphone className="h-6 w-6" /></div>
            <h3 className="mt-4 font-['Space_Grotesk'] text-lg font-bold text-[#34443F]">PhonePe Business is not connected</h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[#77847D]">{error}</p>
            <p className="mt-3 max-w-lg rounded-md bg-[#F5F4EF] px-3 py-2 text-xs text-[#82877B]">Set up the PhonePe Business API credentials on the server, then refresh this ledger. No sample records are shown here.</p>
            <Button onClick={() => void loadPage(0)} variant="outline" className="mt-4 gap-2 border-[#CCD9D0] bg-white text-[#385747]"><RefreshCw className="h-4 w-4" /> Check connection</Button>
          </div>
        ) : error ? (
          <div className="flex min-h-64 flex-col items-center justify-center px-5 py-10 text-center" role="alert">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#FBF0EE] text-[#A64D42]"><AlertCircle className="h-6 w-6" /></div>
            <h3 className="mt-3 font-semibold text-[#3E4B46]">Ledger could not be loaded</h3>
            <p className="mt-1 max-w-lg text-sm text-[#7C8982]">{error}</p>
            <Button onClick={() => void loadPage(page)} variant="outline" size="sm" className="mt-4 gap-2 border-[#D2DCD5]"><RefreshCw className="h-3.5 w-3.5" /> Try again</Button>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="flex min-h-60 flex-col items-center justify-center px-5 py-10 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF3EF] text-[#73887B]"><CircleHelp className="h-6 w-6" /></div>
            <p className="mt-3 font-semibold text-[#46564E]">{items.length === 0 ? "No PhonePe transactions in this range" : "No loaded transactions match your filters"}</p>
            <p className="mt-1 text-sm text-[#87938C]">{items.length === 0 ? "Try a wider date range, or refresh to check for new account activity." : "Adjust the status or search terms to see matching records."}</p>
            {(search || status !== "all") && <Button onClick={resetFilters} variant="ghost" size="sm" className="mt-2 text-[#476B56]">Clear search and status</Button>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[950px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#DDE6DF] bg-[#F6F8F5]">
                  <th className="w-10 px-4 py-3"></th>
                  <th className="px-3 py-3 text-[10px] font-bold uppercase tracking-[0.13em] text-[#7B8981]">Transaction</th>
                  <th className="px-3 py-3 text-[10px] font-bold uppercase tracking-[0.13em] text-[#7B8981]">Reference / order</th>
                  <th className="px-3 py-3 text-[10px] font-bold uppercase tracking-[0.13em] text-[#7B8981]">Payment mode</th>
                  <th className="px-3 py-3 text-[10px] font-bold uppercase tracking-[0.13em] text-[#7B8981]">Date · IST</th>
                  <th className="px-3 py-3 text-right text-[10px] font-bold uppercase tracking-[0.13em] text-[#7B8981]">Amount</th>
                  <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-[0.13em] text-[#7B8981]">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF1EE]">
                {visibleItems.map((transaction) => {
                  const expanded = expandedId === transaction.transactionId;
                  const paymentMode = transaction.paymentMode || readableValue(transaction.paymentModes);
                  return (
                    <FragmentRow
                      key={`${transaction.transactionId}-${transaction.transactionDate}`}
                      transaction={transaction}
                      expanded={expanded}
                      paymentMode={paymentMode}
                      onToggle={() => setExpandedId(expanded ? "" : transaction.transactionId)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {configured !== false && (
          <footer className="flex flex-col gap-3 border-t border-[#E1E8E2] bg-[#FAFBF9] px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <span className="text-xs text-[#7C8982]">Page {page + 1} · {items.length} transactions loaded</span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={loading || page === 0} onClick={() => void loadPage(page - 1)} data-testid="button-previous-page" className="h-8 gap-1.5 border-[#D4DED7] bg-white text-xs text-[#53675B]">
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </Button>
              <Button variant="outline" size="sm" disabled={loading || !hasNext} onClick={() => void loadPage(page + 1)} data-testid="button-next-page" className="h-8 gap-1.5 border-[#D4DED7] bg-white text-xs text-[#53675B]">
                Next <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </footer>
        )}
      </section>
    </main>
  );
}

function FragmentRow({
  transaction,
  expanded,
  paymentMode,
  onToggle,
}: {
  transaction: PhonePeTransaction;
  expanded: boolean;
  paymentMode: string;
  onToggle: () => void;
}) {
  const state = transaction.paymentState || "Unknown";
  const modeLabel = paymentMode === "—" ? "—" : prettyLabel(paymentMode);
  return (
    <>
      <tr className={`group transition-colors ${expanded ? "bg-[#F6F9F6]" : "hover:bg-[#F8FAF7]"}`} data-testid={`row-transaction-${transaction.transactionId}`}>
        <td className="px-4 py-3">
          <button
            type="button"
            onClick={onToggle}
            aria-label={`${expanded ? "Collapse" : "Expand"} details for ${transaction.transactionId}`}
            aria-expanded={expanded}
            data-testid={`button-expand-${transaction.transactionId}`}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#7A8980] hover:bg-[#EAF0EB] hover:text-[#365643]"
          >
            <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
          </button>
        </td>
        <td className="px-3 py-3">
          <div className="max-w-[220px] truncate font-mono text-[12px] font-semibold text-[#2B403B]" title={transaction.transactionId}>{transaction.transactionId || "—"}</div>
          <div className="mt-1 flex items-center gap-1 text-[10px] text-[#929D96]"><span className="h-1.5 w-1.5 rounded-full bg-[#88A893]" /> Merchant {transaction.merchantId || "—"}</div>
        </td>
        <td className="px-3 py-3">
          <div className="max-w-[220px] truncate font-mono text-[11px] text-[#53645C]" title={transaction.providerReferenceId}>{transaction.providerReferenceId || "—"}</div>
          {transaction.merchantOrderId && <div className="mt-1 max-w-[220px] truncate text-[10px] text-[#929D96]">Order {transaction.merchantOrderId}</div>}
        </td>
        <td className="whitespace-nowrap px-3 py-3 text-xs text-[#596A61]">
          <span className="inline-flex items-center gap-1.5"><WalletCards className="h-3.5 w-3.5 text-[#82978A]" />{modeLabel}</span>
        </td>
        <td className="whitespace-nowrap px-3 py-3">
          <div className="inline-flex items-center gap-1.5 text-xs text-[#586A61]"><Clock3 className="h-3.5 w-3.5 text-[#98A49D]" />{formatDate(transaction.transactionDate)}</div>
        </td>
        <td className="whitespace-nowrap px-3 py-3 text-right font-['Space_Grotesk'] text-[15px] font-bold tabular-nums text-[#2B4239]">{formatRupees(transaction.amount)}</td>
        <td className="px-4 py-3">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold ${stateTone(state)}`}>
            {/(success|complete|captur|settled)/i.test(state) && <Check className="h-3 w-3" />}
            {prettyLabel(state)}
          </span>
        </td>
      </tr>
      {expanded && (
        <tr className="bg-[#F6F9F6]">
          <td colSpan={7} className="px-5 pb-5 pt-1 sm:px-14">
            <div className="rounded-lg border border-[#DFE8E1] bg-[#FBFCFA] p-4">
              <div className="mb-4 flex items-center gap-2 border-b border-[#E6ECE7] pb-3">
                <CreditCard className="h-4 w-4 text-[#688775]" />
                <h3 className="text-xs font-bold uppercase tracking-[0.13em] text-[#596D60]">Transaction detail</h3>
                <span className="ml-auto font-mono text-[10px] text-[#89968E]">PhonePe Business</span>
              </div>
              <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
                <DetailValue label="Transaction ID" value={transaction.transactionId} />
                <DetailValue label="Provider reference ID" value={transaction.providerReferenceId} />
                <DetailValue label="Merchant ID" value={transaction.merchantId} />
                <DetailValue label="Merchant order ID" value={transaction.merchantOrderId} />
                <DetailValue label="Transaction date" value={formatDate(transaction.transactionDate)} />
                <DetailValue label="Payment state" value={state} />
                <DetailValue label="Payment mode" value={transaction.paymentMode} />
                <DetailValue label="Payment modes" value={transaction.paymentModes} />
                <DetailValue label="Amount" value={formatRupees(transaction.amount)} />
              </div>
              <div className="mt-5 grid gap-3 border-t border-[#E6ECE7] pt-4 lg:grid-cols-3">
                <DetailPanel title="Transaction settlement" value={transaction.transactionLevelSettlement} icon={<ArrowDownToLine className="h-3.5 w-3.5" />} />
                <DetailPanel title="Instrument settlement" value={transaction.instrumentLevelSettlementDetails} icon={<Banknote className="h-3.5 w-3.5" />} />
                <DetailPanel title="Refund details" value={transaction.refundTransactionDetails} icon={<RefreshCw className="h-3.5 w-3.5" />} />
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function DetailPanel({ title, value, icon }: { title: string; value: unknown; icon: ReactNode }) {
  const hasData = value !== undefined && value !== null && value !== "" &&
    !(Array.isArray(value) && value.length === 0) &&
    !(typeof value === "object" && !Array.isArray(value) && Object.keys(value as object).length === 0);
  return (
    <section className="min-w-0 rounded-md border border-[#E1E8E2] bg-[#F8FAF7] p-3">
      <h4 className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-[#718177]">{icon}{title}</h4>
      {hasData ? (
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-white p-2.5 font-mono text-[10px] leading-relaxed text-[#4B5D53]">
          {readableValue(value)}
        </pre>
      ) : <p className="text-xs text-[#A1AAA4]">No {title.toLowerCase()} reported.</p>}
    </section>
  );
}
