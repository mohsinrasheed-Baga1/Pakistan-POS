"use client";

import * as React from "react";
import { signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import {
  ShoppingCart,
  Package,
  Receipt,
  BarChart3,
  Users,
  Settings as SettingsIcon,
  Store,
  LogOut,
  Menu,
  X,
  Moon,
  Sun,
  CreditCard,
  LayoutDashboard,
  Warehouse,
  Truck,
  TrendingDown,
  Smartphone,
  PanelLeftClose,
  PanelLeftOpen,
  BellRing,  // v2.10.159: alarm engine icon
  FileText,  // v2.10.159: alarm dialog bill icon
} from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAppStore, useCartStore, type View } from "@/stores/use-pos-store";
// v2.10.160: shared alarm-sound library (user-selectable notification sounds)
import { playAlarmSound as playSelectedAlarmSound } from "@/lib/alarm-sounds";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";

// ─────────────────────────────────────────────────────────────────────────────
// v2.10.144: ViewErrorBoundary — catches render errors in any view so the
//   whole Electron renderer doesn't crash to the Next.js "Application error"
//   page. When a view crashes, this shows a friendly error message with a
//   "Go to POS" button instead of taking down the entire app.
//   User: "سیل ہسٹری کے اندر جا کر ہم ٹرانزیکشن کو ایڈیٹ کرتے ہیں تو وہ
//   کریش کر دیتا ہے پیج"
// ─────────────────────────────────────────────────────────────────────────────
class ViewErrorBoundary extends React.Component<
  { children: React.ReactNode; viewName: string },
  { hasError: boolean; errorMessage: string }
> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, errorMessage: error?.message || String(error) };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(`ViewErrorBoundary [${this.props.viewName}]:`, error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-8 max-w-lg mx-auto text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-amber-100 flex items-center justify-center mx-auto">
            <span className="text-2xl">⚠</span>
          </div>
          <h2 className="text-lg font-bold">View error — صفحہ میں مسئلہ</h2>
          <p className="text-sm text-muted-foreground">
            Something went wrong in the {this.props.viewName} view.
            The rest of the app is still working — try going back to POS
            or another page.
          </p>
          {this.state.errorMessage && (
            <p className="text-[10px] text-red-600 font-mono break-all bg-muted p-2 rounded">
              {this.state.errorMessage.slice(0, 300)}
            </p>
          )}
          <Button
            onClick={() => {
              this.setState({ hasError: false, errorMessage: "" });
              useAppStore.getState().setView("pos");
            }}
            className="mt-2"
          >
            Go to POS — پی او ایس
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}
import { PosView } from "@/components/pos/views/pos-view";
import { ProductsView } from "@/components/pos/views/products-view";
// v2.10.111: Removed BillReceiveView + scanner nav items per user request.
// Bill Payment is now a BUTTON on POS page header (opens quick dialog),
// and the calculation shows in Load & Bill Management → Bill tab.
// Scanner view is still available (ScannerView file kept) but no nav item.
import { SalesView } from "@/components/pos/views/sales-view";
import { ReportsView } from "@/components/pos/views/reports-view";
import { UsersView } from "@/components/pos/views/users-view";
import { SettingsView } from "@/components/pos/views/settings-view";
import { CardsView } from "@/components/pos/views/cards-view";
import { DashboardView } from "@/components/pos/views/dashboard-view";
import { StoreView } from "@/components/pos/views/store-view";
import { VendorsView } from "@/components/pos/views/vendors-view";
import { ExpensesView } from "@/components/pos/views/expenses-view";
import { LoadBillView } from "@/components/pos/views/loadbill-view";
import { NotificationsBell } from "@/components/pos/notifications-bell";
import { toast } from "sonner";
import { GlobalCalculator } from "@/components/pos/global-calculator";
import { LicenseStatusBadge } from "@/components/license/license-status-badge";

interface AppShellProps {
  user: { id: string; name?: string | null; email?: string | null; role: string };
  settings: any;
}

