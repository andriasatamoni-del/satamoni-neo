# تعدد الشركات / Multi-company

## بالعربي

المجموعة شركتين منفصلتين قانونيًا جوه نفس السيستم:

| الشركة | الكود | المواقع | ملاحظات |
|---|---|---|---|
| شركة مطاعم ستاموني | `satamoni` | فروع محرم بك، الإبراهيمية، العصافرة | الشركة الافتراضية |
| فاندا تريد | `vanda_trade` | المخزن الرئيسي + المطبخ المركزي | مش مسجلة ضريبة قيمة مضافة. هامش البيع لستاموني 10% |

### القواعد
- كل موقع (فرع / مخزن / مطبخ مركزي) تابع لشركة واحدة (`branches.company_id`). أي مستند عليه فرع، الشركة بتتحسب من الفرع، والمستخدم مش بيختارها.
- السجلات اللي ملهاش فرع عليها `company_id` صريح: دليل الحسابات، القيود، الموردين، الخزائن (والحسابات البنكية تبع خزنتها)، فئات المصروفات، الموظفين، إقفالات السنة المالية.
- كل شركة ليها دليل حسابات منفصل (الملفات في `backend/seed/charts/*.csv`). الكود فريد جوه الشركة بس. الحساب "التجميعي" مينفعش يترحّل عليه (trigger في القاعدة).
- القيد وسطوره لازم يكونوا من نفس الشركة، وشركة القيد لازم تساوي شركة الفرع بتاعه (triggers في القاعدة). مفيش تحويل مباشر بين خزنتين من شركتين.
- التقارير (ميزان المراجعة، قائمة الدخل، دفتر الأستاذ، القيود، الخزائن، الموردين) بتتفلتر بالشركة. "كل الشركات" عرض **غير مجمّع**: مجموع الشركتين من غير استبعاد المعاملات بين الشركات.
- المالك/الأدمن (أي دور على مستوى الشركة كلها) بيشوف الشركتين وبيختار من القائمة اللي فوق. مستخدم الفرع مربوط تلقائيًا بشركة فرعه، والسيرفر بيرفض (403) أي طلب لشركة تانية.

### حسابات الترحيل التلقائي
بدل الأكواد الثابتة في الكود (1100، 4100، ...) كل قيد تلقائي بيطلب "دور" (`cash`، `sales_revenue`، `cogs`، `inventory`، ...) والدور بيتحول لحساب من جدول `company_posting_accounts` بالترتيب ده:
1. ربط على مستوى الفرع (مثلًا صندوق كل فرع).
2. ربط على مستوى الشركة.
3. الكود القديم لنفس الدور في دليل نفس الشركة (للتوافق مع الحسابات المستوردة من السيستم القديم).

الربط بيتعدل من صفحة المحاسبة (صلاحية `companies.manage`).

## English

### Data model
- `companies` (fixed ids: Satamoni `…c001`, Vanda Trade `…c002`): legal/tax fields (empty), `vat_registered`, `default_intercompany_markup_pct` (Vanda 10), `is_default`.
- `company_id NOT NULL DEFAULT <Satamoni>` added to `branches`, `accounts`, `journal_entries`, `fiscal_year_closings`, `suppliers`, `treasuries`, `expense_categories`, `employees`. Bank accounts inherit their treasury's company.
- Uniques became per company: `accounts(company_id, code)`, `suppliers(company_id, name)`, `expense_categories(company_id, name)`, `fiscal_year_closings(company_id, year)`.
- `company_posting_accounts(company_id, role, branch_id?, account_id)` with partial unique indexes for company-level and branch-level rows.
- Accounts gained `name_en`, `normal_balance` (`DEBIT`/`CREDIT`) and `is_postable` (group vs detail).

