import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/session";

// GET /api/cards/aging
// Returns payment status / aging report for all shop cards.
// For each card, categorizes unpaid balance by age:
//   - currentMonth: unpaid purchases from this month
//   - month1: unpaid from last month
//   - month2: unpaid from 2 months ago
//   - month3Plus: unpaid from 3+ months ago
//   - paid: cards with no unpaid balance (advance or settled)
//
// User: "شاپ کارڈ کے اندر نا ہم نے ایک علیحدہ مینیو ایڈ کرنا ہے دیکھنے کے
// لیے کی شاپ کارڈ کون سے اس منتھ کے اندر پیڑ ہوئے ہیں اور کون سے ابھی تک
// نہیں ہوئے اور پرانے کون سے پیڈ ابھی تک نہیں ہوئے"

function getMonthStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const cards = await db.customerCard.findMany({
      include: {
        transactions: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { balance: "asc" },
      take: 500,
    });

    const now = new Date();
    const thisMonthStart = getMonthStart(now);
    const lastMonthStart = new Date(thisMonthStart.getFullYear(), thisMonthStart.getMonth() - 1, 1);
    const month2Start = new Date(thisMonthStart.getFullYear(), thisMonthStart.getMonth() - 2, 1);
    const month3Start = new Date(thisMonthStart.getFullYear(), thisMonthStart.getMonth() - 3, 1);

    const report = cards.map((card) => {
      const creditTypes = ["DEPOSIT", "CREDIT", "REFUND"];
      const debitTypes = ["PURCHASE", "WITHDRAWAL", "PAYMENT", "DEBIT"];

      // FIFO: apply credits (payments) to debits (purchases) oldest-first
      const debits: Array<{ date: Date; amount: number }> = [];
      let totalCredits = 0;

      for (const tx of card.transactions) {
        if (debitTypes.includes(tx.type)) {
          debits.push({ date: new Date(tx.createdAt), amount: tx.amount });
        } else if (creditTypes.includes(tx.type)) {
          totalCredits += tx.amount;
        }
      }

      debits.sort((a, b) => a.date.getTime() - b.date.getTime());

      let remainingCredits = totalCredits;
      const unpaidDebits: Array<{ date: Date; amount: number }> = [];
      for (const debit of debits) {
        if (remainingCredits >= debit.amount) {
          remainingCredits -= debit.amount;
        } else {
          unpaidDebits.push({
            date: debit.date,
            amount: debit.amount - remainingCredits,
          });
          remainingCredits = 0;
        }
      }

      let currentMonth = 0;
      let month1 = 0;
      let month2 = 0;
      let month3Plus = 0;

      for (const ud of unpaidDebits) {
        if (ud.date >= thisMonthStart) {
          currentMonth += ud.amount;
        } else if (ud.date >= lastMonthStart) {
          month1 += ud.amount;
        } else if (ud.date >= month2Start) {
          month2 += ud.amount;
        } else {
          month3Plus += ud.amount;
        }
      }

      const totalUnpaid = currentMonth + month1 + month2 + month3Plus;
      const isPaid = totalUnpaid <= 0.01; // tolerance for float

      // v2.10.156: Cash-in tracking by month — when did the customer LAST
      //   deposit money into their card?
      //   User: "لاسٹ منتھ میں کیش ان کنوں نے کیا ہے کروایا ہے اور کن نے
      //   نہیں کروایا ... لاسٹ ٹو منتھ سے کون سے کسٹمر ہے جنہوں نے کیشی
      //   نہیں کروایا اپنے شاپ کارڈ کے اندر لاف تھری منتھ میں کون سے ہیں
      //   جنہوں نے کیش اپنے اکاؤنٹ کے اندر نہیں کروایا"
      const deposits = card.transactions
        .filter((t) => creditTypes.includes(t.type))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()); // newest first
      const lastDeposit = deposits[0] || null;
      const lastDepositDate = lastDeposit ? new Date(lastDeposit.createdAt) : null;

      // Categorize by when the customer last did a cash-in:
      //   THIS_MONTH: deposited this month
      //   LAST_MONTH: deposited last month (but not this month)
      //   MONTH2: last deposit was 2 months ago
      //   MONTH3_PLUS: last deposit was 3+ months ago (or never)
      let cashInCategory: string;
      if (!lastDepositDate) {
        cashInCategory = "NEVER"; // never deposited
      } else if (lastDepositDate >= thisMonthStart) {
        cashInCategory = "THIS_MONTH";
      } else if (lastDepositDate >= lastMonthStart) {
        cashInCategory = "LAST_MONTH";
      } else if (lastDepositDate >= month2Start) {
        cashInCategory = "MONTH2";
      } else {
        cashInCategory = "MONTH3_PLUS";
      }

      // Count deposits per month for the summary
      const depositsThisMonth = deposits.filter((d) => new Date(d.createdAt) >= thisMonthStart).length;
      const depositsLastMonth = deposits.filter((d) => {
        const dt = new Date(d.createdAt);
        return dt >= lastMonthStart && dt < thisMonthStart;
      }).length;

      // v2.10.151: Include last payment info for the detailed view
      const lastPayment = card.transactions
        .filter((t) => creditTypes.includes(t.type))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
      const lastPurchase = card.transactions
        .filter((t) => debitTypes.includes(t.type))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];

      return {
        id: card.id,
        name: card.name,
        cardNumber: card.cardNumber,
        phone: card.phone,
        type: card.type,
        balance: card.balance,
        totalPurchases: card.totalPurchases,
        totalPaid: card.totalPaid,
        currentMonth,
        month1,
        month2,
        month3Plus,
        totalUnpaid,
        isPaid,
        // v2.10.156: Cash-in tracking
        cashInCategory,
        lastDepositDate: lastDeposit ? lastDeposit.createdAt : null,
        lastDepositAmount: lastDeposit ? lastDeposit.amount : 0,
        depositsThisMonth,
        depositsLastMonth,
        // v2.10.151: Last payment + last purchase info
        lastPaymentDate: lastPayment ? lastPayment.createdAt : null,
        lastPaymentAmount: lastPayment ? lastPayment.amount : 0,
        lastPaymentDesc: lastPayment ? (lastPayment.description || lastPayment.note || "") : "",
        lastPurchaseDate: lastPurchase ? lastPurchase.createdAt : null,
        lastPurchaseAmount: lastPurchase ? lastPurchase.amount : 0,
        category: isPaid
          ? "PAID"
          : month3Plus > 0
            ? "MONTH3_PLUS"
            : month2 > 0
              ? "MONTH2"
              : month1 > 0
                ? "MONTH1"
                : "CURRENT",
      };
    });

    const summary = {
      total: report.length,
      paid: report.filter((r) => r.isPaid).length,
      currentMonth: report.filter((r) => !r.isPaid && r.category === "CURRENT").length,
      month1: report.filter((r) => r.category === "MONTH1").length,
      month2: report.filter((r) => r.category === "MONTH2").length,
      month3Plus: report.filter((r) => r.category === "MONTH3_PLUS").length,
      totalUnpaidAmount: report.reduce((s, r) => s + r.totalUnpaid, 0),
      currentMonthAmount: report.reduce((s, r) => s + r.currentMonth, 0),
      month1Amount: report.reduce((s, r) => s + r.month1, 0),
      month2Amount: report.reduce((s, r) => s + r.month2, 0),
      month3PlusAmount: report.reduce((s, r) => s + r.month3Plus, 0),
      // v2.10.156: Cash-in tracking summary — who did cash-in when
      cashInThisMonth: report.filter((r) => r.cashInCategory === "THIS_MONTH").length,
      cashInLastMonth: report.filter((r) => r.cashInCategory === "LAST_MONTH").length,
      cashInMonth2: report.filter((r) => r.cashInCategory === "MONTH2").length,
      cashInMonth3Plus: report.filter((r) => r.cashInCategory === "MONTH3_PLUS").length,
      cashInNever: report.filter((r) => r.cashInCategory === "NEVER").length,
    };

    return NextResponse.json({ report, summary });
  } catch (e: any) {
    console.error("[cards/aging] Error:", e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
