import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/session";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const settings = await db.settings.findUnique({ where: { id: "shop" } });
  if (!settings) {
    const created = await db.settings.create({ data: { id: "shop" } });
    return NextResponse.json({ settings: created });
  }
  return NextResponse.json({ settings });
}

export async function PUT(req: NextRequest) {
  const user = await getSessionUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ error: "Admin only" }, { status: 403 });
  }
  const body = await req.json();
  const data: any = {
    shopName: body.shopName,
    subName: body.subName ?? null,
    logo: body.logo ?? null,
    shopAddress: body.shopAddress,
    shopPhone: body.shopPhone,
    currency: body.currency,
    taxEnabled: body.taxEnabled === true,
    defaultTax: Number(body.defaultTax) || 0,
    receiptFooter: body.receiptFooter,
    invoicePrefix: body.invoicePrefix,
    printerWidth: Number(body.printerWidth) === 80 ? 80 : 58,
    // v2.10.18: Save printer names for silent printing
    receiptPrinterName: typeof body.receiptPrinterName === "string" && body.receiptPrinterName.trim()
      ? body.receiptPrinterName.trim()
      : null,
    stickerPrinterName: typeof body.stickerPrinterName === "string" && body.stickerPrinterName.trim()
      ? body.stickerPrinterName.trim()
      : null,
  };
  // Multi-computer sharing fields (optional). When present we persist them
  // alongside the other settings so the GET /api/settings response reflects
  // the current sharing mode to the UI.
  if (typeof body.shareMode === "string") {
    const mode = body.shareMode;
    if (mode === "local" || mode === "host" || mode === "client") {
      data.shareMode = mode;
    }
  }
  if (body.dbNetworkPath !== undefined) {
    const p = typeof body.dbNetworkPath === "string" ? body.dbNetworkPath.trim() : "";
    data.dbNetworkPath = p ? p : null;
  }
  // Google Drive backup integration fields (optional, nullable).
  // An empty string is treated as null (disconnects Google Drive).
  if (body.googleClientId !== undefined) {
    const v = typeof body.googleClientId === "string" ? body.googleClientId.trim() : "";
    data.googleClientId = v ? v : null;
  }
  if (body.googleClientSecret !== undefined) {
    const v = typeof body.googleClientSecret === "string" ? body.googleClientSecret.trim() : "";
    data.googleClientSecret = v ? v : null;
  }
  if (body.googleRefreshToken !== undefined) {
    const v = typeof body.googleRefreshToken === "string" ? body.googleRefreshToken.trim() : "";
    data.googleRefreshToken = v ? v : null;
  }
  // v2.10.56: Enable Load & Bill Management toggle
  if (body.enableLoadBill !== undefined) {
    data.enableLoadBill = body.enableLoadBill === true;
  }
  // v2.10.71: POS Service Tax settings
  if (body.posServiceTaxEnabled !== undefined) {
    data.posServiceTaxEnabled = body.posServiceTaxEnabled === true;
  }
  if (body.posServiceTaxPercent !== undefined) {
    data.posServiceTaxPercent = Number(body.posServiceTaxPercent) || 0;
  }
  if (body.posServiceTaxMinItems !== undefined) {
    data.posServiceTaxMinItems = Number(body.posServiceTaxMinItems) || 5;
  }
  // v2.10.86: POS Service Tax type + fixed amount
  // - type: "percentage" (default) or "fixed"
  // - fixedAmount: Rs amount applied when itemCount >= minItems
  if (body.posServiceTaxType !== undefined) {
    const t = String(body.posServiceTaxType);
    data.posServiceTaxType = (t === "fixed" || t === "percentage") ? t : "percentage";
  }
  if (body.posServiceTaxFixedAmount !== undefined) {
    data.posServiceTaxFixedAmount = Number(body.posServiceTaxFixedAmount) || 0;
  }
  // v2.10.159: Alarm settings (daily bill-payment reminder times).
  //   alarmTimes: JSON array of "HH:MM" strings, e.g. ["09:00","20:00"].
  if (body.alarmEnabled !== undefined) {
    data.alarmEnabled = body.alarmEnabled === true;
  }
  if (body.alarmTimes !== undefined) {
    // Validate: must parse as an array of HH:MM strings
    try {
      const times =
        typeof body.alarmTimes === "string"
          ? JSON.parse(body.alarmTimes)
          : body.alarmTimes;
      const valid = Array.isArray(times)
        ? times.every(
            (t: any) =>
              typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
          )
        : false;
      data.alarmTimes = valid ? JSON.stringify(times) : "[]";
    } catch {
      data.alarmTimes = "[]";
    }
  }
  // v2.10.160: Alarm sound selection — must be one of the known sound ids
  //   in src/lib/alarm-sounds.ts. Unknown/empty values fall back to "beep".
  //   User: "اواز مختلف شامل کرو اپنی مرضی سے یوزر سلیکٹ کر سکے"
  if (body.alarmSound !== undefined) {
    // v2.10.161: + fault / emergency / urgent (machine-fault style alarms)
    const validSounds = ["fault", "emergency", "urgent", "beep", "chime", "dingdong", "alarm", "siren", "melody"];
    const s = String(body.alarmSound);
    data.alarmSound = validSounds.includes(s) ? s : "fault";
  }
  const settings = await db.settings.upsert({
    where: { id: "shop" },
    update: data,
    create: { id: "shop", ...data },
  });

  // v2.10.40: Auto-sync shop_info to Supabase when settings change
  // This ensures the customer card page always shows the right shop name/address
  // (no "My Shop" default). Settings PUT is called when the user saves their
  // shop name in Settings → Shop Info.
  try {
    const { forceSyncShopInfo } = await import("@/lib/supabase-sync");
    // forceSync bypasses the rate limit so it always syncs immediately
    // on settings change
    await forceSyncShopInfo();
  } catch (e: any) {
    console.warn("[Settings PUT] shop_info sync failed (non-fatal):", e?.message);
  }

  return NextResponse.json({ settings });
}