### Migrations
- `0033_multi_company`: generated schema + the two company rows.
- `0034_multi_company_backfill`: central-kitchen / warehouse locations (`is_central_kitchen` or a name containing مخزن / المطبخ المركزي / warehouse) move to Vanda Trade; employees follow their restricted branch; integrity triggers; `companies.manage` permission for `admin`.
- Existing journal entries stay in Satamoni: they were booked on Satamoni's (legacy) accounts, so moving them would split entries across two ledgers. A branch with journals can not change company (trigger).
- Charts are loaded from `backend/seed/charts/{satamoni,vanda_trade}.csv` by `seedCompanyCharts` at the end of `pnpm migrate` (idempotent, inside the migration lock). Default posting mappings come from `backend/seed/charts/posting-defaults.json`.

### Posting accounts: old → new
Satamoni keeps posting the legacy-backed roles to the legacy accounts (resolution step 3) until the accountant moves them, because moving them mid-year without a balance-transfer entry would split every balance across two accounts. "انقل كل الربط للدليل الجديد" (`POST /accounting/posting-accounts/apply-defaults {includeManual:true}`) applies the proposed mapping:

| Role | Legacy (Satamoni today) | Proposed Satamoni | Vanda Trade |
|---|---|---|---|
| cash | 1100 | per branch 1.1.1.1.01/02/03 | 1.1.1.1 |
| sales_revenue | 4100 | 4.1.1 | 4.2 |
| cogs | 5100 | 5.1 | 5.1 |
| inventory | 1400 | per branch 1.1.6.4/5/6 | 1.1.6.1 |
| supplier_payable | 2100 | **none postable** (2.1.1.1 is a group) | 2.1.1.1 |
| salaries_payable | 2400 | 2.1.3 | 2.1.3 |
| salaries_expense | 6100 | 6.1.1 | 6.2.1 |
| cash_variance | 6950 | 6.9.1 | 6.9.1 |
| other_operating_expense | 6900 | 6.7.3 | 6.10 |
| production_variance | 5300 | 5.4 | 5.5 |
| retained_earnings | 3200 | 3.3 | 3.3 |
| opening_balance_equity | 3300 | 3.5 | 3.5 |

New roles without a legacy account are mapped automatically: delivery fee 4.2, discounts 4.3.1, returns 4.3.2, card in transit per branch 1.1.3.3.0x, Talabat receivable 1.1.4.1, Talabat sales 4.1.3, InstaPay 1.1.3.1.01, Orange Cash 1.1.3.2.01, card fees 6.3.4, wastage 5.3, stock overage 4.4.2, employee advances 1.1.7.1, accrued expenses 2.1.4, VAT 2.1.5, purchase discounts 4.4.1, payable to Vanda 2.1.1.3, current-year result 3.4 (Vanda equivalents where the chart has them). `3.5 أرصدة افتتاحية / Opening Balance Equity` was added to both charts.

### API
- `GET /companies` (visible companies), `PATCH /companies/:id` (`companies.manage`, company-wide users).
- `companyId` query/body parameter on accounting accounts, journal entries, trial balance, income statement, readiness, fiscal-year closings, treasuries, bank accounts, suppliers. Omitted by a multi-company user = group view (`consolidated: false`); for a branch user it is always their company and any other value is 403.
- `GET/PUT/DELETE /accounting/posting-accounts`, `POST /accounting/posting-accounts/apply-defaults`.

### Not done yet (follow-ups)
- Intercompany flow (branch order → Vanda sales order → Vanda sales invoice + branch purchase invoice), B2B customers, price lists, eliminations / consolidated statements.
- Inventory transfers between a Vanda location and a Satamoni branch are still plain stock transfers with no journal; they must become intercompany sales.
- Accounting periods (month close) are still shared by both companies.
- Payroll runs, expense categories and the expenses/purchases screens are not filtered by company yet (columns exist, backfilled to Satamoni).
- Sales posting still books the order total to one revenue account; splitting delivery fee / discounts / channels uses the roles above in a later step.
- Stocktake charge accounts are still chosen by code (company-scoped), not by role.
- No balance sheet report exists yet.