const NAV: { id: View; label: string; icon: any; minRole?: string; permission?: string }[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, permission: "canViewDashboard" },
  { id: "pos", label: "Sell (POS)", icon: ShoppingCart, permission: "canSell" },
  // v2.10.111: Removed "billReceive" nav item. Bill Payment is now a
  // button on the POS page header that opens a quick dialog. The data
  // and totals are visible in Load & Bill Management → Bill tab.
  { id: "loadbill", label: "Load & Bill", icon: Smartphone, permission: "canAccessLoadBill" },
  { id: "products", label: "Shop Store", icon: Package, permission: "canViewSalesHistory" },
  { id: "store", label: "Main Store", icon: Warehouse, permission: "canAccessMainStore" },
  { id: "vendors", label: "Vendors", icon: Truck, permission: "canAccessVendors" },
  { id: "expenses", label: "Expenses", icon: TrendingDown, permission: "canAccessExpenses" },
  { id: "cards", label: "Shop Cards", icon: CreditCard, permission: "canAccessShopCards" },
  { id: "sales", label: "Sales History", icon: Receipt, permission: "canViewSalesHistory" },
  { id: "reports", label: "Reports", icon: BarChart3, permission: "canViewReports" },
  { id: "users", label: "User Management", icon: Users, minRole: "ADMIN" },
  { id: "settings", label: "Settings", icon: SettingsIcon, minRole: "ADMIN" },
];

