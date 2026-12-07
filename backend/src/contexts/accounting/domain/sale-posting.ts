import { POSTING_ROLE, type PostingRole } from "./posting-role";

// توزيع قيد البيع حسب القناة وطريقة الدفع:
//   مدين  حساب التحصيل (كاش الفرع / إنستاباي / أورانج كاش / بطاقات تحت التحصيل / مستحقات طلبات)  = إجمالي الطلب
//   مدين  خصومات وعروض المبيعات                                                                    = الخصم
//   دائن  إيراد المبيعات حسب القناة (توصيل مباشر / استلام من الفرع / منصة طلبات)                       = قيمة الأصناف
//   دائن  إيراد رسوم التوصيل                                                                       = رسوم التوصيل
// أي دور مش متربط بحساب في دليل الشركة بيرجع للسلوك القديم (الكاش / إيراد المبيعات العام، والخصم والتوصيل مدموجين في الإيراد)
// عشان القيد يترحّل دايمًا ومايتأجّلش بسبب حساب جديد ناقص.

export interface SaleChannelFacts {
  source: string | null;
  orderType: string | null;
  paymentKind: string | null;
  settlementChannel: string | null;
}

/** الحساب اللي الفلوس بتدخله. منصة طلبات بتحصّل هي من العميل، فالمستحق عليها مهما كانت طريقة الدفع المسجّلة. */
export function saleReceivingRole(facts: Pick<SaleChannelFacts, "source" | "paymentKind" | "settlementChannel">): PostingRole {
  if (facts.source === "talabat") return POSTING_ROLE.TALABAT_RECEIVABLE;
  if (facts.paymentKind === "card_or_wallet") {
    switch (facts.settlementChannel) {
      case "instapay": return POSTING_ROLE.INSTAPAY;
      case "orange_cash": return POSTING_ROLE.ORANGE_CASH;
      case "visa_pos": return POSTING_ROLE.CARD_IN_TRANSIT;
      default: return POSTING_ROLE.CASH;
    }
  }
  return POSTING_ROLE.CASH;
}

export function saleRevenueRole(facts: Pick<SaleChannelFacts, "source" | "orderType">): PostingRole {
  if (facts.source === "talabat") return POSTING_ROLE.TALABAT_SALES;
  if (facts.orderType === "takeaway") return POSTING_ROLE.TAKEAWAY_SALES;
  return POSTING_ROLE.SALES_REVENUE;
}

export interface SaleAmounts {
  total: number;
  discount: number;
  deliveryFee: number;
}

export interface SaleAccountIds {
  receiving: string;
  revenue: string;
  /** null = مفيش حساب خصومات، الخصم بيتخصم من الإيراد مباشرة */
  discounts: string | null;
  /** null = مفيش حساب رسوم توصيل، الرسوم بتتضاف على الإيراد */
  deliveryFee: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function buildSaleLines(amounts: SaleAmounts, ids: SaleAccountIds): { accountId: string; debit: number; credit: number }[] {
  const total = round2(amounts.total);
  const discount = ids.discounts ? round2(Math.max(amounts.discount, 0)) : 0;
  const fee = ids.deliveryFee ? round2(Math.max(amounts.deliveryFee, 0)) : 0;
  // الإيراد محسوب كباقي عشان القيد يتزن دايمًا حتى مع التقريب
  const revenue = round2(total + discount - fee);
  const lines = [
    { accountId: ids.receiving, debit: total, credit: 0 },
    { accountId: ids.discounts ?? "", debit: discount, credit: 0 },
    { accountId: ids.revenue, debit: 0, credit: revenue },
    { accountId: ids.deliveryFee ?? "", debit: 0, credit: fee },
  ];
  return lines.filter((l) => l.accountId && (l.debit > 0 || l.credit > 0));
}
