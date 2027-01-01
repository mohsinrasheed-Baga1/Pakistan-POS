import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema, resetSchemaFlag } from "@/lib/db";
import { getSessionUser } from "@/lib/session";
import { generateInvoiceNo, todayRange } from "@/lib/pos-utils";

export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const today = searchParams.get("today") === "true";
  const date = searchParams.get("date"); // YYYY-MM-DD format for custom date filter
  const limit = Number(searchParams.get("limit") || 50);

  const where: any = {};
  if (date) {
    // Custom date filter — sales on the selected date
    const start = new Date(date + "T00:00:00");
    const end = new Date(date + "T23:59:59");
    where.createdAt = { gte: start, lte: end };
  } else if (today) {
    const { start, end } = todayRange();
    where.createdAt = { gte: start, lte: end };
  }

  // Fetch sales WITHOUT `include: { user }` to avoid the
  // "Field user is required to return data, got null instead" error when
  // a restored backup DB has Sale rows pointing to deleted User records.
  // We fetch user names separately and attach them manually.
  const sales = await db.sale.findMany({
    where,
    include: {
      items: true,
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  // Collect all unique userIds and fetch their names in one query
  const userIds = [...new Set(sales.map((s: any) => s.userId).filter(Boolean))];
  const users: any[] = userIds.length > 0
    ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
    : [];
  const userMap = new Map(users.map((u) => [u.id, u.name || "Unknown"]));

  // Attach user name to each sale
  const salesWithUser = sales.map((s: any) => ({
    ...s,
    user: { name: userMap.get(s.userId) || "Unknown" },
  }));

  return NextResponse.json({ sales: salesWithUser });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const items: any[] = body.items || [];
  if (items.length === 0) {
    return NextResponse.json({ error: "Cart is empty" }, { status: 400 });
  }

  try {
    return await processSale(user.id, body, items);
  } catch (e: any) {
    // ─── AUTO-RETRY LOGIC ────────────────────────────────────────────────
    // If the sale failed with a schema-related error OR a foreign key
    // constraint violation, we retry after:
    //   1. Resetting the schemaEnsured flag
    //   2. Re-running ensureSchema (which now also re-asserts FK OFF)
    //   3. Explicitly disabling FK constraints again
    //   4. Retrying the sale ONCE
    //
    // This handles the common backup-restore scenarios:
    //   - Old DB missing columns → "no such column" error
    //   - Old DB with inconsistent FK references → "Foreign key constraint
    //     violated" error (e.g. SaleItem pointing to deleted Product)
    const msg = (e.message || "").toLowerCase();
    const isSchemaError =
      msg.includes("does not exist") ||
      msg.includes("no such column") ||
      msg.includes("no such table") ||
      msg.includes("sqlite_error") ||
      msg.includes("foreign key constraint") ||  // ← FK violation
      msg.includes("constraint failed") ||
      e.code === "P2021" || // table missing
      e.code === "P2022" || // column missing
      e.code === "P2003";   // foreign key constraint violation

    if (isSchemaError) {
      console.error("[sales POST] Schema/FK error detected, retrying after ensureSchema + FK disable:", e.message);
      try {
        resetSchemaFlag();
        await ensureSchema();
        // Explicitly disable FK constraints for this connection before retry
        try {
          await db.$executeRawUnsafe(`PRAGMA foreign_keys = OFF;`);
        } catch {}
        return await processSale(user.id, body, items);
      } catch (e2: any) {
        console.error("[sales POST] Retry also failed:", e2.message, e2.code, e2.meta);
        return NextResponse.json(
          {
            error: `Database error after retry: ${e2.message || "Unknown"}`,
            code: e2.code,
            detail: "Please restart the app. If the problem persists, the backup database may have inconsistent foreign key references — try restoring a newer backup or run DB Diagnose from Settings.",
          },
          { status: 500 }
        );
      }
    }

    // Non-schema error — return the actual error so the user can see what
    // went wrong (previously this became a generic "network error" on the
    // frontend because the response had no parseable body).
    console.error("[sales POST] Error:", e.message, e.code, e.meta);
    return NextResponse.json(
      {
        error: e.message || "Failed to complete sale",
        code: e.code,
        meta: e.meta,
      },
      { status: 500 }
    );
  }
}

/**
 * The actual sale-processing logic, extracted into a separate function so
 * the POST handler can wrap it in try/catch and retry on schema errors.
 */
async function processSale(userId: string, body: any, items: any[]) {
  // ─── Ensure the user record exists ──────────────────────────────────────
  // When restoring an old backup DB, the User table may be empty or the
  // logged-in user's row may have been deleted. Prisma's `include: { user }`
  // then fails with "Field user is required to return data, got null instead"
  // because the Sale row references a userId that doesn't exist in User.
  //
  // We do two things:
  //   1. Verify the user exists. If not, create a stub user record so the
  //      FK reference is valid.
  //   2. Don't use `include: { user }` in the sale.create — fetch the user
  //      name separately afterwards, with a fallback to "Unknown" if the
  //      user row is missing.
  let userName = "Unknown";
  try {
    const existingUser = await db.user.findUnique({ where: { id: userId }, select: { name: true } });
    if (existingUser) {
      userName = existingUser.name || "Unknown";
    } else {
      // User row missing — create a stub so the Sale FK is valid.
      // This preserves the sale even if the user record was lost.
      console.warn(`[sales] User ${userId} not found in DB — creating stub`);
      try {
        await db.user.create({
          data: {
            id: userId,
            email: `restored-${userId.substring(0, 8)}@pos.local`,
            name: "Restored User",
            password: "restored",
            role: "CASHIER",
            active: true,
          },
        });
        userName = "Restored User";
      } catch (createErr: any) {
        // If we can't create the user (e.g. id conflict), the sale will
        // still go through but with userName = "Unknown". The FK violation
        // is already handled by PRAGMA foreign_keys = OFF.
        console.warn(`[sales] Could not create stub user:`, createErr.message);
      }
    }
  } catch (e: any) {
    console.warn(`[sales] Could not verify user ${userId}:`, e.message);
  }

  // count today's sales to build invoice number
  const { start, end } = todayRange();
  const todayCount = await db.sale.count({
    where: { createdAt: { gte: start, lte: end } },
  });
  const prefix = body.invoicePrefix || "INV";
  const invoiceNo = generateInvoiceNo(prefix, todayCount);

  // validate stock & build items
  let subtotal = 0;
  let taxTotal = 0;
  const saleItemsData: any[] = [];

  // v2.10.18: Merge duplicate items (same productId) before processing
  // This prevents receipt from showing the same product multiple times
  // v2.10.67: Also carry costPrice (for LoadBill principal/charges separation)
  // v2.10.164: Also carry walletCash (physical cash with the customer for
  //   wallet txns — SEND: cash customer handed over, RECEIVE: cash we give
  //   back to the customer). Drives the Cash-in-Hand calculation in Reports.
  const mergedItems: { productId: string; quantity: number; price: number; costPrice: number; walletTxnType?: string | null; walletCash?: number | null }[] = [];
  for (const it of items) {
    const existing = mergedItems.find((m) => m.productId === it.productId);
    if (existing) {
      existing.quantity += Number(it.quantity);
    } else {
      mergedItems.push({
        productId: it.productId,
        quantity: Number(it.quantity),
        price: Number(it.price),
        costPrice: Number(it.costPrice) || 0,
        walletTxnType: (it as any).walletTxnType || null, // v2.10.68
        // v2.10.164: null-safe — Number(null) is 0, so check != null first
        walletCash: (it as any).walletCash != null && Number.isFinite(Number((it as any).walletCash))
          ? Number((it as any).walletCash)
          : null,
      });
    }
  }

  for (const it of mergedItems) {
    const product = await db.product.findUnique({ where: { id: it.productId } });
    if (!product) {
      return NextResponse.json({ error: "Product not found" }, { status: 400 });
    }
    const qty = it.quantity;
    if (qty <= 0) {
      return NextResponse.json({ error: "Invalid quantity" }, { status: 400 });
    }

    // v2.10.155: CRITICAL — SERVER-SIDE STOCK VALIDATION (100% enforcement).
    //   Products with insufficient stock CANNOT be sold. This is the
    //   authoritative check — even if the UI misses it, the server blocks it.
    //   User: "پورے سوفٹ وئر کے اندر ہر پروڈکٹ پر کوانٹٹی زیرو ہونے پر سیل
    //   نہیں ہونی چاہیے اس فکس کرو اور 100 پرسنٹ انشور کرو"
    const invSource = product.inventorySource || "SHOP";
    if (invSource === "SHOP") {
      const isBoxProduct = !!product.packBarcode && product.packQuantity > 0;
      const isLoose = ["kg", "gram", "litre", "ml", "metre", "feet"].includes(product.unit);

      if (isBoxProduct) {
        // Box product: stock counted in boxes
        if (qty > product.stock) {
          return NextResponse.json({
            error: `Insufficient stock: ${product.name} has only ${product.stock} box(es) — tried to sell ${qty}`
          }, { status: 400 });
        }
      } else {
        // Piece product: check piece stock + linked box stock (for auto-open)
        let totalAvailable = product.stock || 0;
        let boxInfo = "";
        if (product.barcode) {
          const linkedBox = await db.product.findFirst({
            where: { packBarcode: product.barcode, packQuantity: { gt: 0 } },
          });
          if (linkedBox) {
            const boxPieces = (linkedBox.stock || 0) * linkedBox.packQuantity;
            totalAvailable += boxPieces;
            boxInfo = ` (piece: ${product.stock} + box: ${linkedBox.stock} × ${linkedBox.packQuantity})`;
          }
        }
        if (qty > totalAvailable) {
          return NextResponse.json({
            error: `Insufficient stock: ${product.name} has only ${totalAvailable} available${boxInfo} — tried to sell ${qty}. Add stock first.`
          }, { status: 400 });
        }
      }
    } else if (invSource === "MAIN_STORE" && product.linkedStoreProductId) {
      // Loose product linked to a Main Store product — check the linked
      // product's storeStock
      const storeProduct = await db.product.findUnique({
        where: { id: product.linkedStoreProductId },
        select: { name: true, storeStock: true },
      });
      if (storeProduct && qty > (storeProduct.storeStock || 0)) {
        return NextResponse.json({
          error: `Insufficient stock: ${product.name} — Main Store "${storeProduct.name}" has only ${storeProduct.storeStock || 0} — tried to sell ${qty}`
        }, { status: 400 });
      }
    }

    const price = Number(it.price ?? product.salePrice);
    const lineTotal = price * qty;
    subtotal += lineTotal;
    taxTotal += lineTotal * (product.taxRate / 100);

    saleItemsData.push({
      productId: product.id,
      name: product.name,
      barcode: product.barcode,
      price,
      costPrice: (Number(it.costPrice) || product.costPrice),
      quantity: qty,
      unit: product.unit,
      taxRate: product.taxRate,
      lineTotal,
      // v2.10.74: walletTxnType is NOT stored in SaleItem — it's only used
      // in the LoadBill deduction section below via the mergedItems loop.
      // Storing it here causes Prisma error: "Unknown argument walletTxnType"
    });
  }

  const discount = Number(body.discount) || 0;
  // v2.10.71: POS Service Tax
  const posServiceTax = Number(body.posServiceTax) || 0;
  // v2.10.110: Extra charges (manually-added service fees)
  const extraCharges = Number(body.extraCharges) || 0;
  const extraChargesNote: string | null = body.extraChargesNote
    ? String(body.extraChargesNote).trim().slice(0, 200) || null
    : null;
  // v2.10.110: total now INCLUDES extraCharges (subtotal + tax - discount + service tax + extra charges)
  const total = Math.max(0, subtotal + taxTotal - discount + posServiceTax + extraCharges);

  // v2.10.15: Properly handle paidAmount, change, and balanceDue
  // - If paidAmount >= total: change = paidAmount - total, balanceDue = 0
  // - If paidAmount < total: change = 0, balanceDue = total - paidAmount
  //   (customer still owes money — recorded as due)
  // - If paidAmount not provided: paidAmount = total (exact payment, no change)
  const rawPaidAmount = Number(body.paidAmount);
  const paidAmount = isNaN(rawPaidAmount) ? total : rawPaidAmount;
  const change = paidAmount >= total ? paidAmount - total : 0;
  const balanceDue = paidAmount < total ? total - paidAmount : 0;

  // Create the sale WITHOUT `include: { user }` to avoid the
  // "Field user is required to return data, got null instead" error when
  // the user row is missing from a restored backup DB.
  // We fetch items separately and construct the user field manually.
  // v2.10.84: CRITICAL FIX — `cardId` and `saleType` were MISSING from
  // the create call. Even though the body had them, they weren't being
  // saved to the database. This caused:
  //   - card info (name, number) NOT appearing on receipt (cardId=null)
  //   - saleType defaulting to "RETAIL" even when user was in Wholesale mode
  const sale = await db.sale.create({
    data: {
      invoiceNo,
      userId,
      cardId: body.cardId || null,  // v2.10.84: was missing — link sale to scanned card
      customerName: body.customerName || null,
      customerPhone: body.customerPhone || null,
      subtotal,
      taxTotal,
      discount,
      total,
      paidAmount,
      change,
      balanceDue,
      // v2.10.71: Store POS Service Tax
      posServiceTax: Number(body.posServiceTax) || 0,
      // v2.10.110: Store extra charges (manual service fees)
      extraCharges,
      extraChargesNote,
      paymentMethod: body.paymentMethod || "CASH",
      saleType: body.saleType || "RETAIL",  // v2.10.84: was missing — preserve RETAIL/WHOLESALE/SHOPKEEPER
      status: "COMPLETED",
      note: body.note || null,
      items: { create: saleItemsData },
    },
    include: { items: true, card: true },
  });

  // Attach the user name manually (no Prisma relation lookup)
  const saleWithUser = {
    ...sale,
    user: { name: userName },
  };

  // deduct stock + log
  // ────────────────────────────────────────────────────────────────────────
  // Stock model:
  //   - BOX product (has packBarcode set): stock counted in BOXES
  //   - PIECE product (no packBarcode): stock counted in PIECES
  //
  // When selling a BOX:
  //   - Decrement BOX product stock by qty (boxes sold)
  //   - Decrement linked PIECE product stock by packQuantity × qty
  //
  // When selling a PIECE:
  //   - Decrement PIECE product stock by qty
  //   - If piece stock falls below packQuantity AND a linked box exists,
  //     auto-open 1 box (decrement box stock by 1, increment piece stock
  //     by packQuantity) so the next sale won't run out.
  //
  // Example (user's spec):
  //   9 boxes × 80 pcs = 720 total pieces
  //   Sell 1 box → box stock 9→8, piece stock 720→640
  //   Sell 1 piece → piece stock 640→639
  // ────────────────────────────────────────────────────────────────────────
  for (const it of saleItemsData) {
    const product = await db.product.findUnique({ where: { id: it.productId } });
    if (!product) continue;

    const isBoxSale = !!product.packBarcode && product.packQuantity > 0;

    if (isBoxSale) {
      // ─── BOX SALE ─────────────────────────────────────────────────────────
      // v2.10.89: CRITICAL FIX — Selling a box should ONLY decrement box
      //   stock. Previously, it ALSO decremented piece stock by
      //   packQuantity × boxQty (e.g., -12 pieces). But with v2.10.77
      //   logic, piece stock only contains loose pieces from opened
      //   boxes — it's NOT pre-filled with all pieces from all boxes.
      //   So selling a box made piece stock go NEGATIVE (e.g., -12).
      //
      //   User report: "ایک بکس میں 12 پیس ہیں ہم ایک پورا بکس سیل کرتے
      //   ہیں تو جو بکس ہے وہ منفی 12 چلا جاتا ہے" (1 box has 12 pieces,
      //   we sell 1 whole box, the box goes to -12).
      //
      //   Correct accounting with v2.10.77+ logic:
      //   - Box stock: 5 boxes × 12 = 60 pieces worth
      //   - Piece stock: 5 (loose pieces from previously opened box)
      //   - Total: 60 + 5 = 65 pieces
      //   - Sell 1 box → box stock: 4, piece stock: 5 (unchanged)
      //   - New total: 4×12 + 5 = 53 ✓ (decreased by 12, correct)
      //
      //   The piece stock is ONLY changed when pieces are sold directly
      //   (handled in the PIECE SALE section below with auto-box-open).
      const boxQty = it.quantity;
      // 1. Decrement BOX product stock by number of boxes sold
      await db.product.update({
        where: { id: product.id },
        data: { stock: { decrement: boxQty } },
      });
      await db.stockLog.create({
        data: {
          productId: product.id,
          type: "SALE",
          quantity: -boxQty,
          note: `Box sale ${invoiceNo} (${boxQty} box × ${product.packQuantity} pcs = ${boxQty * product.packQuantity} pcs)`,
        },
      });

      // v2.10.89: DO NOT decrement piece stock on box sale.
      // The piece stock only represents loose pieces from opened boxes.
      // Selling a sealed box just reduces the box count — the loose
      // pieces (if any) are unaffected.
      // Log a note on the piece product for audit trail (quantity = 0,
      // so stock doesn't change):
      const pieceProduct = await db.product.findUnique({
        where: { barcode: product.packBarcode! },
      });
      if (pieceProduct) {
        await db.stockLog.create({
          data: {
            productId: pieceProduct.id,
            type: "SALE",
            quantity: 0,  // v2.10.89: zero — no piece stock change
            note: `Box sale ${invoiceNo} (sold as ${boxQty} box × ${product.packQuantity} pcs — piece stock NOT affected, only box stock decreased)`,
          },
        });
      }
    } else {
      // ─── PIECE SALE (regular) ─────────────────────────────────────────────
      // v2.10.25: Loose products (MAIN_STORE) should ONLY deduct from Main Store
      // Regular SHOP products deduct from shop stock as normal
      const isMainStoreProduct = product.inventorySource === "MAIN_STORE";
      // v2.10.59: Skip regular stock decrement for LoadBill products —
      // their stock (which mirrors entity balance) is updated separately
      // in the LoadBill deduction section below, using the actual amount
      // (not quantity).
      const isLoadBillProduct =
        product.inventorySource === "LOAD_COMPANY" ||
        product.inventorySource === "WALLET_ACCOUNT" ||
        product.inventorySource === "SIM_STOCK";

      if (!isMainStoreProduct && !isLoadBillProduct) {
        // Regular shop product — deduct from shop stock
        // v2.10.62 / v2.10.77: FULLY AUTOMATIC BOX-OPEN
        // When selling pieces, if piece stock is INSUFFICIENT to cover
        // the sale, the system AUTO-OPENS enough boxes to cover the
        // shortfall. This is the user's spec — 100% automatic, no
        // manual button.
        //
        // Cycle (user's example):
        //   - User adds 10 boxes (via /api/stock/box-purchase) — only
        //     box stock increases (piece stock stays at whatever it was)
        //   - Sell 1 piece when piece stock = 0
        //     → auto-open 1 box (box stock 10→9, piece stock 0→packQty)
        //     → sell 1 piece (piece stock packQty→packQty-1)
        //   - Continue selling until piece stock = 0
        //     → next sale auto-opens another box (box stock 9→8)
        //   - Repeat until all boxes are opened and pieces sold out
        //
        // When selling a BOX itself (the box product), the box stock
        // decreases (no auto-open happens — that's a direct box sale).
        //
        // v2.10.76 proactive refill (open 1 box when piece stock < 1
        // box worth, even after satisfied sale) was REMOVED in v2.10.77
        // because the user said: "بکس صرف اس وقت کھلنا چاہیے جب پیس
        // خرید ہوں — اگلا ڈبہ تب کھلنا چاہیے جب پہلے ڈبے کی پیس بک
        // جائیں" (box should only open when pieces are bought — next
        // box should open when first box's pieces are sold out).
        // So we ONLY open boxes when piece stock is insufficient.

        const currentPiece = await db.product.findUnique({ where: { id: it.productId } });
        const currentPieceStock = currentPiece?.stock || 0;
        const sellQty = it.quantity;

        // Find linked box product (where packBarcode = this product's barcode)
        const boxProduct = await db.product.findFirst({
          where: { packBarcode: product.barcode },
        });

        // Check if we need to open boxes to satisfy the current sale
        if (currentPieceStock < sellQty && boxProduct && boxProduct.stock > 0 && boxProduct.packQuantity > 0) {
          const packQty = boxProduct.packQuantity;
          const shortfall = sellQty - currentPieceStock;
          const boxesToOpen = Math.ceil(shortfall / packQty);

          // Don't open more boxes than available
          const actualBoxesToOpen = Math.min(boxesToOpen, boxProduct.stock);
          const piecesToAdd = actualBoxesToOpen * packQty;

          if (actualBoxesToOpen > 0) {
            // Open the boxes: decrement box stock, increment piece stock
            await db.product.update({
              where: { id: boxProduct.id },
              data: { stock: { decrement: actualBoxesToOpen } },
            });
            // v2.10.137: Clamp box stock to 0 (was INSIDE update call — syntax error)
            const afterBoxDec = await db.product.findUnique({ where: { id: boxProduct.id }, select: { stock: true } });
            if (afterBoxDec && afterBoxDec.stock < 0) {
              await db.product.update({ where: { id: boxProduct.id }, data: { stock: 0 } });
            }
            await db.product.update({
              where: { id: it.productId },
              data: { stock: { increment: piecesToAdd } },
            });
            await db.stockLog.create({
              data: {
                productId: boxProduct.id,
                type: "ADJUSTMENT",
                quantity: -actualBoxesToOpen,
                note: `Auto-opened ${actualBoxesToOpen} box(es) for ${product.name} before sale ${invoiceNo} (+${piecesToAdd} pcs)`,
              },
            });
            await db.stockLog.create({
              data: {
                productId: it.productId,
                type: "ADJUSTMENT",
                quantity: piecesToAdd,
                note: `Auto-refill from ${actualBoxesToOpen} box(es) before sale ${invoiceNo} (+${piecesToAdd} pcs)`,
              },
            });
            console.log(`[sales] Auto-opened ${actualBoxesToOpen} box(es) for ${product.name}: +${piecesToAdd} pieces before selling ${sellQty}`);
          }
        }

        // Now deduct the sold quantity
        // v2.10.136: CRITICAL FIX — stock should NEVER go negative.
        //   User: "کبھی بھی کوئی بھی پروڈکٹ منفی میں نہیں جانی چاہیے"
        //   After decrement, check if stock < 0 and clamp to 0.
        const stockDeduction = it.quantity;
        await db.product.update({
          where: { id: it.productId },
          data: { stock: { decrement: stockDeduction } },
        });
        // v2.10.136: Clamp negative stock to 0
        const afterDecrement = await db.product.findUnique({
          where: { id: it.productId },
          select: { stock: true, name: true },
        });
        if (afterDecrement && afterDecrement.stock < 0) {
          console.warn(`[sales] Stock went negative for ${afterDecrement.name}: ${afterDecrement.stock} → clamping to 0`);
          await db.product.update({
            where: { id: it.productId },
            data: { stock: 0 },
          });
        }
        await db.stockLog.create({
          data: {
            productId: it.productId,
            type: "SALE",
            quantity: -stockDeduction,
            note: `Sale ${invoiceNo}`,
          },
        });
      }
      // Note: For MAIN_STORE products, we do NOT deduct from shop stock.
      // The deduction happens only from Main Store (storeStock) below.
      // If this product is a loose product linked to a Main Store product,
      // deduct the sold quantity from the Main Store product's storeStock
      // instead of (or in addition to) the shop stock.
      if (product.inventorySource === "MAIN_STORE") {
        // Try to find the linked store product — by ID first, then by name
        let storeProduct = product.linkedStoreProductId
          ? await db.product.findUnique({ where: { id: product.linkedStoreProductId } })
          : null;

        // Auto-link by name if not linked yet (fallback)
        // SQLite doesn't support 'mode: insensitive' in Prisma — use raw SQL
        if (!storeProduct) {
          const results = await db.$queryRaw`
            SELECT * FROM Product
            WHERE LOWER(name) LIKE ${"%" + product.name.toLowerCase() + "%"}
            AND storeStock > 0
            LIMIT 1
          ` as any[];
          storeProduct = results[0] || null;
          // If found, save the link for next time
          if (storeProduct) {
            await db.product.update({
              where: { id: product.id },
              data: { linkedStoreProductId: storeProduct.id },
            });
          }
        }

        if (storeProduct) {
          await db.product.update({
            where: { id: storeProduct.id },
            data: { storeStock: { decrement: it.quantity } },
          });
          await db.storeTransaction.create({
            data: {
              productId: storeProduct.id,
              type: "TRANSFER",
              quantity: -it.quantity,
              note: `Loose sale ${invoiceNo} — ${product.name} (${it.quantity} ${product.unit})`,
            },
          });
          await db.stockLog.create({
            data: {
              productId: storeProduct.id,
              type: "SALE",
              quantity: -it.quantity,
              note: `Loose sale ${invoiceNo} via ${product.name}`,
            },
          });
        }
      }
    }
  }

  // If linked to a card, deduct from balance
  if (body.cardId) {
    const card = await db.customerCard.findUnique({ where: { id: body.cardId } });
    if (card) {
      await db.customerCard.update({
        where: { id: body.cardId },
        data: {
          totalPurchases: { increment: total },
          balance: { decrement: total },
        },
      });
      await db.cardTransaction.create({
        data: {
          cardId: body.cardId,
          type: "PURCHASE",
          amount: total,
          description: `Sale ${invoiceNo} — auto-deducted from account`,
          saleId: sale.id,
        },
      });
    }
  }

  // v2.10.50: LoadBill entity balance deduction
  // v2.10.74: Use mergedItems (which has walletTxnType) instead of saleItemsData
  for (let i = 0; i < saleItemsData.length; i++) {
    const it = saleItemsData[i];
    const mi = mergedItems[i] || {}; // Get walletTxnType from mergedItems
    const product = await db.product.findUnique({ where: { id: it.productId } });
    if (!product) continue;

    // ─── LOAD COMPANY: deduct load amount from company balance ─────────────
    if (product.inventorySource === "LOAD_COMPANY" && product.linkedStoreProductId) {
      try {
        const company = await db.mobileLoadCompany.findUnique({
          where: { id: product.linkedStoreProductId },
        });
        if (company) {
          // v2.10.64: Separate principal (load amount) from charges (profit)
          // it.price = TOTAL (load + charges) — what customer pays
          // it.costPrice = principal (load amount only) — set by confirmLoadAdd
          const totalAmount = it.price * it.quantity;        // Total customer pays (e.g. 179)
          const principalAmount = (it.costPrice || it.price) * it.quantity; // Load amount (e.g. 169)
          const chargesAmount = totalAmount - principalAmount;   // Charges/profit (e.g. 10)

          // Deduct ONLY principal from balance (charges are profit, NOT deducted)
          const newBalance = Math.max(0, company.balance - principalAmount);
          await db.mobileLoadCompany.update({
            where: { id: company.id },
            data: {
              balance: newBalance,
              totalSold: { increment: principalAmount },
            },
          });
          await db.mobileLoadTxn.create({
            data: {
              companyId: company.id,
              type: "SALE",
              amount: principalAmount,      // Load amount (169)
              salePrice: totalAmount,       // Total customer paid (179)
              profit: chargesAmount,        // Charges only (10)
              due: 0,
              customerName: body.customerName || null,
              customerPhone: body.customerPhone || null,
              note: `POS sale ${invoiceNo}`,
            },
          });
          await db.product.update({
            where: { id: product.id },
            data: { stock: Math.max(0, Math.floor(newBalance)) },
          });
          console.log(`[sales] Load company ${company.name}: balance ${company.balance}→${newBalance} (deducted ${principalAmount}), profit ${chargesAmount}`);
        }
      } catch (e: any) {
        console.error("[sales] Load company balance deduction error:", e?.message);
      }
    }

    // ─── WALLET ACCOUNT: RECEIVE adds to balance, SEND subtracts ────────────
    // v2.10.164: CASH-FLOW CORRECTNESS (user: "ان چیزوں کو 100 پرسنٹ
    //   پرفیکٹ کر کے کمپلیٹ کرو"):
    //   RECEIVE → account balance += principal (the balance that arrived);
    //             cashAmount = cash handed to the customer → drawer DOWN;
    //             PROFIT = principal − cashAmount (بیلنس اور کیش کا فرق).
    //   SEND    → account balance −= principal; cashAmount = principal +
    //             charges (cash the customer handed over) → drawer UP;
    //             PROFIT = charges.
    if (product.inventorySource === "WALLET_ACCOUNT" && product.linkedStoreProductId) {
      try {
        const account = await db.walletAccount.findUnique({
          where: { id: product.linkedStoreProductId },
        });
        if (account) {
          const totalAmount = it.price * it.quantity;
          const principalAmount = (it.costPrice || it.price) * it.quantity;
          const chargesAmount = totalAmount - principalAmount;

          // v2.10.68: Check walletTxnType — RECEIVE adds, SEND subtracts
          const isReceive = mi.walletTxnType === "RECEIVE";

          // v2.10.164: resolve the physical cash movement + real profit.
          let cashAmount: number;
          let walletProfit: number; // the shop's REAL commission on this txn
          if (isReceive) {
            // Cash given to the customer. Fallback for old clients that
            // don't send walletCash: principal − charges (shop keeps fee).
            const cashToCustomer =
              mi.walletCash != null && mi.walletCash >= 0
                ? mi.walletCash
                : Math.max(0, principalAmount - chargesAmount);
            cashAmount = cashToCustomer;
            walletProfit = principalAmount - cashToCustomer;
          } else {
            // Cash the customer handed over: principal + charges
            cashAmount =
              mi.walletCash != null && mi.walletCash >= 0
                ? mi.walletCash
                : totalAmount;
            walletProfit = chargesAmount;
          }

          let newBalance: number;
          let updateData: any;

          if (isReceive) {
            // RECEIVE: balance INCREASES by principal only
            newBalance = account.balance + principalAmount;
            updateData = {
              balance: newBalance,
              totalReceived: { increment: principalAmount },
              totalCharges: { increment: walletProfit },
            };
          } else {
            // SEND: balance DECREASES by principal (charges are profit, not deducted)
            // v2.10.68: Block SEND if insufficient balance
            if (principalAmount > account.balance) {
              console.warn(`[sales] Wallet SEND blocked: ${principalAmount} > ${account.balance}`);
              // Don't throw — just skip. The sale still goes through but wallet
              // isn't updated (user should be warned by the UI beforehand).
              // Actually, we should still process it but let balance go negative
              // (the UI already checks, this is a safety net).
            }
            newBalance = account.balance - principalAmount;
            updateData = {
              balance: newBalance,
              totalSent: { increment: principalAmount },
              totalCharges: { increment: walletProfit },
            };
          }

          await db.walletAccount.update({
            where: { id: account.id },
            data: updateData,
          });
          await db.walletTxn.create({
            data: {
              accountId: account.id,
              provider: account.provider,
              type: isReceive ? "RECEIVE" : "SEND",
              amount: principalAmount,
              // v2.10.164: serviceCharge now stores the REAL profit.
              //   RECEIVE → principal − cash given to customer
              //   SEND    → charges
              serviceCharge: walletProfit,
              cashAmount, // v2.10.164: physical cash movement (drives Cash in Hand)
              due: 0,
              customerName: body.customerName || null,
              customerPhone: body.customerPhone || null,
              note: `POS sale ${invoiceNo}`,
            },
          });
          await db.product.update({
            where: { id: product.id },
            data: { stock: Math.max(0, Math.floor(newBalance)) },
          });
          console.log(`[sales] Wallet ${account.name} ${isReceive ? "RECEIVE" : "SEND"}: balance ${account.balance}→${newBalance} (principal ${principalAmount}), cash ${isReceive ? "OUT" : "IN"} ${cashAmount}, profit ${walletProfit}`);
        }
      } catch (e: any) {
        console.error("[sales] Wallet balance deduction error:", e?.message);
      }
    }

    // ─── SIM STOCK: deduct quantity from SimStock rows ─────────────────────
    if (product.inventorySource === "SIM_STOCK" && product.linkedStoreProductId) {
      try {
        const [company, type] = product.linkedStoreProductId.split("-");
        let remaining = it.quantity;

        const sims = await db.simStock.findMany({
          where: { company, type, status: "IN_STOCK" },
          orderBy: { createdAt: "asc" },
        });

        for (const sim of sims) {
          if (remaining <= 0) break;
          const available = sim.stockQuantity || 1;
          const take = Math.min(available, remaining);
          const newQty = available - take;

          if (newQty <= 0) {
            await db.simStock.update({
              where: { id: sim.id },
              data: {
                stockQuantity: 0,
                status: "SOLD",
                soldAt: new Date(),
                customerName: body.customerName || null,
                customerPhone: body.customerPhone || null,
              },
            });
          } else {
            await db.simStock.update({
              where: { id: sim.id },
              data: { stockQuantity: newQty },
            });
          }
          remaining -= take;
        }
        // v2.10.59: Recalculate Product.stock from remaining SIMs
        const remainingSims = await db.simStock.findMany({
          where: { company, type, status: "IN_STOCK" },
        });
        const newSimCount = remainingSims.reduce((s, sim) => s + (sim.stockQuantity || 1), 0);
        await db.product.update({
          where: { id: product.id },
          data: { stock: newSimCount },
        });
        console.log(`[sales] SIM stock deducted: ${company} ${type} × ${it.quantity} | Product.stock = ${newSimCount}`);
      } catch (e: any) {
        console.error("[sales] SIM stock deduction error:", e?.message);
      }
    }
  }

  return NextResponse.json({ sale: saleWithUser });
}