export function AppShell({ user, settings }: AppShellProps) {
  const { view, setView, sidebarOpen, setSidebarOpen } = useAppStore();
  const router = useRouter();
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  // v2.10.162: quick toggle cycles light <-> dark (midnight stays a
  // Settings-only choice; toggling from midnight returns to light).
  const isDarkMode = theme === "dark" || theme === "midnight" || (theme === "system" && resolvedTheme === "dark");
  const toggleMode = () => setTheme(isDarkMode ? "light" : "dark");
  React.useEffect(() => {
    // v2.10.152: Ctrl+P = print current page
    //   User: "کسی بھی پیج کا پرنٹ بھی نکالا جا سکے کنٹرول بھی دبا کر"
    const handleKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "p") {
        e.preventDefault();
        window.print();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  React.useEffect(() => setMounted(true), []);

  // ─── v2.10.159: SESSION KEEP-ALIVE + 401 AUTO-RECOVERY ────────────────
  //   Root cause of the "data crash" (sudden "No products found" everywhere,
  //   fixed only by restarting the app): the JWT session expired 4 hours
  //   after sign-in. After expiry EVERY API call returned 401, and the UI
  //   silently rendered empty lists (no error toast). The user had to close
  //   and reopen the app (re-login) to get data back.
  //
  //   Layer 1 (auth.ts): session maxAge is now 90 days.
  //   Layer 2 (here): keep-alive — fetch /api/auth/session every 30 min so
  //     next-auth re-issues the rolling session cookie (default updateAge
  //     is 24h, so the keep-alive refreshes the cookie daily).
  //   Layer 3 (here): 401 interceptor — if ANY /api/* call (except
  //     /api/auth/*) returns 401, silently re-login with the credentials
  //     saved at sign-in (pakpos_saved_login), then retry the original
  //     request. If re-login fails → reload to the login screen. This can
  //     never loop: at most one re-login attempt per 60 s, and the auth
  //     endpoints themselves are never intercepted.
  React.useEffect(() => {
    // Layer 2: keep-alive
    const keepAlive = setInterval(() => {
      fetch("/api/auth/session", { cache: "no-store" }).catch(() => {});
    }, 30 * 60 * 1000);

    // Layer 3: 401 interceptor
    const origFetch = window.fetch.bind(window);
    let lastReloginAt = 0;
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const res = await origFetch(...args);
      try {
        if (res.status === 401) {
          const url =
            typeof args[0] === "string"
              ? args[0]
              : (args[0] as Request)?.url || "";
          const isApi = url.includes("/api/");
          const isAuth = url.includes("/api/auth/");
          if (isApi && !isAuth && Date.now() - lastReloginAt > 60000) {
            lastReloginAt = Date.now();
            let reloggedIn = false;
            try {
              const saved = JSON.parse(
                localStorage.getItem("pakpos_saved_login") || "null"
              );
              if (saved?.email && saved?.password) {
                const { signIn } = await import("next-auth/react");
                const r = await signIn("credentials", {
                  email: saved.email,
                  password: saved.password,
                  redirect: false,
                });
                if (!r?.error) {
                  reloggedIn = true;
                  toast.success("Session restored — ڈیٹا دوبارہ جڑ گیا");
                }
              }
            } catch {}
            if (reloggedIn) {
              // Retry the original request with the fresh cookie
              return origFetch(...args);
            }
            // Could not re-login → show the login screen (server component
            // will render <LoginScreen /> after reload)
            window.location.reload();
          }
        }
      } catch {}
      return res;
    };

    return () => {
      clearInterval(keepAlive);
      window.fetch = origFetch;
    };
  }, []);

  // v2.10.152: Edit Sale recovery via PAGE RELOAD.
  //   When the user clicks Edit Sale, the handler stores sale items in
  //   sessionStorage and calls window.location.reload(). This useEffect
  //   runs on mount (after reload), reads the stored data, sets view to
  //   "pos", and loads items into cart.
  //   This GUARANTEES a clean DOM — no leftover Radix overlays, no
  //   pointer-events:none, no stuck body styles. The page reload clears
  //   EVERYTHING.
  //   User: "ایڈٹ پر ہم کلک کرتے ہیں وہ واپس پیج پر تو ا جاتا ہے لیکن
  //   اسی طرح دوبارہ ہینگ ہونا ہو شروع ہو چکا ہے ... یہ بڑا پریشانی کا
  //   مسئلہ ہے پھر سافٹ وئر ہمیں دوبارہ بند کر کے چلانا پڑتا ہے"
  React.useEffect(() => {
    try {
      const editData = sessionStorage.getItem("editSaleData");
      if (editData) {
        const { items, customerName, customerPhone } = JSON.parse(editData);
        sessionStorage.removeItem("editSaleData");
        // Set view to POS
        setView("pos");
        // Load items into cart
        const cart = useCartStore.getState();
        cart.clear();
        if (items && items.length > 0) {
          const batchItems = items.map((it: any) => ({
            product: {
              id: it.productId || it.id,
              name: it.name || "Unknown",
              barcode: it.barcode || "",
              salePrice: it.price || 0,
              costPrice: it.costPrice || 0,
              stock: 9999,
              unit: it.unit || "piece",
              wholesalePrice: 0,
              shopkeeperPrice: 0,
              taxRate: 0,
              active: true,
              hasBarcode: !!it.barcode,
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
            } as any,
            qty: it.quantity,
          }));
          cart.batchAddItems(batchItems);
          if (customerName && cart.setCustomerName) cart.setCustomerName(customerName);
          if (customerPhone && cart.setCustomerPhone) cart.setCustomerPhone(customerPhone);
        }
      }
    } catch (e) {
      console.warn("[AppShell] Edit sale recovery error:", e);
    }
  }, [setView]);

  // v2.10.11: Collapsible sidebar state (persists in localStorage)
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  React.useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("pos-sidebar-collapsed") : null;
    if (saved === "true") setSidebarCollapsed(true);
  }, []);
  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") localStorage.setItem("pos-sidebar-collapsed", String(next));
      return next;
    });
  };

  const roleOrder = { CASHIER: 1, MANAGER: 2, ADMIN: 3 };
  const navItems = NAV.filter((n) => {
    // v2.10.56: Hide LoadBill menu unless explicitly enabled in Settings
    if (n.id === "loadbill" && !(settings as any)?.enableLoadBill) {
      return false;
    }
    // Check role
    if (n.minRole && roleOrder[user.role as keyof typeof roleOrder] < roleOrder[n.minRole as keyof typeof roleOrder]) {
      return false;
    }
    // Admins see all
    if (user.role === "ADMIN") return true;
    // Check permission (will be undefined for items that only require minRole)
    if (n.permission) {
      const userPerms = (user as any).permissions;
      if (userPerms && userPerms[n.permission] === false) {
        return false;
      }
    }
    return true;
  });

  // Global calculator state — opens with Ctrl+C on ANY page
  const [calcOpen, setCalcOpen] = React.useState(false);

  // ─── v2.10.159: ALARM ENGINE — daily bill-payment reminders ───────────
  //   User: "بل پیمنٹ کے لیے ہم جو پیمنٹ لیتے ہیں تو اس کا ہمیں الرٹ
  //   نوٹیفکیشن بھی ملنا چاہیے کہ یہ بل ابھی پے ہونے والے ہیں وہ ہر روز
  //   ہم ٹائم سیٹ کریں گے ... اور اواز آنی چاہیے ریمائنڈر دینا چاہیے"
  //
  //   Every 30 s we check the current local time (HH:MM) against the
  //   alarm times saved in Settings → Alarms & Reminders. On a match
  //   (once per time per day — tracked in localStorage) we fetch the
  //   pending bills (due > 0) + today's collections, show a reminder
  //   dialog on ANY view, and play an alert sound (Web Audio triple
  //   beep — no asset files needed, works offline in Electron).
  const [alarmOpen, setAlarmOpen] = React.useState(false);
  // v2.10.161: which sound the fired alarm should use — kept in state so
  //   the REPEATER effect (below) can keep replaying it until dismissed.
  const [alarmSoundId, setAlarmSoundId] = React.useState<string | null>(null);
  const [alarmData, setAlarmData] = React.useState<{
    pendingCount: number;
    pendingDue: number;
    pendingBills: any[];
    todayReceived: number;
    todayCount: number;
    currency: string;
  }>({
    pendingCount: 0,
    pendingDue: 0,
    pendingBills: [],
    todayReceived: 0,
    todayCount: 0,
    currency: "Rs",
  });

  // v2.10.160: Sound is now selected in Settings → Alarms & Reminders
  //   (6 different sounds — see src/lib/alarm-sounds.ts). The engine plays
  //   whichever sound id is saved in Settings.alarmSound.
  //   User: "اواز ارہی ہے بالکل ٹھیک لیکن ایک ہی ہے اواز مختلف شامل کرو"
  const playAlarmSound = React.useCallback((soundId?: string | null) => {
    // v2.10.161: no hard-coded fallback — the library falls back to
    //   DEFAULT_ALARM_SOUND ("fault", the machine-fault klaxon).
    playSelectedAlarmSound(soundId);
  }, []);

  React.useEffect(() => {
    let stopped = false;

    async function checkAlarm() {
      if (stopped) return;
      try {
        // 1) Load alarm settings (fresh — the user may change them any time)
        const sres = await fetch("/api/settings", { cache: "no-store" });
        if (!sres.ok) return;
        const sdata = await sres.json();
        const s = sdata.settings || {};
        if (!s.alarmEnabled) return;

        let times: string[] = [];
        try {
          const arr = typeof s.alarmTimes === "string" ? JSON.parse(s.alarmTimes || "[]") : s.alarmTimes;
          if (Array.isArray(arr)) times = arr.filter((t: any) => typeof t === "string");
        } catch {}
        if (times.length === 0) return;

        // 2) Current local HH:MM
        const now = new Date();
        const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
        if (!times.includes(hhmm)) return;

        // 3) Fire once per (date, time) — tracked in localStorage
        const dateKey = now.toISOString().slice(0, 10);
        const firedKey = `pakpos_alarm_fired_${dateKey}_${hhmm}`;
        if (localStorage.getItem(firedKey)) return;
        localStorage.setItem(firedKey, "1");

        // 4) Gather bill data: pending (due > 0) + today's collections
        const bres = await fetch("/api/load-bill/bill-payment", { cache: "no-store" });
        if (!bres.ok) return;
        const bdata = await bres.json();
        const payments: any[] = bdata.payments || [];

        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const pendingBills = payments.filter((p) => (Number(p.due) || 0) > 0);
        // v2.10.160: Withdrawals (negative billAmount) are money taken OUT of
        //   the collection — they must NOT reduce "collected today" in the
        //   reminder dialog. Only count real bills.
        const todayBills = payments.filter(
          (p) => new Date(p.createdAt) >= todayStart && (Number(p.billAmount) || 0) > 0
        );

        setAlarmData({
          pendingCount: pendingBills.length,
          pendingDue: pendingBills.reduce((sum, p) => sum + (Number(p.due) || 0), 0),
          pendingBills: pendingBills.slice(0, 10),
          // v2.10.161: sum totalPaid (not amountReceived) — matches the
          //   Bills tab and the POS "Bills Today" chip. amountReceived was 0
          //   on all records made before v2.10.160.
          todayReceived: todayBills.reduce((sum, p) => sum + (Number(p.totalPaid) || 0), 0),
          todayCount: todayBills.length,
          currency: s.currency || "Rs",
        });
        setAlarmOpen(true);
        // v2.10.161: remember which sound to loop — the repeater effect
        //   below plays it and KEEPS playing it every ~6.5 s until the
        //   user acknowledges the reminder (like a machine fault buzzer
        //   that only stops when someone presses the button).
        //   User: "جس طرح کسی بھی مشین کے اندر خرابی کے وقت وہ ایک خوفناک
        //   اواز دیتا ہے... فوکس وئر کہیں پر بھی ہو تو بڑا بل پیمنٹ کا
        //   نوٹیفکیشن دینا چاہیے"
        setAlarmSoundId(s.alarmSound || null);
      } catch {
        // silent — alarms are best-effort
      }
    }

    checkAlarm();
    const timer = setInterval(checkAlarm, 30000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [playAlarmSound]);
  // ─── END v2.10.159: ALARM ENGINE ───────────────────────────────────────

  // ─── v2.10.161: ALARM SOUND REPEATER ────────────────────────────────
  //   While the reminder dialog is open, the selected alarm sound plays,
  //   then replays every 6.5 s — the sound does NOT stop until the user
  //   acknowledges (dismisses) the dialog. This is what makes it a real
  //   ALERT: even with focus/attention elsewhere in the shop, the noise
  //   keeps pulling the cashier back to the screen.
  React.useEffect(() => {
    if (!alarmOpen) return;
    playAlarmSound(alarmSoundId);
    const repeater = setInterval(() => {
      playAlarmSound(alarmSoundId);
    }, 6500);
    return () => clearInterval(repeater);
  }, [alarmOpen, alarmSoundId, playAlarmSound]);

  // Global shortcuts: Ctrl+Shift+P → POS, Ctrl+C → Calculator (any page)
  React.useEffect(() => {
    function handleGlobalKey(e: KeyboardEvent) {
      // Ctrl+Shift+P → jump to POS
      if (e.ctrlKey && e.shiftKey && (e.key === "P" || e.key === "p")) {
        e.preventDefault();
        setView("pos");
        toast.success("→ POS");
        return;
      }
      // Ctrl+C → toggle calculator (only if no text is selected, so copy still works)
      if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "c" || e.key === "C")) {
        const selection = window.getSelection();
        if (selection && selection.toString().length > 0) return; // let copy work
        e.preventDefault();
        setCalcOpen(prev => !prev);
      }
    }
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, [setView]);

  async function handleSignOut() {
    await signOut({ redirect: false });
    toast.success("Logged out");
    router.refresh();
  }

  function renderView() {
    switch (view) {
      case "pos":
        return <ViewErrorBoundary viewName="POS"><PosView settings={settings} /></ViewErrorBoundary>;
      // v2.10.110/111: "scanner" view removed in v2.10.110, "billReceive"
      // removed in v2.10.111. Neither is reachable from the sidebar nav.
      case "products":
        return <ViewErrorBoundary viewName="Products"><ProductsView userRole={user.role} /></ViewErrorBoundary>;
      case "cards":
        return <ViewErrorBoundary viewName="Shop Cards"><CardsView userRole={user.role} /></ViewErrorBoundary>;
      case "sales":
        return <ViewErrorBoundary viewName="Sales History"><SalesView /></ViewErrorBoundary>;
      case "reports":
        return <ViewErrorBoundary viewName="Reports"><ReportsView /></ViewErrorBoundary>;
      case "dashboard":
        return <ViewErrorBoundary viewName="Dashboard"><DashboardView /></ViewErrorBoundary>;
      case "store":
        return <ViewErrorBoundary viewName="Store"><StoreView /></ViewErrorBoundary>;
      case "vendors":
        return <ViewErrorBoundary viewName="Vendors"><VendorsView userRole={user.role} /></ViewErrorBoundary>;
      case "expenses":
        return <ViewErrorBoundary viewName="Expenses"><ExpensesView /></ViewErrorBoundary>;
      case "loadbill":
        return <ViewErrorBoundary viewName="Load & Bill"><LoadBillView userRole={user.role} /></ViewErrorBoundary>;
      case "users":
        return user.role === "ADMIN"
          ? <ViewErrorBoundary viewName="Users"><UsersView /></ViewErrorBoundary>
          : <ViewErrorBoundary viewName="POS"><PosView settings={settings} /></ViewErrorBoundary>;
      case "settings":
        return user.role === "ADMIN"
          ? <ViewErrorBoundary viewName="Settings"><SettingsView /></ViewErrorBoundary>
          : <ViewErrorBoundary viewName="POS"><PosView settings={settings} /></ViewErrorBoundary>;
      default:
        return <ViewErrorBoundary viewName="Dashboard"><DashboardView /></ViewErrorBoundary>;
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-muted/30">
      {/* Top bar (mobile) */}
      <header className="lg:hidden sticky top-0 z-40 flex items-center justify-between bg-background border-b px-4 h-14">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setSidebarOpen(true)}
          aria-label="menu"
        >
          <Menu className="w-5 h-5" />
        </Button>
        <div className="flex items-center gap-2 font-bold">
          <Store className="w-5 h-5 text-emerald-600" />
          {settings?.shopName || "POS"}
        </div>
        <div className="flex items-center gap-1">
          <LicenseStatusBadge compact />
          <NotificationsBell />
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleMode}
            aria-label="theme"
          >
            {mounted && isDarkMode ? (
              <Sun className="w-5 h-5" />
            ) : (
              <Moon className="w-5 h-5" />
            )}
          </Button>
        </div>
      </header>

      <div className="flex flex-1">
        {/* Sidebar (left for LTR) — collapsible v2.10.11 */}
        <aside
          className={cn(
            "fixed lg:sticky top-0 left-0 z-50 h-screen bg-background border-r flex flex-col transition-all duration-200 lg:translate-x-0",
            sidebarCollapsed ? "w-16" : "w-72",
            sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
          )}
        >
          <div className="flex items-center justify-between p-4 border-b h-16">
            <div className={cn("flex items-center gap-2", sidebarCollapsed && "justify-center w-full")}>
              <div className="w-9 h-9 rounded-xl bg-emerald-600 flex items-center justify-center flex-shrink-0">
                <Store className="w-5 h-5 text-white" />
              </div>
              {!sidebarCollapsed && (
                <div className="leading-tight min-w-0">
                  <div className="font-bold text-sm truncate">
                    {settings?.shopName || "POS"}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Shop System
                  </div>
                </div>
              )}
            </div>
            <div className="flex items-center gap-1">
              {!sidebarCollapsed && (
                <div className="hidden lg:block">
                  <NotificationsBell />
                </div>
              )}
              {/* v2.10.16: Collapse toggle — darker color + arrow icon for clarity */}
              <Button
                variant="outline"
                size="icon"
                className="hidden lg:flex bg-emerald-600 text-white hover:bg-emerald-700 border-emerald-700 shadow-sm"
                onClick={toggleSidebar}
                aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                title={sidebarCollapsed ? "→ Expand sidebar" : "← Collapse sidebar"}
              >
                {sidebarCollapsed ? (
                  <span className="flex items-center gap-0.5">
                    <PanelLeftOpen className="w-4 h-4" />
                  </span>
                ) : (
                  <span className="flex items-center gap-0.5">
                    <PanelLeftClose className="w-4 h-4" />
                  </span>
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                onClick={() => setSidebarOpen(false)}
              >
                <X className="w-5 h-5" />
              </Button>
            </div>
          </div>

          <nav className={cn("flex-1 p-3 space-y-1 overflow-y-auto", sidebarCollapsed && "px-2")}>
            {/* Prominent Sell button */}
            <button
              onClick={() => {
                setView("pos");
                setSidebarOpen(false);
              }}
              className={cn(
                "w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg text-base font-bold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shadow-md mb-3",
                sidebarCollapsed && "px-2",
              )}
              title="Sell (POS)"
            >
              <ShoppingCart className="w-5 h-5 flex-shrink-0" />
              {!sidebarCollapsed && "SELL (POS)"}
            </button>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setView(item.id);
                    setSidebarOpen(false);
                  }}
                  className={cn(
                    "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left",
                    sidebarCollapsed && "justify-center px-2",
                    active
                      ? "bg-emerald-600 text-white shadow-sm"
                      : "hover:bg-muted text-foreground"
                  )}
                  title={sidebarCollapsed ? item.label : undefined}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  {!sidebarCollapsed && <span className="flex-1 text-left">{item.label}</span>}
                </button>
              );
            })}
          </nav>

          <div className={cn("p-3 border-t space-y-2", sidebarCollapsed && "p-2")}>
            {/* License status badge — uses compact mode when sidebar collapsed */}
            <div className="flex justify-center">
              <LicenseStatusBadge compact={sidebarCollapsed} />
            </div>
            {/* Hide user info + theme/logout buttons when collapsed to save space */}
            {!sidebarCollapsed && (
              <>
                <div className="flex items-center gap-3 p-2 rounded-lg bg-muted/50">
                  <div className="w-9 h-9 rounded-full bg-emerald-100 flex items-center justify-center font-bold text-emerald-700">
                    {user.name?.[0] || "U"}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{user.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {user.role === "ADMIN" ? "Admin" : user.role === "MANAGER" ? "Manager" : "Cashier"}
                    </div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    onClick={toggleMode}
                  >
                    {mounted && isDarkMode ? (
                      <>
                        <Sun className="w-4 h-4 mr-1" /> Light
                      </>
                    ) : (
                      <>
                        <Moon className="w-4 h-4 mr-1" /> Dark
                      </>
                    )}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1 text-red-600 hover:text-red-700 hover:bg-red-50"
                    onClick={handleSignOut}
                  >
                    <LogOut className="w-4 h-4 mr-1" /> Logout
                  </Button>
                </div>
              </>
            )}
            {/* When collapsed, show just logout icon button */}
            {sidebarCollapsed && (
              <Button
                variant="outline"
                size="icon"
                className="w-full text-red-600 hover:text-red-700 hover:bg-red-50"
                onClick={handleSignOut}
                title="Logout"
              >
                <LogOut className="w-4 h-4" />
              </Button>
            )}
          </div>
        </aside>

        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/40 z-40 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Main content */}
        {/* v2.10.165: POS gets lg:h-screen — a DEFINITE height on desktop,
            so the POS fill-layout inside can never push the page taller
            than the viewport (main's old min-h-screen was content-driven:
            the POS content made main grow to ~1030px and the page
            scrolled). Other views keep the normal scrolling layout. */}
        <main
          className={
            view === "pos"
              ? "flex-1 min-w-0 min-h-screen lg:h-screen flex flex-col"
              : "flex-1 min-w-0 min-h-screen flex flex-col"
          }
        >
          {/* v2.10.11: Use full width on large screens (22" monitors) */}
          {/* v2.10.165: POS gets a FILL layout — the whole POS page (bank
              strip + products + cart with totals) fits the screen with NO
              page scrolling. Other views keep the normal padded/scrolling
              wrapper.
              User: "یہ پورا پیج ہونا چاہیے تھا کہ کوئی چیز بھی کم یا زیادہ
              نہ ہو ... اگر ہم پورا کارڈ دیکھنا چاہیں تو اوپر والی بینک کی
              ساری ڈیٹیل ختم ہو جاتی ہیں" */}
          <div
            className={
              view === "pos"
                ? "flex-1 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden p-3 w-full max-w-[2560px] mx-auto"
                : "flex-1 p-4 lg:p-6 w-full max-w-[2560px] mx-auto"
            }
          >
            {renderView()}
          </div>
          <footer className="mt-auto border-t bg-background py-2 px-4 text-center text-xs text-muted-foreground">
            {settings?.shopName || "POS System"} • Built by Mohsin Rasheed Baga
          </footer>
        </main>
      </div>

      {/* Global Calculator — opens with Ctrl+C on ANY page */}
      <GlobalCalculator open={calcOpen} onOpenChange={setCalcOpen} />

      {/* v2.10.159: Bill Payment Reminder alarm dialog — fires at the
          user-set daily times (Settings → Alarms & Reminders) */}
      {/* ─── v2.10.161: BIG bill-payment reminder ─────────────────────
          User: "فوکس وئر کہیں پر بھی ہو تو بڑا بل پیمنٹ کا نوٹیفکیشن
          دینا چاہیے کہ یعنی بل پے نہیں ہوئے اس طرح کا میسج ائے ریمائنڈر
          پورا ائے پتہ چلے" — the reminder must be BIG, red, impossible to
          miss, with the alarm sound REPEATING until acknowledged (see the
          repeater effect above). Machine-fault energy. */}
      <Dialog open={alarmOpen} onOpenChange={setAlarmOpen}>
        <DialogContent className="max-w-3xl p-0 gap-0 overflow-hidden border-4 border-red-600 shadow-2xl shadow-red-600/40 [&>button]:z-20">
          {/* Big red banner header */}
          <div className="bg-gradient-to-r from-red-700 via-red-600 to-rose-600 px-6 py-4 flex items-center gap-4">
            <span className="animate-alarm-shake inline-flex">
              <BellRing className="w-12 h-12 text-white" strokeWidth={2.5} />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-2xl font-black text-white leading-tight tracking-wide">
                BILL PAYMENT REMINDER
              </DialogTitle>
              <div className="text-xl font-black text-red-50" dir="rtl">
                بل پیمنٹ کی یاد دہانی
              </div>
            </div>
            <span className="animate-alarm-blink hidden sm:inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-sm font-black text-red-700 whitespace-nowrap">
              ● REMINDER
            </span>
          </div>

          <div className="p-6 space-y-4">
            {alarmData.pendingCount > 0 ? (
              <>
                {/* THE headline — impossible to miss */}
                <div className="rounded-xl border-4 border-red-500 bg-red-50 p-5 text-center">
                  <div className="text-sm font-black uppercase tracking-widest text-red-700">
                    Bills NOT paid yet
                  </div>
                  <div className="text-6xl font-black text-red-600 tabular-nums leading-none my-2 animate-alarm-pulse inline-block">
                    {alarmData.pendingCount}
                  </div>
                  <div className="text-2xl font-black text-red-700" dir="rtl">
                    بل ابھی تک پے نہیں ہوئے!
                  </div>
                  <div className="mt-3 text-lg font-bold text-red-800">
                    Total Due: {alarmData.currency}{" "}
                    <span className="text-3xl font-black tabular-nums">
                      {alarmData.pendingDue.toLocaleString()}
                    </span>
                  </div>
                </div>

                {/* Pending bills list (top 10) */}
                {alarmData.pendingBills.length > 0 && (
                  <div className="rounded-lg border-2 border-red-200 max-h-44 overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-red-100/70 sticky top-0">
                        <tr>
                          <th className="text-left px-3 py-2 font-bold text-red-800">Bill</th>
                          <th className="text-left px-3 py-2 font-bold text-red-800">Customer</th>
                          <th className="text-right px-3 py-2 font-bold text-red-800">Due</th>
                        </tr>
                      </thead>
                      <tbody>
                        {alarmData.pendingBills.map((p: any) => (
                          <tr key={p.id} className="border-t border-red-100">
                            <td className="px-3 py-2 capitalize">
                              <span className="inline-flex items-center gap-1">
                                <FileText className="w-3.5 h-3.5 text-red-500" />
                                {p.category}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              {p.consumerName || "—"}
                            </td>
                            <td className="px-3 py-2 text-right font-bold text-red-600 tabular-nums">
                              {alarmData.currency} {(Number(p.due) || 0).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : (
              <div className="rounded-xl border-4 border-emerald-400 bg-emerald-50 p-5 text-center">
                <div className="text-2xl font-black text-emerald-700">
                  No pending bills ✔
                </div>
                <div className="text-xl font-black text-emerald-700" dir="rtl">
                  سب بل پے ہو چکے ہیں
                </div>
              </div>
            )}

            {/* Collected today — context so the shopkeeper can reconcile */}
            <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-emerald-800">
                  Collected Today — آج کی وصولی
                </div>
                <div className="text-xs text-emerald-700">
                  {alarmData.todayCount} bill(s) received today
                </div>
              </div>
              <div className="text-3xl font-black text-emerald-700 tabular-nums">
                {alarmData.currency} {alarmData.todayReceived.toLocaleString()}
              </div>
            </div>
          </div>

          <DialogFooter className="px-6 pb-6 gap-3">
            <Button
              variant="outline"
              className="h-12 px-6 text-base font-bold border-2"
              onClick={() => {
                setAlarmOpen(false);
                if (settings?.enableLoadBill) {
                  setView("loadbill");
                  toast.success("→ Load & Bill Management");
                } else {
                  toast.info("Enable Load & Bill Management in Settings to see bills");
                }
              }}
            >
              View Bills
            </Button>
            {/* BIG acknowledge button — pressing it is what stops the
                repeating alarm sound (like silencing a machine fault). */}
            <Button
              className="h-12 px-8 text-lg font-black bg-red-600 hover:bg-red-700"
              onClick={() => setAlarmOpen(false)}
            >
              OK — ٹھیک ہے
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
