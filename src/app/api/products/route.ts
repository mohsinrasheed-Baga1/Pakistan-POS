import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/session";
import { generateInternalBarcode } from "@/lib/pos-utils";
import { generateProductCode, generateBarcodeValue } from "@/lib/product-code";
import { generateBarcode } from "@/lib/barcode-engine";

// v2.10.116: PERFORMANCE FIX — Products API was returning ALL products
// without limit. With 1000+ products, this caused:
//   - Heavy DB query (no LIMIT clause)
//   - Large JSON payload over localhost
//   - Slow client-side filtering for lowStock/expiry modes
//   - React rendering 1000+ rows was very slow on the Products page
//
// FIX:
//   1. Default limit=200, max=1000 (was unlimited)
//   2. Server-side filtering for lowStock and expiry modes (was client-side)
//   3. Returns 'total' count so client knows how many products exist
//   4. Only selects category.name (was including entire category row)
//   5. Only selects product fields needed for the list view
// User: "جیسے جیسے ہم چیزیں ایڈ کرتے جاتے ہیں تو جب سٹور کے اندر ہم جا
// کر کوئی نئی چیز چیک کرنے لگتے ہیں یا ایڈ کرنے لگتے ہیں تھوڑا سلو ہو
// جاتا ہے تو اس کو زیادہ مزید بہتر بناؤ ذرا کہ یہ فاسٹ ہو جائے جہاں
// جہاں پر سلو ہے ڈیٹا زیادہ ہے"
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q") || "";
  const categoryId = searchParams.get("categoryId") || "";
  const barcode = searchParams.get("barcode") || "";
  // v2.10.158: Exact-match lookup of a linked BOX product by its
  // packBarcode (the barcode of the PIECE product it opens into).
  // Used by the POS when a piece product's stock is 0 but sealed boxes
  // may exist — the POS products list is search-filtered, so the box
  // product is usually NOT in it. This lets the UI ask the server
  // (authoritative DB) whether a box is available before blocking.
  const packBarcode = searchParams.get("packBarcode") || "";
  const lowStock = searchParams.get("lowStock") === "true";
  // v2.10.116: New pagination + filter params
  const limit = Math.min(Number(searchParams.get("limit")) || 200, 1000);
  const offset = Number(searchParams.get("offset")) || 0;
  const expiry = searchParams.get("expiry") === "true";

  const where: any = {};
  if (q) {
    where.OR = [
      { name: { contains: q } },
      { barcode: { contains: q } },
      { productCode: { contains: q } },
      // v2.10.124: Also search by searchCode (short 2-3 char code)
      { searchCode: { contains: q } },
    ];
  }
  if (categoryId) where.categoryId = categoryId;
  if (barcode) where.barcode = barcode;
  // v2.10.158: Exact packBarcode match (box product lookup)
  if (packBarcode) where.packBarcode = packBarcode;
  if (lowStock) {
    where.stock = { lte: db.product.fields.minStock };
  }
  // v2.10.116: Server-side expiry filter (was client-side)
  if (expiry) {
    const now = new Date();
    const thirtyDaysLater = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    where.expiryDate = { gte: now, lte: thirtyDaysLater };
    // Note: this only catches EXPIRING products (within 30 days).
    // Already-expired products (expiryDate < now) need a separate OR clause:
    where.OR = [
      ...(where.OR || []),
      { expiryDate: { lt: now } },
    ];
  }

  // v2.10.116: Use Promise.all to fetch products + count in parallel
  // Only select category.name (not the entire category row) — saves JSON payload
  const [products, total] = await Promise.all([
    db.product.findMany({
      where,
      // v2.10.116: Only select fields needed for list view — saves payload
      // and reduces DB query time. Full product details fetched on edit.
      select: {
        id: true,
        name: true,
        barcode: true,
        barcodeType: true,
        categoryId: true,
        vendorId: true,
        costPrice: true,
        salePrice: true,
        wholesalePrice: true,
        shopkeeperPrice: true,
        unit: true,
        stock: true,
        storeStock: true,
        minStock: true,
        taxRate: true,
        expiryDate: true,
        manufacturingDate: true,
        hasBarcode: true,
        image: true,
        active: true,
        packBarcode: true,
        packQuantity: true,
        packPrice: true,
        productCode: true,
        stickerSize: true,
        inventorySource: true,
        linkedStoreProductId: true,
        searchCode: true,  // v2.10.124: include searchCode in response
        createdAt: true,
        updatedAt: true,
        category: { select: { id: true, name: true } },
      },
      orderBy: { name: "asc" },
      take: limit,
      skip: offset,
    }),
    db.product.count({ where }),
  ]);
  return NextResponse.json({
    products,
    total,
    limit,
    offset,
    hasMore: offset + products.length < total,
  });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json();

  // Determine barcode
  let barcode = body.barcode?.trim();
  let barcodeType = body.barcodeType || "CODE128";
  const hasBarcode = body.hasBarcode !== false;

  // v2.10.120: If user provided a searchCode, use it as the barcode.
  //   User: "جس میں جیسا کہ ہم عارضی طور پر رکھتے ہیں ایم فائو یا ایم وی
  //   فائی五 ایم 3021 اس طرح پروڈکٹ کے لحاظ سے پروڈکٹ کے پہلے جو لفظ ہے
  //   جیسا کہ لو ہے تو لو کے لیے ایل لگا کر ساتھ دو تین پانچ یا اس
  //   لحاظ سے نمبر دیتا جائے جو کسی دوسری پروڈکٹ کے سچ نمبر سے میچ نہ ہو"
  if (body.searchCode?.trim()) {
    barcode = body.searchCode.trim().toUpperCase();
    barcodeType = "CODE128";
  }

  if (!barcode || barcode === "") {
    // v2.10.120: Auto-generate based on PRODUCT NAME (not category).
    //   Format: first letter of name (uppercase) + 3-digit sequential number.
    //   e.g., "Loose" → "L001", "Milk" → "M001", etc.
    //   Must be unique — increment number until we find one not in use.
    const productName = body.name?.trim() || "X";
    const firstLetter = productName.charAt(0).toUpperCase();
    // Find all products whose barcode starts with this letter
    const existingBarcodes = await db.product.findMany({
      where: { barcode: { startsWith: firstLetter } },
      select: { barcode: true },
    });
    // Extract numbers from existing barcodes to find the max
    let maxNum = 0;
    for (const p of existingBarcodes) {
      const numPart = p.barcode.substring(1); // everything after first letter
      const num = parseInt(numPart, 10);
      if (!isNaN(num) && num > maxNum) maxNum = num;
    }
    const nextNum = maxNum + 1;
    // Format: "L001" (padded to 3 digits, or more if needed)
    barcode = firstLetter + String(nextNum).padStart(3, "0");
    // Ensure uniqueness (double-check)
    let uniquenessCounter = 0;
    while (true) {
      const checkDup = await db.product.findUnique({ where: { barcode } });
      if (!checkDup) break;
      uniquenessCounter++;
      barcode = firstLetter + String(nextNum + uniquenessCounter).padStart(3, "0");
    }
    barcodeType = "CODE128";
  } else {
    // User scanned or typed a real manufacturer barcode.
    if (/^\d{13}$/.test(barcode)) {
      barcodeType = "EAN13";
    } else {
      barcodeType = "CODE128";
    }
  }

  // ensure unique
  const dup = await db.product.findUnique({ where: { barcode } });
  if (dup) {
    return NextResponse.json(
      { error: "This barcode already exists" },
      { status: 400 }
    );
  }

  // ─── Generate verified barcode SVG + PNG using bwip-js ──────────────
  // This pre-renders the barcode at product creation time so it doesn't
  // need to be regenerated on every print. The SVG is stored in the DB
  // and used directly for sticker printing.
  let barcodeSvg: string | null = null;
  let barcodePng: string | null = null;
  let barcodeVerified = false;
  let productCode: string | null = null;

  try {
    // For internal products (CODE128), the productCode is the barcode value
    if (barcodeType === "CODE128" && !body.barcode?.trim()) {
      productCode = barcode; // e.g. "RICE00120"
    } else if (body.productCode?.trim()) {
      productCode = body.productCode.trim();
    }

    const genResult = await generateBarcode({
      format: barcodeType as any,
      value: barcode,
      scale: 2,
      height: 10,
      includeText: true,
      verify: true,
    });

    if (genResult.success) {
      barcodeSvg = genResult.svg;
      barcodePng = genResult.pngBase64;
      barcodeVerified = genResult.verified;
    }
  } catch (e) {
    console.error("[products POST] barcode generation failed:", e);
    // Continue without pre-rendered barcode — StickerPrinter will generate on-demand
  }

  // v2.10.124: Generate searchCode — short 2-3 char code based on product name.
  //   If user provided one, use it. Otherwise auto-generate: first letter + number.
  let searchCode = body.searchCode?.trim().toUpperCase() || "";
  if (!searchCode) {
    const productName = (body.name || "").trim();
    const firstLetter = productName.charAt(0).toUpperCase() || "X";
    // Find max number for this letter
    const existing = await db.product.findMany({
      where: { searchCode: { startsWith: firstLetter } },
      select: { searchCode: true },
    });
    let maxNum = 0;
    for (const p of existing) {
      if (!p.searchCode) continue;
      const numPart = p.searchCode.substring(1);
      const num = parseInt(numPart, 10);
      if (!isNaN(num) && num > maxNum) maxNum = num;
    }
    searchCode = firstLetter + String(maxNum + 1).padStart(2, "0");
  }

  const product = await db.product.create({
    data: {
      name: body.name,
      barcode,
      barcodeType,
      categoryId: body.categoryId || null,
      vendorId: body.vendorId || null,
      costPrice: Number(body.costPrice) || 0,
      salePrice: Number(body.salePrice) || 0,
      wholesalePrice: Number(body.wholesalePrice) || 0,
      shopkeeperPrice: Number(body.shopkeeperPrice) || 0,
      unit: body.unit || "piece",
      stock: Math.max(0, Number(body.stock) || 0), // v2.10.136: Never negative
      storeStock: Number(body.storeStock) || 0,
      minStock: Number(body.minStock) || 0,
      taxRate: Number(body.taxRate) || 0,
      expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
      manufacturingDate: body.manufacturingDate ? new Date(body.manufacturingDate) : null,
      hasBarcode,
      image: body.image || null,
      active: body.active !== false,
      packBarcode: body.packBarcode || null,
      packQuantity: Number(body.packQuantity) || 0,
      packPrice: Number(body.packPrice) || 0,
      // Industrial Barcode System
      productCode,
      barcodeSvg,
      barcodePng,
      barcodeVerified,
      stickerSize: body.stickerSize || "50x30",
      packingDate: body.packingDate ? new Date(body.packingDate) : null,
      // Loose Product Support
      inventorySource: body.inventorySource || "SHOP",
      linkedStoreProductId: body.linkedStoreProductId || null,
      // v2.10.124: Search Code — separate from barcode, used for POS search
      searchCode,
    },
    include: { category: true, vendor: true },
  });

  // stock log for initial stock
  if (product.stock > 0) {
    await db.stockLog.create({
      data: {
        productId: product.id,
        type: "PURCHASE",
        quantity: product.stock,
        note: "Initial stock",
      },
    });
  }

  return NextResponse.json({ product });
}
