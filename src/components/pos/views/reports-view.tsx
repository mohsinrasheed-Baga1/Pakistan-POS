"use client";

import * as React from "react";
import {
  TrendingUp,
  Wallet,
  Receipt,
  Percent,
  RefreshCw,
  Package,
  Tags,
  AlertTriangle,
  ShoppingBag,
  Trophy,
  BarChart3,
  Boxes,
  Calendar as CalendarIcon,
  CalendarDays,
  X,
  Truck,
  CreditCard,
  Banknote,
  ShieldCheck,
  FileText,  // v2.10.121: Fix — was missing, caused Reports page crash
  Smartphone, // v2.10.163: Wallet & Load section
  Send,
  ArrowDownToLine,
  Zap,
} from "lucide-react";
import { format } from "date-fns";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Cell,
} from "recharts";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tabs,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar as CalendarPicker } from "@/components/ui/calendar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { formatMoney } from "@/lib/pos-utils";
import type { Product } from "@/types";

type RangeKey = "today" | "week" | "month" | "all" | "custom";

interface TopProduct {
  name: string;
  qty: number;
  revenue: number;
}

interface HourlyPoint {
  hour: string;
  total: number;
}

interface ReportData {
  range: string;
  totalSales: number;
  totalRevenue: number;
  totalCost: number;
  totalProfit: number;
  totalExtraCharges?: number; // v2.10.153: pass-through charges, separate from profit
  totalTax: number;
  topProducts: TopProduct[];
  hourly: HourlyPoint[];
  lowStock: (Product & { category?: { name: string } | null })[];
  productCount: number;
  categoryCount: number;
  totalStockValue?: number;
  totalRetailValue?: number;
  totalShopStock?: number;
  totalStoreStock?: number;
  // Payment method breakdown (v2.9.14)
  cashTotal?: number;
  cardTotal?: number;
  shopCardTotal?: number;
  mobileTotal?: number;
  pendingTotal?: number; // unpaid/due amount
}

interface ShopSettings {
  currency: string;
  shopName: string;
}

const RANGE_TABS: { key: RangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "all", label: "All" },
  { key: "custom", label: "Custom" },
];

const RANGE_LABELS: Record<RangeKey, string> = {
  today: "Today's report",
  week: "Last week's report",
  month: "Last month's report",
  all: "All-time report",
  custom: "Custom range report",
};

// Emerald palette for chart bars
const EMERALD_SHADES = [
  "#059669",
  "#10b981",
  "#34d399",
  "#6ee7b7",
  "#a7f3d0",
  "#047857",
  "#0d9488",
  "#5eead4",
];

