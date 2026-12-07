import { POSTING_ROLE } from "../../../src/contexts/accounting/domain/posting-role";
import { buildSaleLines, saleReceivingRole, saleRevenueRole } from "../../../src/contexts/accounting/domain/sale-posting";

describe("توزيع قيد البيع حسب القناة وطريقة الدفع", () => {
  it("حساب التحصيل حسب طريقة الدفع، وطلبات دايمًا مستحقات على المنصة", () => {
    expect(saleReceivingRole({ source: "pos", paymentKind: "cash", settlementChannel: null })).toBe(POSTING_ROLE.CASH);
    expect(saleReceivingRole({ source: "pos", paymentKind: null, settlementChannel: null })).toBe(POSTING_ROLE.CASH);
    expect(saleReceivingRole({ source: "pos", paymentKind: "card_or_wallet", settlementChannel: "instapay" })).toBe(POSTING_ROLE.INSTAPAY);
    expect(saleReceivingRole({ source: "website", paymentKind: "card_or_wallet", settlementChannel: "orange_cash" })).toBe(POSTING_ROLE.ORANGE_CASH);
    expect(saleReceivingRole({ source: "pos", paymentKind: "card_or_wallet", settlementChannel: "visa_pos" })).toBe(POSTING_ROLE.CARD_IN_TRANSIT);
    expect(saleReceivingRole({ source: "pos", paymentKind: "card_or_wallet", settlementChannel: "vodafone_cash" })).toBe(POSTING_ROLE.CASH);
    expect(saleReceivingRole({ source: "talabat", paymentKind: "cash", settlementChannel: null })).toBe(POSTING_ROLE.TALABAT_RECEIVABLE);
  });

  it("الإيراد حسب القناة", () => {
    expect(saleRevenueRole({ source: "pos", orderType: "delivery" })).toBe(POSTING_ROLE.SALES_REVENUE);
    expect(saleRevenueRole({ source: "pos", orderType: "takeaway" })).toBe(POSTING_ROLE.TAKEAWAY_SALES);
    expect(saleRevenueRole({ source: "talabat", orderType: "delivery" })).toBe(POSTING_ROLE.TALABAT_SALES);
  });

  it("الخصم والتوصيل في حساباتهم والقيد متزن", () => {
    // أصناف 200، خصم 20، توصيل 15 => إجمالي 195
    const lines = buildSaleLines({ total: 195, discount: 20, deliveryFee: 15 }, { receiving: "R", revenue: "S", discounts: "D", deliveryFee: "F" });
    expect(lines).toEqual([
      { accountId: "R", debit: 195, credit: 0 },
      { accountId: "D", debit: 20, credit: 0 },
      { accountId: "S", debit: 0, credit: 200 },
      { accountId: "F", debit: 0, credit: 15 },
    ]);
  });

  it("لو مفيش حساب خصومات أو توصيل، بيتدمجوا في الإيراد", () => {
    const lines = buildSaleLines({ total: 195, discount: 20, deliveryFee: 15 }, { receiving: "R", revenue: "S", discounts: null, deliveryFee: null });
    expect(lines).toEqual([
      { accountId: "R", debit: 195, credit: 0 },
      { accountId: "S", debit: 0, credit: 195 },
    ]);
  });
});
