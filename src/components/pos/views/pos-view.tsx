"use client";

import * as React from "react";
import {
  Search,
  Plus,
  Minus,
  Trash2,
  ShoppingCart,
  X,
  Printer,
  CheckCircle2,
  Package,
  ScanBarcode,
  Banknote,
  CreditCard,
  Smartphone,
  RotateCcw,
  Calculator,
  Pause,
  PackageOpen,
  RefreshCw,
  FileText,  // v2.10.111: Bill Payment button icon
  Landmark,  // v2.10.159: bank account strip icon
  Building2, // v2.10.159: bank account strip total icon
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBarcodeScanner } from "@/hooks/use-barcode-scanner";
import { useBarcodeSettings } from "@/hooks/use-barcode-settings";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import { useCartStore, useAppStore } from "@/stores/use-pos-store";
import { formatMoney, unitLabel, isLooseUnit, aggressiveRadixCleanup, calculateDenominationBreakdown } from "@/lib/pos-utils";
import type { Product, Category } from "@/types";
import { Receipt } from "@/components/pos/receipt";

interface PosViewProps {
  settings: any;
}

// ─── v2.10.159: Bank Accounts Strip ────────────────────────────────────────
//   User: "بل مینجمنٹ کہ جو ہم بینک اکاؤنٹ اٹیچ کریں یعنی کیش ان کیش اؤٹ کے
//   لیے اور بل پیمنٹ کے لیے ... اس کی ٹوٹل رقم وہاں اوپر شو ہونی چاہیے
//   جتنے بھی ہم بینک ایڈ کریں گے وہ پی او ایس پیج کے اوپر شو ہونا ہے
//   ہوتے رہنا چاہیے اور لائیو جب بھی ہم کیش ان کیش اؤٹ کریں تو کم یا
//   زیادہ بیلنس ہوتا دکھائی دینا چاہیے مین پیج پر"
//
//   Shows every WalletAccount (JazzCash / Easypaisa / Bank) added in
//   Load & Bill Management, with its LIVE balance, plus a TOTAL chip and
//   a "Bills Today" chip (total bill payments received today). Balances
//   refresh: on mount, every 3 s, when the window regains focus, and on
//   the "pos:refresh-accounts" custom event (fired after a Bill Payment
//   is saved or a wallet transaction completes).
//
//   v2.10.160: User: "جوب بیلنس اپڈیٹ ہے وہ پانچ سیکنڈ بعد یا دو سیکنڈ
//   بعد فورا اپڈیٹ ہونی چاہیے نہ کہ 30 سیکنڈ" — polling interval reduced
//   from 30 s to 3 s so cash-in/cash-out and bill payments show up almost
//   immediately. (The API is local SQLite — a light poll every 3 s is
//   cheap even on old shop PCs.)
function BankAccountsStrip({ settings }: PosViewProps) {
  const currency = settings?.currency || "Rs";
  const [accounts, setAccounts] = React.useState<any[]>([]);
  const [billsToday, setBillsToday] = React.useState(0);
  const [loaded, setLoaded] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const [accRes, billRes] = await Promise.all([
        fetch("/api/load-bill/wallet-accounts", { cache: "no-store" }),
        fetch(
          `/api/load-bill/bill-payment?from=${encodeURIComponent(
            new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
          )}`,
          { cache: "no-store" }
        ),
      ]);
      if (accRes.ok) {
        const data = await accRes.json();
        setAccounts((data.accounts || []).filter((a: any) => a.active !== false));
      }
      if (billRes.ok) {
        const data = await billRes.json();
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        // v2.10.160: Only count REAL bills (billAmount > 0). Withdrawal
        //   records (negative billAmount / amountReceived) are money taken
        //   OUT of the collection — they must not reduce "Bills Today".
        setBillsToday(
          (data.payments || [])
            .filter(
              (p: any) =>
                (Number(p.billAmount) || 0) > 0 && new Date(p.createdAt) >= today
            )
            // v2.10.161: sum totalPaid (bill + charges) — the SAME field the
            //   Load & Bill → Bills tab sums, so both views always match.
            //   (amountReceived was 0 on all records made before v2.10.160,
            //   which is why Bills Today stayed at Rs 0.)
            .reduce((s: number, p: any) => s + (Number(p.totalPaid) || 0), 0)
        );
      }
    } catch {
      // silent — the strip is informational
    } finally {
      setLoaded(true);
    }
  }, []);

  React.useEffect(() => {
    load();
    // v2.10.160: 3-second live refresh (was 30 s) — user wants balances to
    //   update almost instantly after cash-in/cash-out or a bill payment.
    const poll = setInterval(load, 3000);
    const onFocus = () => load();
    const onRefresh = () => load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("pos:refresh-accounts", onRefresh as EventListener);
    return () => {
      clearInterval(poll);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pos:refresh-accounts", onRefresh as EventListener);
    };
  }, [load]);

  const total = accounts.reduce((s, a) => s + (Number(a.balance) || 0), 0);

  const providerStyle = (p: string) =>
    p === "JAZZCASH"
      ? "border-red-300 bg-red-50 text-red-700"
      : p === "EASYPAISA"
      ? "border-green-300 bg-green-50 text-green-700"
      : "border-blue-300 bg-blue-50 text-blue-700";

  return (
    // v2.10.165: SINGLE COMPACT ROW (user: "مین پی او ایس پیج کا ایریا بڑا ہے
    //   ... ٹاپ کی بینک کی ساری ڈیٹیل ... پورا پیج ہونا چاہیے تھا کہ کوئی
    //   چیز بھی کم یا زیادہ نہ ہو"). Accounts + TOTAL + Bills Today all in
    //   ONE flex-wrap row with tight padding — with few banks it's a single
    //   slim line; with many banks the chips simply wrap inside the same
    //   compact strip (no separate summary row eating vertical space).
    <div className="rounded-lg border bg-muted/40 px-2 py-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-1 text-[11px] font-bold text-muted-foreground whitespace-nowrap pr-0.5">
          <Building2 className="w-3.5 h-3.5 text-blue-600" />
          Accounts
        </div>
        {accounts.map((a) => (
          <div
            key={a.id}
            className={`flex items-center gap-1.5 rounded-md border px-2 py-1 whitespace-nowrap ${providerStyle(
              a.provider
            )}`}
            title={`${a.name}${a.accountNumber ? " — " + a.accountNumber : ""}${
              a.phoneNumber ? " — " + a.phoneNumber : ""
            }`}
          >
            {a.provider === "BANK" ? (
              <Landmark className="w-3.5 h-3.5 flex-shrink-0" />
            ) : (
              <Smartphone className="w-3.5 h-3.5 flex-shrink-0" />
            )}
            <span className="text-[11px] font-semibold max-w-[130px] truncate">{a.name}</span>
            <span className="text-xs font-black tabular-nums">
              {formatMoney(Number(a.balance) || 0, currency)}
            </span>
          </div>
        ))}
        {accounts.length === 0 && loaded && (
          <span className="text-[11px] text-muted-foreground whitespace-nowrap">
            No bank/wallet accounts — add them in Load &amp; Bill Management
          </span>
        )}
        {accounts.length > 0 && (
          <div className="flex items-center gap-1.5 rounded-md border-2 border-blue-600 bg-blue-600 text-white px-2 py-1 whitespace-nowrap">
            <span className="text-[11px] font-semibold">TOTAL</span>
            <span className="text-xs font-black tabular-nums">{formatMoney(total, currency)}</span>
          </div>
        )}
        <div className="flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 text-amber-800 px-2 py-1 whitespace-nowrap">
          <FileText className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="text-[11px] font-semibold">Bills Today</span>
          <span className="text-xs font-black tabular-nums">{formatMoney(billsToday, currency)}</span>
        </div>
      </div>
    </div>
  );
}