export function ReportsView() {
  const [range, setRange] = React.useState<RangeKey>("today");
  const [data, setData] = React.useState<ReportData | null>(null);
  const [settings, setSettings] = React.useState<ShopSettings | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [settingsLoading, setSettingsLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  // Custom date range state
  const [customFrom, setCustomFrom] = React.useState<Date | undefined>(undefined);
  const [customTo, setCustomTo] = React.useState<Date | undefined>(undefined);
  const [appliedFrom, setAppliedFrom] = React.useState<Date | undefined>(undefined);
  const [appliedTo, setAppliedTo] = React.useState<Date | undefined>(undefined);
  // v2.10.124: Profit detail dialog state
  const [profitDetailOpen, setProfitDetailOpen] = React.useState(false);

  const currency = settings?.currency || "Rs";

  const fetchSettings = React.useCallback(async () => {
    try {
      setSettingsLoading(true);
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (!res.ok) throw new Error("settings");
      const json = await res.json();
      setSettings(json.settings as ShopSettings);
    } catch {
      // silent fallback to "Rs"
      setSettings((s) => s || { currency: "Rs", shopName: "POS" });
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  const fetchReports = React.useCallback(
    async (
      r: RangeKey,
      opts?: { from?: Date; to?: Date; isRefresh?: boolean }
    ) => {
      const from = opts?.from;
      const to = opts?.to;
      const isRefresh = opts?.isRefresh ?? false;
      try {
        if (isRefresh) setRefreshing(true);
        else setLoading(true);
        let url = `/api/reports?range=${r}`;
        if (r === "custom") {
          if (!from || !to) {
            setData(null);
            return;
          }
          url += `&from=${format(from, "yyyy-MM-dd")}&to=${format(to, "yyyy-MM-dd")}`;
        }
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error("reports");
        const json = (await res.json()) as ReportData;
        setData(json);
      } catch {
        toast.error("Failed to load reports. Please try again.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  React.useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  React.useEffect(() => {
    fetchReports(range, {
      from: appliedFrom,
      to: appliedTo,
    });
  }, [range, appliedFrom, appliedTo, fetchReports]);

  function handleRefresh() {
    fetchReports(range, {
      from: appliedFrom,
      to: appliedTo,
      isRefresh: true,
    });
    toast.success("Reports refreshed");
  }

  function handleRangeChange(value: string) {
    setRange(value as RangeKey);
  }

  function handleApplyCustom() {
    if (!customFrom || !customTo) {
      toast.error("Please select both start and end dates");
      return;
    }
    if (customFrom > customTo) {
      toast.error("Start date must be before end date");
      return;
    }
    setAppliedFrom(customFrom);
    setAppliedTo(customTo);
    toast.success(
      `Custom range applied: ${format(customFrom, "MMM d, yyyy")} — ${format(customTo, "MMM d, yyyy")}`
    );
  }

  function handleClearCustom() {
    setCustomFrom(undefined);
    setCustomTo(undefined);
    setAppliedFrom(undefined);
    setAppliedTo(undefined);
  }

  const isLoading = loading || settingsLoading;

  return (
    <div className="space-y-5" dir="ltr">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-emerald-600" />
            Reports &amp; Dashboard
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {isLoading
              ? "Loading..."
              : range === "custom" && appliedFrom && appliedTo
              ? `${format(appliedFrom, "MMM d, yyyy")} — ${format(appliedTo, "MMM d, yyyy")}`
              : range === "custom"
              ? "Pick a custom date range and apply"
              : RANGE_LABELS[range]}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={range} onValueChange={handleRangeChange}>
            <TabsList>
              {RANGE_TABS.map((t) => (
                <TabsTrigger key={t.key} value={t.key}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Button
            variant="outline"
            size="icon"
            onClick={handleRefresh}
            disabled={refreshing}
            aria-label="Refresh"
            className="shrink-0"
          >
            <RefreshCw
              className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`}
            />
          </Button>
        </div>
      </div>

      {/* Custom date range picker */}
      {range === "custom" && (
        <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3">
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">From date</Label>
            <DateField
              placeholder="Start date"
              value={customFrom}
              onSelect={setCustomFrom}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">To date</Label>
            <DateField
              placeholder="End date"
              value={customTo}
              onSelect={setCustomTo}
            />
          </div>
          <Button
            className="bg-emerald-600 hover:bg-emerald-700"
            onClick={handleApplyCustom}
          >
            <CalendarDays className="w-4 h-4 mr-2" />
            Apply
          </Button>
          {(customFrom || customTo || appliedFrom || appliedTo) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleClearCustom}
              className="text-muted-foreground"
            >
              <X className="w-4 h-4 mr-1" />
              Clear
            </Button>
          )}
          {appliedFrom && appliedTo && (
            <span className="text-xs text-muted-foreground ml-auto">
              Showing: {format(appliedFrom, "MMM d, yyyy")} —{" "}
              {format(appliedTo, "MMM d, yyyy")}
            </span>
          )}
        </div>
      )}

      {/* ═══ KPI Row 1 — v2.10.164: TODAY REPORT SPLIT (top of Reports) ═══
          User: "کریانہ کی سیل یہیں پر اوپر ٹو ڈے رپورٹ کے اندر علیحدہ دکھائے
          سینڈ منی علیحدہ دکھا دے ریسیو منی علیحدہ دکھا دے ... ٹوٹل سیل بھی
          دکھایا دے اس میں مسئلہ نہیں ہے"
          → Total Sales (everything) · Kiryana Sales (store only) ·
            Send Money (all banks sent) · Receive Money (all banks received) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
          ))
        ) : (
          <>
            <KpiCard
              title="Total Sales — کل سیل"
              value={formatMoney(data?.totalRevenue ?? 0, currency)}
              icon={<Wallet className="w-5 h-5" />}
              accent="bg-emerald-600"
              accentSoft="bg-emerald-50 text-emerald-700"
              subtitle={
                (data as any)?.totalReturnsAmount > 0
                  ? `${formatMoney((data as any)?.totalReturnsAmount ?? 0, currency)} returns today (excluded)`
                  : `Cost: ${formatMoney(data?.totalCost ?? 0, currency)}`
              }
            />
            {/* v2.10.164: کریانہ سیل — store-only sales (wallet & load split out) */}
            <KpiCard
              title="Kiryana Sales — کریانہ"
              value={formatMoney((data as any)?.kiryanaSales?.revenue ?? 0, currency)}
              icon={<ShoppingBag className="w-5 h-5" />}
              accent="bg-emerald-700"
              accentSoft="bg-emerald-50 text-emerald-700"
              subtitle={`Store items only — cost ${formatMoney((data as any)?.kiryanaSales?.cost ?? 0, currency)} (wallet/load الگ)`}
            />
            {/* v2.10.164: Send Money — آج تمام بینک/والٹ سے سینڈ */}
            <KpiCard
              title="Send Money — سینڈ"
              value={formatMoney((data as any)?.walletSummary?.totalSent ?? 0, currency)}
              icon={<Send className="w-5 h-5" />}
              accent="bg-rose-600"
              accentSoft="bg-rose-50 text-rose-700"
              subtitle={`${(data as any)?.walletSummary?.sendCount ?? 0} transactions · cash in ${formatMoney((data as any)?.walletSummary?.cashIn ?? 0, currency)}`}
            />
            {/* v2.10.164: Receive Money — آج تمام بینک/والٹ پر ریسیو */}
            <KpiCard
              title="Receive Money — ریسیو"
              value={formatMoney((data as any)?.walletSummary?.totalReceived ?? 0, currency)}
              icon={<ArrowDownToLine className="w-5 h-5" />}
              accent="bg-teal-600"
              accentSoft="bg-teal-50 text-teal-700"
              subtitle={`${(data as any)?.walletSummary?.receiveCount ?? 0} transactions · cash out ${formatMoney((data as any)?.walletSummary?.cashOut ?? 0, currency)}`}
            />
          </>
        )}
      </div>

      {/* KPI Row 2 — profit & counts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
          ))
        ) : (
          <>
            {/* v2.10.126: Make Profit KpiCard clickable — wrap in a div
                with onClick so the entire card opens the detail dialog.
                User: "ڈیٹیل نہیں نکل رہی کلک کرنے پر" */}
            <div onClick={() => setProfitDetailOpen(true)} className="cursor-pointer">
            <KpiCard
              title="Profit (click for detail)"
              value={formatMoney(data?.totalProfit ?? 0, currency)}
              icon={<TrendingUp className="w-5 h-5" />}
              accent="bg-teal-600"
              accentSoft="bg-teal-50 text-teal-700"
              subtitle={
                // v2.10.163: totalProfit now includes ALL 4 income sources
                //   (store sales + bill charges + wallet charges + load
                //   profit) — show each part so the user can see why.
                ((data as any)?.profitBreakdown
                  ? `Store ${formatMoney((data as any).profitBreakdown.storeSales ?? 0, currency)} · Bills ${formatMoney((data as any).profitBreakdown.billCharges ?? 0, currency)} · Wallet ${formatMoney((data as any).profitBreakdown.walletCharges ?? 0, currency)} · Load ${formatMoney((data as any).profitBreakdown.loadSales ?? 0, currency)}`
                  : "click to see per-product breakdown")
              }
            />
            </div>
            {/* v2.10.153: Extra Charges card — shows total pass-through charges
                separately from profit. These are the "extra" amounts added to
                cart in POS (service fees, delivery, etc.).
                User: "ایکسٹرا موڈ ہم پی او ایس پیج کے اندر ایڈ کرتے ہیں وہ
                ہم وہاں پر دیکھ سکیں کہ ایکسٹرا ٹوٹل اماؤنٹ کتنی بنتی ہے
                وہ پرافٹ میں شامل نہیں ہونے چاہیے" */}
            <KpiCard
              title="Extra Charges"
              value={formatMoney(data?.totalExtraCharges ?? 0, currency)}
              icon={<Banknote className="w-5 h-5" />}
              accent="bg-amber-600"
              accentSoft="bg-amber-50 text-amber-700"
              subtitle="Pass-through — not included in profit"
            />
            <KpiCard
              title="Sales Count"
              value={`${data?.totalSales ?? 0}`}
              icon={<Receipt className="w-5 h-5" />}
              accent="bg-emerald-700"
              accentSoft="bg-emerald-50 text-emerald-700"
              subtitle="Number of invoices"
            />
            <KpiCard
              title="Tax"
              value={formatMoney(data?.totalTax ?? 0, currency)}
              icon={<Percent className="w-5 h-5" />}
              accent="bg-teal-700"
              accentSoft="bg-teal-50 text-teal-700"
              subtitle="Tax collected"
            />
          </>
        )}
      </div>

      {/* Secondary stat row: counts */}
      {!isLoading && (
        <>
        {/* v2.10.108: CASH ON HAND — total cash physically in the drawer.
            Computed as: opening cash + cash sales − cash returns + cash
            deposits + wallet SEND − wallet RECEIVE + manual cash in −
            manual cash out − cash purchases.
            Shows even when sales are zero — user wanted this so they can
            see how much cash is in the shop at any time. */}
        <div className="rounded-lg border-2 border-emerald-400 bg-gradient-to-br from-emerald-50 to-emerald-100 p-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Banknote className="w-6 h-6 text-emerald-700" />
              <div>
                <h3 className="font-bold text-emerald-900">
                  Cash in Hand — کیش موجود
                </h3>
                <div className="text-xs text-emerald-700">
                  Total cash physically present in the shop's drawer
                </div>
              </div>
            </div>
            <div className="text-3xl font-bold text-emerald-800">
              {formatMoney((data as any)?.cashOnHand?.total ?? 0, currency)}
            </div>
          </div>
          {(((data as any)?.cashOnHand) && (
            (data as any).cashOnHand.opening > 0 ||
            (data as any).cashOnHand.cashSales > 0 ||
            (data as any).cashOnHand.cashDeposits > 0 ||
            (data as any).cashOnHand.billPayments > 0 ||
            (data as any).cashOnHand.walletCashIn > 0 ||
            (data as any).cashOnHand.walletCashOut > 0 ||
            (data as any).cashOnHand.cashReturns > 0 ||
            (data as any).cashOnHand.cashPurchases > 0 ||
            (data as any).cashOnHand.manualCashIn > 0 ||
            (data as any).cashOnHand.manualCashOut > 0
          )) && (
            <details className="text-xs mt-2">
              <summary className="cursor-pointer text-emerald-700 font-medium hover:underline">
                View breakdown — تفصیل
              </summary>
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 gap-2 text-xs">
                <div className="bg-card rounded p-2 border border-emerald-200">
                  <div className="text-emerald-700">Opening — صبح</div>
                  <div className="font-bold text-emerald-900">+{formatMoney((data as any)?.cashOnHand?.opening ?? 0, currency)}</div>
                </div>
                <div className="bg-card rounded p-2 border border-emerald-200">
                  <div className="text-emerald-700">Cash Sales — کیریانہ سیلز</div>
                  <div className="font-bold text-emerald-900">+{formatMoney((data as any)?.cashOnHand?.storeCashSales ?? ((data as any)?.cashOnHand?.cashSales ?? 0), currency)}</div>
                  <div className="text-[10px] text-muted-foreground">store items paid in cash (wallet الگ)</div>
                </div>
                {/* v2.10.164: Wallet cash movement — SEND brings cash IN,
                    RECEIVE takes cash OUT of the drawer. */}
                <div className="bg-card rounded p-2 border border-emerald-200">
                  <div className="text-emerald-700">Wallet Cash IN — سینڈ پر ملا</div>
                  <div className="font-bold text-emerald-900">+{formatMoney((data as any)?.cashOnHand?.walletCashIn ?? 0, currency)}</div>
                  <div className="text-[10px] text-muted-foreground">customers paid for SEND</div>
                </div>
                <div className="bg-card rounded p-2 border border-rose-200">
                  <div className="text-rose-700">Wallet Cash OUT — ریسیو پر دیا</div>
                  <div className="font-bold text-rose-900">−{formatMoney((data as any)?.cashOnHand?.walletCashOut ?? 0, currency)}</div>
                  <div className="text-[10px] text-muted-foreground">cash handed to customers</div>
                </div>
                {/* v2.10.117: Cash Deposits (customer card top-ups with cash) —
                    ADD BACK to breakdown. Customer physically handed cash to
                    shopkeeper to deposit on their card → cash IS in drawer. */}
                <div className="bg-card rounded p-2 border border-emerald-200">
                  <div className="text-emerald-700">Cash Deposits — کارڈ ٹاپ اپ</div>
                  <div className="font-bold text-emerald-900">+{formatMoney((data as any)?.cashOnHand?.cashDeposits ?? 0, currency)}</div>
                  <div className="text-[10px] text-muted-foreground">customer card top-ups</div>
                </div>
                <div className="bg-card rounded p-2 border border-amber-200">
                  <div className="text-amber-700">Bill Payments — بل وصولی</div>
                  <div className="font-bold text-amber-900">+{formatMoney((data as any)?.cashOnHand?.billPayments ?? 0, currency)}</div>
                  <div className="text-[10px] text-muted-foreground">electricity/gas/water</div>
                </div>
                <div className="bg-card rounded p-2 border border-rose-200">
                  <div className="text-rose-700">Cash Returns — واپسی</div>
                  <div className="font-bold text-rose-900">−{formatMoney((data as any)?.cashOnHand?.cashReturns ?? 0, currency)}</div>
                  <div className="text-[10px] text-muted-foreground">cash refunds only</div>
                </div>
                <div className="bg-card rounded p-2 border border-rose-200">
                  <div className="text-rose-700">Cash Purchases — پرچیز</div>
                  <div className="font-bold text-rose-900">−{formatMoney((data as any)?.cashOnHand?.cashPurchases ?? 0, currency)}</div>
                </div>
                <div className="bg-card rounded p-2 border border-emerald-200">
                  <div className="text-emerald-700">Manual In</div>
                  <div className="font-bold text-emerald-900">+{formatMoney((data as any)?.cashOnHand?.manualCashIn ?? 0, currency)}</div>
                </div>
                <div className="bg-card rounded p-2 border border-rose-200">
                  <div className="text-rose-700">Manual Out</div>
                  <div className="font-bold text-rose-900">−{formatMoney((data as any)?.cashOnHand?.manualCashOut ?? 0, currency)}</div>
                </div>
              </div>
              {/* v2.10.113: Note that wallet/bill collection totals are in
                  LoadBill Management tab, NOT in Reports */}
              <div className="mt-2 text-[10px] text-muted-foreground text-center italic">
                LoadBill Management (wallet, bill collection, load companies) totals are in their own tab — کیریانہ کا حساب یہاں صرف
              </div>
            </details>
          )}
        </div>

        {/* Payment Method Breakdown — Cash / Card / Shop Card / Mobile / Pending */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-center">
            <div className="text-xs text-emerald-700 font-medium">Cash — نقد</div>
            <div className="text-lg font-bold text-emerald-800">{formatMoney(data?.cashTotal ?? 0, currency)}</div>
          </div>
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-center">
            <div className="text-xs text-blue-700 font-medium">Card — کارڈ</div>
            <div className="text-lg font-bold text-blue-800">{formatMoney(data?.cardTotal ?? 0, currency)}</div>
          </div>
          <div className="rounded-lg border border-purple-200 bg-purple-50 p-3 text-center">
            <div className="text-xs text-purple-700 font-medium">Shop Card — شاپ کارڈ</div>
            <div className="text-lg font-bold text-purple-800">{formatMoney(data?.shopCardTotal ?? 0, currency)}</div>
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-center">
            <div className="text-xs text-amber-700 font-medium">Mobile — موبائل</div>
            <div className="text-lg font-bold text-amber-800">{formatMoney(data?.mobileTotal ?? 0, currency)}</div>
          </div>
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-center">
            <div className="text-xs text-rose-700 font-medium">Pending — بقایا</div>
            <div className="text-lg font-bold text-rose-800">{formatMoney(data?.pendingTotal ?? 0, currency)}</div>
          </div>
        </div>

        {/* v2.10.78: CASH DEPOSITS — separate from Sales
            Sales = items we sold (above). Cash deposits = money received
            from customers paying back old debts (card top-ups). */}
        <div className="rounded-lg border-2 border-emerald-300 bg-emerald-50/50 p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Banknote className="w-5 h-5 text-emerald-700" />
              <h3 className="font-bold text-emerald-900">
                Cash Deposits (Customer Card Top-ups) — کیش جمع
              </h3>
            </div>
            <div className="text-2xl font-bold text-emerald-800">
              {formatMoney((data as any)?.cashDeposits?.grandTotal ?? 0, currency)}
            </div>
          </div>
          <div className="text-xs text-emerald-700 -mt-1">
            سیل وہ ہے جو ہم نے سودا بیچ دیا ہے — کیش وہ ہے جو ہم نے پرانا سودا بیچے ہوئے پیسے واپس لیے ہیں
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-lg border border-emerald-200 bg-card p-3 flex items-center gap-3">
              <div className="rounded-full bg-emerald-100 p-2">
                <Banknote className="w-5 h-5 text-emerald-700" />
              </div>
              <div className="flex-1">
                <div className="text-xs text-muted-foreground">Cash — رسد سودا</div>
                <div className="text-lg font-bold text-emerald-800">
                  {formatMoney((data as any)?.cashDeposits?.totalCashDeposits ?? 0, currency)}
                </div>
              </div>
            </div>
            <div className="rounded-lg border border-blue-200 bg-card p-3 flex items-center gap-3">
              <div className="rounded-full bg-blue-100 p-2">
                <ShieldCheck className="w-5 h-5 text-blue-700" />
              </div>
              <div className="flex-1">
                <div className="text-xs text-muted-foreground">Legitimate Cash — جائز کیش</div>
                <div className="text-lg font-bold text-blue-800">
                  {formatMoney((data as any)?.cashDeposits?.totalLegitimateCash ?? 0, currency)}
                </div>
              </div>
            </div>
          </div>
          {/* Detailed list of cash deposits in this date range */}
          {((data as any)?.cashDeposits?.list ?? []).length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-emerald-700 font-medium hover:underline">
                View {((data as any)?.cashDeposits?.list ?? []).length} deposit(s) in this period
              </summary>
              <div className="mt-2 overflow-x-auto rounded border border-emerald-200 bg-card">
                <table className="w-full text-left">
                  <thead className="bg-emerald-50 text-emerald-800">
                    <tr>
                      <th className="px-2 py-1.5 font-semibold">Date</th>
                      <th className="px-2 py-1.5 font-semibold">Customer</th>
                      <th className="px-2 py-1.5 font-semibold">Type</th>
                      <th className="px-2 py-1.5 font-semibold text-right">Amount</th>
                      <th className="px-2 py-1.5 font-semibold">Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    {((data as any)?.cashDeposits?.list ?? []).map((d: any, i: number) => (
                      <tr key={i} className="border-t border-emerald-100">
                        <td className="px-2 py-1.5 text-muted-foreground">
                          {new Date(d.createdAt).toLocaleString("en-PK", { dateStyle: "short", timeStyle: "short" })}
                        </td>
                        <td className="px-2 py-1.5 font-medium">{d.customerName}</td>
                        <td className="px-2 py-1.5">
                          {d.cashType === "LEGITIMATE_CASH" ? (
                            <span className="inline-flex items-center gap-1 text-blue-700">
                              <ShieldCheck className="w-3 h-3" /> جائز
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <Banknote className="w-3 h-3" /> Cash
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-right font-bold text-emerald-800">
                          {formatMoney(d.amount, currency)}
                        </td>
                        <td className="px-2 py-1.5 text-muted-foreground">{d.description || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>

        {/* v2.10.106: Purchases section — shows total stock purchases for the period */}
        <div className="rounded-lg border-2 border-blue-300 bg-blue-50/50 p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Package className="w-5 h-5 text-blue-700" />
              <h3 className="font-bold text-blue-900">
                Purchases — پرچیز (Stock Buying)
              </h3>
            </div>
            <div className="text-2xl font-bold text-blue-800">
              {formatMoney((data as any)?.totalPurchases ?? 0, currency)}
            </div>
          </div>
          <div className="text-xs text-blue-700 -mt-1">
            آج جتنے کی پرچیز کی ہے — یہ رپورٹ دکھاتی ہے کل کتنے کا سودا خریدا
          </div>
          {(((data as any)?.purchasesList ?? []).length > 0) && (
            <details className="text-xs">
              <summary className="cursor-pointer text-blue-700 font-medium hover:underline">
                View {((data as any)?.purchasesList ?? []).length} purchase(s) in this period
              </summary>
              <div className="mt-2 overflow-x-auto rounded border border-blue-200 bg-card">
                <table className="w-full text-left">
                  <thead className="bg-blue-50 text-blue-800">
                    <tr>
                      <th className="px-2 py-1.5 font-semibold">Date</th>
                      <th className="px-2 py-1.5 font-semibold">Title</th>
                      <th className="px-2 py-1.5 font-semibold text-right">Amount</th>
                      <th className="px-2 py-1.5 font-semibold">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {((data as any)?.purchasesList ?? []).map((p: any, i: number) => (
                      <tr key={i} className="border-t border-blue-100">
                        <td className="px-2 py-1.5 text-muted-foreground">
                          {new Date(p.date).toLocaleString("en-PK", { dateStyle: "short", timeStyle: "short" })}
                        </td>
                        <td className="px-2 py-1.5 font-medium">{p.title}</td>
                        <td className="px-2 py-1.5 text-right font-bold text-blue-700">
                          {formatMoney(p.amount, currency)}
                        </td>
                        <td className="px-2 py-1.5 text-muted-foreground">{p.note || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>

        {/* v2.10.120: Bill Payment Totals — separate section in Reports.
            Shows total bill amount received, profit (extra charges), total
            received, and due. Separate from Cash in Hand. */}
        {((data as any)?.billPaymentTotals?.count > 0) && (
          <div className="rounded-lg border-2 border-amber-300 bg-amber-50/50 p-4 space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-amber-600" />
                <div>
                  <h3 className="font-bold text-amber-900">Bill Payment Summary — بل وصولی</h3>
                  <div className="text-xs text-amber-700">Bills collected in this period (separate from Cash in Hand)</div>
                </div>
              </div>
              <Badge variant="outline" className="bg-card">
                {(data as any)?.billPaymentTotals?.count ?? 0} bills
              </Badge>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="bg-card rounded-lg p-2 border border-blue-200 text-center">
                <div className="text-[10px] text-blue-700 font-medium">Bill Amount — بل کی رقم</div>
                <div className="text-base font-bold text-blue-800">
                  {formatMoney((data as any)?.billPaymentTotals?.totalBillAmount ?? 0, currency)}
                </div>
              </div>
              <div className="bg-card rounded-lg p-2 border border-amber-200 text-center">
                <div className="text-[10px] text-amber-700 font-medium">Profit — منافع (charges)</div>
                <div className="text-base font-bold text-amber-800">
                  {formatMoney((data as any)?.billPaymentTotals?.totalCharges ?? 0, currency)}
                </div>
              </div>
              <div className="bg-card rounded-lg p-2 border border-violet-200 text-center">
                <div className="text-[10px] text-violet-700 font-medium">Total Received — موصول</div>
                <div className="text-base font-bold text-violet-800">
                  {formatMoney((data as any)?.billPaymentTotals?.totalReceived ?? 0, currency)}
                </div>
              </div>
              <div className="bg-card rounded-lg p-2 border border-rose-200 text-center">
                <div className="text-[10px] text-rose-700 font-medium">Due — بقایا</div>
                <div className="text-base font-bold text-rose-800">
                  {formatMoney((data as any)?.billPaymentTotals?.totalDue ?? 0, currency)}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ═══ v2.10.163: WALLET & LOAD SUMMARY — والٹ اور لوڈ ═════════════
            User: "وائلٹ کی ٹرانزیکشن رسیو اور سینڈ علیحدہ علیحدہ دکھانا
            چاہیے ... اج ٹوٹل تمام بینک کے کتنے پیسے سینڈ ہوئے کتنے ریسیو
            ہوئے ... اج لوڈ کتنی رقم کا ہوا"
            Wallet (JazzCash/Easypaisa/Bank) money movement + mobile load —
            all shown SEPARATELY from store sales so nothing looks mixed. */}
        <div className="rounded-lg border-2 border-blue-300 bg-blue-50/50 p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-blue-700" />
              <div>
                <h3 className="font-bold text-blue-900">
                  Wallet & Load Transactions — والٹ اور لوڈ
                </h3>
                <div className="text-xs text-blue-700">
                  آج تمام بینک/والٹ سے کتنے پیسے سینڈ اور ریسیو ہوئے + لوڈ کتنا ہوا — سٹور سیلز سے الگ
                </div>
              </div>
            </div>
          </div>

          {/* Wallet row: Sent / Received / Charges */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="bg-card rounded-lg p-3 border border-rose-200 flex items-center gap-3">
              <div className="rounded-full bg-rose-100 p-2">
                <Send className="w-5 h-5 text-rose-700" />
              </div>
              <div className="flex-1">
                <div className="text-xs text-muted-foreground">Wallet SENT — سینڈ ہوئے</div>
                <div className="text-lg font-bold text-rose-800">
                  {formatMoney((data as any)?.walletSummary?.totalSent ?? 0, currency)}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {(data as any)?.walletSummary?.sendCount ?? 0} transactions
                </div>
              </div>
            </div>
            <div className="bg-card rounded-lg p-3 border border-emerald-200 flex items-center gap-3">
              <div className="rounded-full bg-emerald-100 p-2">
                <ArrowDownToLine className="w-5 h-5 text-emerald-700" />
              </div>
              <div className="flex-1">
                <div className="text-xs text-muted-foreground">Wallet RECEIVED — موصول</div>
                <div className="text-lg font-bold text-emerald-800">
                  {formatMoney((data as any)?.walletSummary?.totalReceived ?? 0, currency)}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {(data as any)?.walletSummary?.receiveCount ?? 0} transactions
                </div>
              </div>
            </div>
            <div className="bg-card rounded-lg p-3 border border-amber-200 flex items-center gap-3">
              <div className="rounded-full bg-amber-100 p-2">
                <Banknote className="w-5 h-5 text-amber-700" />
              </div>
              <div className="flex-1">
                <div className="text-xs text-muted-foreground">Wallet Charges — کمیشن (منافع)</div>
                <div className="text-lg font-bold text-amber-800">
                  {formatMoney((data as any)?.walletSummary?.serviceCharges ?? 0, currency)}
                </div>
                <div className="text-[10px] text-muted-foreground">our commission income</div>
              </div>
            </div>
          </div>

          {/* ═══ v2.10.164: WALLET CASH MOVEMENT — اصل کیش کا حساب ═══
              User: "جب ہم بیلنس ریسیو کریں تو ہمارے پاس سے کیش کم ہونے چاہیے
              اور جب ہم بیلنس سینڈ کریں تو ہمارے پاس کیش ریسیو ہونا چاہیے"
              SEND → cash IN from customers · RECEIVE → cash OUT to customers */}
          <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-2">
            <div className="text-[10px] font-bold text-blue-800 mb-1.5">
              Cash Movement — کیش کا حساب (کیش ان ہینڈ پر اثر)
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="bg-card rounded p-2 border border-emerald-200 text-center">
                <div className="text-[10px] text-emerald-700 font-medium">Cash IN — سینڈ پر آیا (+)</div>
                <div className="text-sm font-bold text-emerald-800">
                  +{formatMoney((data as any)?.walletSummary?.cashIn ?? 0, currency)}
                </div>
              </div>
              <div className="bg-card rounded p-2 border border-rose-200 text-center">
                <div className="text-[10px] text-rose-700 font-medium">Cash OUT — ریسیو پر گیا (−)</div>
                <div className="text-sm font-bold text-rose-800">
                  −{formatMoney((data as any)?.walletSummary?.cashOut ?? 0, currency)}
                </div>
              </div>
              <div className="bg-card rounded p-2 border border-blue-300 text-center">
                <div className="text-[10px] text-blue-700 font-medium">Net — خالص</div>
                <div className={`text-sm font-bold ${((data as any)?.walletSummary?.netCash ?? 0) >= 0 ? "text-emerald-800" : "text-rose-800"}`}>
                  {formatMoney((data as any)?.walletSummary?.netCash ?? 0, currency)}
                </div>
              </div>
            </div>
          </div>

          {/* Mobile load row: sold / profit / purchased */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="bg-card rounded-lg p-3 border border-violet-200 flex items-center gap-3">
              <div className="rounded-full bg-violet-100 p-2">
                <Zap className="w-5 h-5 text-violet-700" />
              </div>
              <div className="flex-1">
                <div className="text-xs text-muted-foreground">Load Sold — لوڈ ہوا</div>
                <div className="text-lg font-bold text-violet-800">
                  {formatMoney((data as any)?.loadSummary?.salesAmount ?? 0, currency)}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {(data as any)?.loadSummary?.salesCount ?? 0} loads
                </div>
              </div>
            </div>
            <div className="bg-card rounded-lg p-3 border border-amber-200 flex items-center gap-3">
              <div className="rounded-full bg-amber-100 p-2">
                <TrendingUp className="w-5 h-5 text-amber-700" />
              </div>
              <div className="flex-1">
                <div className="text-xs text-muted-foreground">Load Profit — لوڈ منافع</div>
                <div className="text-lg font-bold text-amber-800">
                  {formatMoney((data as any)?.loadSummary?.salesProfit ?? 0, currency)}
                </div>
              </div>
            </div>
            <div className="bg-card rounded-lg p-3 border border-blue-200 flex items-center gap-3">
              <div className="rounded-full bg-blue-100 p-2">
                <Package className="w-5 h-5 text-blue-700" />
              </div>
              <div className="flex-1">
                <div className="text-xs text-muted-foreground">Load Purchased — لوڈ پرچیز</div>
                <div className="text-lg font-bold text-blue-800">
                  {formatMoney((data as any)?.loadSummary?.purchaseAmount ?? 0, currency)}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {(data as any)?.loadSummary?.purchaseCount ?? 0} purchases
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ═══ v2.10.163: TOTAL PROFIT BREAKDOWN — منافع کی تفصیل ══════════
            User: "پرافٹ علیحدہ علیحدہ بھی چیک کیا جا سکتا ہے اور اکٹھا
            ایک جگہ پر بھی" — each income source separately + combined. */}
        <div className="rounded-lg border-2 border-teal-400 bg-gradient-to-br from-teal-50 to-emerald-50 p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-6 h-6 text-teal-700" />
              <div>
                <h3 className="font-bold text-teal-900">
                  Total Profit Breakdown — کل منافع کی تفصیل
                </h3>
                <div className="text-xs text-teal-700">
                  ہر چیز کا منافع الگ الگ + سب کا کل — سٹور، بل، والٹ، لوڈ
                </div>
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-teal-700 font-medium">COMBINED — کل منافع</div>
              <div className="text-3xl font-bold text-teal-800">
                {formatMoney((data as any)?.profitBreakdown?.total ?? 0, currency)}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            <div className="bg-card rounded-lg p-2 border border-emerald-200 text-center">
              <div className="text-[10px] text-emerald-700 font-medium">Store Sales — سٹور سیلز</div>
              <div className="text-base font-bold text-emerald-800">
                {formatMoney((data as any)?.profitBreakdown?.storeSales ?? 0, currency)}
              </div>
              <div className="text-[10px] text-muted-foreground">سودے کا منافع</div>
            </div>
            <div className="bg-card rounded-lg p-2 border border-amber-200 text-center">
              <div className="text-[10px] text-amber-700 font-medium">Bill Charges — بل کمیشن</div>
              <div className="text-base font-bold text-amber-800">
                {formatMoney((data as any)?.profitBreakdown?.billCharges ?? 0, currency)}
              </div>
              <div className="text-[10px] text-muted-foreground">بل وصولی کا چارج</div>
            </div>
            <div className="bg-card rounded-lg p-2 border border-rose-200 text-center">
              <div className="text-[10px] text-rose-700 font-medium">Wallet Charges — والٹ کمیشن</div>
              <div className="text-base font-bold text-rose-800">
                {formatMoney((data as any)?.profitBreakdown?.walletCharges ?? 0, currency)}
              </div>
              <div className="text-[10px] text-muted-foreground">ٹرانزیکشن چارج</div>
            </div>
            <div className="bg-card rounded-lg p-2 border border-violet-200 text-center">
              <div className="text-[10px] text-violet-700 font-medium">Load Profit — لوڈ</div>
              <div className="text-base font-bold text-violet-800">
                {formatMoney((data as any)?.profitBreakdown?.loadSales ?? 0, currency)}
              </div>
              <div className="text-[10px] text-muted-foreground">لوڈ کا منافع</div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <MiniStat
            label="Products"
            value={data?.productCount ?? 0}
            icon={<Boxes className="w-4 h-4" />}
          />
          <MiniStat
            label="Categories"
            value={data?.categoryCount ?? 0}
            icon={<Tags className="w-4 h-4" />}
          />
          <MiniStat
            label="Top Items"
            value={data?.topProducts?.length ?? 0}
            icon={<Trophy className="w-4 h-4" />}
          />
          <MiniStat
            label="Low Stock"
            value={data?.lowStock?.length ?? 0}
            icon={<AlertTriangle className="w-4 h-4" />}
            danger={(data?.lowStock?.length ?? 0) > 0}
          />
        </div>
        </>
      )}

      {/* Inventory Value card */}
      {!isLoading && (
        <Card className="border-emerald-200">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <Wallet className="w-5 h-5 text-emerald-600" />
              <h3 className="font-bold text-sm">Inventory Value (Stock Worth)</h3>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded-lg bg-emerald-50 p-3 text-center">
                <div className="text-xs text-muted-foreground">Shop Stock (pcs)</div>
                <div className="text-lg font-bold text-emerald-700">
                  {data?.totalShopStock ?? 0}
                </div>
              </div>
              <div className="rounded-lg bg-amber-50 p-3 text-center">
                <div className="text-xs text-muted-foreground">Store Stock (pcs)</div>
                <div className="text-lg font-bold text-amber-700">
                  {data?.totalStoreStock ?? 0}
                </div>
              </div>
              <div className="rounded-lg bg-blue-50 p-3 text-center">
                <div className="text-xs text-muted-foreground">Cost Value</div>
                <div className="text-lg font-bold text-blue-700">
                  {settings?.currency || "Rs"} {(data?.totalStockValue ?? 0).toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg bg-emerald-50 p-3 text-center">
                <div className="text-xs text-muted-foreground">Retail Value</div>
                <div className="text-lg font-bold text-emerald-700">
                  {settings?.currency || "Rs"} {(data?.totalRetailValue ?? 0).toLocaleString()}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Charts + Top products */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Hourly chart */}
        <Card className="lg:col-span-3">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-lg">
              <BarChart3 className="w-5 h-5 text-emerald-600" />
              Today&apos;s Hourly Sales
            </CardTitle>
            <CardDescription>
              Sales trend by hour for today
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <Skeleton className="h-72 w-full rounded-md" />
            ) : (data?.hourly?.length ?? 0) === 0 ? (
              <EmptyState
                icon={<BarChart3 className="w-10 h-10" />}
                title="No sales yet today"
                desc="Chart will appear once sales come in"
              />
            ) : (
              <div className="h-72 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data?.hourly}
                    margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="emeraldBar" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10b981" stopOpacity={0.95} />
                        <stop offset="100%" stopColor="#059669" stopOpacity={0.75} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="hsl(var(--border))"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="hour"
                      tick={{ fontSize: 11 }}
                      stroke="hsl(var(--muted-foreground))"
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      stroke="hsl(var(--muted-foreground))"
                      tickLine={false}
                      axisLine={false}
                      width={50}
                    />
                    <Tooltip
                      cursor={{ fill: "rgba(16,185,129,0.08)" }}
                      contentStyle={{
                        borderRadius: 12,
                        border: "1px solid hsl(var(--border))",
                        background: "hsl(var(--popover))",
                        color: "hsl(var(--popover-foreground))",
                        fontSize: 12,
                      }}
                      formatter={(value: number) => [
                        formatMoney(value, currency),
                        "Sales",
                      ]}
                      labelFormatter={(label) => `Time: ${label}`}
                    />
                    <Bar
                      dataKey="total"
                      fill="url(#emeraldBar)"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={42}
                    >
                      {data?.hourly?.map((_, idx) => (
                        <Cell key={idx} fill={EMERALD_SHADES[idx % EMERALD_SHADES.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Top products */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Trophy className="w-5 h-5 text-emerald-600" />
              Top Products
            </CardTitle>
            <CardDescription>Best-selling items</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full rounded-md" />
                ))}
              </div>
            ) : (data?.topProducts?.length ?? 0) === 0 ? (
              <EmptyState
                icon={<ShoppingBag className="w-10 h-10" />}
                title="No sales recorded"
                desc="No top items found in this period"
              />
            ) : (
              <div className="max-h-80 overflow-y-auto pr-1 -mr-1 custom-scroll">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-left">#</TableHead>
                      <TableHead className="text-left">Name</TableHead>
                      <TableHead className="text-left">Qty</TableHead>
                      <TableHead className="text-left">Revenue</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data?.topProducts?.map((p, idx) => (
                      <TableRow key={`${p.name}-${idx}`}>
                        <TableCell className="text-left">
                          <Badge
                            variant="outline"
                            className="bg-emerald-50 text-emerald-700 border-emerald-200"
                          >
                            {idx + 1}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-left font-medium max-w-[140px] truncate">
                          {p.name}
                        </TableCell>
                        <TableCell className="text-left">
                          <Badge variant="secondary">{p.qty}</Badge>
                        </TableCell>
                        <TableCell className="text-left font-semibold text-emerald-700">
                          {formatMoney(p.revenue, currency)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Low stock + Quick info */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-lg">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
              Low Stock Items
            </CardTitle>
            <CardDescription>
              Items with low or depleted stock
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full rounded-md" />
                ))}
              </div>
            ) : (data?.lowStock?.length ?? 0) === 0 ? (
              <EmptyState
                icon={<Package className="w-10 h-10" />}
                title="Stock is sufficient"
                desc="No items are running low"
              />
            ) : (
              <div className="max-h-96 overflow-y-auto pr-1 -mr-1 custom-scroll">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-left">Name</TableHead>
                      <TableHead className="text-left">Category</TableHead>
                      <TableHead className="text-left">Current Stock</TableHead>
                      <TableHead className="text-left">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data?.lowStock?.map((p) => {
                      const isZero = (p.stock ?? 0) <= 0;
                      const isLow = !isZero && (p.stock ?? 0) <= (p.minStock || 5);
                      return (
                        <TableRow key={p.id}>
                          <TableCell className="text-left font-medium max-w-[160px] truncate">
                            {p.name}
                          </TableCell>
                          <TableCell className="text-left text-muted-foreground">
                            {p.category?.name || "—"}
                          </TableCell>
                          <TableCell className="text-left">
                            <span
                              className={
                                isZero
                                  ? "font-bold text-red-600"
                                  : isLow
                                  ? "font-semibold text-amber-600"
                                  : "text-foreground"
                              }
                            >
                              {p.stock}
                            </span>
                          </TableCell>
                          <TableCell className="text-left">
                            {isZero ? (
                              <Badge className="bg-red-100 text-red-700 border-red-200 hover:bg-red-100">
                                Out of Stock
                              </Badge>
                            ) : isLow ? (
                              <Badge className="bg-amber-100 text-amber-700 border-amber-200 hover:bg-amber-100">
                                Low
                              </Badge>
                            ) : (
                              <Badge variant="secondary">Sufficient</Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Quick summary / profit breakdown */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-lg">
              <TrendingUp className="w-5 h-5 text-emerald-600" />
              Sales Summary
            </CardTitle>
            <CardDescription>Financial summary for this period</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-md" />
              ))
            ) : (
              <>
                <SummaryRow
                  label="Revenue"
                  value={formatMoney(data?.totalRevenue ?? 0, currency)}
                />
                <SummaryRow
                  label="Cost"
                  value={formatMoney(data?.totalCost ?? 0, currency)}
                  valueClass="text-amber-600"
                />
                <SummaryRow
                  label="Tax"
                  value={formatMoney(data?.totalTax ?? 0, currency)}
                  valueClass="text-muted-foreground"
                />
                {/* v2.10.160: Bill payment service charges — included in profit.
                    User: "بل پیمنٹ کے اندر جو ایکسٹرا چارجز ہم لیتے ہیں وہ مین
                    رپورٹ کے اندر پرافٹ کے اندر بھی شامل ہونا چاہیے تاکہ ہمیں
                    پتہ چلے شام کو ہمارا ٹوٹل پرافٹ کتنا ہے" */}
                {(data as any)?.billChargesProfit > 0 && (
                  <SummaryRow
                    label="Bill Payment Charges (included)"
                    value={formatMoney((data as any)?.billChargesProfit ?? 0, currency)}
                    valueClass="text-blue-700"
                  />
                )}
                <div className="border-t pt-3">
                  <SummaryRow
                    label="Net Profit"
                    value={formatMoney(data?.totalProfit ?? 0, currency)}
                    valueClass="text-emerald-700 font-bold text-lg"
                    labelClass="font-semibold"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2">
                  <div className="rounded-lg bg-emerald-50 p-3 text-center">
                    <div className="text-xs text-emerald-700">Invoices</div>
                    <div className="text-lg font-bold text-emerald-700">
                      {data?.totalSales ?? 0}
                    </div>
                  </div>
                  <div className="rounded-lg bg-teal-50 p-3 text-center">
                    <div className="text-xs text-teal-700">Avg per Invoice</div>
                    <div className="text-lg font-bold text-teal-700">
                      {formatMoney(
                        (data?.totalRevenue ?? 0) / Math.max(data?.totalSales ?? 1, 1),
                        currency
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Vendor Balances Section */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Truck className="w-5 h-5 text-emerald-600" />
            Vendor Balances
          </CardTitle>
          <CardDescription>Total outstanding balances across all vendors — money we owe to vendors</CardDescription>
        </CardHeader>
        <VendorBalanceSection currency={currency} />
      </Card>

      {/* Customer (Shop Card) Balances Section */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-lg">
            <CreditCard className="w-5 h-5 text-emerald-600" />
            Customer Balances (Shop Cards)
          </CardTitle>
          <CardDescription>
            Advance payments (we owe customers) vs credit purchases (customers owe us)
          </CardDescription>
        </CardHeader>
        <CustomerBalanceSection currency={currency} />
      </Card>

      {/* Custom scrollbar styling */}
      <style jsx global>{`
        .custom-scroll::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }
        .custom-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scroll::-webkit-scrollbar-thumb {
          background: hsl(var(--border));
          border-radius: 9999px;
        }
        .custom-scroll::-webkit-scrollbar-thumb:hover {
          background: hsl(var(--muted-foreground));
        }
      `}</style>

      {/* v2.10.124: Profit Detail Dialog — shows per-product profit breakdown
          User: "پرافٹ کی ڈیٹیل کہ کس پروڈکٹ سے کتنا پرافٹ ا رہا ہے اس ساری
          ہسٹری چیک کی جا سکے رپورٹ کے اندر پرافٹ پر کلک کر کے تاکہ کہیں پر
          غلطی ہو تو غلطی کا پتہ چل سکے" */}
      <Dialog open={profitDetailOpen} onOpenChange={setProfitDetailOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-teal-600" />
              Profit Detail — پرافٹ کی تفصیل (All Products)
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            {/* v2.10.127: Summary cards — show total revenue, cost, profit,
                qty sold, and product count. User: "ٹوٹل سارے دن کی سیل کی
                جتنی بھی پرافٹ لائن دیکھنی ہو" */}
            {(() => {
              const items = (data as any)?.profitByProduct ?? [];
              const totalQty = items.reduce((s: number, p: any) => s + (p.qtySold || 0), 0);
              const totalRev = items.reduce((s: number, p: any) => s + (p.revenue || 0), 0);
              const totalCst = items.reduce((s: number, p: any) => s + (p.cost || 0), 0);
              const totalPft = items.reduce((s: number, p: any) => s + (p.profit || 0), 0);
              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="bg-violet-50 rounded-lg p-2 text-center border border-violet-200">
                    <div className="text-[10px] text-violet-700 font-medium">Total Revenue — کل آمدنی</div>
                    <div className="text-base font-bold text-violet-800">{formatMoney(totalRev, currency)}</div>
                  </div>
                  <div className="bg-blue-50 rounded-lg p-2 text-center border border-blue-200">
                    <div className="text-[10px] text-blue-700 font-medium">Total Cost — کل لاگت</div>
                    <div className="text-base font-bold text-blue-800">{formatMoney(totalCst, currency)}</div>
                  </div>
                  <div className={`rounded-lg p-2 text-center border-2 ${totalPft >= 0 ? "bg-teal-50 border-teal-300" : "bg-rose-50 border-rose-300"}`}>
                    <div className={`text-[10px] font-medium ${totalPft >= 0 ? "text-teal-700" : "text-rose-700"}`}>Total Profit — کل منافع</div>
                    <div className={`text-base font-bold ${totalPft >= 0 ? "text-teal-800" : "text-rose-800"}`}>
                      {totalPft >= 0 ? "+" : ""}{formatMoney(totalPft, currency)}
                    </div>
                  </div>
                  <div className="bg-emerald-50 rounded-lg p-2 text-center border border-emerald-200">
                    <div className="text-[10px] text-emerald-700 font-medium">Qty Sold — تعداد</div>
                    <div className="text-base font-bold text-emerald-800">{totalQty}</div>
                    <div className="text-[9px] text-muted-foreground">{items.length} products</div>
                  </div>
                </div>
              );
            })()}
            {/* Per-product table — ALL products (v2.10.127: no more 20 limit) */}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-background z-10">
                  <tr className="border-b">
                    <th className="text-left py-2 px-2 font-semibold">#</th>
                    <th className="text-left py-2 px-2 font-semibold">Product — پروڈکٹ</th>
                    <th className="text-right py-2 px-2 font-semibold">Qty</th>
                    <th className="text-right py-2 px-2 font-semibold">Revenue</th>
                    <th className="text-right py-2 px-2 font-semibold">Cost</th>
                    <th className="text-right py-2 px-2 font-semibold text-teal-700">Profit</th>
                  </tr>
                </thead>
                <tbody>
                  {((data as any)?.profitByProduct ?? []).map((p: any, i: number) => (
                    <tr key={i} className={`border-b hover:bg-muted/50 ${p.profit < 0 ? "bg-rose-50/40" : ""}`}>
                      <td className="py-1.5 px-2 text-muted-foreground text-xs">{i + 1}</td>
                      <td className="py-1.5 px-2 font-medium">{p.name}</td>
                      <td className="text-right py-1.5 px-2">{p.qtySold}</td>
                      <td className="text-right py-1.5 px-2 font-mono">{formatMoney(p.revenue, currency)}</td>
                      <td className="text-right py-1.5 px-2 font-mono text-muted-foreground">{formatMoney(p.cost, currency)}</td>
                      <td className={`text-right py-1.5 px-2 font-mono font-bold ${p.profit >= 0 ? "text-teal-700" : "text-rose-700"}`}>
                        {p.profit >= 0 ? "+" : ""}{formatMoney(p.profit, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                {/* v2.10.127: Totals row at the bottom */}
                {((data as any)?.profitByProduct ?? []).length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-teal-300 bg-teal-50 font-bold">
                      <td colSpan={2} className="py-2 px-2 text-teal-900">TOTAL — کل</td>
                      <td className="text-right py-2 px-2 text-teal-900">
                        {((data as any)?.profitByProduct ?? []).reduce((s: number, p: any) => s + (p.qtySold || 0), 0)}
                      </td>
                      <td className="text-right py-2 px-2 font-mono text-teal-900">
                        {formatMoney(((data as any)?.profitByProduct ?? []).reduce((s: number, p: any) => s + (p.revenue || 0), 0), currency)}
                      </td>
                      <td className="text-right py-2 px-2 font-mono text-teal-900">
                        {formatMoney(((data as any)?.profitByProduct ?? []).reduce((s: number, p: any) => s + (p.cost || 0), 0), currency)}
                      </td>
                      <td className={`text-right py-2 px-2 font-mono ${((data as any)?.profitByProduct ?? []).reduce((s: number, p: any) => s + (p.profit || 0), 0) >= 0 ? "text-teal-700" : "text-rose-700"}`}>
                        {((data as any)?.profitByProduct ?? []).reduce((s: number, p: any) => s + (p.profit || 0), 0) >= 0 ? "+" : ""}
                        {formatMoney(((data as any)?.profitByProduct ?? []).reduce((s: number, p: any) => s + (p.profit || 0), 0), currency)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {((data as any)?.profitByProduct ?? []).length === 0 && (
              <div className="text-center py-8 text-muted-foreground">
                No sales in this period — اس مدت میں کوئی سیلز نہیں
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---------- Sub components ---------- */

function KpiCard({
  title,
  value,
  icon,
  accent,
  accentSoft,
  subtitle,
}: {
  title: string;
  value: string;
  icon: React.ReactNode;
  accent: string;
  accentSoft: string;
  subtitle?: string;
}) {
  return (
    <Card className="overflow-hidden border-border/60 hover:shadow-md transition-shadow">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-muted-foreground">{title}</p>
            {/* v2.10.154: Changed from text-2xl truncate to text-xl break-all.
                truncate was cutting off long numbers (e.g. "Rs 2,493,10...")
                so the user couldn't see the total. Now uses break-all so
                long numbers wrap instead of being truncated.
                User: "سیل کے ورڈ بڑے ہونے کی وجہ سے ٹوٹل ورڈ ہمیں دکھائی
                نہیں دیکھتے" */}
            <p className="text-xl font-bold tracking-tight mt-1 break-all">
              {value}
            </p>
            {subtitle && (
              <p className="text-xs text-muted-foreground mt-1.5">{subtitle}</p>
            )}
          </div>
          <div
            className={`shrink-0 w-11 h-11 rounded-xl flex items-center justify-center ${accentSoft}`}
          >
            {icon}
          </div>
        </div>
      </CardContent>
      <div className={`h-1 ${accent}`} />
    </Card>
  );
}

function MiniStat({
  label,
  value,
  icon,
  danger,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border bg-card p-3 flex items-center gap-3 ${
        danger ? "border-amber-200 bg-amber-50/50" : ""
      }`}
    >
      <div
        className={`w-8 h-8 rounded-lg flex items-center justify-center ${
          danger
            ? "bg-amber-100 text-amber-700"
            : "bg-emerald-50 text-emerald-700"
        }`}
      >
        {icon}
      </div>
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-base font-bold leading-tight">{value}</div>
      </div>
    </div>
  );
}

function SummaryRow({
  label,
  value,
  valueClass,
  labelClass,
}: {
  label: string;
  value: string;
  valueClass?: string;
  labelClass?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className={`text-sm text-muted-foreground ${labelClass || ""}`}>
        {label}
      </span>
      <span className={`text-sm font-medium ${valueClass || ""}`}>{value}</span>
    </div>
  );
}

function EmptyState({
  icon,
  title,
  desc,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-center">
      <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center text-muted-foreground mb-3">
        {icon}
      </div>
      <p className="font-medium text-sm">{title}</p>
      <p className="text-xs text-muted-foreground mt-1">{desc}</p>
    </div>
  );
}

function VendorBalanceSection({ currency }: { currency: string }) {
  const [vendors, setVendors] = React.useState<Array<{
    id: string;
    name: string;
    totalPurchased: number;
    totalPaid: number;
    balance: number;
    active: boolean;
  }>>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/vendors", { cache: "no-store" });
        const data = await res.json();
        setVendors(data.vendors || []);
      } catch {} finally {
        setLoading(false);
      }
    })();
  }, []);

  const totalBalance = vendors.reduce((s, v) => s + (v.balance || 0), 0);
  const vendorsWithBalance = vendors.filter((v) => v.balance > 0);

  if (loading) {
    return (
      <CardContent>
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      </CardContent>
    );
  }

  return (
    <CardContent className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground">
          {vendors.length} vendors total • {vendorsWithBalance.length} with balance
        </span>
        <span className="text-lg font-bold text-red-700">
          Total Due: {formatMoney(totalBalance, currency)}
        </span>
      </div>
      {vendorsWithBalance.length === 0 ? (
        <div className="text-center py-6 text-muted-foreground text-sm">
          No outstanding vendor balances
        </div>
      ) : (
        <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor</TableHead>
                <TableHead className="text-right">Purchased</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {vendorsWithBalance
                .sort((a, b) => b.balance - a.balance)
                .map((v) => (
                  <TableRow key={v.id}>
                    <TableCell className="font-medium">{v.name}</TableCell>
                    <TableCell className="text-right font-mono text-sm">
                      {formatMoney(v.totalPurchased, currency)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm">
                      {formatMoney(v.totalPaid, currency)}
                    </TableCell>
                    <TableCell className="text-right font-mono font-bold text-sm text-red-600">
                      {formatMoney(v.balance, currency)}
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </div>
      )}
    </CardContent>
  );
}

// ─── Customer Balances Section ────────────────────────────────────────────
// Shows customers with advance balance (we owe them) and customers with due
// balance (they owe us). This gives the shopkeeper a clear picture of who
// owes money in each direction.
function CustomerBalanceSection({ currency }: { currency: string }) {
  const [cards, setCards] = React.useState<Array<{
    id: string;
    name: string;
    balance: number;
    totalPurchases: number;
    totalPaid: number;
  }>>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/cards", { cache: "no-store" });
        const data = await res.json();
        setCards(data.cards || []);
      } catch {} finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) {
    return (
      <CardContent>
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      </CardContent>
    );
  }

  // balance > 0 = advance (we owe customer)
  // balance < 0 = due (customer owes us)
  const totalAdvance = cards.reduce((s, c) => s + (c.balance > 0 ? c.balance : 0), 0);
  const totalDue = cards.reduce((s, c) => s + (c.balance < 0 ? Math.abs(c.balance) : 0), 0);
  const customersWithAdvance = cards.filter((c) => c.balance > 0).sort((a, b) => b.balance - a.balance);
  const customersWithDue = cards.filter((c) => c.balance < 0).sort((a, b) => a.balance - b.balance);

  return (
    <CardContent className="space-y-4">
      {/* Summary row */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
          <div className="text-xs font-medium uppercase tracking-wider text-emerald-700">
            Advance (We Owe Customers)
          </div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            {formatMoney(totalAdvance, currency)}
          </div>
          <div className="text-xs text-emerald-600 mt-1">
            {customersWithAdvance.length} customer{customersWithAdvance.length !== 1 ? "s" : ""}
          </div>
        </div>
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
          <div className="text-xs font-medium uppercase tracking-wider text-rose-700">
            Due (Customers Owe Us)
          </div>
          <div className="mt-1 text-xl font-bold text-rose-700">
            {formatMoney(totalDue, currency)}
          </div>
          <div className="text-xs text-rose-600 mt-1">
            {customersWithDue.length} customer{customersWithDue.length !== 1 ? "s" : ""}
          </div>
        </div>
      </div>

      {/* Customers who owe us (due balance) */}
      {customersWithDue.length > 0 && (
        <div>
          <div className="text-sm font-medium text-rose-700 mb-2">
            Customers Who Owe Us (Credit Purchases)
          </div>
          <div className="overflow-x-auto max-h-[200px] overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead className="text-right">Total Purchases</TableHead>
                  <TableHead className="text-right">Total Paid</TableHead>
                  <TableHead className="text-right">Due Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {customersWithDue.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell className="text-right font-mono text-sm">
                      {formatMoney(c.totalPurchases, currency)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm">
                      {formatMoney(c.totalPaid, currency)}
                    </TableCell>
                    <TableCell className="text-right font-mono font-bold text-sm text-rose-600">
                      {formatMoney(Math.abs(c.balance), currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {/* Customers we owe (advance balance) */}
      {customersWithAdvance.length > 0 && (
        <div>
          <div className="text-sm font-medium text-emerald-700 mb-2">
            Customers We Owe (Advance Payments)
          </div>
          <div className="overflow-x-auto max-h-[200px] overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead className="text-right">Total Purchases</TableHead>
                  <TableHead className="text-right">Total Paid</TableHead>
                  <TableHead className="text-right">Advance Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {customersWithAdvance.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell className="text-right font-mono text-sm">
                      {formatMoney(c.totalPurchases, currency)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm">
                      {formatMoney(c.totalPaid, currency)}
                    </TableCell>
                    <TableCell className="text-right font-mono font-bold text-sm text-emerald-600">
                      {formatMoney(c.balance, currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {customersWithAdvance.length === 0 && customersWithDue.length === 0 && (
        <div className="text-center py-6 text-muted-foreground text-sm">
          No customer balances — all settled
        </div>
      )}
    </CardContent>
  );
}

function DateField({
  placeholder,
  value,
  onSelect,
}: {
  placeholder: string;
  value: Date | undefined;
  onSelect: (d: Date | undefined) => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="justify-start text-left font-normal h-9 min-w-[150px]"
        >
          <CalendarIcon className="w-4 h-4 mr-2 text-emerald-600" />
          {value ? (
            format(value, "MMM d, yyyy")
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <CalendarPicker
          mode="single"
          selected={value}
          onSelect={(d) => {
            onSelect(d || undefined);
            if (d) setOpen(false);
          }}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}

export default ReportsView;
