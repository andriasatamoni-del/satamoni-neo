export const POSTING_ROLE = {
  CASH: "cash",
  SALES_REVENUE: "sales_revenue",
  COGS: "cogs",
  INVENTORY: "inventory",
  SUPPLIER_PAYABLE: "supplier_payable",
  SALARIES_PAYABLE: "salaries_payable",
  SALARIES_EXPENSE: "salaries_expense",
  CASH_VARIANCE: "cash_variance",
  OTHER_OPERATING_EXPENSE: "other_operating_expense",
  PRODUCTION_VARIANCE: "production_variance",
  RETAINED_EARNINGS: "retained_earnings",
  CURRENT_YEAR_RESULT: "current_year_result",
  OPENING_BALANCE_EQUITY: "opening_balance_equity",
  DELIVERY_FEE_REVENUE: "delivery_fee_revenue",
  SALES_DISCOUNTS: "sales_discounts",
  SALES_RETURNS: "sales_returns",
  CARD_IN_TRANSIT: "card_in_transit",
  TALABAT_RECEIVABLE: "talabat_receivable",
  TALABAT_SALES: "talabat_sales",
  TAKEAWAY_SALES: "takeaway_sales",
  INSTAPAY: "instapay",
  ORANGE_CASH: "orange_cash",
  CARD_FEES: "card_fees",
  INVENTORY_WASTAGE: "inventory_wastage",
  STOCK_OVERAGE: "stock_overage",
  EMPLOYEE_ADVANCES: "employee_advances",
  ACCRUED_EXPENSES: "accrued_expenses",
  VAT_PAYABLE: "vat_payable",
  VAT_INPUT: "vat_input",
  PURCHASE_DISCOUNTS: "purchase_discounts",
  INTERCOMPANY_PAYABLE: "intercompany_payable",
  ACCUMULATED_DEPRECIATION: "accumulated_depreciation",
  DEPRECIATION_EXPENSE: "depreciation_expense",
  ASSET_DISPOSAL_GAIN: "asset_disposal_gain",
  ASSET_DISPOSAL_LOSS: "asset_disposal_loss",
  WHT_PAYABLE: "wht_payable",
  WHT_RECEIVABLE: "wht_receivable",
  CUSTOMER_RECEIVABLE: "customer_receivable",
} as const;

export type PostingRole = (typeof POSTING_ROLE)[keyof typeof POSTING_ROLE];

export interface PostingRoleDefinition {
  role: PostingRole;
  label: string;
  legacyCode: string | null;
  perBranch: boolean;
}

export const POSTING_ROLES: readonly PostingRoleDefinition[] = [
  { role: POSTING_ROLE.CASH, label: "النقدية بالصندوق", legacyCode: "1100", perBranch: true },
  { role: POSTING_ROLE.SALES_REVENUE, label: "إيراد المبيعات", legacyCode: "4100", perBranch: false },
  { role: POSTING_ROLE.COGS, label: "تكلفة البضاعة المباعة", legacyCode: "5100", perBranch: false },
  { role: POSTING_ROLE.INVENTORY, label: "المخزون", legacyCode: "1400", perBranch: true },
  { role: POSTING_ROLE.SUPPLIER_PAYABLE, label: "الموردين (دائنون)", legacyCode: "2100", perBranch: false },
  { role: POSTING_ROLE.SALARIES_PAYABLE, label: "رواتب مستحقة", legacyCode: "2400", perBranch: false },
  { role: POSTING_ROLE.SALARIES_EXPENSE, label: "مصروف الرواتب", legacyCode: "6100", perBranch: false },
  { role: POSTING_ROLE.CASH_VARIANCE, label: "فروق الكاش والتقفيل", legacyCode: "6950", perBranch: false },
  { role: POSTING_ROLE.OTHER_OPERATING_EXPENSE, label: "مصروفات تشغيل أخرى", legacyCode: "6900", perBranch: false },
  { role: POSTING_ROLE.PRODUCTION_VARIANCE, label: "فروق التصنيع والتسوية", legacyCode: "5300", perBranch: false },
  { role: POSTING_ROLE.RETAINED_EARNINGS, label: "الأرباح المرحلة", legacyCode: "3200", perBranch: false },
  { role: POSTING_ROLE.CURRENT_YEAR_RESULT, label: "أرباح (خسائر) العام", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.OPENING_BALANCE_EQUITY, label: "أرصدة افتتاحية", legacyCode: "3300", perBranch: false },
  { role: POSTING_ROLE.DELIVERY_FEE_REVENUE, label: "إيراد رسوم التوصيل", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.SALES_DISCOUNTS, label: "خصومات المبيعات", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.SALES_RETURNS, label: "مردودات المبيعات", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.CARD_IN_TRANSIT, label: "بطاقات الدفع تحت التحصيل", legacyCode: null, perBranch: true },
  { role: POSTING_ROLE.TALABAT_RECEIVABLE, label: "مستحقات منصة طلبات", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.TALABAT_SALES, label: "مبيعات منصة طلبات", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.TAKEAWAY_SALES, label: "مبيعات الاستلام من الفرع", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.INSTAPAY, label: "إنستاباي", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.ORANGE_CASH, label: "أورانج كاش", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.CARD_FEES, label: "عمولة بطاقات الدفع", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.INVENTORY_WASTAGE, label: "هالك وتالف المخزون", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.STOCK_OVERAGE, label: "زيادة الجرد والصناديق", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.EMPLOYEE_ADVANCES, label: "سلف العاملين", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.ACCRUED_EXPENSES, label: "مصروفات مستحقة", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.VAT_PAYABLE, label: "ضريبة القيمة المضافة", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.VAT_INPUT, label: "ضريبة المدخلات (المشتريات)", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.PURCHASE_DISCOUNTS, label: "خصم مكتسب", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.INTERCOMPANY_PAYABLE, label: "مستحق للشركة الشقيقة (فاندا تريد)", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.ACCUMULATED_DEPRECIATION, label: "مجمع إهلاك الأصول الثابتة", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.DEPRECIATION_EXPENSE, label: "مصروف إهلاك الأصول الثابتة", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.ASSET_DISPOSAL_GAIN, label: "أرباح بيع أصول ثابتة", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.ASSET_DISPOSAL_LOSS, label: "خسائر بيع واستبعاد أصول ثابتة", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.WHT_PAYABLE, label: "ضرائب الخصم والتحصيل تحت حساب (مستحقة للمصلحة)", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.WHT_RECEIVABLE, label: "ضرائب مخصومة لنا من العملاء", legacyCode: null, perBranch: false },
  { role: POSTING_ROLE.CUSTOMER_RECEIVABLE, label: "العملاء (ذمم مدينة)", legacyCode: null, perBranch: false },
];

export function postingRoleDefinition(role: PostingRole): PostingRoleDefinition {
  const found = POSTING_ROLES.find((r) => r.role === role);
  if (!found) throw new Error(`unknown posting role: ${role}`);
  return found;
}

export function isPostingRole(value: string): value is PostingRole {
  return POSTING_ROLES.some((r) => r.role === value);
}