export function PosView({ settings }: PosViewProps) {
  const [products, setProducts] = React.useState<Product[]>([]);
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [q, setQ] = React.useState("");
  const [activeCat, setActiveCat] = React.useState<string>("");
  const [loading, setLoading] = React.useState(true);
  const [checkoutOpen, setCheckoutOpen] = React.useState(false);
  const [paidAmount, setPaidAmount] = React.useState("");
  const [lastSale, setLastSale] = React.useState<any>(null);
  const [scannedCard, setScannedCard] = React.useState<any>(null);
  const [cardLastTxn, setCardLastTxn] = React.useState<any>(null);
  const [cardSearch, setCardSearch] = React.useState("");
  const [cardSearchResults, setCardSearchResults] = React.useState<any[]>([]);
  // v2.10.97: Unified input — ONE field for both card name search AND amount entry
  const [unifiedInput, setUnifiedInput] = React.useState("");
  const unifiedInputRef = React.useRef<HTMLInputElement>(null);
  // v2.10.100: Card search highlight index — for keyboard navigation (↑↓ + Enter)
  const [cardHighlightIdx, setCardHighlightIdx] = React.useState(-1);
  const [receiptOpen, setReceiptOpen] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [returnOpen, setReturnOpen] = React.useState(false);
  const [calcOpen, setCalcOpen] = React.useState(false);
  // v2.10.106: Purchase dialog state
  const [purchaseDialogOpen, setPurchaseDialogOpen] = React.useState(false);
  const [purchaseAmount, setPurchaseAmount] = React.useState("");
  const [purchaseDescription, setPurchaseDescription] = React.useState("");
  const [purchaseSaving, setPurchaseSaving] = React.useState(false);
  // v2.10.108: Cash In dialog state — opening cash / manual cash in/out
  const [cashInDialogOpen, setCashInDialogOpen] = React.useState(false);
  const [cashInAmount, setCashInAmount] = React.useState("");
  const [cashInDescription, setCashInDescription] = React.useState("");
  const [cashInType, setCashInType] = React.useState<"OPENING" | "CASH_IN" | "CASH_OUT">("OPENING");
  const [cashInSaving, setCashInSaving] = React.useState(false);
  // v2.10.111: Bill Payment dialog state — quick bill collection
  //   User: "اس کی جگہ بل پیمنٹ کا ایک بٹن لگا دو جہاں پر کسٹمر کا جتنا بل
  //   ہے وہ اور کسٹمر سے ایکسٹرا چارجز جو لیے ہیں اور کسٹمر سے ٹوٹل جو پیمنٹ
  //   وصول کی ہے اور بقایا کتنا بچے گا انٹر دبانے کے بعد ٹرانزیکشن کمپلیٹ
  //   ہو جائے گی"
  //   Bill Payment button opens this dialog with: bill amount, extra charges,
  //   total received from customer, remaining balance (due). Enter saves.
  //   The transaction is recorded via /api/load-bill/bill-payment POST and
  //   shows in Load & Bill Management → Bill tab (NOT in Reports).
  //
  // v2.10.112: Added "Add More Bill" support — customer can bring multiple
  //   bills. User: "اگر ایک کسٹمر ایک سے زیادہ بل لے کے ا جاتا ہے پانچ
  //   لے کے ا جاتا ہے تو ایڈ مور بل کا اپشن ایک ایڈ کرو تاکہ ایک بل پھر
  //   دوسرا پھر تیسرا پھر چوتھا بل ایڈ کر کے لاسٹ پہ اس کی ٹوٹل رقم اور
  //   ٹوٹل چارجز ایکسٹرا کتنے ہیں ٹوٹل رسیو کتنے ہیں اور بقایا کتنے
  //   ہیں جو چینج ہے اس سے تھوڑا سا بولڈ کرو اور بڑا کرو تاکہ چینج
  //   صحیح نظر ا سکے"
  //   Now the dialog supports a LIST of bills (each with its own category,
  //   amount, charges). User can add/remove bills. Bottom shows totals:
  //   total bill amount, total charges, total received (single input),
  //   and the CHANGE/DUE displayed in BOLD + LARGE font.
  const [billPayDialogOpen, setBillPayDialogOpen] = React.useState(false);
  const [billPayCustomer, setBillPayCustomer] = React.useState("");
  // Each bill: { category, amount, charges }
  const [billItems, setBillItems] = React.useState<Array<{
    category: string;
    amount: string;
    charges: string;
  }>>([{ category: "electricity", amount: "", charges: "" }]);
  const [billPayReceived, setBillPayReceived] = React.useState("");
  const [billPaySaving, setBillPaySaving] = React.useState(false);
  // v2.10.120: Refs for bill payment inputs — used for auto-focus on
  // "Add More Bill" and arrow key navigation (Right=Tab, Left=Shift+Tab).
  const billInputRefs = React.useRef<(HTMLInputElement | null)[]>([]);
  // -1 means NO product is highlighted. Only after the user starts typing
  // in the search box do we auto-highlight the first match (index 0).
  // This prevents the first product from being accidentally added to cart
  // when the user scans a different barcode.
  const [highlightedIndex, setHighlightedIndex] = React.useState(-1);
  const [qtyOpen, setQtyOpen] = React.useState(false);
  const [qtyProduct, setQtyProduct] = React.useState<Product | null>(null);
  const [qtyValue, setQtyValue] = React.useState("");

  // v2.10.50: LoadBill product dialogs
  const [loadDialogOpen, setLoadDialogOpen] = React.useState(false);
  const [loadDialogProduct, setLoadDialogProduct] = React.useState<Product | null>(null);
  const [loadAmount, setLoadAmount] = React.useState("");
  const [loadCharges, setLoadCharges] = React.useState("");
  const [walletDialogOpen, setWalletDialogOpen] = React.useState(false);
  const [walletDialogProduct, setWalletDialogProduct] = React.useState<Product | null>(null);
  const [walletAmount, setWalletAmount] = React.useState("");
  const [walletCharges, setWalletCharges] = React.useState("");
  const [walletTxnType, setWalletTxnType] = React.useState<"SEND" | "RECEIVE">("RECEIVE");
  // v2.10.164: RECEIVE → cash handed to the customer (کیش کسٹمر کو دینا ہے).
  //   walletCashTouched=false → field auto-follows (amount − charges);
  //   once the user edits it manually it stays as typed.
  const [walletCash, setWalletCash] = React.useState("");
  const [walletCashTouched, setWalletCashTouched] = React.useState(false);

  const searchRef = React.useRef<HTMLInputElement>(null);
  const productGridRef = React.useRef<HTMLDivElement>(null);
  const qtyInputRef = React.useRef<HTMLInputElement>(null);

  const cart = useCartStore();

  // ─── v2.10.161: CART KEYBOARD NAVIGATION (Ctrl+↑ / Ctrl+↓) ───────────
  //   User: "ہم جب پروڈکٹ سلیکٹ کریں کرنے کے بعد جب cart کے اندر چلی جاتی
  //   ہے تو ہم کنٹرول پیج اب ڈاؤن والا بٹن سے پروڈکٹ کو ری چیک کر سکیں
  //   جب ہم کنٹرول دبا کر پیج اپ ڈاؤن والا بٹن استعمال کریں تو cart کے
  //   اندر پروڈکٹ سلیکٹ ہو جائے اور ہم پیج ابھی ڈاؤن کریں تو اٹومیٹکلی
  //   پروڈکٹ سلیکٹ ہو کر اوپر نیچے اتی نظر ائیں بعد میں سامان دیتے ہوئے
  //   ٹیلی کرنا ہے بی بی اسانی رہے"
  //
  //   Ctrl+↑ / Ctrl+↓ move a blue selection highlight through
  //   the cart items (the list scrolls to follow). While an item is
  //   selected: +/− change ITS quantity, Delete removes IT, and Enter
  //   toggles a green ✓ tally mark — so while handing goods to the customer
  //   the cashier can walk the list and check items off without the mouse.
  const [cartSelectedId, setCartSelectedId] = React.useState<string | null>(null);
  const [cartCheckedIds, setCartCheckedIds] = React.useState<Set<string>>(new Set());
  // Reset the selection + tally marks whenever the cart empties (after a
  // sale, F12 clear, etc.) so a new customer always starts from a clean list.
  React.useEffect(() => {
    if (cart.items.length === 0) {
      setCartCheckedIds(new Set());
      setCartSelectedId(null);
    }
  }, [cart.items.length]);
  // Drop the selection if that item was removed some other way (mouse ✕ etc.)
  React.useEffect(() => {
    if (cartSelectedId && !cart.items.some((i) => i.product.id === cartSelectedId)) {
      setCartSelectedId(null);
    }
  }, [cart.items, cartSelectedId]);
  // Keep the selected cart item scrolled into view while navigating
  React.useEffect(() => {
    if (!cartSelectedId) return;
    try {
      const el = document.querySelector(`[data-cart-item="${cartSelectedId}"]`);
      (el as HTMLElement | null)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } catch {}
  }, [cartSelectedId]);
  const { setView } = useAppStore();
  const { settings: barcodeSettings } = useBarcodeSettings();
  const currency = settings?.currency || "Rs";
  const taxEnabled = !!settings?.taxEnabled;
  const totals = cart.totals(taxEnabled);
  // v2.10.160: how many cart items currently carry the ✓ delivery tally
  const checkedInCart = cart.items.filter((i) =>
    cartCheckedIds.has(i.product.id)
  ).length;

  // v2.10.71: POS Service Tax calculation
  // Applied when enabled AND items count >= minItems threshold
  // v2.10.84: Added defensive checks + console log for debugging
  //   User reported: "tax not applied even with 5+ items"
  //   Possible causes:
  //   1. posServiceTaxEnabled is undefined (settings not loaded yet)
  //   2. posServiceTaxPercent is 0 (user enabled toggle but didn't set %)
  //   3. posServiceTaxMinItems is too high (default 5, but user may have set higher)
  //   4. totals.itemCount is 0 (cart is empty)
  // We log to console so the user can verify what's happening.
  //
  // v2.10.86: Added "fixed" tax type — user can choose:
  //   - "percentage": tax = round(total × percent / 100)  [existing]
  //   - "fixed": tax = fixedAmount (e.g., Rs 20 on 5+ items)  [new]
  // Both modes only apply when itemCount >= minItems.
  //
  // v2.10.113: CRITICAL FIX — Tax was applied on TOTAL QUANTITY, not on
  //   PRODUCT COUNT. User: "ہمارا فوٹویر پہ ابھی کوانٹٹی پر ٹیکس لگا
  //   رہا ہے پانچ کوانٹٹی یا جتنی سلیکٹ کی ہوئی ہے اور پروڈکٹ پر ہونا
  //   چاہیے" + "کبھی کبھی تین پروڈکٹ پر بھی ٹیکس ایکٹو ہو جاتا ہے
  //   حالانکہ پانچ پروڈکٹ پر کم از کم یا جتنی پروڈکٹ ہم نے سیٹنگ کے
  //   اندر سلیکٹ کی ہوتی ہیں"
  //   Root cause: totals.itemCount sums quantity (1 product × 5 = 5),
  //   so a customer buying 1 product in qty 5 was getting taxed even
  //   though only 1 distinct product was in cart. Or 3 products with
  //   qty 1+1+3 = 5 quantity → tax activated (BUG).
  //   Fix: use cart.items.length (number of DISTINCT products) instead.
  //   So minItems=5 means "tax applies when 5+ distinct products in cart".
  const posServiceTaxEnabled = (settings as any)?.posServiceTaxEnabled === true;
  const posServiceTaxPercent = Number((settings as any)?.posServiceTaxPercent) || 0;
  const posServiceTaxMinItems = Number((settings as any)?.posServiceTaxMinItems) || 5;
  // v2.10.86: New fields for fixed-amount tax mode
  const posServiceTaxType = (settings as any)?.posServiceTaxType === "fixed" ? "fixed" : "percentage";
  const posServiceTaxFixedAmount = Number((settings as any)?.posServiceTaxFixedAmount) || 0;

  // v2.10.113: Use PRODUCT COUNT (distinct products), not total quantity.
  //   cart.items.length = number of distinct products in cart
  //   (each product counts as 1 regardless of quantity).
  const productCount = cart.items.length;

  // Determine which value to use based on tax type
  // v2.10.113: Changed `totals.itemCount` → `productCount`
  const posServiceTaxApplies = posServiceTaxEnabled
    && productCount >= posServiceTaxMinItems
    && totals.total > 0
    && (posServiceTaxType === "percentage" ? posServiceTaxPercent > 0 : posServiceTaxFixedAmount > 0);

  const posServiceTaxAmount = posServiceTaxApplies
    ? (posServiceTaxType === "fixed"
        ? posServiceTaxFixedAmount  // Fixed: just use the fixed amount
        : Math.round(totals.total * posServiceTaxPercent / 100))  // Percentage: round(total × % / 100)
    : 0;
  const grandTotalWithServiceTax = totals.total + posServiceTaxAmount;
  // v2.10.84: Debug log — open browser console (F12) to see why tax is/isn't applying
  // Helps diagnose: "tax not applied" → check this log for the reason
  if (typeof window !== "undefined" && cart.items.length > 0) {
    console.log("[POS Service Tax]", {
      enabled: posServiceTaxEnabled,
      type: posServiceTaxType,  // v2.10.86
      percent: posServiceTaxPercent,
      fixedAmount: posServiceTaxFixedAmount,  // v2.10.86
      minItems: posServiceTaxMinItems,
      productCount,  // v2.10.113: distinct products count
      totalQuantity: totals.itemCount,  // legacy: sum of all quantities
      total: totals.total,
      applies: posServiceTaxApplies,
      taxAmount: posServiceTaxAmount,
      grandTotal: grandTotalWithServiceTax,
    });
  }

  const loadProducts = React.useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (activeCat) params.set("categoryId", activeCat);
      const res = await fetch(`/api/products?${params.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      setProducts(data.products || []);
    } catch {
      toast.error("Failed to load products");
    } finally {
      setLoading(false);
    }
  }, [q, activeCat]);

  const loadCategories = React.useCallback(async () => {
    try {
      const res = await fetch("/api/categories", { cache: "no-store" });
      const data = await res.json();
      setCategories(data.categories || []);
    } catch {}
  }, []);

  React.useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  React.useEffect(() => {
    const t = setTimeout(loadProducts, 200);
    return () => clearTimeout(t);
  }, [loadProducts]);

  // Search shop cards when user types in checkout card search
  React.useEffect(() => {
    if (!cardSearch.trim()) {
      setCardSearchResults([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/cards?q=${encodeURIComponent(cardSearch)}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          setCardSearchResults((data.cards || []).slice(0, 8));
        }
      } catch {}
    }, 200);
    return () => clearTimeout(t);
  }, [cardSearch]);

  // v2.10.158: addToCart is now ASYNC — when a piece product's stock
  //   is insufficient and the linked box is NOT in the (search-filtered)
  //   products list, we ask the SERVER for the real box stock before
  //   deciding to allow (auto-open) or block. All callers fire-and-forget,
  //   so making it async is safe.
  async function addToCart(product: Product, qty: number = 1) {
    if (!product.active) {
      toast.error("This product is inactive");
      return;
    }

    // v2.10.50: LoadBill products (LOAD_COMPANY / WALLET_ACCOUNT) need
    // special handling — user must enter the amount + extra charges.
    const invSource = (product as any).inventorySource || "SHOP";
    if (invSource === "LOAD_COMPANY") {
      // Check company balance first
      if ((product.stock || 0) <= 0) {
        toast.error(`${product.name}: no balance available. Add balance in Load & Bill menu.`);
        return;
      }
      setLoadDialogProduct(product);
      setLoadAmount("");
      setLoadCharges("");
      setLoadDialogOpen(true);
      return;
    }
    if (invSource === "WALLET_ACCOUNT") {
      // v2.10.164: one wallet transaction per account per sale — the cart
      //   merges same-product items by quantity, so a 2nd txn on the same
      //   account would corrupt the principal/charges math.
      if (cart.items.some((i) => i.product.id === product.id)) {
        toast.error(
          `${product.name} is already in the cart with a pending transaction. Complete this sale first, then start another.`
        );
        return;
      }
      setWalletDialogProduct(product);
      setWalletAmount("");
      setWalletCharges("");
      setWalletCash("");
      setWalletCashTouched(false);
      setWalletDialogOpen(true);
      return;
    }

    const existingItem = cart.items.find((i) => i.product.id === product.id);
    const currentInCart = existingItem ? existingItem.quantity : 0;

    // ─── If product already in cart, just increment quantity ──────────
    // This allows scanning the same barcode multiple times to add more.
    if (existingItem) {
      cart.setQty(product.id, currentInCart + qty);
      toast.success(`${product.name}: ${currentInCart + qty} in cart`);
      setQ("");
      setHighlightedIndex(-1);
      setTimeout(() => searchRef.current?.focus(), 50);
      return;
    }

    // ─── Stock check ──────────────────────────────────────────────────────
    // A BOX product (has packBarcode set) has its stock counted in BOXES,
    // not pieces. So if box stock = 2, we can sell up to 2 boxes — even
    // though those 2 boxes contain 120 pieces.
    //
    // A PIECE product has its stock counted in PIECES. The check is a
    // straightforward "qty requested <= stock available".
    //
    // For loose items (kg, gram, litre, etc.) we skip the check entirely
    // — the shopkeeper can sell fractional amounts from a bulk bin.
    //
    // v2.10.86: CRITICAL FIX — When selling a PIECE product, if piece
    // stock is insufficient, ALSO check if there's a linked BOX product
    // with available boxes. The auto-box-open logic in /api/sales will
    // open boxes on the server side when the sale is completed.
    //
    // Example: User has 5 boxes of bottles (each box = 12 bottles).
    // Piece stock = 0 (no loose bottles). User tries to sell 1 bottle.
    // OLD behavior: "Low stock! Only 0 pieces available" → BLOCKED
    // NEW behavior: Check linked box stock — 5 boxes × 12 = 60 bottles
    //   available. Allow the sale. /api/sales auto-opens 1 box when sale
    //   is processed → piece stock becomes 12, then 11 after sale.
    //
    // v2.10.92: CRITICAL FIX — When the linked box product is NOT found
    //   in the products list (because the list is stale, filtered by
    //   search, or the box product has a different name), DON'T block
    //   the sale. Instead, be OPTIMISTIC and allow it — the server-side
    //   auto-open in /api/sales will handle it. If the server can't cover
    //   it (no boxes left), the server will return an error.
    //
    //   User report: "10 boxes × 12 = 120 pieces. Sold 11. Now 1 piece
    //   left. Try to sell 3 more → 'Low Stock' error. Second box doesn't
    //   auto-open. Only opens after completing a receipt and trying again."
    //
    //   Root cause: `products.find()` couldn't find the linked box because
    //   the products list was stale (not yet refreshed after the previous
    //   sale). So `linkedBoxProduct` was null → `boxStock = 0` → check
    //   failed → "Low Stock" error.
    //
    //   Fix: If `linkedBoxProduct` is NOT found, DON'T block the sale.
    //   Only block if we KNOW the total is insufficient (both piece AND
    //   box found, and total < qty).
    const isBoxProduct = !!product.packBarcode && product.packQuantity > 0;
    if (!isLooseUnit(product.unit)) {
      if (isBoxProduct) {
        // Box product: stock is in boxes. Check box count directly.
        if (currentInCart + qty > product.stock) {
          toast.error(`Low stock! Only ${product.stock} boxes available`);
          return;
        }
      } else {
        // Piece product: stock is in pieces. Check piece count.
        // v2.10.86: Also check linked box stock for auto-open coverage.
        const pieceStock = product.stock || 0;
        // Find linked box product (where packBarcode === this product's barcode)
        const linkedBoxProduct = products.find(
          (p) => p.packBarcode === product.barcode && p.packQuantity > 0
        );
        const boxStock = linkedBoxProduct?.stock || 0;
        const packQty = linkedBoxProduct?.packQuantity || 0;
        const totalAvailableFromBoxes = boxStock * packQty;
        const totalAvailable = pieceStock + totalAvailableFromBoxes;

        // v2.10.92: Only block if we're SURE there's not enough stock.
        // If piece stock is sufficient → allow (normal case).
        // If piece stock is insufficient AND linked box found → check total.
        // If piece stock is insufficient AND linked box NOT found → ALLOW
        //   (optimistic — server-side auto-open will handle it. The server
        //   can find the linked box via database query, which is always
        //   accurate. The frontend products list might be stale/filtered.)
        if (currentInCart + qty > pieceStock) {
          // Piece stock alone is insufficient
          if (linkedBoxProduct) {
            // We found the linked box — check if total is sufficient
            if (currentInCart + qty > totalAvailable) {
              // Both piece AND box stock are insufficient
              toast.error(
                `Low stock! Only ${totalAvailable} ${unitLabel(product.unit)} available ` +
                `(piece: ${pieceStock} + boxes: ${boxStock} × ${packQty} = ${totalAvailableFromBoxes})`
              );
              return;
            }
            // Total is sufficient — show heads-up that a box will auto-open
            const shortfall = (currentInCart + qty) - pieceStock;
            const boxesToOpen = Math.ceil(shortfall / packQty);
            toast.info(
              `Auto-opening ${boxesToOpen} box(es) of ${linkedBoxProduct.name} when sale completes (+${boxesToOpen * packQty} ${unitLabel(product.unit)})`
            );
          } else {
            // v2.10.158: AUTO-OPEN BOX REGRESSION FIX (root cause of
            // "ڈبے خود اوپن نہیں ہو رہے").
            //
            // The `products` list in the POS is SEARCH-FILTERED (by
            // name/barcode/productCode/searchCode) and capped at 200
            // items. The linked BOX product has a DIFFERENT barcode and
            // usually a different name — so when the user scans or
            // searches the PIECE product, the box is NOT in the list,
            // even though it exists in the DB with sealed boxes!
            //
            // v2.10.156 blocked the sale here (assuming "box not in
            // list = no box exists"), which killed the auto-open-box
            // feature completely: piece stock 0 + boxes available →
            // "Out of stock!" — the exact bug the user reported:
            // "when one box empties, a new box should open when needed,
            // but it keeps showing zero stock".
            //
            // FIX: ask the SERVER (authoritative DB) via the new
            // ?packBarcode= exact-match param on /api/products:
            //   - box exists + total sufficient → ALLOW (the server's
            //     auto-open in /api/sales opens the box at sale time)
            //   - no box / 0 box stock / total insufficient → BLOCK
            //     (keeps the v2.10.156 guarantee: stock=0 with NO box
            //     can never be sold)
            let serverBox: any = null;
            // Only look up when this piece product HAS a barcode — a box
            // can only be linked via packBarcode = piece barcode. Without
            // a barcode there can be no linked box (server-side validation
            // uses the same rule).
            if (product.barcode) {
              try {
                const res = await fetch(
                  `/api/products?packBarcode=${encodeURIComponent(product.barcode)}&limit=5`,
                  { cache: "no-store" }
                );
                if (res.ok) {
                  const data = await res.json();
                  serverBox =
                    (data.products || []).find(
                      (p: any) => (p.packQuantity || 0) > 0
                    ) || null;
                }
              } catch {
                // Network hiccup → fall through to the block below.
                // (The server-side sale validation remains the final
                // guard, so being strict here is always safe.)
              }
            }
            const serverBoxStock = serverBox?.stock || 0;
            const serverPackQty = serverBox?.packQuantity || 0;
            if (
              serverBox &&
              serverBoxStock > 0 &&
              currentInCart + qty <= pieceStock + serverBoxStock * serverPackQty
            ) {
              // Linked box found on the server with stock — total is
              // sufficient. ALLOW the sale; /api/sales auto-opens the
              // box(es) when the sale completes.
              const shortfall = (currentInCart + qty) - pieceStock;
              const boxesToOpen = Math.ceil(shortfall / serverPackQty);
              toast.info(
                `Auto-opening ${boxesToOpen} box(es) of ${serverBox.name} when sale completes (+${boxesToOpen * serverPackQty} ${unitLabel(product.unit)})`
              );
            } else {
              // v2.10.155 guarantee kept: piece stock insufficient AND no
              // linked box with stock on the server → truly out of stock.
              toast.error(
                `Out of stock! ${product.name} has ${pieceStock} ${unitLabel(product.unit)} — cannot sell ${qty}. ` +
                `Add stock first.`
              );
              return;
            }
          }
        }
      }
    }
    cart.addItem(product, qty);
    // After adding, clear search and reset highlight so the first product
    // is NOT auto-selected for the next scan/search.
    setQ("");
    setHighlightedIndex(-1);
    setTimeout(() => searchRef.current?.focus(), 50);
  }

  // Open quantity prompt dialog before adding product to cart.
  // Allows decimal quantities like 0.25, 0.50, 1.5, etc.
  function promptQuantity(product: Product) {
    if (barcodeSettings.posScanBehavior === "DIRECT_ADD") {
      addToCart(product, 1);
      return;
    }
    setQtyProduct(product);
    setQtyValue("1");
    setQtyOpen(true);
    setTimeout(() => qtyInputRef.current?.select(), 100);
  }

  // Confirm quantity and add to cart — allows decimals (0.25, 0.5, 1.75, etc.)
  function confirmQuantity() {
    if (!qtyProduct) return;
    const qty = parseFloat(qtyValue);
    if (isNaN(qty) || qty <= 0) {
      toast.error("Enter a valid quantity");
      return;
    }
    addToCart(qtyProduct, qty);
    setQtyOpen(false);
    setQtyProduct(null);
    setQtyValue("");
    setTimeout(() => searchRef.current?.focus(), 100);
  }

  // v2.10.50: Confirm load amount + charges → add to cart as virtual product
  function confirmLoadAdd() {
    if (!loadDialogProduct) return;
    // v2.10.164: one load transaction per company per sale (same merge issue
    //   as wallet accounts — the cart would merge by quantity and corrupt
    //   the principal/charges math of the first entry).
    if (cart.items.some((i) => i.product.id === loadDialogProduct.id)) {
      toast.error(
        `${loadDialogProduct.name} is already in the cart with a pending load. Complete this sale first, then start another.`
      );
      return;
    }
    const amt = parseFloat(loadAmount) || 0;
    const charges = parseFloat(loadCharges) || 0;
    if (amt <= 0) {
      toast.error("Enter load amount");
      return;
    }
    const total = amt + charges;
    if (total > (loadDialogProduct.stock || 0)) {
      toast.error(`Insufficient balance! Only ${formatMoney(loadDialogProduct.stock || 0, currency)} available`);
      return;
    }

    // v2.10.64: Add as virtual product with the TOTAL as price (for customer payment)
    // But also store the PRINCIPAL (load amount) and CHARGES separately in custom fields
    // so the sale route can deduct only the principal from balance and track charges as profit.
    cart.addItem({
      ...loadDialogProduct,
      salePrice: total, // Total = what customer pays (load + charges)
      costPrice: amt,   // v2.10.64: Principal = load amount only (for balance deduction)
      // Custom fields to pass through to sale route
      _loadPrincipal: amt,
      _loadCharges: charges,
    } as Product, 1);
    toast.success(`${loadDialogProduct.name}: Rs ${total} added to cart`);

    setLoadDialogOpen(false);
    setLoadDialogProduct(null);
    setLoadAmount("");
    setLoadCharges("");
    setQ("");
    setHighlightedIndex(-1);
    setTimeout(() => searchRef.current?.focus(), 50);
  }

  // v2.10.50: Confirm wallet transaction → add to cart as virtual product
  // v2.10.164: CASH-FLOW CORRECTNESS —
  //   User: "جب ہم بیلنس ریسیو کریں تو ہمارے پاس سے کیش کم ہونے چاہیے اور
  //   جب ہم بیلنس سینڈ کریں تو ہمارے پاس کیش ریسیو ہونا چاہیے ... بیلنس
  //   اور کیش کے درمیان جو فرق ہوگا وہ ہمارا پرافٹ ہوگا"
  //   RECEIVE → we RECEIVE balance in the wallet account and HAND CASH to the
  //             customer: drawer goes DOWN by `cashToCustomer`, account
  //             balance goes UP by `amount`, PROFIT = amount − cashToCustomer.
  //   SEND    → the customer HANDS US CASH (amount + charges), the account
  //             balance goes DOWN by `amount`: drawer goes UP by
  //             amount + charges, PROFIT = charges.
  function confirmWalletAdd() {
    if (!walletDialogProduct) return;
    const amt = parseFloat(walletAmount) || 0;
    const charges = parseFloat(walletCharges) || 0;
    if (amt <= 0) {
      toast.error("Enter amount");
      return;
    }
    const total = amt + charges;

    if (walletTxnType === "SEND" && total > (walletDialogProduct.stock || 0)) {
      toast.error(`Insufficient balance! Only ${formatMoney(walletDialogProduct.stock || 0, currency)} available`);
      return;
    }

    // v2.10.164: resolve the physical cash movement for this transaction.
    //   SEND    → cash IN  = amount + charges (what the customer hands over)
    //   RECEIVE → cash OUT = "Cash to Customer" field. If the user hasn't
    //             typed it manually, it follows amount − charges (the shop
    //             keeps its fee and hands the rest to the customer).
    let cashMovement: number;
    if (walletTxnType === "SEND") {
      cashMovement = total;
    } else {
      const autoCash = Math.max(0, amt - charges);
      const typed = parseFloat(walletCash);
      cashMovement = walletCashTouched && !isNaN(typed) ? typed : autoCash;
      if (cashMovement < 0) {
        toast.error("Cash to customer cannot be negative");
        return;
      }
    }

    // v2.10.64: Add as virtual product with TOTAL as price, but store
    // principal + charges separately for correct balance/profit tracking
    cart.addItem({
      ...walletDialogProduct,
      salePrice: total, // Total = balance amount + charges
      costPrice: amt,   // Principal = amount only
      _walletPrincipal: amt,
      _walletCharges: charges,
      _walletTxnType: walletTxnType,
      // v2.10.164: physical cash with the customer (drives Cash in Hand)
      _walletCash: cashMovement,
    } as Product, 1);
    toast.success(
      walletTxnType === "RECEIVE"
        ? `${walletDialogProduct.name} RECEIVE: balance +${formatMoney(amt, currency)} · give cash ${formatMoney(cashMovement, currency)} to customer`
        : `${walletDialogProduct.name} SEND: balance −${formatMoney(amt, currency)} · receive cash ${formatMoney(cashMovement, currency)} from customer`
    );

    setWalletDialogOpen(false);
    setWalletDialogProduct(null);
    setWalletAmount("");
    setWalletCharges("");
    setWalletCash("");
    setWalletCashTouched(false);
    setQ("");
    setHighlightedIndex(-1);
    setTimeout(() => searchRef.current?.focus(), 50);
  }

  // Handle scanned barcode — look up product/card and take action
  // Guard: prevent concurrent execution (scanner may fire twice before first completes)
  const scanningRef = React.useRef(false);
  const lastScanResultRef = React.useRef<string | null>(null);

  async function handleScannedCode(code: string) {
    // ─── DEDICATED BARCODE SCANNING (v2.9.11) ────────────────────────────
    // This function is called by the useBarcodeScanner hook whenever a
    // barcode scanner fires. It does an EXACT barcode lookup against the
    // database via /api/barcode.
    //
    // IMPORTANT: This is the ONLY way barcodes are processed. The visible
    // search bar is NOT used for barcode scanning. If the barcode is not
    // found, we show "Unknown Barcode" and DO NOT add any product.
    //
    // The code is treated as a STRING (preserving leading zeros).
    // EAN-13 barcodes remain exactly 13 digits.

    // Normalize: trim whitespace (scanner suffix Enter/CR already removed by hook)
    const normalizedCode = String(code).trim();
    if (!normalizedCode) return; // Empty input — ignore safely

    // Clear search bar so scanner text doesn't linger
    setQ("");
    setHighlightedIndex(-1);

    try {
      const res = await fetch(`/api/barcode?code=${encodeURIComponent(normalizedCode)}`, {
        cache: "no-store",
      });
      const data = await res.json();

      if (data.found && data.kind === "product" && data.product) {
        // ─── EXACT MATCH FOUND ───
        // Immediately identify and add the correct product
        const product = data.product as Product;
        promptQuantity(product);
      } else if (data.found && data.kind === "card" && data.card) {
        // ─── SHOP CARD SCANNED ───
        toast.success(`Shop Card: ${data.card.name} — ${data.card.type === "SHOP_KEEPER" ? "Shopkeeper" : data.card.type === "WHOLESALE" ? "Wholesale" : "Regular"} mode`);
        const cardType = data.card.type;
        if (cardType === "SHOP_KEEPER") {
          cart.setSaleType("SHOPKEEPER");
        } else if (cardType === "WHOLESALE") {
          cart.setSaleType("WHOLESALE");
        } else {
          cart.setSaleType("RETAIL");
        }
        setScannedCard(data.card);
        if (data.card.name) {
          cart.setCustomer(data.card.name, data.card.phone || cart.customerPhone);
        }
        try {
          const txnRes = await fetch(`/api/cards/${data.card.id}/transactions?limit=1`, { cache: "no-store" });
          if (txnRes.ok) {
            const txnData = await txnRes.json();
            const txns = txnData.transactions || [];
            setCardLastTxn(txns.length > 0 ? txns[0] : null);
          } else {
            setCardLastTxn(null);
          }
        } catch {
          setCardLastTxn(null);
        }
      } else {
        // ─── UNKNOWN BARCODE ───
        // Exact barcode does NOT exist in database.
        // DO NOT add any product. DO NOT select first product.
        // DO NOT select similar product. Show clear error.
        toast.error(`Unknown Barcode`, {
          description: `No product found for barcode: ${normalizedCode}`,
          duration: 4000,
        });
      }
    } catch {
      toast.error("Scan lookup failed — check network connection");
    }
  }

  useBarcodeScanner(handleScannedCode);

  // Auto-focus search bar on mount
  React.useEffect(() => {
    searchRef.current?.focus();
  }, []);

  // Auto-focus search bar after dialogs close
  React.useEffect(() => {
    if (!checkoutOpen && !receiptOpen && !returnOpen && !calcOpen && !qtyOpen) {
      const t = setTimeout(() => searchRef.current?.focus(), 100);
      return () => clearTimeout(t);
    }
  }, [checkoutOpen, receiptOpen, returnOpen, calcOpen, qtyOpen]);

  // Scroll highlighted product into view
  React.useEffect(() => {
    const el = document.querySelector(`[data-product-idx="${highlightedIndex}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [highlightedIndex]);

  // ─── KEYBOARD SHORTCUTS ──────────────────────────────────────────────────
  // Alt              = Checkout (when cart has items)
  // Ctrl+C           = Open calculator anywhere in app
  // Ctrl+Z           = Cycle sale mode (Regular → Wholesale → Shopkeeper → Regular)
  // Ctrl+Backspace   = Reverse/undo last cart action (remove last item)
  // Enter            = Add highlighted product to cart (when search focused)
  //                  = Complete sale (when checkout dialog open)
  // Space            = In search: acts as normal space (multi-word queries)
  //                    After checkout: acts as Tab (move to next field)
  // Arrow keys       = Navigate products
  // F2/F3/F4/F12     = Checkout / Return / Calculator / Clear cart
  // v2.10.115: Ctrl+B = Open Bill Payment dialog (for collecting bills)
  //   User: "بل کا اپشن بل پیمنٹ کا جو اپشن ہے اس کے شارٹ کٹ کوئی کی لگا
  //   دو جیسے کنٹرول بی لگا دو بل نکالنے کے لیے کنٹرول بھی کنٹرول بھی
  //   دباتے ہی بل پیمنٹ والا اپشن جمپ کرتا ہے سامنے ا جائے"
  React.useEffect(() => {
    async function handlePosKey(e: KeyboardEvent) {
      // v2.10.145: Early return for ALL dialog states that have text inputs.
      //   When a dialog with text inputs is open, the global keyboard handler
      //   should NOT process space, +/-, arrows, etc. — those keys should be
      //   typed into the dialog's inputs normally.
      //   User: "جب ہم پرچیز کے اندر کلک کر کے پرچیز کی کوئی چیز ایٹم کی
      //   پرائس لکھ کر باقی ڈیٹیل ڈالنی ہوتی ہے ... وہاں پر بھی سپیس کام
      //   نہیں کرتی"
      if (returnOpen || calcOpen || receiptOpen) return;

      // ─── v2.10.115: Ctrl+B = Open Bill Payment dialog ────────────────
      // Works even when other dialogs are open (it's a quick-access shortcut).
      // Bypasses the early return above so it always works.
      if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "b" || e.key === "B")) {
        e.preventDefault();
        // Don't open if a critical dialog is open (avoid double-open)
        if (!checkoutOpen && !billPayDialogOpen) {
          // Reset dialog state and open
          setBillItems([{ category: "electricity", amount: "", charges: "" }]);
          setBillPayReceived("");
          setBillPayCustomer("");
          setBillPayDialogOpen(true);
          toast.success("Bill Payment — بل پیمنٹ (Ctrl+B)");
        }
        return;
      }

      if (returnOpen || calcOpen || receiptOpen) return;

      // ─── Ctrl+Z = Cycle sale mode ─────────────────────────────────────
      // Note: Ctrl+C calculator is now handled globally by AppShell
      if (e.ctrlKey && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        const modes = ["RETAIL", "WHOLESALE", "SHOPKEEPER"] as const;
        const currentIdx = modes.indexOf(cart.saleType as any);
        const nextIdx = (currentIdx + 1) % modes.length;
        const nextMode = modes[nextIdx];
        cart.setSaleType(nextMode);
        const labels = { RETAIL: "Regular", WHOLESALE: "Wholesale", SHOPKEEPER: "Shopkeeper" };
        toast.success(`Sale mode: ${labels[nextMode]}`);
        return;
      }

      // ─── v2.10.75: Ctrl+H = Hold cart / Restore first held cart ────────
      // Toggle behavior:
      //   - If current cart has items → hold it (park for next customer)
      //   - If current cart is empty AND there are held carts → restore the
      //     first held cart (go back to "page 1")
      // This lets the cashier serve the next customer quickly (Ctrl+H to
      // park the current cart, scan items for the next customer, then
      // Ctrl+H again to come back to the first cart).
      if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "h" || e.key === "H")) {
        e.preventDefault();
        if (cart.items.length > 0) {
          // Hold the current cart
          cart.holdCart();
          setScannedCard(null);
          setCardLastTxn(null);
          toast.success("Cart held — press Ctrl+H again to restore the first held cart");
        } else if (cart.heldCarts.length > 0) {
          // Restore the FIRST held cart (index 0 = oldest held cart = "page 1")
          const firstHeld = cart.heldCarts[0];
          cart.restoreCart(0);
          toast.success(`Restored ${firstHeld.label} (${firstHeld.items.length} items)`);
        } else {
          toast.info("Nothing to hold or restore — cart is empty and no held carts");
        }
        setTimeout(() => searchRef.current?.focus(), 50);
        return;
      }

      // ─── Ctrl+Backspace = Reverse (remove last item from cart) ─────────
      // Changed from Ctrl+R to avoid conflict with browser refresh.
      // Ctrl+Backspace is a natural "undo last" gesture and doesn't
      // conflict with any browser shortcut.
      if (e.ctrlKey && e.key === "Backspace") {
        e.preventDefault();
        if (cart.items.length > 0) {
          const lastItem = cart.items[cart.items.length - 1];
          cart.removeItem(lastItem.product.id);
          toast.success(`Removed: ${lastItem.product.name}`);
        } else {
          toast.warning("Cart is empty");
        }
        return;
      }

      // v2.10.145: Early return for text-input dialogs.
      //   When these dialogs are open, the user needs to type text (with
      //   spaces) into the dialog's inputs. The global keyboard handler
      //   should NOT process +/-, space-as-checkout, arrows, etc.
      //   Ctrl shortcuts (Ctrl+B, Ctrl+Z, Ctrl+H, Ctrl+Backspace) still
      //   work because they're handled above.
      //   User: "جب ہم پرچیز کے اندر کلک کر کے پرچیز کی کوئی چیز ایٹم کی
      //   پرائس لکھ کر باقی ڈیٹیل ڈالنی ہوتی ہے ... وہاں پر بھی سپیس کام
      //   نہیں کرتی"
      if (purchaseDialogOpen || cashInDialogOpen || loadDialogOpen ||
          walletDialogOpen || billPayDialogOpen) {
        // Let all keys pass through normally to the dialog's inputs
        return;
      }

      // ─── v2.10.161: CART KEYBOARD NAVIGATION — Ctrl+↑ / Ctrl+↓ ──────────
      //   User: "اپ نے دوسرے بٹن پیج اپ ڈاؤن والے کنٹرول سے کاؤٹ کی ایٹمز
      //   سلیکٹ... جبکہ میں نے تو جو ایروز کے نشان ہیں اوپر اور نیچے والے
      //   میں چاہتا ہوں اس سے پروڈکٹ اوپر نیچے ہو"
      //   (You used Ctrl+PageUp/PageDown — but I wanted the ARROW keys ↑↓
      //   to move the product up/down.)
      //   → Ctrl+ArrowUp / Ctrl+ArrowDown now move the blue highlight through
      //     the cart (auto-scrolls to follow). Ctrl+PageUp/PageDown still
      //     work as an alias, and once an item is selected, PLAIN ↑/↓ also
      //     move the selection (see the block after `qtyOpen`).
      //   While an item is selected: +/− change ITS quantity, Delete removes
      //   IT, Enter toggles a green ✓ tally mark — hands-free verification
      //   while handing goods to the customer.
      if (!checkoutOpen && !qtyOpen &&
          (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey &&
          (e.key === "ArrowUp" || e.key === "ArrowDown" ||
           e.key === "PageUp" || e.key === "PageDown") &&
          cart.items.length > 0) {
        e.preventDefault();
        // The cart list renders NEWEST-first (reversed) — work in visual
        // order so ↓ always means "down the visible list".
        const visual = [...cart.items].reverse();
        let vi = visual.findIndex((i) => i.product.id === cartSelectedId);
        const hadSelection = vi >= 0;
        const isDown = e.key === "ArrowDown" || e.key === "PageDown";
        if (!hadSelection) vi = 0; // nothing selected yet → start at the top
        else if (isDown) vi = Math.min(vi + 1, visual.length - 1);
        else vi = Math.max(vi - 1, 0);
        const nextId = visual[vi].product.id;
        setCartSelectedId(nextId);
        // First ever selection → explain the keys once
        if (!hadSelection && !e.repeat) {
          toast.info(
            `Selected: ${visual[vi].product.name}`,
            {
              description: "Enter = ✓ tally · +/− = qty · Delete = remove · Ctrl+↑/↓ = move · Esc = deselect",
              duration: 5000,
            }
          );
        }
        return;
      }

      // ─── After checkout: Space acts as Tab + Enter completes sale ─────
      // v2.10.145: Don't intercept Space when the user is typing in a text
      //   input/textarea inside the checkout dialog (e.g. customer name with
      //   spaces). Only act as Tab when body/button is focused.
      if (checkoutOpen) {
        if (e.key === " " || e.code === "Space") {
          const activeEl = document.activeElement;
          const isTypingInText = activeEl && (
            activeEl.tagName === "INPUT" ||
            activeEl.tagName === "TEXTAREA" ||
            (activeEl as HTMLElement).isContentEditable
          );
          // If typing in a text field, let space be typed normally
          if (isTypingInText) {
            return; // Don't preventDefault — let the space character be typed
          }
          // In checkout dialog (non-text focus), Space moves to next focusable
          // element (acts like Tab).
          e.preventDefault();
          const focusable = document.querySelectorAll<HTMLElement>(
            'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
          );
          const filtered = Array.from(focusable).filter(
            (el) => el.offsetParent !== null && !el.hasAttribute("disabled")
          );
          const active = document.activeElement;
          const currentIdx = filtered.indexOf(active as HTMLElement);
          const nextIdx = (currentIdx + 1) % filtered.length;
          if (filtered[nextIdx]) {
            filtered[nextIdx].focus();
          }
          return;
        }
        // ─── Enter in checkout dialog = complete sale ───────────────────
        // Enter should ALWAYS complete the sale when the checkout dialog
        // is open, regardless of whether a shop card is linked or not.
        // - If card is linked: card payment (auto-deduct from balance)
        // - If no card: cash payment (uses paidAmount entered by cashier)
        // The cashier can also press the "Complete Sale" button directly.
        if (e.key === "Enter") {
          e.preventDefault();
          // Don't trigger if the active element is a SELECT dropdown that's
          // open (Enter should select the dropdown option instead)
          const active = document.activeElement;
          if (active && active.tagName === "SELECT") {
            return; // Let the SELECT handle Enter normally
          }
          handleCheckout();
          return;
        }
        return; // Don't process other keys when checkout is open
      }

      if (qtyOpen) return;
      const active = document.activeElement;
      const isSearchFocused = active === searchRef.current;

      // ─── v2.10.161: PLAIN ↑/↓ also move the cart selection once one is ──
      //   active (and the user is not typing a search query). Product-grid
      //   navigation keeps priority while a query is being typed; Esc drops
      //   the selection and returns arrows to normal product navigation.
      if (cartSelectedId &&
          !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey &&
          (e.key === "ArrowUp" || e.key === "ArrowDown") &&
          !(isSearchFocused && q.trim() !== "") &&
          cart.items.length > 0) {
        e.preventDefault();
        const visual = [...cart.items].reverse();
        let vi = visual.findIndex((i) => i.product.id === cartSelectedId);
        if (vi < 0) vi = 0;
        vi = e.key === "ArrowDown"
          ? Math.min(vi + 1, visual.length - 1)
          : Math.max(vi - 1, 0);
        setCartSelectedId(visual[vi].product.id);
        return;
      }

      // ─── + / - keys: increment/decrement last scanned product ────────
      // Works on the LAST item in cart (latest scan, shown at top)
      // Can be pressed multiple times — each press adds/subtracts 1
      // e.repeat=true allows continuous press (holding down the key)
      if (!e.ctrlKey && !e.altKey && !e.metaKey) {
        // ─── v2.10.160: SELECTED-ITEM actions ────────────────────────────
        //   When a cart item is selected via Ctrl+↑/↓, +/− act
        //   on THAT item (not the last scanned one), Delete removes IT, and
        //   Enter toggles its ✓ tally. No selection → the original
        //   last-scanned-item behavior below is untouched.
        if (cartSelectedId) {
          const sel = cart.items.find((i) => i.product.id === cartSelectedId);
          if (sel) {
            const step = isLooseUnit(sel.product.unit) ? 0.5 : 1;
            if (e.key === "+" || e.key === "=") {
              e.preventDefault();
              // Same OPTIMISTIC stock rules as the + button / last-item key
              const pieceStock = sel.product.stock || 0;
              const isBoxProduct =
                !!sel.product.packBarcode && sel.product.packQuantity > 0;
              if (isLooseUnit(sel.product.unit)) {
                cart.incrementItem(sel.product.id, step);
              } else if (isBoxProduct) {
                if (sel.quantity + step > pieceStock) {
                  if (!e.repeat)
                    toast.error(`Stock limit: only ${pieceStock} boxes available`);
                  return;
                }
                cart.incrementItem(sel.product.id, step);
              } else {
                if (sel.quantity + step <= pieceStock) {
                  cart.incrementItem(sel.product.id, step);
                } else {
                  const linkedBoxProduct = products.find(
                    (p) => p.packBarcode === sel.product.barcode && p.packQuantity > 0
                  );
                  if (linkedBoxProduct) {
                    const totalAvailable =
                      pieceStock +
                      (linkedBoxProduct.stock || 0) * (linkedBoxProduct.packQuantity || 0);
                    if (sel.quantity + step > totalAvailable) {
                      if (!e.repeat)
                        toast.error(
                          `Stock limit: only ${totalAvailable} ${unitLabel(sel.product.unit)} available`
                        );
                      return;
                    }
                  }
                  // Linked box missing or total sufficient → allow (server
                  // auto-opens the box on checkout if needed)
                  cart.incrementItem(sel.product.id, step);
                }
              }
              if (!e.repeat)
                toast.success(`${sel.product.name}: ${sel.quantity + step}`);
              return;
            }
            if (e.key === "-" || e.key === "_") {
              e.preventDefault();
              // Don't remove on minus — just decrement (min 1)
              cart.decrementItem(sel.product.id, step);
              if (!e.repeat)
                toast.success(`${sel.product.name}: ${Math.max(1, sel.quantity - step)}`);
              return;
            }
            if (e.key === "Delete" && !isSearchFocused) {
              e.preventDefault();
              cart.removeItem(sel.product.id);
              if (!e.repeat) toast.info(`${sel.product.name} removed`);
              return;
            }
            if (e.key === "Enter") {
              // Toggle the ✓ tally — but never while the user is actively
              // typing a search query or focused in another input (e.g. the
              // per-item qty box, which handles Enter itself).
              const typingElsewhere =
                !!active &&
                active !== searchRef.current &&
                (active.tagName === "INPUT" ||
                  active.tagName === "TEXTAREA" ||
                  (active as HTMLElement).isContentEditable);
              const typingSearch = isSearchFocused && q.trim() !== "";
              if (!typingElsewhere && !typingSearch) {
                e.preventDefault();
                setCartCheckedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(sel.product.id)) next.delete(sel.product.id);
                  else next.add(sel.product.id);
                  return next;
                });
                return;
              }
            }
          }
        }
        if (e.key === "+" || e.key === "=") {
          if (cart.items.length > 0) {
            e.preventDefault();
            const lastItem = cart.items[cart.items.length - 1];
            const step = isLooseUnit(lastItem.product.unit) ? 0.5 : 1;
            // v2.10.95: Same OPTIMISTIC stock check as + button — consider
            // linked box stock. Don't block just because piece stock is low.
            const pieceStock = lastItem.product.stock || 0;
            const isBoxProduct = !!lastItem.product.packBarcode && lastItem.product.packQuantity > 0;
            if (isLooseUnit(lastItem.product.unit)) {
              cart.incrementLastItem(step);
              if (!e.repeat) toast.success(`${lastItem.product.name}: ${lastItem.quantity + step}`);
              return;
            }
            if (isBoxProduct) {
              if (lastItem.quantity + step > pieceStock) {
                if (!e.repeat) toast.error(`Stock limit: only ${pieceStock} boxes available`);
                return;
              }
              cart.incrementLastItem(step);
              if (!e.repeat) toast.success(`${lastItem.product.name}: ${lastItem.quantity + step}`);
              return;
            }
            // Piece product — check piece + linked box stock
            if (lastItem.quantity + step <= pieceStock) {
              cart.incrementLastItem(step);
              if (!e.repeat) toast.success(`${lastItem.product.name}: ${lastItem.quantity + step}`);
              return;
            }
            // Piece stock insufficient — check linked box
            const linkedBoxProduct = products.find(
              (p) => p.packBarcode === lastItem.product.barcode && p.packQuantity > 0
            );
            if (linkedBoxProduct) {
              const totalAvailable = pieceStock + ((linkedBoxProduct.stock || 0) * (linkedBoxProduct.packQuantity || 0));
              if (lastItem.quantity + step > totalAvailable) {
                if (!e.repeat) toast.error(`Stock limit: only ${totalAvailable} ${unitLabel(lastItem.product.unit)} available`);
                return;
              }
              cart.incrementLastItem(step);
              if (!e.repeat) toast.success(`${lastItem.product.name}: ${lastItem.quantity + step}`);
            } else {
              // v2.10.95: Linked box not found — ALLOW (optimistic)
              cart.incrementLastItem(step);
              if (!e.repeat) toast.success(`${lastItem.product.name}: ${lastItem.quantity + step}`);
            }
            return;
          }
        }
        if (e.key === "-" || e.key === "_") {
          if (cart.items.length > 0) {
            e.preventDefault();
            const lastItem = cart.items[cart.items.length - 1];
            const step = isLooseUnit(lastItem.product.unit) ? 0.5 : 1;
            const newQty = Math.max(1, lastItem.quantity - step);
            // Don't remove on minus — just decrement (min 1)
            // User can use Delete key or X button to actually remove the item
            cart.decrementLastItem(step);
            if (!e.repeat) toast.success(`${lastItem.product.name}: ${newQty}`);
            return;
          }
        }
        // ─── Delete key: remove last cart item ──────────────────────────
        if (e.key === "Delete") {
          if (cart.items.length > 0 && !isSearchFocused) {
            e.preventDefault();
            const lastItem = cart.items[cart.items.length - 1];
            cart.removeLastItem();
            if (!e.repeat) toast.info(`${lastItem.product.name} removed`);
            return;
          }
        }
      }

      // ─── Alt = Checkout shortcut ─────────────────────────────────────
      if (e.altKey && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        if (cart.items.length > 0) {
          setCheckoutOpen(true);
        }
        return;
      }

      // Arrow key navigation through products
      // Only active when user is searching (q is non-empty) or has already
      // started navigating. Prevents accidental selection of first product.
      if ((isSearchFocused && q.trim()) || (!active || active.tagName !== "INPUT")) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setHighlightedIndex((p) => p < 0 ? 0 : Math.min(p + 1, products.length - 1));
          return;
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setHighlightedIndex((p) => p < 0 ? products.length - 1 : Math.max(p - 1, 0));
          return;
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          setHighlightedIndex((p) => p < 0 ? 0 : Math.min(p + 4, products.length - 1));
          return;
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          setHighlightedIndex((p) => p < 0 ? 0 : Math.max(p - 4, 0));
          return;
        } else if (e.key === "Enter" && isSearchFocused) {
          // ─── ENTER IN SEARCH: manual name search ONLY ───
          // The scanner hook (useBarcodeScanner) handles ALL barcode scans
          // and prevents them from reaching this handler. So if we get here,
          // it's because the user typed a product NAME manually and pressed
          // Enter to select the highlighted product.
          //
          // If the user typed something that looks like a barcode (digits),
          // we still do an exact barcode lookup as a safety net. If it's not
          // found, we show "Unknown Barcode" and DO NOT add the highlighted
          // product (prevents wrong product = financial loss).
          e.preventDefault();
          const searchText = q.trim();
          if (searchText) {
            // If it looks like a barcode (8+ digits), do exact lookup
            const isLikelyBarcode = searchText.length >= 8 && /^\d+$/.test(searchText);
            if (isLikelyBarcode) {
              try {
                const res = await fetch(`/api/barcode?code=${encodeURIComponent(searchText)}`, { cache: "no-store" });
                const data = await res.json();
                if (data.found && data.kind === "product" && data.product) {
                  setQ("");
                  setHighlightedIndex(-1);
                  promptQuantity(data.product as Product);
                  return;
                }
                // Barcode not found — DO NOT add highlighted product
                toast.error(`Unknown Barcode`, {
                  description: `No product found for barcode: ${searchText}`,
                  duration: 4000,
                });
                setQ("");
                setHighlightedIndex(-1);
                return;
              } catch {
                toast.error("Barcode lookup failed");
                return;
              }
            }
            // Manual name search — use highlighted product
            if (products.length > 0) {
              const idx = highlightedIndex >= 0 && highlightedIndex < products.length
                ? highlightedIndex
                : 0;
              setQ("");
              setHighlightedIndex(0);
              promptQuantity(products[idx]);
              return;
            }
            toast.warning(`No product found for: ${searchText}`);
            setQ("");
            setHighlightedIndex(-1);
          }
          return;
        }
      }

      // ─── Space key: in search = normal space; empty cart search = checkout ─
      // User requested: Space in search input should allow multi-word queries
      // (e.g. "lemon biscuit"). Only trigger checkout via Space when the
      // search is empty AND cart has items. Alt is the primary checkout key.
      // v2.10.145: CRITICAL FIX — Space was being blocked in ALL input fields
      //   except the main product search. When the user typed a space in the
      //   card search field, purchase dialog inputs, or any other text input,
      //   isSearchFocused was false, so the code fell through to preventDefault()
      //   which blocked the space and triggered checkout instead.
      //   User: "جب ہم شاپ کارڈ سرچ کرنے لگتے ہیں یا پرائس لکھتے ہیں جہاں پر
      //   جہاں پر ہم شاپ کارڈ سرچ کرتے ہیں تو وہاں پر سپیس کام نہیں کرتے ...
      //   کوک نیم لکھنا ہوتا ہے محمد عرفان ... جب ہم سپیس دبا کر سپیس دے کر
      //   نام سے ہی سرچ کر سکیں اسپیس وہاں پر کام نہیں کرتا"
      //   FIX: Check if ANY input/textarea is focused (not just the main search).
      //   If so, let the space be typed normally.
      if (e.key === " " || e.code === "Space") {
        const isAnyInputFocused = !!(active && (
          active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          (active as HTMLElement).isContentEditable
        ));
        if (isAnyInputFocused) {
          // User is typing in SOME input field — let the space be typed.
          // Only trigger checkout if the MAIN search is focused AND empty
          // AND cart has items (existing behavior for fast checkout).
          if (isSearchFocused && q.trim() === "" && cart.items.length > 0) {
            e.preventDefault();
            if (scannedCard) {
              handleCheckout();
            } else {
              setCheckoutOpen(true);
            }
          }
          // Otherwise, let Space be typed normally (don't preventDefault)
          return;
        }
        // Space when NOT in any input (e.g. body focused) = checkout
        e.preventDefault();
        if (cart.items.length > 0) {
          if (scannedCard) {
            handleCheckout();
          } else {
            setCheckoutOpen(true);
          }
        }
        return;
      }

      // Function keys
      if (e.key === "F2") { e.preventDefault(); setCheckoutOpen(true); }
      else if (e.key === "F3") { e.preventDefault(); setReturnOpen(true); }
      else if (e.key === "F4") { e.preventDefault(); setCalcOpen(true); }
      else if (e.key === "F9") { e.preventDefault(); cart.setSaleType(cart.saleType === "RETAIL" ? "WHOLESALE" : cart.saleType === "WHOLESALE" ? "SHOPKEEPER" : "RETAIL"); }
      else if (e.key === "F12") { e.preventDefault(); cart.clear(); setScannedCard(null); toast.success("Cart cleared"); setTimeout(() => searchRef.current?.focus(), 50); }
      else if (e.key === "Escape") { setQ(""); setHighlightedIndex(-1); setCartSelectedId(null); searchRef.current?.focus(); }
    }
    window.addEventListener("keydown", handlePosKey);
    return () => window.removeEventListener("keydown", handlePosKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart.saleType, returnOpen, calcOpen, checkoutOpen, receiptOpen, products, highlightedIndex, q, cart.items.length, cart.heldCarts.length, scannedCard, cartSelectedId]);

  // v2.10.35: Edit Sale — load sale items back into cart for editing.
  // Flow: return all items from the original sale → load items into cart →
  // close receipt → user can edit the cart → checkout creates a NEW sale.
  // The original sale remains in history with status=RETURNED.
  // v2.10.91: CRITICAL FIX — app was HANGING because handleEditSale did
  //   sequential fetch `/api/products?barcode=...` for EACH item (10 items
  //   × 200ms = 2+ seconds of blocked UI). Now we use the sale item data
  //   directly (it already has productId, name, price, quantity, unit) to
  //   build cart items WITHOUT fetching. This eliminates the hang.
  //   Also: the return API already refunds the card balance — verified.
  //   The "card payment not refunded" issue was actually the hang making
  //   it appear like nothing happened.
  // v2.10.106: Save purchase entry — records stock buying as an expense
  // with category="purchase". Shows total purchases in reports.
  async function handleSavePurchase() {
    const amount = Number(purchaseAmount);
    if (!amount || amount <= 0) {
      toast.error("Enter a valid purchase amount");
      return;
    }
    setPurchaseSaving(true);
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: purchaseDescription.trim() || "Stock Purchase",
          amount,
          category: "purchase",
          note: purchaseDescription.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        toast.error(data.error || "Failed to save purchase");
        return;
      }
      toast.success(`Purchase recorded: ${formatMoney(amount, currency)}`);
      setPurchaseDialogOpen(false);
      setPurchaseAmount("");
      setPurchaseDescription("");
      setTimeout(() => searchRef.current?.focus(), 50);
    } catch {
      toast.error("Network error");
    } finally {
      setPurchaseSaving(false);
    }
  }

  // v2.10.108: Save cash entry — opening cash, manual cash in/out.
  // Recorded in the CashEntry table. Used to compute "Total Cash in Hand"
  // in Reports (alongside sales, returns, wallet, deposits, purchases).
  async function handleSaveCashIn() {
    const amount = Number(cashInAmount);
    if (!amount || amount <= 0) {
      toast.error("Enter a valid amount");
      return;
    }
    setCashInSaving(true);
    try {
      const res = await fetch("/api/cash-entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          type: cashInType,
          description: cashInDescription.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to save cash entry");
        return;
      }
      const labels: Record<string, string> = {
        OPENING: "Opening cash",
        CASH_IN: "Cash in",
        CASH_OUT: "Cash out",
      };
      const sign = cashInType === "CASH_OUT" ? "−" : "+";
      toast.success(
        `${labels[cashInType]} recorded: ${sign}${formatMoney(amount, currency)}${data.replaced ? " (replaced previous opening)" : ""}`
      );
      setCashInDialogOpen(false);
      setCashInAmount("");
      setCashInDescription("");
      setTimeout(() => searchRef.current?.focus(), 50);
    } catch {
      toast.error("Network error");
    } finally {
      setCashInSaving(false);
    }
  }

  // v2.10.111: Save bill payment — quick bill collection from customer.
  //   Records bill amount + extra charges (profit) + total received from
  //   customer + remaining due. After Enter, transaction is complete.
  //   Shows in Load & Bill Management → Bill tab (NOT in Reports).
  //   User: "انٹر دبانے کے بعد ٹرانزیکشن کمپلیٹ ہو جائے گی یہ سارا حساب
  //   رپورٹ کے اندر نہیں ائے گا یہ حساب ٹب لوڈ اینڈ بل مینجمنٹ کے اندر
  //   ائے گا"
  //
  // v2.10.112: Now supports MULTIPLE bills. Each bill is saved as a
  //   separate BillPaymentTxn (sharing the same customer name).
  //   The received amount is applied to the total, and due/change is
  //   recorded on the LAST bill (or distributed as a simple total — we
  //   just store the total received and total due on each bill's record
  //   using the bill's own amount, and the global received/due is shown
  //   only in the toast).
  async function handleSaveBillPay() {
    // Validate at least one bill with positive amount
    const validBills = billItems.filter(b => Number(b.amount) > 0);
    if (validBills.length === 0) {
      toast.error("Enter at least one bill amount");
      return;
    }
    const totalBillAmount = validBills.reduce((s, b) => s + Number(b.amount), 0);
    const totalCharges = validBills.reduce((s, b) => s + (Number(b.charges) || 0), 0);
    const grandTotal = totalBillAmount + totalCharges;
    const received = Number(billPayReceived) || grandTotal;
    const due = Math.max(0, grandTotal - received);
    setBillPaySaving(true);
    try {
      // Save each bill as a separate transaction (shared customer name)
      // v2.10.112: Distribute the received amount proportionally across bills
      //   so each bill's due makes sense. For simplicity, we just record the
      //   total on the LAST bill and zero due on the others.
      let savedCount = 0;
      for (let i = 0; i < validBills.length; i++) {
        const b = validBills[i];
        const billAmt = Number(b.amount);
        const charges = Number(b.charges) || 0;
        const billTotal = billAmt + charges;
        // Record the bill's own amount + total received + due
        // v2.10.161: FIX — non-last bills must store amountReceived = 0 (the
        //   comment always said so, but the code stored billTotal, which
        //   INFLATED the sum for multi-bill payments: bill1=billTotal,
        //   last=received → sum > what the customer actually handed over).
        //   Now: only the LAST bill carries the real received amount, so the
        //   sum across bills = actual received. due lives on the last bill.
        const isLast = i === validBills.length - 1;
        const res = await fetch("/api/load-bill/bill-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            category: b.category,
            consumerName: billPayCustomer.trim() || undefined,
            billAmount: billAmt,
            serviceCharge: charges,
            totalPaid: billTotal,
            amountReceived: isLast ? received : 0,
            due: isLast ? due : 0,
          }),
        });
        if (!res.ok) {
          const d = await res.json();
          toast.error(d.error || `Failed to save bill #${i + 1}`);
          setBillPaySaving(false);
          return;
        }
        savedCount++;
      }
      const change = received > grandTotal ? received - grandTotal : 0;
      toast.success(
        `${savedCount} bill(s) recorded: ${formatMoney(grandTotal, currency)} ` +
        `(Profit: ${formatMoney(totalCharges, currency)})` +
        (due > 0 ? ` · Due: ${formatMoney(due, currency)}` : "") +
        (change > 0 ? ` · Change: ${formatMoney(change, currency)}` : "")
      );
      setBillPayDialogOpen(false);
      setBillPayCustomer("");
      setBillItems([{ category: "electricity", amount: "", charges: "" }]);
      setBillPayReceived("");
      // v2.10.159: refresh the bank accounts strip immediately (Bills Today)
      try {
        window.dispatchEvent(new Event("pos:refresh-accounts"));
      } catch {}
      setTimeout(() => searchRef.current?.focus(), 50);
    } catch {
      toast.error("Network error");
    } finally {
      setBillPaySaving(false);
    }
  }

  async function handleEditSale(sale: any) {
    if (!sale?.id) {
      toast.error("Cannot edit this sale (missing sale ID)");
      return;
    }
    try {
      toast.info("Loading sale for editing...");

      // 1. Return the original sale (best-effort — even if this fails,
      //    we still reload the page so the user isn't stuck)
      try {
        await fetch(`/api/sales/${sale.id}/return`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "Editing sale — returned for re-checkout", itemIds: [] }),
        });
      } catch (e) {
        console.warn("Return API failed, continuing with reload:", e);
      }

      // v2.10.152: PAGE RELOAD approach — guaranteed to fix the Edit Sale hang.
      //   Store sale items in sessionStorage and reload. Even if the return
      //   API failed, we still reload so the user isn't stuck with a hung app.
      //   User: "ایڈٹ پر ہم کلک کرتے ہیں ... سسٹم ہینگ ہو جاتا ہے ... سافٹ وئر
      //   ری سٹارٹ کرنے سے دوبارہ ٹھیک ہو جاتا ہے"
      sessionStorage.setItem("editSaleData", JSON.stringify({
        items: sale.items || [],
        customerName: sale.customerName || "",
        customerPhone: sale.customerPhone || "",
        cardId: sale.cardId || null,
      }));
      toast.info("Reloading page to load sale for editing...");
      // Small delay to let the toast show before reload
      setTimeout(() => window.location.reload(), 300);
    } catch (e: any) {
      toast.error("Failed to edit sale: " + (e?.message || "Unknown error"));
      // v2.10.153: Even on error, reload to avoid getting stuck
      setTimeout(() => window.location.reload(), 1000);
    }
  }

  // v2.10.98: Ref to prevent double-submit (keyboard Enter + button click
  // race condition caused duplicate sales in history — "double counting" bug)
  const submittingRef = React.useRef(false);

  async function handleCheckout() {
    // v2.10.98: CRITICAL FIX — Guard against double-submit.
    // If handleCheckout is called again while already processing, return immediately.
    // This prevents duplicate sales in history (user reported "double counting").
    if (submittingRef.current) {
      console.log("[handleCheckout] Already processing — ignoring duplicate call");
      return;
    }
    if (cart.items.length === 0) {
      toast.error("Cart is empty");
      return;
    }

    submittingRef.current = true;  // v2.10.98: Set ref BEFORE setSubmitting

    // ─── STOCK VALIDATION — Prevent selling more than available ──────
    // v2.10.15: Each product's quantity in cart must not exceed its stock
    // Negative stock is NOT allowed — sale is blocked if any item exceeds stock
    //
    // v2.10.87: CRITICAL FIX — This stock check was ONLY looking at piece
    //   stock, ignoring linked box stock. So when piece stock = 0 but
    //   there are boxes available to auto-open, the sale was blocked
    //   with "Stock limit: only 0 pc available".
    //
    //   User report: "Auto-opening 1 box(es) of g cola 2.25 (Box) when
    //   sale completes (+4 pc)" shows in addToCart, BUT checkout fails
    //   with "Stock limit: 'g cola 2.25' — only 0 pc available, but 1
    //   in cart".
    //
    //   Fix: Same logic as addToCart — find linked box product and
    //   consider (boxStock × packQty) as additional available stock.
    for (const item of cart.items) {
      const product = item.product;
      const isBoxProduct = !!product.packBarcode && product.packQuantity > 0;
      // Skip stock check for loose items (kg, gram, litre, etc.)
      if (isLooseUnit(product.unit)) continue;

      if (isBoxProduct) {
        // Box product: stock is in boxes. Check box count directly.
        if (item.quantity > (product.stock || 0)) {
          toast.error(
            `Stock limit: "${product.name}" — only ${product.stock} boxes available, but ${item.quantity} in cart`,
            { duration: 6000 }
          );
          return; // Block the sale
        }
      } else {
        // Piece product: check piece stock + linked box stock
        // v2.10.92: Same optimistic approach as addToCart — if linked box
        //   not found in products list, DON'T block (server will auto-open).
        const pieceStock = product.stock || 0;
        const linkedBoxProduct = products.find(
          (p) => p.packBarcode === product.barcode && p.packQuantity > 0
        );
        const boxStock = linkedBoxProduct?.stock || 0;
        const packQty = linkedBoxProduct?.packQuantity || 0;
        const totalAvailableFromBoxes = boxStock * packQty;
        const totalAvailable = pieceStock + totalAvailableFromBoxes;

        // v2.10.92: Only block if we KNOW stock is insufficient.
        if (item.quantity > pieceStock) {
          // Piece stock insufficient
          if (linkedBoxProduct) {
            // Linked box found — check total
            if (item.quantity > totalAvailable) {
              toast.error(
                `Stock limit: "${product.name}" — only ${totalAvailable} ${unitLabel(product.unit)} available ` +
                `(piece: ${pieceStock} + boxes: ${boxStock} × ${packQty} = ${totalAvailableFromBoxes}), ` +
                `but ${item.quantity} in cart`,
                { duration: 6000 }
              );
              return; // Block the sale
            }
            // Total sufficient — allow (server will auto-open)
          } else {
            // v2.10.92: Linked box NOT found — DON'T block.
            // Server-side auto-open will handle it.
            console.log("[handleCheckout] Piece stock insufficient but linked box not in products list — allowing sale");
          }
        }
      }
    }

    // ─── TRIAL DAILY LIMIT CHECK ─────────────────────────────────────
    // If using trial license, check if daily sale limit (30) is reached
    try {
      const { getStoredLicense, isTrialLicense, isTrialDailyLimitReached, getTrialSalesRemaining } =
        await import("@/lib/license/storage");
      const license = getStoredLicense();
      if (isTrialLicense(license)) {
        if (isTrialDailyLimitReached()) {
          // Show limit reached toast and offer WhatsApp contact
          toast.error(
            "⚠️ Daily Limit Reached — You've made 30 sales today (trial limit).\nPurchase a license to continue selling unlimited.",
            { duration: 8000 }
          );
          return; // Block the sale
        }
        const remaining = getTrialSalesRemaining();
        if (remaining <= 5) {
          // Warning when 5 or fewer sales left
          toast.info(
            `Trial limit: ${remaining} sales remaining today. Purchase a license to continue unlimited.`,
            { duration: 5000 }
          );
        }
      }
    } catch {
      // If license check fails, allow the sale (best-effort)
    }

    // ─── SHOP CARD PAYMENT LOGIC ────────────────────────────────────────
    // If a shop card is linked, the sale is paid via the card's balance:
    //   - If card has ADVANCE balance (balance > 0): deduct from balance,
    //     allow discount (the user can give a discount because the
    //     customer has already paid in advance)
    //   - If card has ZERO balance (balance === 0): no discount allowed,
    //     sale goes through but customer's balance goes negative (they owe)
    //   - If card has DUE balance (balance < 0): no discount allowed,
    //     sale adds to their existing debt
    //
    // No paidAmount prompt — the total is auto-deducted from the card.
    // Enter key in checkout dialog completes the sale directly.
    const isCardPayment = !!scannedCard;
    const hasAdvanceBalance = scannedCard && (scannedCard.balance || 0) > 0;

    // For card payments, paidAmount = total (no change to give back)
    // For cash payments, use the entered paidAmount
    const effectivePaidAmount = isCardPayment
      ? grandTotalWithServiceTax  // v2.10.71: use grand total with service tax
      : (Number(paidAmount) || grandTotalWithServiceTax);

    setSubmitting(true);
    try {
      const body = {
        items: cart.items.map((i) => ({
          productId: i.product.id,
          quantity: i.quantity,
          // v2.10.74: Use priceOverride if set (per-item wholesale/shopkeeper)
          price: i.priceOverride != null
            ? i.priceOverride
            : cart.saleType === "WHOLESALE" && i.product.wholesalePrice > 0
            ? i.product.wholesalePrice
            : cart.saleType === "SHOPKEEPER" && i.product.shopkeeperPrice > 0
            ? i.product.shopkeeperPrice
            : i.product.salePrice,
          costPrice: (i.product as any).costPrice || 0,
          walletTxnType: (i.product as any)._walletTxnType || null,
          // v2.10.164: physical cash movement for this wallet txn
          //   (SEND: cash customer hands over · RECEIVE: cash we give back)
          walletCash: (i.product as any)._walletCash ?? null,
        })),
        discount: cart.discount,
        // v2.10.110: Extra charges — manually-added service fees that get
        // added to the cart total. Shows on the receipt as a separate
        // "Extra Charges" line. The Sales API stores this on the Sale
        // record (column 'posServiceTax' is reused for backward compat
        // — actually no, we add a NEW column 'extraCharges' and
        // 'extraChargesNote' to the Sale model. See prisma/schema.prisma.)
        extraCharges: cart.extraCharges || 0,
        extraChargesNote: cart.extraChargesNote || null,
        paidAmount: effectivePaidAmount,
        paymentMethod: isCardPayment ? "SHOP_CARD" : cart.paymentMethod,
        saleType: cart.saleType,
        cardId: scannedCard?.id || null,
        customerName: cart.customerName,
        customerPhone: cart.customerPhone,
        invoicePrefix: settings?.invoicePrefix || "INV",
        // v2.10.71: POS Service Tax
        posServiceTax: posServiceTaxAmount,
      };
      const res = await fetch("/api/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      // Try to parse JSON even if the response is not ok — the new sales
      // API returns the actual error message in { error, code, meta }.
      let data: any;
      try {
        data = await res.json();
      } catch {
        // Response was not JSON (rare — server crash). Show a helpful
        // message telling the user to check the DB diagnose endpoint.
        toast.error(`Server returned status ${res.status}. Try restarting the app, or run DB Diagnose from Settings.`);
        setSubmitting(false);
        return;
      }
      if (!res.ok) {
        // Build a user-friendly error message from the server response.
        // The sales API now returns { error, code, detail } for schema
        // errors and other failures.
        let errMsg = data.error || "Sale failed";
        // If this looks like a database schema error, suggest running the
        // DB repair endpoint.
        if (
          typeof errMsg === "string" &&
          (errMsg.toLowerCase().includes("does not exist") ||
            errMsg.toLowerCase().includes("no such column") ||
            errMsg.toLowerCase().includes("no such table") ||
            errMsg.toLowerCase().includes("schema"))
        ) {
          errMsg = `${errMsg}\n\nPlease go to Settings → DB Repair, or visit /api/db-diagnose to fix the database.`;
        }
        toast.error(errMsg, { duration: 8000 });
        setSubmitting(false);
        return;
      }
      setLastSale(data.sale);
      setReceiptOpen(true);
      setCheckoutOpen(false);
      cart.clear();
      setScannedCard(null);
      setPaidAmount("");
      setUnifiedInput("");  // v2.10.98: Clear unified input too
      setCardSearch("");    // v2.10.98: Clear card search
      toast.success("Sale completed!");
      loadProducts();
      // v2.10.143: CRITICAL PERF FIX — Supabase sync was BLOCKING the UI.
      //   Previously: `await syncSale(...)` ran inside the checkout try block,
      //   so `setSubmitting(false)` (in the `finally`) didn't fire until the
      //   Supabase sync completed. If Supabase was slow or unreachable, the
      //   user saw "Processing..." for 20+ seconds even though the sale was
      //   already saved to the local DB.
      //   User: "اکثر سلو ہو جاتا ہے پروسیسنگ کے اندر چلا جاتا ہے اور 20 20
      //   سیکنڈ پروسیسنگ کے اندر ہی رہتا ہے"
      //   FIX: Fire-and-forget — don't await syncSale. It runs in the
      //   background; errors are silently swallowed. The UI immediately
      //   releases the submitting lock so the user can continue.
      try {
        const { syncSale } = await import("@/lib/supabase-sync");
        // Fire-and-forget: NO await here
        syncSale({
          invoiceNo: data.sale.invoiceNo,
          cardId: scannedCard?.id || null,
          cardNumber: scannedCard?.cardNumber || null,
          customerName: cart.customerName || null,
          subtotal: data.sale.subtotal,
          discount: data.sale.discount,
          taxTotal: data.sale.taxTotal,
          total: data.sale.total,
          paidAmount: data.sale.paidAmount,
          change: data.sale.change,
          balanceDue: data.sale.balanceDue,
          paymentMethod: data.sale.paymentMethod,
          saleType: cart.saleType,
          items: data.sale.items,
        }).catch(() => {
          // Silent — sync is best-effort, errors don't affect the sale
        });
      } catch {
        // Silent — dynamic import failed, not critical
      }
      // ─── Increment trial daily sale counter ─────────────────────────
      // Only increments if license is trial type. Auto-resets each day.
      try {
        const { getStoredLicense, isTrialLicense, incrementTrialDailySales } =
          await import("@/lib/license/storage");
        const license = getStoredLicense();
        if (isTrialLicense(license)) {
          const newCount = incrementTrialDailySales();
          if (newCount >= 25) {
            // Warn as user approaches limit
            toast.info(`Trial: ${30 - newCount} sales remaining today`, { duration: 3000 });
          }
        }
      } catch {
        // Silent — don't interrupt sale flow
      }
      // v2.10.103: REMOVED "after each sale" backup trigger.
      //   This was causing excessive backups (every sale = 1 backup)
      //   which filled up Google Drive storage.
      //   Backups now happen at scheduled times: 12pm and 8pm only.
      // if (typeof window !== "undefined" && window.posElectron?.googleDrive?.triggerBackup) {
      //   window.posElectron.googleDrive.triggerBackup("after_sale").catch(() => {});
      // }
    } catch (e: any) {
      // True network error (server unreachable, DNS failure, etc.)
      toast.error(`Network error: ${e.message || "Could not reach server"}`);
    } finally {
      submittingRef.current = false;  // v2.10.98: Reset ref guard
      setSubmitting(false);
    }
  }

  // v2.10.25: Show negative balance if customer paid less than total
  // v2.10.78: Change calculation must use GRAND TOTAL (with service tax)
  // — previously used totals.total (without service tax), causing the
  // cashier to think customer paid in full when they actually still owed
  // the service tax portion.
  const paidNum = Number(paidAmount) || 0;
  const change = paidNum - grandTotalWithServiceTax; // Can be negative (customer owes money)
  const balanceDue = change < 0 ? Math.abs(change) : 0;

  return (
    // v2.10.165: FULL-HEIGHT FIT — the ENTIRE POS page (bank strip + search +
    //   buttons + categories + products + full cart with totals) now fits in
    //   ONE screen with NO page scrolling.
    //   User: "مین پی او ایس پیج کا ایریا بڑا ہے ... ٹوٹل اور باقی چیزیں نظر
    //   نہیں اتی وہ نیچے ڈاؤن ہو جاتی ہے ... یہ پورا پیج ہونا چاہیے تھا کہ
    //   کوئی چیز بھی کم یا زیادہ نہ ہو"
    //   The root is a flex column that fills the app shell's POS wrapper
    //   (app-shell.tsx gives it flex-1 min-h-0 on lg screens). The product
    //   grid and the cart each flex to the remaining height (min-h-0), and
    //   ONLY they scroll internally.
    <div className="flex-1 min-h-0 flex flex-col gap-2.5">
      {/* v2.10.159: Bank accounts strip (live balances) at the TOP of the
          POS page — every JazzCash / Easypaisa / Bank account from Load &
          Bill Management + TOTAL + Bills Today, always visible, live. */}
      <BankAccountsStrip settings={settings} />

      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-3 lg:grid-rows-[minmax(0,1fr)] gap-3">
        {/* Products section */}
        <div className="lg:col-span-2 flex flex-col gap-2 min-h-0">
          {/* v2.10.165: compact title INLINE with the search bar (the old
              standalone heading + subtitle wasted ~60px of vertical space) */}
          <div className="flex items-center gap-2">
            <h1 className="hidden xl:flex items-center gap-1.5 text-lg font-bold whitespace-nowrap">
              <ShoppingCart className="w-5 h-5 text-emerald-600" />
              Sell (POS)
            </h1>
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                ref={searchRef}
                placeholder="Search by name... (↑↓ navigate, Enter add, Alt checkout) — Barcode scanning is automatic"
                value={q}
                onChange={(e) => {
                  const v = e.target.value;
                  setQ(v);
                  // Only highlight first match when user is actively searching.
                  // When search is cleared, remove highlight entirely.
                  setHighlightedIndex(v.trim() ? 0 : -1);
                }}
                className="pl-10 h-10"
              />
            </div>
          </div>

          {/* v2.10.159: ACTION BUTTONS ROW — moved DOWN from the page header
              to sit right with the search bar.
              v2.10.165: compacted (py-1.5, text-xs) so the page fits one screen.
              User: "یہاں پر اوپر باقی بٹن لگے ہوئے ہیں اور بٹن کو نیچے بالکل
              سرچ لائن بار کے ساتھ کر دو اور اس کے اوپر ... بینک اکاؤنٹ ...
              ٹوٹل رقم وہاں اوپر شو ہونی چاہیے"
              (buttons go down next to the search line; the top shows the
              bank accounts strip instead) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* 3-way price toggle: Retail / Wholesale / Shopkeeper */}
            <div className="flex rounded-lg border-2 overflow-hidden">
              <button
                onClick={() => cart.setSaleType("RETAIL")}
                className={`px-3 py-1.5 text-xs font-bold transition-all ${
                  cart.saleType === "RETAIL"
                    ? "bg-emerald-600 text-white shadow-inner"
                    : "bg-background hover:bg-emerald-50 text-emerald-700"
                }`}
              >
                Regular
              </button>
              <button
                onClick={() => cart.setSaleType("WHOLESALE")}
                className={`px-3 py-1.5 text-xs font-bold transition-all border-l-2 ${
                  cart.saleType === "WHOLESALE"
                    ? "bg-amber-500 text-white shadow-inner"
                    : "bg-background hover:bg-amber-50 text-amber-700"
                }`}
              >
                Wholesale
              </button>
              <button
                onClick={() => cart.setSaleType("SHOPKEEPER")}
                className={`px-3 py-1.5 text-xs font-bold transition-all border-l-2 ${
                  cart.saleType === "SHOPKEEPER"
                    ? "bg-purple-600 text-white shadow-inner"
                    : "bg-background hover:bg-purple-50 text-purple-700"
                }`}
              >
                Shopkeeper
              </button>
            </div>
            {/* v2.10.106: Purchase button — record purchases (stock buying)
                User: "پرچیز پر کلک کرنے پر جو بھی ہم پرچیز کریں گے جتنے
                رقم کی وہ چیز پرچیز کریں گے تو وہ اس کے اندر انٹری کریں
                اور رپورٹ کے اندر بھی دکھانا ہے کہ ٹوٹل اج پرچیز کتنے کی ہے" */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPurchaseDialogOpen(true)}
              className="border-blue-300 text-blue-700 hover:bg-blue-50 font-bold h-8 text-xs"
              title="Record a purchase (stock buying)"
            >
              <Package className="w-3.5 h-3.5 mr-1" /> Purchase
            </Button>
            {/* v2.10.108: Cash In button — record opening cash / cash in / cash out
                User: "صبح جب اوپننگ ہو شاپ کی تو کیش جو ہم نے گلے کے اندر ان کرنا ہے
                ٹوٹل کتنا کیش ہے تو ہم لکھ سکیں تو رپورٹ کے اندر بھی ٹوٹل کیش جو ان کی
                ہے وہ شو ہو سیل زیرو لیکن کیش جو ہمارے پاس دکان میں موجود ہوگا وہ دکھائے گا" */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCashInType("OPENING");
                setCashInAmount("");
                setCashInDescription("");
                setCashInDialogOpen(true);
              }}
              className="border-emerald-400 text-emerald-700 hover:bg-emerald-50 font-bold h-8 text-xs"
              title="Record opening cash / cash in / cash out"
            >
              <Banknote className="w-3.5 h-3.5 mr-1" /> Cash In
            </Button>
            {/* v2.10.111: Bill Payment button — quick bill collection dialog.
                Records bill amount + extra charges + total received + due.
                Shows in Load & Bill Management → Bill tab. NOT in Reports. */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                // v2.10.112: Reset to single-bill state when opening dialog
                setBillItems([{ category: "electricity", amount: "", charges: "" }]);
                setBillPayReceived("");
                setBillPayCustomer("");
                setBillPayDialogOpen(true);
              }}
              className="border-amber-400 text-amber-700 hover:bg-amber-50 font-bold h-8 text-xs"
              title="Collect a bill payment from customer (Ctrl+B shortcut)"
            >
              <FileText className="w-3.5 h-3.5 mr-1" /> Bill Payment
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setReturnOpen(true)}
              className="border-emerald-200 text-emerald-700 hover:bg-emerald-50 h-8 text-xs"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1" /> Return
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCalcOpen(true)}
              className="border-emerald-200 text-emerald-700 hover:bg-emerald-50 h-8 text-xs"
            >
              <Calculator className="w-3.5 h-3.5 mr-1" /> Calculator
            </Button>
          </div>

          {/* category chips — v2.10.165: compact (py-1, text-xs) */}
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            <button
              onClick={() => setActiveCat("")}
              className={`px-2.5 py-1 rounded-full text-xs whitespace-nowrap transition-colors ${
                activeCat === ""
                  ? "bg-emerald-600 text-white"
                  : "bg-muted hover:bg-muted/70"
              }`}
            >
              All
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                onClick={() => setActiveCat(c.id)}
                className={`px-2.5 py-1 rounded-full text-xs whitespace-nowrap transition-colors ${
                  activeCat === c.id
                    ? "bg-emerald-600 text-white"
                    : "bg-muted hover:bg-muted/70"
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>

          {loading ? (
            <ScrollArea className="flex-1 min-h-0 pr-2">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-24 rounded-xl bg-muted animate-pulse"
                  />
                ))}
              </div>
            </ScrollArea>
          ) : products.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                <Package className="w-10 h-10 mx-auto mb-2 opacity-50" />
                No products found
              </CardContent>
            </Card>
          ) : (
            /* v2.10.165: flex-1 min-h-0 — the grid fills ALL remaining height
                (no more hardcoded calc(100vh-360px) that overflowed the
                screen). Only this area scrolls, never the whole page. */
            <ScrollArea className="flex-1 min-h-0 pr-2">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {products.map((p, idx) => (
                <button
                  key={p.id}
                  data-product-idx={idx}
                  onClick={() => promptQuantity(p)}
                  disabled={!p.active}
                  className={`group text-left bg-card rounded-xl border p-1.5 transition-all disabled:opacity-50 ${
                    idx === highlightedIndex
                      ? "border-emerald-500 ring-2 ring-emerald-400 shadow-md"
                      : "hover:border-emerald-400 hover:shadow-md"
                  }`}
                >
                  {/* v2.10.165: fixed-height thumbnail (was aspect-square —
                      square cards were ~2× taller, hiding most products) */}
                  <div className="h-14 sm:h-16 rounded-lg bg-gradient-to-br from-emerald-50 to-amber-50 flex items-center justify-center mb-1 overflow-hidden">
                    {p.image ? (
                      <img
                        src={p.image}
                        alt={p.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Package className="w-5 h-5 text-emerald-600/50" />
                    )}
                  </div>
                  <div className="font-medium text-xs line-clamp-1 leading-tight" title={p.name}>
                    {p.name}
                  </div>
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-emerald-700 font-bold text-sm">
                      {formatMoney(
                        cart.saleType === "WHOLESALE" && p.wholesalePrice > 0
                          ? p.wholesalePrice
                          : cart.saleType === "SHOPKEEPER" && p.shopkeeperPrice > 0
                          ? p.shopkeeperPrice
                          : p.salePrice,
                        currency
                      )}
                      {cart.saleType === "WHOLESALE" && p.wholesalePrice > 0 && (
                        <span className="ml-1 text-[10px] text-amber-600">W</span>
                      )}
                      {cart.saleType === "SHOPKEEPER" && p.shopkeeperPrice > 0 && (
                        <span className="ml-1 text-[10px] text-purple-600">S</span>
                      )}
                    </span>
                    <span
                      className={`text-xs ${
                        p.stock <= 0
                          ? "text-red-500"
                          : p.stock <= p.minStock
                          ? "text-amber-600"
                          : "text-muted-foreground"
                      }`}
                    >
                      {p.stock} {unitLabel(p.unit)}
                    </span>
                  </div>
                </button>
              ))}
              </div>
            </ScrollArea>
          )}
        </div>

        {/* Cart section — DARK background + thick dark border for clear separation
            v2.10.154: Constrained to viewport height on large screens so the
            total/checkout area is always visible without scrolling.
            User: "کارٹ کا پیج کا سائز بڑا ہونے کی وجہ سے ہمیں کوڈ سکرول کر کے
            نیچے چیک کرنا پڑتا ہے ٹوٹل پیمنٹ کتنی ہے"
            v2.10.165: fills the grid row height (h-full) — the ITEMS list
            flexes (flex-1 min-h-0) so MORE products are visible at once and
            the totals + Checkout button are ALWAYS on screen.
            User: "کاٹ کے ایٹم کی سپیس زیادہ ہے ایک وقت میں صرف تین ہی
            پروڈکٹ نظر اتی ہیں ... زیادہ پروڈکٹ نظر ائیں cart کے اندر" */}
        <div className="lg:col-span-1 flex flex-col min-h-0">
          <Card className="flex-1 min-h-0 flex flex-col border-2 border-emerald-700 bg-emerald-100 dark:bg-emerald-900/40 shadow-lg">
            <CardContent className="flex-1 min-h-0 flex flex-col p-3 gap-2 overflow-hidden">
              {/* v2.10.48: Pending Product Load Requests — shown at top of cart */}
              <PendingLoadsWidget onAddToCart={(load) => {
                // Add the load request as a virtual product to the cart
                cart.addItem({
                  id: `LOAD-${load.id}`,
                  name: load.productName,
                  barcode: `LOAD${load.id.substring(0, 8)}`,
                  salePrice: load.totalAmount,
                  costPrice: load.loadAmount,
                  stock: 1,
                  unit: "load",
                  active: true,
                  hasBarcode: false,
                  barcodeType: "CODE128",
                  minStock: 0,
                  categoryId: null,
                  vendorId: null,
                  storeStock: 0,
                  image: null,
                  expiryDate: null,
                  manufacturingDate: null,
                  packBarcode: null,
                  packQuantity: 0,
                  packPrice: 0,
                  productCode: null,
                  barcodeSvg: null,
                  barcodePng: null,
                  barcodeVerified: false,
                  stickerSize: "50x30",
                  packingDate: null,
                  inventorySource: "SHOP",
                  linkedStoreProductId: null,
                } as any, 1);
                toast.success(`Load added: ${load.productName} (Rs ${load.totalAmount})`);
                // Mark as completed
                fetch(`/api/load-bill/product-load?id=${load.id}`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    status: "COMPLETED",
                    processedAt: new Date().toISOString(),
                  }),
                }).catch(() => {});
              }} />

              {/* v2.10.16: Cart header with proper layout — no overflow */}
              <div className="flex flex-col gap-2 flex-shrink-0">
                <div className="flex items-center justify-between">
                  <h2 className="font-bold flex items-center gap-2 text-emerald-900 dark:text-emerald-100">
                    <ShoppingCart className="w-5 h-5 text-emerald-700" />
                    {cart.activeCartLabel || "Cart"}
                    {totals.itemCount > 0 && (
                      <Badge className="bg-emerald-700 text-white">{totals.itemCount}</Badge>
                    )}
                  </h2>
                  {/* v2.10.75: Prominent item count chip on the right side of cart header */}
                  <div className="flex items-center gap-1.5">
                    {cart.items.length > 0 && (
                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-700 text-white text-xs font-bold shadow-sm">
                        <Package className="w-3.5 h-3.5" />
                        <span>{cart.items.length}</span>
                        <span className="opacity-80 font-normal">
                          {cart.items.length === 1 ? "product" : "products"}
                        </span>
                        <span className="opacity-70">·</span>
                        <span>{totals.itemCount}</span>
                        <span className="opacity-80 font-normal">qty</span>
                      </div>
                    )}
                    {/* v2.10.160: delivery tally progress — ✓ checked / total.
                        Shown once at least one item is tallied (Enter while an
                        item is selected via Ctrl+↑/↓). */}
                    {cart.items.length > 0 && checkedInCart > 0 && (
                      <div
                        className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-600 text-white text-xs font-bold shadow-sm"
                        title="Ctrl+↑/↓ selects an item · Enter toggles ✓ · Esc deselects"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{checkedInCart}/{cart.items.length} ✓</span>
                      </div>
                    )}
                  </div>
                </div>
                {/* Cart action buttons — wrap properly on small screens */}
                {cart.items.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-blue-600 hover:bg-blue-50 h-8"
                      onClick={() => {
                        cart.holdCart();
                        setScannedCard(null);
                        toast.success("Cart held — new cart opened");
                        setTimeout(() => searchRef.current?.focus(), 50);
                      }}
                      title="Hold this cart and start a new one (Ctrl+H)"
                    >
                      <Pause className="w-3.5 h-3.5 mr-1" /> Hold
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-orange-600 hover:bg-orange-50 h-8"
                      onClick={() => {
                        const lastItem = cart.items[cart.items.length - 1];
                        const itemName = lastItem?.product?.name || "Item";
                        cart.removeLastItem();
                        toast.info(`Removed: ${itemName}`);
                        setTimeout(() => searchRef.current?.focus(), 50);
                      }}
                      title="Delete the last product added to cart (Delete key)"
                    >
                      <X className="w-3.5 h-3.5 mr-1" /> Delete Last
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-600 hover:bg-red-50 h-8"
                      onClick={() => cart.clear()}
                      title="Clear entire cart (F12)"
                    >
                      <Trash2 className="w-3.5 h-3.5 mr-1" /> Clear
                    </Button>
                  </div>
                )}
              </div>

              {/* Held carts bar — shows parked carts that can be restored */}
              {cart.heldCarts.length > 0 && (
                <div className="flex gap-1 flex-wrap bg-blue-50 dark:bg-blue-950/30 rounded-md p-1.5 border border-blue-200">
                  {cart.heldCarts.map((held, idx) => (
                    <button
                      key={idx}
                      onClick={() => {
                        cart.restoreCart(idx);
                        toast.success(`Restored ${held.label}`);
                        setTimeout(() => searchRef.current?.focus(), 50);
                      }}
                      className="px-2 py-1 rounded text-xs bg-card border border-blue-300 hover:bg-blue-100 flex items-center gap-1"
                    >
                      <Pause className="w-3 h-3 text-blue-600" />
                      {held.label} ({held.items.length})
                      <span
                        className="ml-1 text-red-500 hover:text-red-700"
                        onClick={(e) => { e.stopPropagation(); cart.deleteHeldCart(idx); }}
                      >
                        ✕
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {cart.items.length === 0 ? (
                <div className="flex-1 py-6 text-center text-muted-foreground text-sm">
                  <ShoppingCart className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  Cart is empty
                </div>
              ) : (
                <>
                  {/* v2.10.165: flex-1 min-h-0 — the items list now takes ALL
                      the space between the header and the totals, so many
                      more products are visible at once (was a fixed
                      h-[25vh] that showed only ~3 items).
                      User: "ایک وقت میں صرف تین ہی پروڈکٹ نظر اتی ہیں" */}
                  <ScrollArea className="flex-1 min-h-0 pr-1.5">
                    <div className="space-y-1">
                      {[...cart.items].reverse().map((item) => {
                        // v2.10.74: Per-item price override (e.g. wholesale price for one item)
                        const basePrice =
                          cart.saleType === "WHOLESALE" && item.product.wholesalePrice > 0
                            ? item.product.wholesalePrice
                            : cart.saleType === "SHOPKEEPER" && item.product.shopkeeperPrice > 0
                            ? item.product.shopkeeperPrice
                            : item.product.salePrice;
                        const unitPrice = item.priceOverride != null ? item.priceOverride : basePrice;
                        const lineTotal = unitPrice * item.quantity;
                        // v2.10.160: highlight when selected via
                        //   Ctrl+↑/↓; light green when ✓ tallied
                        const isSel = cartSelectedId === item.product.id;
                        const isChk = cartCheckedIds.has(item.product.id);
                        return (
                          <div
                            key={item.product.id}
                            data-cart-item={item.product.id}
                            className={`rounded-lg border px-1.5 py-1 space-y-0.5 transition-colors ${
                              isSel
                                ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 ring-2 ring-blue-400"
                                : isChk
                                ? "border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/30"
                                : "bg-background"
                            }`}
                          >
                            {/* Top row: product name (left, 1-line truncate) + remove (right) —
                                v2.10.165: single-line names keep each item slim
                                (full name on hover via title attr) */}
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                {/* v2.10.160: ✓ tally badge (Enter toggles it) */}
                                {isChk && (
                                  <span
                                    className="h-4 w-4 flex-shrink-0 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-black"
                                    title="Checked — press Enter (while selected) to undo"
                                  >
                                    ✓
                                  </span>
                                )}
                                <div className="text-xs font-medium leading-tight line-clamp-1 min-w-0" title={item.product.name}>
                                  {item.product.name}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <div className="text-[10px] text-muted-foreground whitespace-nowrap" title={`Unit price: ${formatMoney(unitPrice, currency)} / ${unitLabel(item.product.unit)}`}>
                                  @{formatMoney(unitPrice, currency)}
                                </div>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-5 w-5 text-red-600 hover:bg-red-50 flex-shrink-0"
                                  onClick={() => cart.removeItem(item.product.id)}
                                >
                                  <X className="w-3 h-3" />
                                </Button>
                              </div>
                            </div>
                            {/* Bottom row: per-item price buttons (left, only if applicable) + qty controls (middle) + line total (right) */}
                            <div className="flex items-center justify-between gap-2">
                              <div className="text-[10px] whitespace-nowrap flex-shrink-0">
                                {/* v2.10.74: Per-item price toggle buttons */}
                                {item.product.wholesalePrice > 0 && item.product.wholesalePrice !== item.product.salePrice ? (
                                  <div className="flex gap-0.5">
                                    <button
                                      className={`text-[9px] px-1 py-0.5 rounded ${unitPrice === item.product.salePrice ? "bg-emerald-600 text-white" : "bg-muted text-muted-foreground"}`}
                                      onClick={() => cart.setItemPrice(item.product.id, item.product.salePrice)}
                                    >
                                      Reg
                                    </button>
                                    <button
                                      className={`text-[9px] px-1 py-0.5 rounded ${unitPrice === item.product.wholesalePrice ? "bg-blue-600 text-white" : "bg-muted text-muted-foreground"}`}
                                      onClick={() => cart.setItemPrice(item.product.id, item.product.wholesalePrice)}
                                    >
                                      WS
                                    </button>
                                    {item.product.shopkeeperPrice > 0 && (
                                      <button
                                        className={`text-[9px] px-1 py-0.5 rounded ${unitPrice === item.product.shopkeeperPrice ? "bg-amber-600 text-white" : "bg-muted text-muted-foreground"}`}
                                        onClick={() => cart.setItemPrice(item.product.id, item.product.shopkeeperPrice)}
                                      >
                                        SK
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-muted-foreground">{unitLabel(item.product.unit)}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-1 flex-shrink-0">
                                <Button
                                  size="icon"
                                  variant="outline"
                                  className="h-5 w-5"
                                  onClick={() => {
                                    const step = isLooseUnit(item.product.unit) ? 0.5 : 1;
                                    // No stock limit on decrement — user can always reduce
                                    cart.decrementItem(item.product.id, step);
                                  }}
                                >
                                  <Minus className="w-3 h-3" />
                                </Button>
                                <CartItemQtyInput
                                  quantity={item.quantity}
                                  onSetQty={(qty) => cart.setQty(item.product.id, qty)}
                                  onEnter={() => {
                                    setQ("");
                                    setHighlightedIndex(-1);
                                    setTimeout(() => searchRef.current?.focus(), 50);
                                  }}
                                />
                                <Button
                                  size="icon"
                                  variant="outline"
                                  className="h-5 w-5"
                                  onClick={() => {
                                    const step = isLooseUnit(item.product.unit) ? 0.5 : 1;
                                    // v2.10.95: CRITICAL FIX — The + button had its OWN
                                    // stock check that ONLY looked at piece stock, ignoring
                                    // linked box stock. So pressing + when piece stock = 1
                                    // gave "Stock limit: only 1 pc available" even though
                                    // there were 9 sealed boxes (9×12=108 pieces) available.
                                    //
                                    // Now uses the same OPTIMISTIC approach as addToCart:
                                    // 1. If piece stock sufficient → allow (normal)
                                    // 2. If piece stock insufficient AND linked box found
                                    //    → check total → allow if total sufficient
                                    // 3. If piece stock insufficient AND linked box NOT found
                                    //    → ALLOW (optimistic — server auto-opens)
                                    // 4. Only block if we KNOW total is insufficient
                                    const pieceStock = item.product.stock || 0;
                                    const isBoxProduct = !!item.product.packBarcode && item.product.packQuantity > 0;
                                    if (isLooseUnit(item.product.unit)) {
                                      // Loose items — no stock check
                                      cart.incrementItem(item.product.id, step);
                                      return;
                                    }
                                    if (isBoxProduct) {
                                      // Box product — check box stock directly
                                      if (item.quantity + step > pieceStock) {
                                        toast.error(`Stock limit: only ${pieceStock} boxes available`);
                                        return;
                                      }
                                      cart.incrementItem(item.product.id, step);
                                      return;
                                    }
                                    // Piece product — check piece + linked box stock
                                    if (item.quantity + step <= pieceStock) {
                                      // Piece stock sufficient — allow
                                      cart.incrementItem(item.product.id, step);
                                      return;
                                    }
                                    // Piece stock insufficient — check linked box
                                    const linkedBoxProduct = products.find(
                                      (p) => p.packBarcode === item.product.barcode && p.packQuantity > 0
                                    );
                                    if (linkedBoxProduct) {
                                      const boxStock = linkedBoxProduct.stock || 0;
                                      const packQty = linkedBoxProduct.packQuantity || 0;
                                      const totalAvailable = pieceStock + (boxStock * packQty);
                                      if (item.quantity + step > totalAvailable) {
                                        toast.error(`Stock limit: only ${totalAvailable} ${unitLabel(item.product.unit)} available`);
                                        return;
                                      }
                                      // Total sufficient — allow (+ button auto-opens box on checkout)
                                      cart.incrementItem(item.product.id, step);
                                    } else {
                                      // v2.10.95: Linked box NOT in products list (stale/filtered)
                                      // → ALLOW (optimistic). Server will auto-open on checkout.
                                      cart.incrementItem(item.product.id, step);
                                    }
                                  }}
                                >
                                  <Plus className="w-3 h-3" />
                                </Button>
                              </div>
                              <div className="text-sm font-bold text-emerald-700 whitespace-nowrap flex-shrink-0 text-right">
                                {formatMoney(lineTotal, currency)}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </ScrollArea>

                  {/* v2.10.165: compact bottom controls (inputs h-8, removed the
                      duplicate "Items in cart" row — the header chip already
                      shows products · qty) so totals + Checkout ALWAYS fit. */}
                  <Separator className="flex-shrink-0" />

                  {/* linked shop card — shows customer name, ID, balance, last txn */}
                  {scannedCard && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 space-y-1.5 flex-shrink-0">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <CreditCard className="w-4 h-4 text-emerald-600" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">{scannedCard.name}</div>
                            <div className="text-xs text-muted-foreground">
                              ID: {scannedCard.customerId || scannedCard.cardNumber} • {scannedCard.type === "SHOP_KEEPER" ? "Shopkeeper" : scannedCard.type === "WHOLESALE" ? "Wholesale" : "Regular"}
                            </div>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-red-600 hover:bg-red-50"
                          onClick={() => {
                            setScannedCard(null);
                            setCardLastTxn(null);
                            cart.setSaleType("RETAIL");
                          }}
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                      {/* Balance display — green for advance, red for due, gray for zero */}
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">Balance:</span>
                        <span className={`font-bold ${
                          (scannedCard.balance || 0) > 0
                            ? "text-emerald-700"
                            : (scannedCard.balance || 0) < 0
                            ? "text-red-600"
                            : "text-muted-foreground"
                        }`}>
                          {(scannedCard.balance || 0) > 0
                            ? `Advance: Rs ${(scannedCard.balance || 0).toLocaleString()}`
                            : (scannedCard.balance || 0) < 0
                            ? `Due: Rs ${Math.abs(scannedCard.balance || 0).toLocaleString()}`
                            : "Rs 0 (no advance)"}
                        </span>
                      </div>
                      {/* v2.10.75: Items in cart for this customer */}
                      <div className="flex items-center justify-between text-xs bg-card/60 rounded px-2 py-1">
                        <span className="text-muted-foreground">Items in cart:</span>
                        <span className="font-bold text-emerald-800">
                          {cart.items.length} {cart.items.length === 1 ? "product" : "products"}
                          {" · "}
                          {totals.itemCount} {totals.itemCount === 1 ? "pc" : "pcs"}
                        </span>
                      </div>
                      {/* Last transaction */}
                      {cardLastTxn && (
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground">Last txn:</span>
                          <span className="font-medium">
                            {cardLastTxn.type} Rs {(cardLastTxn.amount || 0).toLocaleString()}
                            {cardLastTxn.createdAt && (
                              <span className="text-muted-foreground ml-1">
                                · {new Date(cardLastTxn.createdAt).toLocaleDateString("en-PK")}
                              </span>
                            )}
                          </span>
                        </div>
                      )}
                      {/* Discount hint — only if advance balance exists */}
                      {(scannedCard.balance || 0) > 0 ? (
                        <div className="text-[10px] text-emerald-700">
                          ✓ Discount allowed (customer has advance balance)
                        </div>
                      ) : (
                        <div className="text-[10px] text-amber-700">
                          ⚠ No discount (no advance balance — sale will add to customer's debt)
                        </div>
                      )}
                    </div>
                  )}

                  {/* customer */}
                  <div className="grid grid-cols-2 gap-1.5 flex-shrink-0">
                    <Input
                      placeholder="Customer name"
                      value={cart.customerName}
                      onChange={(e) =>
                        cart.setCustomer(e.target.value, cart.customerPhone)
                      }
                      className="h-8 text-xs"
                    />
                    <Input
                      placeholder="Phone"
                      value={cart.customerPhone}
                      onChange={(e) =>
                        cart.setCustomer(cart.customerName, e.target.value)
                      }
                      className="h-8 text-xs"
                    />
                  </div>

                  {/* discount + extra charges (v2.10.110) */}
                  <div className="grid grid-cols-2 gap-1.5 flex-shrink-0">
                    <div className="flex items-center gap-1">
                      <Label className="text-xs whitespace-nowrap">Discount</Label>
                      <Input
                        type="number"
                        value={cart.discount || ""}
                        onChange={(e) =>
                          cart.setDiscount(Number(e.target.value) || 0)
                        }
                        className="h-8"
                        placeholder="0"
                      />
                    </div>
                    {/* v2.10.110: Extra Charges input — manually add service
                        charges/fees to the cart total. Shows on the receipt
                        as a separate "Extra Charges" line.
                        User: "cart کے اندر ایکسٹرا چارجز کا ایک بٹن ایڈ کرو
                        اس چارجز علیحدہ خود سے لگانے ہوں تو وہ ایڈ کیا جا سکے
                        بل کے اندر اور رسید پر بھی انے چاہیے جو ٹوٹل کے اندر
                        ایڈ ہوں گے" */}
                    <div className="flex items-center gap-1">
                      <Label className="text-xs whitespace-nowrap text-amber-700">Extra</Label>
                      <Input
                        type="number"
                        value={cart.extraCharges || ""}
                        onChange={(e) =>
                          cart.setExtraCharges(Number(e.target.value) || 0)
                        }
                        className="h-8 border-amber-300"
                        placeholder="0"
                      />
                    </div>
                  </div>
                  {/* v2.10.110: Extra charges note (optional, only if extra > 0) */}
                  {(cart.extraCharges || 0) > 0 && (
                    <Input
                      value={cart.extraChargesNote}
                      onChange={(e) => cart.setExtraChargesNote(e.target.value)}
                      placeholder="Extra charges note (optional) — e.g. Delivery, Service fee"
                      className="h-7 text-xs border-amber-200 flex-shrink-0"
                    />
                  )}

                  {/* totals — v2.10.165: compact (duplicate item-count row
                      removed — the cart header chip shows products · qty) */}
                  <div className="space-y-0.5 text-sm flex-shrink-0">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Subtotal</span>
                      <span>{formatMoney(totals.subtotal, currency)}</span>
                    </div>
                    {taxEnabled && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Tax</span>
                        <span>{formatMoney(totals.taxTotal, currency)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Discount</span>
                      <span>-{formatMoney(totals.discount, currency)}</span>
                    </div>
                    {/* v2.10.110: Extra Charges line — added to total */}
                    {(totals.extraCharges || 0) > 0 && (
                      <div className="flex justify-between text-amber-700">
                        <span className="font-medium">
                          Extra Charges
                          {cart.extraChargesNote ? ` (${cart.extraChargesNote})` : ""}
                        </span>
                        <span className="font-bold">+{formatMoney(totals.extraCharges, currency)}</span>
                      </div>
                    )}
                    {/* v2.10.71: POS Service Tax */}
                    {posServiceTaxAmount > 0 && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Service Tax ({posServiceTaxPercent}%)</span>
                        <span>{formatMoney(posServiceTaxAmount, currency)}</span>
                      </div>
                    )}
                    <Separator />
                    <div className="flex justify-between text-base font-bold">
                      <span>Total{posServiceTaxAmount > 0 ? " (+Tax)" : ""}</span>
                      <span className="text-emerald-700">
                        {formatMoney(grandTotalWithServiceTax, currency)}
                      </span>
                    </div>
                  </div>

                  <Button
                    className="w-full bg-emerald-600 hover:bg-emerald-700 h-10 flex-shrink-0"
                    onClick={() => {
                      // If card linked, direct checkout (no payment dialog)
                      if (scannedCard) {
                        handleCheckout();
                      } else {
                        setCheckoutOpen(true);
                      }
                    }}
                  >
                    <CheckCircle2 className="w-5 h-5 mr-2" /> Checkout
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Quantity Prompt Dialog */}
      <Dialog open={qtyOpen} onOpenChange={(v) => { if (!v) { setQtyOpen(false); setQtyProduct(null); setTimeout(() => searchRef.current?.focus(), 100); } }}>
        <DialogContent className="max-w-xs" onPointerDownOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="text-lg">Enter Quantity</DialogTitle>
            <DialogDescription className="text-sm">
              {qtyProduct?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="bg-emerald-50 rounded-lg p-3 text-center">
              <div className="text-sm text-muted-foreground">Price per {qtyProduct ? unitLabel(qtyProduct.unit) : "unit"}</div>
              <div className="text-2xl font-bold text-emerald-700">
                {formatMoney(
                  qtyProduct
                    ? (cart.saleType === "WHOLESALE" && qtyProduct.wholesalePrice > 0
                      ? qtyProduct.wholesalePrice
                      : cart.saleType === "SHOPKEEPER" && qtyProduct.shopkeeperPrice > 0
                      ? qtyProduct.shopkeeperPrice
                      : qtyProduct.salePrice)
                    : 0,
                  currency
                )}
              </div>
            </div>
            <Input
              ref={qtyInputRef}
              type="number"
              min="0"
              step="0.01"
              value={qtyValue}
              onChange={(e) => setQtyValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  confirmQuantity();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setQtyOpen(false);
                  setQtyProduct(null);
                  setTimeout(() => searchRef.current?.focus(), 100);
                }
              }}
              autoFocus
              className="h-14 text-2xl text-center font-mono"
            />
            <div className="text-xs text-center text-muted-foreground">
              Press Enter to add • Escape to cancel
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* v2.10.50: Load Amount Dialog — for LOAD_COMPANY products */}
      <Dialog open={loadDialogOpen} onOpenChange={(v) => { if (!v) { setLoadDialogOpen(false); setLoadDialogProduct(null); setTimeout(() => searchRef.current?.focus(), 100); } }}>
        <DialogContent className="max-w-sm" onPointerDownOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="text-lg flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-emerald-600" /> Load Amount
            </DialogTitle>
            <DialogDescription className="text-sm">
              {loadDialogProduct?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="bg-emerald-50 rounded-lg p-3 text-center">
              <div className="text-sm text-muted-foreground">Available Balance</div>
              <div className="text-2xl font-bold text-emerald-700">
                {formatMoney(loadDialogProduct?.stock || 0, currency)}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <div className="text-sm font-medium">Load Amount *</div>
                <Input
                  type="number"
                  min="0"
                  value={loadAmount}
                  onChange={(e) => setLoadAmount(e.target.value)}
                  placeholder="e.g. 150"
                  autoFocus
                  className="h-12 text-xl text-center font-mono"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      confirmLoadAdd();
                    }
                  }}
                />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium">Extra Charges</div>
                <Input
                  type="number"
                  min="0"
                  value={loadCharges}
                  onChange={(e) => setLoadCharges(e.target.value)}
                  placeholder="0"
                  className="h-12 text-xl text-center font-mono"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      confirmLoadAdd();
                    }
                  }}
                />
              </div>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <div className="flex justify-between items-center">
                <span className="text-sm text-emerald-700">Total (Load + Charges):</span>
                <span className="text-xl font-bold text-emerald-700">
                  {formatMoney((parseFloat(loadAmount) || 0) + (parseFloat(loadCharges) || 0), currency)}
                </span>
              </div>
              <div className="text-xs text-emerald-600 mt-1">
                Balance after: {formatMoney(Math.max(0, (loadDialogProduct?.stock || 0) - (parseFloat(loadAmount) || 0) - (parseFloat(loadCharges) || 0)), currency)}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setLoadDialogOpen(false); setLoadDialogProduct(null); }}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={confirmLoadAdd}>
              Add to Cart
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v2.10.50: Wallet Transaction Dialog — for WALLET_ACCOUNT products */}
      <Dialog open={walletDialogOpen} onOpenChange={(v) => { if (!v) { setWalletDialogOpen(false); setWalletDialogProduct(null); setTimeout(() => searchRef.current?.focus(), 100); } }}>
        <DialogContent className="max-w-sm" onPointerDownOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="text-lg flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-emerald-600" /> Wallet Transaction
            </DialogTitle>
            <DialogDescription className="text-sm">
              {walletDialogProduct?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="bg-emerald-50 rounded-lg p-3 text-center">
              <div className="text-sm text-muted-foreground">Current Balance</div>
              <div className="text-2xl font-bold text-emerald-700">
                {formatMoney(walletDialogProduct?.stock || 0, currency)}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant={walletTxnType === "RECEIVE" ? "default" : "outline"}
                className={`h-12 ${walletTxnType === "RECEIVE" ? "bg-emerald-600 hover:bg-emerald-700" : "border-emerald-300 text-emerald-700"}`}
                onClick={() => { setWalletTxnType("RECEIVE"); setWalletCashTouched(false); setWalletCash(""); }}
              >
                ↓ RECEIVE
              </Button>
              <Button
                variant={walletTxnType === "SEND" ? "default" : "outline"}
                className={`h-12 ${walletTxnType === "SEND" ? "bg-rose-600 hover:bg-rose-700" : "border-rose-300 text-rose-700"}`}
                onClick={() => setWalletTxnType("SEND")}
              >
                ↑ SEND
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <div className="text-sm font-medium">
                  {walletTxnType === "RECEIVE" ? "Balance Received * — بیلنس ریسیو" : "Amount to Send * — بیلنس سینڈ"}
                </div>
                <Input
                  type="number"
                  min="0"
                  value={walletAmount}
                  onChange={(e) => setWalletAmount(e.target.value)}
                  placeholder="e.g. 5000"
                  autoFocus
                  className="h-12 text-xl text-center font-mono"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      confirmWalletAdd();
                    }
                  }}
                />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium">Extra Charges — ایکسٹرا</div>
                <Input
                  type="number"
                  min="0"
                  value={walletCharges}
                  onChange={(e) => setWalletCharges(e.target.value)}
                  placeholder="0"
                  className="h-12 text-xl text-center font-mono"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      confirmWalletAdd();
                    }
                  }}
                />
              </div>
            </div>
            {/* v2.10.164: RECEIVE → ask how much CASH to hand to the customer.
                User: "ایک چیز ایکسٹرا ایڈ کرنی ہے کہ کیش کتنا کسٹمر کو دینا
                ہے یہ بھی وہ پوچھے ہم سے ... بیلنس اور کیش کے درمیان جو فرق
                ہوگا وہ ہمارا پرافٹ ہوگا"
                Auto-fills with amount − charges until the user edits it. */}
            {walletTxnType === "RECEIVE" && (
              <div className="space-y-1">
                <div className="text-sm font-bold text-amber-700">
                  Cash to Customer * — کیش کتنا دینا ہے
                </div>
                <Input
                  type="number"
                  min="0"
                  value={
                    walletCashTouched
                      ? walletCash
                      : String(Math.max(0, (parseFloat(walletAmount) || 0) - (parseFloat(walletCharges) || 0)))
                  }
                  onChange={(e) => { setWalletCash(e.target.value); setWalletCashTouched(true); }}
                  placeholder="e.g. 4950"
                  className="h-12 text-xl text-center font-mono border-amber-400 focus-visible:ring-amber-400"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      confirmWalletAdd();
                    }
                  }}
                />
                <div className="text-[10px] text-muted-foreground text-center">
                  یہ کیش کسٹمر کو دیں گے — کیش ان ہینڈ سے کم ہوگا
                </div>
              </div>
            )}
            <div className={`rounded-lg border p-3 ${walletTxnType === "RECEIVE" ? "border-amber-300 bg-amber-50" : "border-emerald-200 bg-emerald-50"}`}>
              {(() => {
                const amt = parseFloat(walletAmount) || 0;
                const charges = parseFloat(walletCharges) || 0;
                if (walletTxnType === "SEND") {
                  return (
                    <>
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-emerald-700">Customer Pays — کیش لیں:</span>
                        <span className="text-xl font-bold text-emerald-700">
                          {formatMoney(amt + charges, currency)}
                        </span>
                      </div>
                      <div className="text-xs text-emerald-600 mt-1">
                        Balance after: {formatMoney((walletDialogProduct?.stock || 0) - amt, currency)} · Profit: {formatMoney(charges, currency)}
                      </div>
                      {amt > (walletDialogProduct?.stock || 0) && (
                        <div className="text-xs text-rose-600 font-medium mt-1">
                          ⚠ Insufficient balance! Only {formatMoney(walletDialogProduct?.stock || 0, currency)} available
                        </div>
                      )}
                    </>
                  );
                }
                const autoCash = Math.max(0, amt - charges);
                const typed = parseFloat(walletCash);
                const cashOut = walletCashTouched && !isNaN(typed) ? typed : autoCash;
                const profit = amt - cashOut;
                return (
                  <>
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-amber-800">Cash OUT of drawer — کیش جائے گا:</span>
                      <span className="text-xl font-bold text-amber-800">
                        {formatMoney(cashOut, currency)}
                      </span>
                    </div>
                    <div className="text-xs text-amber-700 mt-1">
                      Balance after: {formatMoney((walletDialogProduct?.stock || 0) + amt, currency)} · Profit: {formatMoney(profit, currency)}
                    </div>
                    {profit < 0 && (
                      <div className="text-xs text-rose-600 font-bold mt-1">
                        ⚠ Loss! Cash to customer is more than balance received
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setWalletDialogOpen(false); setWalletDialogProduct(null); }}>Cancel</Button>
            <Button
              className={walletTxnType === "RECEIVE" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700"}
              onClick={confirmWalletAdd}
            >
              {walletTxnType === "RECEIVE" ? "Add Receive to Cart" : "Add Send to Cart"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Checkout dialog — v2.10.97: SINGLE input for card search OR amount */}
      <Dialog open={checkoutOpen} onOpenChange={setCheckoutOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Payment</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {/* Total Bill display */}
            <div className="bg-emerald-50 rounded-lg p-4 text-center space-y-1">
              <div className="text-sm text-muted-foreground">Total Bill</div>
              <div className="text-3xl font-bold text-emerald-700">
                {formatMoney(grandTotalWithServiceTax, currency)}
              </div>
              {posServiceTaxAmount > 0 && (
                <div className="text-xs text-amber-700 bg-amber-50 rounded px-2 py-1 mt-2 space-y-0.5">
                  <div className="flex justify-between">
                    <span>Subtotal (incl. item tax):</span>
                    <span>{formatMoney(totals.total, currency)}</span>
                  </div>
                  <div className="flex justify-between font-bold">
                    <span>Service Tax ({posServiceTaxPercent}%):</span>
                    <span>+{formatMoney(posServiceTaxAmount, currency)}</span>
                  </div>
                </div>
              )}
            </div>

            {/* v2.10.164: WALLET CASH SUMMARY — when the cart has wallet
                transactions, show the REAL cash movement so the cashier
                knows exactly what to hand over / take from the customer.
                User: "بیلنس ریسیو کتنا کیا ہے اور پیسے کتنے دینے ہیں
                کسٹمر کو ... کیش ہمارے کیش ان ہینڈ سے کم ہوگا" */}
            {(() => {
              const walletCartItems = cart.items.filter(
                (i) => (i.product as any)._walletTxnType
              );
              if (walletCartItems.length === 0) return null;
              return (
                <div className="rounded-lg border-2 border-amber-300 bg-amber-50 p-3 space-y-1.5">
                  <div className="text-xs font-bold text-amber-800 flex items-center gap-1">
                    <CreditCard className="w-3.5 h-3.5" /> Wallet Transaction in this sale — والٹ ٹرانزیکشن
                  </div>
                  {walletCartItems.map((i) => {
                    const p = i.product as any;
                    const isReceive = p._walletTxnType === "RECEIVE";
                    const cash = Number(p._walletCash) || 0;
                    const principal = Number(p._walletPrincipal) || 0;
                    const profit = isReceive
                      ? principal - cash
                      : Number(p._walletCharges) || 0;
                    return (
                      <div key={i.product.id} className="text-xs bg-card rounded border border-amber-200 px-2 py-1.5 flex items-center justify-between gap-2">
                        <span className="font-medium truncate">{i.product.name}</span>
                        <span className={isReceive ? "text-rose-700 font-bold" : "text-emerald-700 font-bold"}>
                          {isReceive
                            ? `RECEIVE ${formatMoney(principal, currency)} → کسٹمر کو کیش دیں: ${formatMoney(cash, currency)}`
                            : `SEND ${formatMoney(principal, currency)} ← کسٹمر سے کیش لیں: ${formatMoney(cash, currency)}`}
                        </span>
                        <span className="text-amber-700 font-medium whitespace-nowrap">
                          ({profit >= 0 ? "منافع" : "نقصان"} {formatMoney(Math.abs(profit), currency)})
                        </span>
                      </div>
                    );
                  })}
                  <div className="text-[10px] text-amber-700">
                    کیش ان ہینڈ: RECEIVE پر کم ہوگا، SEND پر بڑھے گا — رپورٹ میں درست دکھے گا
                  </div>
                </div>
              );
            })()}

            {/* v2.10.97: TRULY SINGLE INPUT — user wants ONE field where they
                can EITHER type a card name (to link card) OR type amount (to
                pay cash). Not two inputs side by side — ONE input.

                User spec (5th time!):
                "ایک ہی جہاں پر ہم پیمنٹ لکھیں یا فعل کمپلیٹ کر لیں یا پھر
                کارڈ سرچ کر لیں"
                (ONE place where we write payment or complete sale or
                search card)

                How it works:
                - If input has LETTERS → search cards, show dropdown
                - If input is NUMBERS → treat as cash amount
                - If card selected → show card info, auto-deduct
                - If amount entered → show change, Complete Sale */}
            <div className="rounded-lg border-2 border-emerald-200 bg-emerald-50/30 p-3 space-y-2">
              {scannedCard ? (
                /* Card is linked → show card info full width */
                <div className="flex items-center justify-between rounded-lg border border-emerald-300 bg-emerald-50 p-2">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-emerald-600" />
                    <div>
                      <div className="text-sm font-medium">{scannedCard.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {scannedCard.cardNumber} • Balance: Rs {(scannedCard.balance || 0).toLocaleString()}
                      </div>
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" className="h-7 text-red-600" onClick={() => { setScannedCard(null); setCardLastTxn(null); cart.setSaleType("RETAIL"); setUnifiedInput(""); setPaidAmount(""); }}>
                    <X className="w-3 h-3" />
                  </Button>
                </div>
              ) : (
                /* v2.10.97: SINGLE INPUT — type card name OR amount */
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    ref={unifiedInputRef}
                    placeholder="Card name (Arshad) or amount (Rs 890)..."
                    value={unifiedInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setUnifiedInput(val);
                      // v2.10.100: Reset highlight when input changes
                      setCardHighlightIdx(-1);
                      // If input is numeric (or empty) → treat as amount
                      if (val === "" || /^\d+$/.test(val)) {
                        setPaidAmount(val);
                        setCardSearch(""); // clear card search
                      } else {
                        // Input has letters → treat as card search
                        setCardSearch(val);
                        setPaidAmount(""); // clear amount
                      }
                    }}
                    onKeyDown={(e) => {
                      // v2.10.100: Arrow navigation through card search results
                      const isCardSearch = unifiedInput && cardSearchResults.length > 0 && !/^\d+$/.test(unifiedInput);

                      if (isCardSearch && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                        e.preventDefault();
                        if (e.key === "ArrowDown") {
                          setCardHighlightIdx((prev) =>
                            prev < 0 ? 0 : Math.min(prev + 1, cardSearchResults.length - 1)
                          );
                        } else {
                          setCardHighlightIdx((prev) =>
                            prev <= 0 ? cardSearchResults.length - 1 : prev - 1
                          );
                        }
                        return;
                      }

                      if (e.key === "Enter") {
                        e.preventDefault();
                        // If numeric → complete sale
                        if (unifiedInput && /^\d+$/.test(unifiedInput)) {
                          handleCheckout();
                          return;
                        }
                        // v2.10.100: If card search results showing → select highlighted (or first)
                        if (isCardSearch) {
                          const idx = cardHighlightIdx >= 0 && cardHighlightIdx < cardSearchResults.length
                            ? cardHighlightIdx
                            : 0;
                          const c = cardSearchResults[idx];
                          if (c) {
                            setScannedCard(c);
                            setCardSearch("");
                            setUnifiedInput("");
                            setCardHighlightIdx(-1);
                            if (c.type === "SHOP_KEEPER") cart.setSaleType("SHOPKEEPER");
                            else if (c.type === "WHOLESALE") cart.setSaleType("WHOLESALE");
                            else cart.setSaleType("RETAIL");
                            fetch(`/api/cards/${c.id}/transactions?limit=1`, { cache: "no-store" })
                              .then(r => r.json())
                              .then(d => setCardLastTxn(d.transactions?.[0] || null))
                              .catch(() => {});
                          }
                        }
                      }
                    }}
                    className="pl-10 h-12 text-base font-medium"
                    autoFocus
                  />
                  {/* Card search dropdown — shows when typing letters.
                      v2.10.100: First result is auto-highlighted. User can
                      press Enter to select it, or use ↑↓ to navigate. */}
                  {cardSearch && cardSearchResults.length > 0 && (
                    <div className="absolute z-50 mt-1 w-full max-h-40 overflow-y-auto rounded-lg border bg-card shadow-lg">
                      {cardSearchResults.map((c: any, idx: number) => (
                        <button
                          key={c.id}
                          // v2.10.100: Highlight selected result (first by default)
                          className={`w-full text-left px-3 py-2 border-b last:border-0 transition-colors ${
                            idx === cardHighlightIdx || (cardHighlightIdx < 0 && idx === 0)
                              ? "bg-emerald-100 border-emerald-300"
                              : "hover:bg-emerald-50"
                          }`}
                          onMouseEnter={() => setCardHighlightIdx(idx)}
                          onClick={() => {
                            setScannedCard(c);
                            setCardSearch("");
                            setUnifiedInput("");
                            setCardHighlightIdx(-1);
                            setPaidAmount("");
                            if (c.type === "SHOP_KEEPER") cart.setSaleType("SHOPKEEPER");
                            else if (c.type === "WHOLESALE") cart.setSaleType("WHOLESALE");
                            else cart.setSaleType("RETAIL");
                            fetch(`/api/cards/${c.id}/transactions?limit=1`, { cache: "no-store" })
                              .then(r => r.json())
                              .then(d => setCardLastTxn(d.transactions?.[0] || null))
                              .catch(() => {});
                          }}
                        >
                          <div className="text-sm font-medium">{c.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {c.cardNumber} • Bal: Rs {(c.balance || 0).toLocaleString()}
                          </div>
                        </button>
                      ))}
                      {/* v2.10.100: Hint at bottom of dropdown */}
                      <div className="px-3 py-1 text-[10px] text-muted-foreground bg-muted/30 border-t">
                        ↑↓ navigate • Enter select • {cardSearchResults.length} result(s)
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Payment method buttons — only if no card linked */}
              {!scannedCard && (
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { v: "CASH", label: "Cash", icon: Banknote },
                    { v: "CARD", label: "Card", icon: CreditCard },
                    { v: "MOBILE", label: "Mobile", icon: Smartphone },
                  ].map((m) => {
                    const Icon = m.icon;
                    return (
                      <button
                        key={m.v}
                        onClick={() => cart.setPaymentMethod(m.v as any)}
                        className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg border-2 transition-colors text-xs ${
                          cart.paymentMethod === m.v
                            ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                            : "border-border hover:bg-muted"
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Card linked message */}
              {scannedCard && (
                <div className="text-[10px] text-emerald-700 text-center bg-emerald-50 rounded py-1">
                  ✓ Rs {formatMoney(grandTotalWithServiceTax, currency)} auto-deduct from card • Press Enter to complete
                </div>
              )}

              {/* Change / Balance Due display
                  v2.10.147: Made MUCH bigger and bolder so it's visible from
                    distance. User: "جو بقایا چینج اتا ہے وہ بہت چھوٹا لکھا
                    ہوا ہے اسے تھوڑا سا بولڈ کرو اور بڑا کرو تاکہ وعدہ طور پر
                    نظر ا سکے" */}
              {Number(paidAmount) > 0 && change >= 0 && (
                <div className="flex justify-between items-center bg-emerald-100 rounded-lg p-3 border-2 border-emerald-300">
                  <span className="text-sm font-bold text-emerald-800">Change — واپسی</span>
                  <span className="text-3xl font-black text-emerald-700 tabular-nums">
                    {formatMoney(change, currency)}
                  </span>
                </div>
              )}
              {Number(paidAmount) > 0 && change < 0 && (
                <div className="flex justify-between items-center bg-red-50 rounded-lg p-3 border-2 border-red-300">
                  <span className="text-sm font-bold text-red-700">Balance Due — بقایا</span>
                  <span className="text-3xl font-black text-red-700 tabular-nums">
                    {formatMoney(balanceDue, currency)}
                  </span>
                </div>
              )}

              {/* v2.10.146: Denomination breakdown — how to give back change
                  in Pakistani notes and coins.
                  User: "بقایا کون سا لوٹ کیسے دیں گے ... پاکستان میں پانچ ہزار
                  ایک ہزار 500 50 20 10 اور پانچ تین دو اور ایک کے سکے موجود ہیں" */}
              {Number(paidAmount) > 0 && change > 0 && (() => {
                const breakdown = calculateDenominationBreakdown(change);
                if (breakdown.length === 0) return null;
                return (
                  <div className="bg-blue-50 rounded-lg p-2 border border-blue-200">
                    <div className="text-[10px] font-bold text-blue-800 mb-1.5 text-center">
                      Change Breakdown — لوٹ کی تفصیل
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {breakdown.map((d) => (
                        <div key={d.value} className="flex justify-between items-center text-[10px] bg-card rounded px-1.5 py-1 border border-blue-100">
                          <span className="text-muted-foreground">
                            {d.label}
                            <span className="text-[8px] ml-0.5">({d.type === "coin" ? "سکہ" : "نوٹ"})</span>
                          </span>
                          <span className="font-bold text-blue-700">× {d.count}</span>
                        </div>
                      ))}
                    </div>
                    <div className="text-[9px] text-blue-600 mt-1 text-center">
                      Total: {breakdown.reduce((s, d) => s + d.value * d.count, 0).toLocaleString("en-PK")} Rs
                    </div>
                  </div>
                );
              })()}

              {/* v2.10.147: Removed the quick amount buttons (500/1000/2000/5000
                  and ↑100/↑500/↑1000). User said: "جو نیچے رقم 500 ہزار جو رقم
                  انپٹ کے لیے لکھی ہوئی ہے اسے ختم کر کے اس کی جگہ اسے بڑا کر دو"
                  — remove the amount buttons below and make the change display
                  bigger in their place. The change display is now text-3xl
                  font-black (much bigger and bolder than before).
                  The cashier can still type any amount directly in the input
                  field above, and the "Exact" button is kept for convenience. */}
              {!scannedCard && (
                <div className="grid grid-cols-1 gap-1.5">
                  <Button variant="default" size="sm" className="bg-emerald-600 hover:bg-emerald-700 h-9"
                    onClick={() => { setPaidAmount(grandTotalWithServiceTax.toString()); setUnifiedInput(grandTotalWithServiceTax.toString()); }}>
                    Exact — {formatMoney(grandTotalWithServiceTax, currency)}
                  </Button>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCheckoutOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={handleCheckout} disabled={submitting}>
              {submitting ? "Processing..." : "Complete Sale"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receipt dialog */}
      <Receipt
        sale={lastSale}
        settings={settings}
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        onEdit={handleEditSale}
      />

      {/* Return / Refund dialog */}
      <ReturnDialog
        open={returnOpen}
        onOpenChange={setReturnOpen}
        currency={currency}
        // v2.10.108: After a return, follow the same recovery pattern as
        // Edit Sale: clear ALL dialog states, reload products, and refocus
        // the search bar after a 300ms delay (so the dialog overlay has
        // time to fully unmount before we try to focus the search input).
        onReturned={() => {
          loadProducts();
          // Clear ALL dialog states in case any overlay got stuck
          setCheckoutOpen(false);
          setReceiptOpen(false);
          setLastSale(null);
          setCalcOpen(false);
          setQtyOpen(false);
          setLoadDialogOpen(false);
          setWalletDialogOpen(false);
          // 300ms focus restoration — same as v2.10.101 Edit Sale fix
          setTimeout(() => {
            if (searchRef.current) {
              searchRef.current.disabled = false;
              searchRef.current.readOnly = false;
              searchRef.current.focus();
              searchRef.current.select();
            }
          }, 300);
        }}
      />

      {/* v2.10.106: Purchase dialog — record stock purchases */}
      <Dialog open={purchaseDialogOpen} onOpenChange={(v) => {
        if (!v) { setPurchaseDialogOpen(false); setPurchaseAmount(""); setPurchaseDescription(""); setTimeout(() => searchRef.current?.focus(), 50); }
      }}>
        <DialogContent className="max-w-sm" onPointerDownOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="text-lg flex items-center gap-2">
              <Package className="w-5 h-5 text-blue-600" />
              Purchase — پرچیز
            </DialogTitle>
            <DialogDescription className="text-sm">
              Record a stock purchase (buying inventory)
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="bg-blue-50 rounded-lg p-3 text-center">
              <div className="text-sm text-muted-foreground">Purchase Amount</div>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={purchaseAmount}
                onChange={(e) => setPurchaseAmount(e.target.value)}
                placeholder="e.g. 5000"
                autoFocus
                className="h-14 text-2xl text-center font-mono font-bold"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSavePurchase();
                  }
                }}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-sm">Description (optional)</Label>
              <Input
                value={purchaseDescription}
                onChange={(e) => setPurchaseDescription(e.target.value)}
                placeholder="e.g. 5 boxes of eggs from vendor"
                className="h-9 text-sm"
              />
            </div>
            <div className="text-xs text-muted-foreground text-center">
              This will be recorded as a purchase expense and shown in Reports.
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setPurchaseDialogOpen(false); setPurchaseAmount(""); setPurchaseDescription(""); }}>Cancel</Button>
            <Button
              className="bg-blue-600 hover:bg-blue-700"
              disabled={purchaseSaving || !purchaseAmount || Number(purchaseAmount) <= 0}
              onClick={handleSavePurchase}
            >
              {purchaseSaving ? "Saving..." : "Save Purchase"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v2.10.108: Cash In dialog — opening cash / cash close
          v2.10.111: Simplified per user request:
            "کیش ان یہاں پر بٹن ہے اس کے اندر ہی کیش اوپننگ اور کیش کلوز
             کا دو بٹن بناؤ کیش اوپننگ جب دکان اوپن ہو اور کیش کلوز یعنی
             جب دکان ہم بند کریں"
            (The Cash In button is here. Inside it, make two buttons:
            Cash Opening (when shop opens) and Cash Close (when shop closes).)
          So the dialog now has TWO buttons inside: Cash Opening + Cash Close.
          - Cash Opening → records OPENING cash (replaces any previous
            opening cash for today)
          - Cash Close → records CASH_OUT (end-of-day cash withdrawal /
            close-out). Treated as cash removed from drawer.
          Both record a CashEntry via /api/cash-entries POST.
          The CASH_IN type is no longer exposed in UI (kept in API for
          backward compat). */}
      <Dialog open={cashInDialogOpen} onOpenChange={(v) => {
        if (!v) {
          setCashInDialogOpen(false);
          setCashInAmount("");
          setCashInDescription("");
          setTimeout(() => searchRef.current?.focus(), 50);
        }
      }}>
        <DialogContent className="max-w-sm" onPointerDownOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="text-lg flex items-center gap-2">
              <Banknote className="w-5 h-5 text-emerald-600" />
              Cash Drawer — کیش دراور
            </DialogTitle>
            <DialogDescription className="text-sm">
              Choose: Opening cash (صبح) or Cash Close (شام)
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {/* v2.10.111: TWO buttons inside Cash In dialog */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setCashInType("OPENING");
                  setCashInDescription("");
                }}
                className={`px-3 py-3 rounded-md text-sm font-bold border-2 transition-all flex flex-col items-center gap-1 ${
                  cashInType === "OPENING"
                    ? "border-emerald-500 bg-emerald-100 text-emerald-800"
                    : "border-muted hover:bg-muted/50 text-muted-foreground"
                }`}
              >
                <Banknote className="w-5 h-5" />
                <div>Cash Opening</div>
                <div className="text-[10px] opacity-80">صبح — دکان کھلتے وقت</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCashInType("CASH_OUT");
                  setCashInDescription("End-of-day cash close");
                }}
                className={`px-3 py-3 rounded-md text-sm font-bold border-2 transition-all flex flex-col items-center gap-1 ${
                  cashInType === "CASH_OUT"
                    ? "border-rose-500 bg-rose-100 text-rose-800"
                    : "border-muted hover:bg-muted/50 text-muted-foreground"
                }`}
              >
                <Banknote className="w-5 h-5" />
                <div>Cash Close</div>
                <div className="text-[10px] opacity-80">شام — دکان بند کرتے وقت</div>
              </button>
            </div>
            <div className={`rounded-lg p-3 text-center ${
              cashInType === "OPENING" ? "bg-emerald-50" : "bg-rose-50"
            }`}>
              <div className="text-sm text-muted-foreground">
                {cashInType === "OPENING"
                  ? "Opening Cash (today) — صبح کا کیش"
                  : "Cash Close — شام کا کیش دراور سے نکالنا"}
              </div>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={cashInAmount}
                onChange={(e) => setCashInAmount(e.target.value)}
                placeholder="e.g. 5000"
                autoFocus
                className="h-14 text-2xl text-center font-mono font-bold"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSaveCashIn();
                  }
                }}
              />
              {cashInType === "OPENING" && (
                <div className="text-[10px] text-muted-foreground mt-1">
                  Replaces any previous opening cash for today
                </div>
              )}
            </div>
            <div className="space-y-1">
              <Label className="text-sm">Description (optional)</Label>
              <Input
                value={cashInDescription}
                onChange={(e) => setCashInDescription(e.target.value)}
                placeholder={cashInType === "OPENING" ? "e.g. Morning opening cash" : "e.g. End of day"}
                className="h-9 text-sm"
              />
            </div>
            <div className="text-xs text-muted-foreground text-center">
              {cashInType === "OPENING"
                ? "Sets today's starting cash. Shows in Reports under 'Total Cash in Hand'."
                : "Records end-of-day cash drawer. Reduces Cash in Hand in Reports."}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setCashInDialogOpen(false);
              setCashInAmount("");
              setCashInDescription("");
            }}>Cancel</Button>
            <Button
              className={
                cashInType === "OPENING"
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : "bg-rose-600 hover:bg-rose-700"
              }
              disabled={cashInSaving || !cashInAmount || Number(cashInAmount) <= 0}
              onClick={handleSaveCashIn}
            >
              {cashInSaving ? "Saving..." : `Save ${cashInType === "OPENING" ? "Opening" : "Cash Close"}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v2.10.111: Bill Payment dialog — quick bill collection
          v2.10.112: Added "Add More Bill" support — customer can bring
          multiple bills. Each bill has its own category + amount + charges.
          Bottom shows totals (total bill amount, total charges, total
          received) + the CHANGE/DUE in BOLD + LARGE font.
          User: "اگر ایک کسٹمر ایک سے زیادہ بل لے کے ا جاتا ہے پانچ
          لے کے ا جاتا ہے تو ایڈ مور بل کا اپشن ایک ایڈ کرو تاکہ ایک
          بل پھر دوسرا پھر تیسرا پھر چوتھا بل ایڈ کر کے لاسٹ پہ اس کی
          ٹوٹل رقم اور ٹوٹل چارجز ایکسٹرا کتنے ہیں ٹوٹل رسیو کتنے ہیں
          اور بقایا کتنے ہیں جو چینج ہے اس سے تھوڑا سا بولڈ کرو اور
          بڑا کرو تاکہ چینج صحیح نظر ا سکے" */}
      <Dialog open={billPayDialogOpen} onOpenChange={(v) => {
        if (!v) {
          setBillPayDialogOpen(false);
          setBillItems([{ category: "electricity", amount: "", charges: "" }]);
          setBillPayReceived("");
          setBillPayCustomer("");
          setTimeout(() => searchRef.current?.focus(), 50);
        }
      }}>
        <DialogContent className="max-w-lg" onPointerDownOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="text-lg flex items-center gap-2">
              <FileText className="w-5 h-5 text-amber-600" />
              Bill Payment — بل پیمنٹ
            </DialogTitle>
            <DialogDescription className="text-sm">
              Collect one or more bills from a customer (electricity / gas / water / internet)
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {/* Customer name (shared across all bills) */}
            <div className="space-y-1">
              <Label className="text-xs">Customer Name — گاہک کا نام (optional)</Label>
              <Input
                value={billPayCustomer}
                onChange={(e) => setBillPayCustomer(e.target.value)}
                placeholder="Optional"
                className="h-9 text-sm"
              />
            </div>

            {/* Bills list — each row has category + amount + charges + remove */}
            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
              {billItems.map((bill, idx) => (
                <div key={idx} className="rounded-lg border border-amber-200 bg-amber-50/50 p-2 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-800">Bill #{idx + 1}</span>
                    {billItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setBillItems(prev => prev.filter((_, i) => i !== idx));
                        }}
                        className="text-rose-500 hover:bg-rose-100 rounded p-1"
                        title="Remove this bill"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    <select
                      value={bill.category}
                      onChange={(e) => {
                        setBillItems(prev => prev.map((b, i) =>
                          i === idx ? { ...b, category: e.target.value } : b
                        ));
                      }}
                      className="rounded-md border px-2 py-1 text-xs h-9"
                    >
                      <option value="electricity">بجلی</option>
                      <option value="gas">گیس</option>
                      <option value="water">پانی</option>
                      <option value="internet">انٹرنیٹ</option>
                      <option value="other">دوسری</option>
                    </select>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={bill.amount}
                      onChange={(e) => {
                        setBillItems(prev => prev.map((b, i) =>
                          i === idx ? { ...b, amount: e.target.value } : b
                        ));
                      }}
                      placeholder="Bill"
                      autoFocus={idx === 0}
                      // v2.10.120: Ref for auto-focus + arrow key navigation
                      ref={(el) => { billInputRefs.current[idx] = el; }}
                      className="h-9 text-sm text-center font-mono font-bold border-amber-300"
                      onKeyDown={(e) => {
                        // v2.10.120: Arrow key navigation
                        // Right arrow = Tab (next field)
                        // Left arrow = Shift+Tab (previous field)
                        // Home = first bill amount input
                        if (e.key === "ArrowRight") {
                          e.preventDefault();
                          // Move to charges input of same row
                          const charges = (e.target as HTMLElement).closest("div")?.parentElement?.querySelector('input[name="bill-charges-' + idx + '"]') as HTMLInputElement;
                          charges?.focus();
                        } else if (e.key === "ArrowLeft") {
                          e.preventDefault();
                          // Move to previous input (charges of previous row, or amount of same row if idx > 0)
                          if (idx > 0) {
                            const prevCharges = document.querySelector('input[name="bill-charges-' + (idx - 1) + '"]') as HTMLInputElement;
                            prevCharges?.focus();
                          }
                        } else if (e.key === "Home") {
                          e.preventDefault();
                          billInputRefs.current[0]?.focus();
                          billInputRefs.current[0]?.select();
                        } else if (e.key === "Enter") {
                          e.preventDefault();
                          // Move focus to charges input of same row
                          const next = (e.target as HTMLElement).closest("div")?.parentElement?.querySelector('input[name="bill-charges-' + idx + '"]') as HTMLInputElement;
                          next?.focus();
                        }
                      }}
                    />
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      name={"bill-charges-" + idx}
                      value={bill.charges}
                      onChange={(e) => {
                        setBillItems(prev => prev.map((b, i) =>
                          i === idx ? { ...b, charges: e.target.value } : b
                        ));
                      }}
                      placeholder="Charges"
                      className="h-9 text-sm text-center font-mono font-bold border-amber-300"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          // If last row, focus received input; else focus next row's amount
                          if (idx === billItems.length - 1) {
                            const receivedInput = document.querySelector('input[name="bill-received"]') as HTMLInputElement;
                            receivedInput?.focus();
                          } else {
                            const nextRow = document.querySelectorAll('input[type="number"]')[idx * 2 + 2] as HTMLInputElement;
                            nextRow?.focus();
                          }
                        }
                      }}
                    />
                  </div>
                  <div className="text-[10px] text-muted-foreground text-right">
                    Subtotal: {formatMoney((Number(bill.amount) || 0) + (Number(bill.charges) || 0), currency)}
                  </div>
                </div>
              ))}
            </div>

            {/* Add More Bill button */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const newIdx = billItems.length;
                setBillItems(prev => [...prev, { category: "electricity", amount: "", charges: "" }]);
                // v2.10.120: Auto-focus the new bill's amount input
                setTimeout(() => {
                  billInputRefs.current[newIdx]?.focus();
                  billInputRefs.current[newIdx]?.select();
                }, 100);
              }}
              className="w-full border-amber-400 text-amber-700 hover:bg-amber-50 border-dashed"
            >
              <Plus className="w-4 h-4 mr-1" /> Add More Bill — ایک اور بل ایڈ کریں
            </Button>

            {/* Totals row — Total Bill Amount + Total Charges + Grand Total */}
            {(() => {
              const validBills = billItems.filter(b => Number(b.amount) > 0);
              const totalBillAmount = validBills.reduce((s, b) => s + Number(b.amount), 0);
              const totalCharges = validBills.reduce((s, b) => s + (Number(b.charges) || 0), 0);
              const grandTotal = totalBillAmount + totalCharges;
              const received = Number(billPayReceived) || grandTotal;
              const change = received > grandTotal ? received - grandTotal : 0;
              const due = received < grandTotal ? grandTotal - received : 0;
              return (
                <>
                  <div className="grid grid-cols-3 gap-2 rounded-lg border-2 border-amber-300 bg-amber-50 p-2">
                    <div className="text-center">
                      <div className="text-[10px] text-blue-700 font-medium">Total Bill — بل</div>
                      <div className="text-base font-bold text-blue-800">{formatMoney(totalBillAmount, currency)}</div>
                    </div>
                    <div className="text-center">
                      <div className="text-[10px] text-amber-700 font-medium">Total Charges — منافع</div>
                      <div className="text-base font-bold text-amber-800">{formatMoney(totalCharges, currency)}</div>
                    </div>
                    <div className="text-center">
                      <div className="text-[10px] text-emerald-700 font-medium">Grand Total — کل</div>
                      <div className="text-base font-bold text-emerald-800">{formatMoney(grandTotal, currency)}</div>
                    </div>
                  </div>

                  {/* Received input — what customer paid */}
                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-violet-700">Total Received — موصول (Enter to save)</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      name="bill-received"
                      value={billPayReceived}
                      onChange={(e) => setBillPayReceived(e.target.value)}
                      placeholder={`auto: ${formatMoney(grandTotal, currency)}`}
                      className="h-12 text-base text-center font-mono font-bold border-violet-300"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleSaveBillPay();
                        }
                      }}
                    />
                  </div>

                  {/* CHANGE / DUE — BOLD + LARGE per user request */}
                  <div className={`rounded-lg border-2 p-3 text-center ${
                    change > 0 ? "border-emerald-500 bg-emerald-50"
                    : due > 0 ? "border-rose-500 bg-rose-50"
                    : "border-border bg-muted"
                  }`}>
                    <div className="text-xs text-muted-foreground mb-1">
                      {change > 0 ? "Change to give customer — گاہک کو واپس"
                       : due > 0 ? "Customer still owes — بقایا"
                       : "Exact payment — بالکل ٹھیک"}
                    </div>
                    <div className={`text-3xl font-bold ${
                      change > 0 ? "text-emerald-700"
                      : due > 0 ? "text-rose-700"
                      : "text-foreground"
                    }`}>
                      {change > 0 ? "+" : due > 0 ? "−" : ""}
                      {formatMoney(change > 0 ? change : due, currency)}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setBillPayDialogOpen(false);
              setBillItems([{ category: "electricity", amount: "", charges: "" }]);
              setBillPayReceived("");
              setBillPayCustomer("");
            }}>Cancel</Button>
            <Button
              className="bg-amber-600 hover:bg-amber-700"
              disabled={billPaySaving || !billItems.some(b => Number(b.amount) > 0)}
              onClick={handleSaveBillPay}
            >
              {billPaySaving ? "Saving..." : `Save ${billItems.filter(b => Number(b.amount) > 0).length} Bill(s)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CalculatorDialog open={calcOpen} onOpenChange={setCalcOpen} />
    </div>
  );
}

/* ----------------------------- Return Dialog ----------------------------- */

interface ReturnDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currency: string;
  onReturned?: () => void;
}

// ─── v2.10.13: CartItemQtyInput ──────────────────────────────────────────
// Separate component to handle decimal quantity input properly.
// Uses local string state so the user can type "0." then "3" → "0.3"
// without React resetting the field to "0" on each keystroke.
function CartItemQtyInput({
  quantity,
  onSetQty,
  onEnter,
}: {
  quantity: number;
  onSetQty: (qty: number) => void;
  onEnter?: () => void;
}) {
  // Local string state mirrors the input so user can type decimals freely
  const [inputValue, setInputValue] = React.useState<string>(String(quantity));

  // Sync from external changes (e.g. +/- buttons, programmatic updates)
  React.useEffect(() => {
    const currentNum = Number(inputValue);
    // Only update if external value is significantly different
    if (!isNaN(currentNum) && Math.abs(currentNum - quantity) > 0.001) {
      setInputValue(String(quantity));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quantity]);

  return (
    <Input
      className="h-5 w-12 text-center px-1 text-[11px]"
      value={inputValue}
      inputMode="decimal"
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const raw = e.target.value;
        // Allow: empty, "0", "0.", "0.3", "1.25", "12.5", etc.
        if (raw === "" || /^\d*\.?\d*$/.test(raw)) {
          setInputValue(raw);
          const v = Number(raw);
          if (!isNaN(v) && v >= 0) {
            onSetQty(v);
          }
        }
      }}
      onBlur={() => {
        // On blur, normalize the value (remove trailing dot, etc.)
        const v = Number(inputValue);
        if (isNaN(v) || v <= 0) {
          onSetQty(1);
          setInputValue("1");
        } else {
          setInputValue(String(v));
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          // Commit value and trigger Enter callback
          const v = Number(inputValue);
          if (!isNaN(v) && v > 0) {
            onSetQty(v);
            setInputValue(String(v));
          }
          onEnter?.();
        }
      }}
    />
  );
}

function ReturnDialog({
  open,
  onOpenChange,
  currency,
  onReturned,
}: ReturnDialogProps) {
  const [invoiceNo, setInvoiceNo] = React.useState("");
  const [searching, setSearching] = React.useState(false);
  const [sale, setSale] = React.useState<any>(null);
  const [notFound, setNotFound] = React.useState(false);
  const [returning, setReturning] = React.useState(false);
  // Track which item IDs are selected for return
  const [selectedItemIds, setSelectedItemIds] = React.useState<string[]>([]);

  function reset() {
    setInvoiceNo("");
    setSale(null);
    setNotFound(false);
    setSearching(false);
    setReturning(false);
    setSelectedItemIds([]);
  }

  React.useEffect(() => {
    if (!open) {
      const t = setTimeout(reset, 200);
      return () => clearTimeout(t);
    }
  }, [open]);

  // When sale is loaded, select ALL items by default (user can deselect)
  React.useEffect(() => {
    if (sale?.items) {
      setSelectedItemIds(sale.items.map((it: any) => it.id));
    } else {
      setSelectedItemIds([]);
    }
  }, [sale]);

  function toggleItem(itemId: string) {
    setSelectedItemIds(prev =>
      prev.includes(itemId)
        ? prev.filter(id => id !== itemId)
        : [...prev, itemId]
    );
  }

  async function findSale() {
    const q = invoiceNo.trim();
    if (!q) {
      toast.error("Enter an invoice number");
      return;
    }
    setSearching(true);
    setSale(null);
    setNotFound(false);
    try {
      const res = await fetch(
        `/api/sales?q=${encodeURIComponent(q)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      const list: any[] = data.sales || [];
      const needle = q.toLowerCase();
      const match =
        list.find((s) => s.invoiceNo === q) ||
        list.find((s) => s.invoiceNo?.toLowerCase() === needle) ||
        list.find((s) => s.invoiceNo?.toLowerCase().includes(needle));
      if (match) {
        setSale(match);
      } else {
        setNotFound(true);
      }
    } catch {
      toast.error("Failed to search sales");
    } finally {
      setSearching(false);
    }
  }

  async function returnSelected() {
    if (!sale) return;
    if (selectedItemIds.length === 0) {
      toast.error("Select at least one item to return");
      return;
    }
    setReturning(true);
    try {
      const res = await fetch(`/api/sales/${sale.id}/return`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: selectedItemIds.length === sale.items.length ? "Full return" : "Partial return",
          itemIds: selectedItemIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = (data.error || "").toLowerCase();
        if (msg.includes("already")) {
          toast.error("This sale has already been returned");
          setSale({ ...sale, status: "RETURNED" });
        } else {
          toast.error(data.error || "Return failed");
        }
        setReturning(false);
        return;
      }
      const msg = data.isFullReturn
        ? "Sale returned successfully. All items restocked."
        : `Partial return done. ${data.itemsReturned} of ${data.itemsTotal} items returned. Refund: Rs ${data.refundAmount?.toLocaleString()}`;
      toast.success(msg);

      // v2.10.108: FIX — App hangs after return (clicks don't work anywhere).
      // Same root cause as v2.10.91 Edit Sale hang: state updates fire
      // synchronously, causing React to render the dialog WHILE the parent
      // reloads products → UI freeze. The pattern that fixed Edit Sale:
      //   1. Close dialog FIRST (so overlay goes away immediately)
      //   2. Defer onReturned + reset to a setTimeout (lets React settle)
      //   3. The parent's loadProducts is called from onReturned, which
      //      itself has internal debouncing — but we add a 300ms search
      //      bar refocus delay in the parent to ensure focus is restored
      //      after the dialog overlay is gone.
      onOpenChange(false);
      setTimeout(() => {
        onReturned?.();
        reset();
      }, 100);
    } catch {
      toast.error("Network error");
    } finally {
      setReturning(false);
    }
  }

  const alreadyReturned = sale?.status === "RETURNED";
  const selectedRefundAmount = sale?.items
    ? sale.items
        .filter((it: any) => selectedItemIds.includes(it.id))
        .reduce((sum: number, it: any) => sum + (it.lineTotal || 0), 0)
    : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Return / Refund Sale</DialogTitle>
          <DialogDescription>
            Scan the receipt barcode OR enter the invoice number. Select items to return.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="return-invoice">
              Invoice Number or Scan Receipt Barcode
            </Label>
            <div className="flex gap-2">
              <Input
                id="return-invoice"
                // v2.10.46: Removed data-barcode-input="true" — it was
                // preventing manual typing into this field. The barcode
                // scanner hook uses this attribute to decide "always capture
                // scanner input here", which calls preventDefault on every
                // character → user can't type.
                // Scanner input still works because the hook detects fast
                // input sequences automatically (see use-barcode-scanner.ts
                // — when 4+ chars arrive within 400ms, it triggers a scan).
                placeholder="e.g. INV-20250115-0001"
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") findSale();
                }}
                autoFocus
              />
              <Button
                onClick={findSale}
                disabled={searching}
                className="bg-emerald-600 hover:bg-emerald-700"
              >
                {searching ? "Searching..." : "Find Sale"}
              </Button>
            </div>
          </div>

          {notFound && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              No sale found with this invoice number
            </div>
          )}

          {sale && (
            <div className="space-y-3">
              {alreadyReturned && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  This sale has already been returned
                </div>
              )}
              <div className="rounded-lg border p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs text-muted-foreground">Invoice</div>
                    <div className="font-semibold">{sale.invoiceNo}</div>
                  </div>
                  <Badge variant={alreadyReturned ? "destructive" : "secondary"}>
                    {sale.status}
                  </Badge>
                </div>
                <div className="text-xs text-muted-foreground">
                  {new Date(sale.createdAt).toLocaleString()}
                </div>
                {sale.customerName && (
                  <div className="text-sm">
                    Customer: {sale.customerName}
                  </div>
                )}
                {sale.paymentMethod && (
                  <div className="text-xs text-muted-foreground">
                    Payment: {sale.paymentMethod}
                  </div>
                )}
                <Separator />
                {/* ─── Items with checkboxes for selection ─── */}
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium">
                    Select items to return ({selectedItemIds.length}/{sale.items?.length || 0})
                  </span>
                  <div className="flex gap-1">
                    <button
                      className="text-xs text-blue-600 hover:underline"
                      onClick={() => setSelectedItemIds(sale.items?.map((it: any) => it.id) || [])}
                      disabled={alreadyReturned}
                    >
                      Select All
                    </button>
                    <span className="text-xs text-muted-foreground">|</span>
                    <button
                      className="text-xs text-blue-600 hover:underline"
                      onClick={() => setSelectedItemIds([])}
                      disabled={alreadyReturned}
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                  {(sale.items || []).map((it: any) => {
                    const checked = selectedItemIds.includes(it.id);
                    return (
                      <label
                        key={it.id}
                        className={`flex items-center gap-2 text-sm rounded-md p-1.5 cursor-pointer transition-colors ${
                          checked ? "bg-rose-50 border border-rose-200" : "hover:bg-muted/50"
                        } ${alreadyReturned ? "opacity-50 pointer-events-none" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleItem(it.id)}
                          className="w-4 h-4 accent-rose-600"
                          disabled={alreadyReturned}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="truncate">{it.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {it.quantity} {unitLabel(it.unit)} ×{" "}
                            {formatMoney(it.price, currency)}
                          </div>
                        </div>
                        <div className="font-medium whitespace-nowrap">
                          {formatMoney(it.lineTotal, currency)}
                        </div>
                      </label>
                    );
                  })}
                </div>
                <Separator />
                <div className="flex justify-between font-bold">
                  <span>Refund Amount</span>
                  <span className="text-rose-700">
                    {formatMoney(selectedRefundAmount, currency)}
                  </span>
                </div>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Sale Total</span>
                  <span>{formatMoney(sale.total, currency)}</span>
                </div>
              </div>
              <Button
                className="w-full bg-rose-600 hover:bg-rose-700"
                onClick={returnSelected}
                disabled={returning || alreadyReturned || selectedItemIds.length === 0}
              >
                {returning ? "Processing..." : `Return ${selectedItemIds.length} Item${selectedItemIds.length !== 1 ? "s" : ""} — ${formatMoney(selectedRefundAmount, currency)}`}
              </Button>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={returning || searching}
          >
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* --------------------------- Calculator Dialog --------------------------- */

interface CalculatorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function CalculatorDialog({ open, onOpenChange }: CalculatorDialogProps) {
  const [display, setDisplay] = React.useState("0");
  const [previousValue, setPreviousValue] = React.useState<number | null>(null);
  const [operation, setOperation] = React.useState<string | null>(null);
  const [waitingForOperand, setWaitingForOperand] = React.useState(false);
  // History of all entered numbers and operations — e.g. "345 + 35 + 345 + 454 + 64"
  const [history, setHistory] = React.useState<string>("");

  function reset() {
    setDisplay("0");
    setPreviousValue(null);
    setOperation(null);
    setWaitingForOperand(false);
    setHistory("");
  }

  React.useEffect(() => {
    if (!open) {
      const t = setTimeout(reset, 200);
      return () => clearTimeout(t);
    }
  }, [open]);

  // Keyboard support for calculator
  React.useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.key >= "0" && e.key <= "9") inputDigit(e.key);
      else if (e.key === ".") inputDecimal();
      else if (e.key === "+") performOperation("+");
      else if (e.key === "-") performOperation("-");
      else if (e.key === "*") performOperation("*");
      else if (e.key === "/") performOperation("/");
      else if (e.key === "Enter" || e.key === "=") calculate();
      else if (e.key === "Escape") clearAll();
      else if (e.key === "Backspace") backspace();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, display, previousValue, operation, waitingForOperand, history]);

  function inputDigit(d: string) {
    if (waitingForOperand) {
      setDisplay(d);
      setWaitingForOperand(false);
    } else {
      setDisplay(display === "0" ? d : display + d);
    }
  }

  function inputDecimal() {
    if (waitingForOperand) {
      setDisplay("0.");
      setWaitingForOperand(false);
      return;
    }
    if (!display.includes(".")) {
      setDisplay(display + ".");
    }
  }

  function clearAll() {
    reset();
  }

  function backspace() {
    if (
      display.length === 1 ||
      (display.length === 2 && display.startsWith("-"))
    ) {
      setDisplay("0");
    } else {
      setDisplay(display.slice(0, -1));
    }
  }

  function compute(a: number, b: number, op: string): number {
    switch (op) {
      case "+":
        return a + b;
      case "-":
        return a - b;
      case "*":
        return a * b;
      case "/":
        return b === 0 ? NaN : a / b;
      default:
        return b;
    }
  }

  function performOperation(nextOp: string) {
    const current = parseFloat(display);
    // Append to history: "345 + 35 + ..."
    if (history === "") {
      setHistory(`${current} ${nextOp}`);
    } else {
      setHistory(`${history} ${current} ${nextOp}`);
    }
    if (previousValue === null) {
      setPreviousValue(current);
    } else if (operation && !waitingForOperand) {
      const result = compute(previousValue, current, operation);
      setDisplay(Number.isFinite(result) ? String(result) : "Error");
      setPreviousValue(Number.isFinite(result) ? result : null);
    }
    setWaitingForOperand(true);
    setOperation(nextOp);
  }

  function calculate() {
    if (operation === null || previousValue === null) return;
    const current = parseFloat(display);
    const result = compute(previousValue, current, operation);
    // Final history: "345 + 35 + 345 + 454 + 64 = 1243"
    setHistory(`${history} ${current} =`);
    setDisplay(Number.isFinite(result) ? String(result) : "Error");
    setPreviousValue(null);
    setOperation(null);
    setWaitingForOperand(true);
  }

  const btnBase = "h-12 text-xl font-medium";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle>Calculator</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {/* Display area — shows history (all entered numbers) + current total */}
          <div className="bg-muted rounded-lg p-4 text-right space-y-1">
            {/* History line: shows all entered numbers and operations */}
            {history && (
              <div className="text-xs text-muted-foreground truncate font-mono">
                {history}
              </div>
            )}
            {/* Current value / total */}
            <div className="text-3xl font-mono font-bold tracking-tight truncate">
              {display}
            </div>
          </div>
          <div className="grid grid-cols-4 gap-2">
            <Button
              variant="outline"
              className={btnBase}
              onClick={clearAll}
            >
              C
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={backspace}
            >
              ⌫
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => performOperation("/")}
            >
              /
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => performOperation("*")}
            >
              *
            </Button>

            <Button
              variant="outline"
              className={btnBase}
              onClick={() => inputDigit("7")}
            >
              7
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => inputDigit("8")}
            >
              8
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => inputDigit("9")}
            >
              9
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => performOperation("-")}
            >
              -
            </Button>

            <Button
              variant="outline"
              className={btnBase}
              onClick={() => inputDigit("4")}
            >
              4
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => inputDigit("5")}
            >
              5
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => inputDigit("6")}
            >
              6
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => performOperation("+")}
            >
              +
            </Button>

            <Button
              variant="outline"
              className={btnBase}
              onClick={() => inputDigit("1")}
            >
              1
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => inputDigit("2")}
            >
              2
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={() => inputDigit("3")}
            >
              3
            </Button>
            <Button
              className={`${btnBase} row-span-2 bg-emerald-600 hover:bg-emerald-700 text-white`}
              onClick={calculate}
            >
              =
            </Button>

            <Button
              variant="outline"
              className={`${btnBase} col-span-2`}
              onClick={() => inputDigit("0")}
            >
              0
            </Button>
            <Button
              variant="outline"
              className={btnBase}
              onClick={inputDecimal}
            >
              .
            </Button>
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// v2.10.48: PendingLoadsWidget
// Shows pending Product Load requests at the top of the POS cart.
// Click any pending load → adds it to cart as a virtual product + marks COMPLETED.
// ═════════════════════════════════════════════════════════════════════════════
function PendingLoadsWidget({ onAddToCart }: { onAddToCart: (load: any) => void }) {
  const [loads, setLoads] = React.useState<any[]>([]);
  const [open, setOpen] = React.useState(false);
  const [selectedLoad, setSelectedLoad] = React.useState<any | null>(null);

  async function loadPending() {
    try {
      const r = await fetch("/api/load-bill/product-load?status=PENDING", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        setLoads(d.requests || []);
      }
    } catch {}
  }

  React.useEffect(() => {
    loadPending();
    // Refresh every 30 seconds
    const interval = setInterval(loadPending, 30_000);
    return () => clearInterval(interval);
  }, []);

  if (loads.length === 0) return null;

  return (
    <div className="rounded-lg border-2 border-amber-400 bg-amber-50 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <PackageOpen className="w-4 h-4 text-amber-700" />
          <span className="text-sm font-bold text-amber-900">
            Pending Loads ({loads.length})
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-amber-700 hover:bg-amber-100"
          onClick={loadPending}
        >
          <RefreshCw className="w-3 h-3" />
        </Button>
      </div>
      <div className="space-y-1 max-h-32 overflow-y-auto">
        {loads.slice(0, 5).map((load) => (
          <button
            key={load.id}
            onClick={() => { setSelectedLoad(load); setOpen(true); }}
            className="w-full text-left rounded border border-amber-200 bg-card p-2 hover:bg-amber-100 transition-colors"
          >
            <div className="flex justify-between items-center">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{load.productName}</div>
                <div className="text-xs text-muted-foreground">
                  {load.customerName || "No name"} • Rs {(load.loadAmount || 0).toLocaleString()} + Rs {(load.extraCharges || 0).toLocaleString()} charges
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-bold">Rs {(load.totalAmount || 0).toLocaleString()}</div>
                {load.due > 0 && (
                  <div className="text-xs text-rose-600">Due: Rs {load.due.toLocaleString()}</div>
                )}
              </div>
            </div>
          </button>
        ))}
        {loads.length > 5 && (
          <div className="text-xs text-center text-amber-700 py-1">+ {loads.length - 5} more...</div>
        )}
      </div>

      {/* Detail Dialog — shows full info + add to cart button */}
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSelectedLoad(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Process Load Request</DialogTitle>
            <DialogDescription>
              Load request details — click "Add to Cart" to process this load in the current sale.
            </DialogDescription>
          </DialogHeader>
          {selectedLoad && (
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Product:</span>
                <span className="font-medium">{selectedLoad.productName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Customer:</span>
                <span>{selectedLoad.customerName || "-"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Phone:</span>
                <span>{selectedLoad.customerPhone || "-"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Load Amount:</span>
                <span className="font-mono">Rs {(selectedLoad.loadAmount || 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Extra Charges:</span>
                <span className="font-mono text-emerald-700">Rs {(selectedLoad.extraCharges || 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between border-t pt-2">
                <span className="font-bold">Total:</span>
                <span className="font-bold font-mono text-emerald-700">Rs {(selectedLoad.totalAmount || 0).toLocaleString()}</span>
              </div>
              {selectedLoad.due > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Due (بقایا):</span>
                  <span className="font-mono text-rose-600">Rs {(selectedLoad.due || 0).toLocaleString()}</span>
                </div>
              )}
              {selectedLoad.referenceNo && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Reference:</span>
                  <span className="font-mono">{selectedLoad.referenceNo}</span>
                </div>
              )}
              {selectedLoad.note && (
                <div className="rounded border bg-muted/30 p-2 text-xs">
                  <span className="font-medium">Note:</span> {selectedLoad.note}
                </div>
              )}
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Created:</span>
                <span>{new Date(selectedLoad.createdAt).toLocaleString("en-PK")}</span>
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => { setOpen(false); setSelectedLoad(null); }}>
              Cancel
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700"
              onClick={() => {
                if (selectedLoad) {
                  onAddToCart(selectedLoad);
                  setOpen(false);
                  setSelectedLoad(null);
                }
              }}
            >
              <Plus className="w-4 h-4 mr-1" /> Add to Cart (Rs {selectedLoad?.totalAmount.toLocaleString() || 0})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
