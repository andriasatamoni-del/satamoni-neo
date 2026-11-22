import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../shared/auth/AuthContext";
import { isCompanyWide } from "../shared/auth/roles";
import { useBranchOptions } from "../shared/auth/useBranchOptions";
import { usePaginatedQuery } from "../shared/api/usePaginatedQuery";
import { Badge, Button, Card, CardBody, CardHeader, CardTitle, Field, ListFilters, PageHeader, Pagination, Select, TBody, TD, TH, THead, TR, Table, useListState } from "../shared/ui";
import { SHIFT_ORDERS_LIST_PREFIX, ShiftReconciliationDetail } from "./shift-reconciliation/ShiftReconciliationDetail";
import { formatMoney, type ShiftSummary } from "./shift-reconciliation/types";

const SELECTED_SHIFT_PARAM = "shift";

const RECONCILIATION_FILTER_OPTIONS = [
  { value: "PENDING", label: "محتاج تقفيل" },
  { value: "RECONCILED", label: "اتقفل" },
];

export function ShiftReconciliationPage() {
  const { user } = useAuth();
  const companyWide = isCompanyWide(user);
  const { branches } = useBranchOptions(companyWide);
  const list = useListState(["branchId", "reconciliationStatus", "from", "to"] as const, { prefix: "recon." });
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedShiftId = searchParams.get(SELECTED_SHIFT_PARAM);

  const { setFilter } = list;
  const branchFilter = list.filters.branchId;
  useEffect(() => {
    if (companyWide && !branchFilter && branches.length > 0) setFilter("branchId", branches[0].id);
  }, [companyWide, branchFilter, branches, setFilter]);

  const reconciliationStatus = list.filters.reconciliationStatus || "PENDING";
  const shiftsQuery = usePaginatedQuery<ShiftSummary>(
    ["shifts", "reconciliation-list"],
    "/shifts",
    { ...list.params, status: "CLOSED", reconciliationStatus: reconciliationStatus === "ALL" ? "" : reconciliationStatus },
    { enabled: !companyWide || !!branchFilter }
  );

  function selectShift(id: string | null) {
    const next = new URLSearchParams(window.location.search);
    if (id) next.set(SELECTED_SHIFT_PARAM, id);
    else next.delete(SELECTED_SHIFT_PARAM);
    next.delete(`${SHIFT_ORDERS_LIST_PREFIX}page`);
    setSearchParams(next, { replace: true });
  }

  if (selectedShiftId) {
    return (
      <div>
        <PageHeader
          title="تقفيل الشيفت"
          description="راجع كل طلبات الشيفت وطرق الدفع، وبعدها اقفله أو سجّل العجز على الكاشير"
          actions={<Button variant="secondary" onClick={() => selectShift(null)}>رجوع للشيفتات</Button>}
        />
        <ShiftReconciliationDetail shiftId={selectedShiftId} />
      </div>
    );
  }

  const shifts = shiftsQuery.data?.items ?? [];

  return (
    <div>
      <PageHeader
        title="تقفيل الشيفتات"
        description="مراجعة المحاسب لكل شيفت مقفول: الطلبات وطرق الدفع وإجمالي كل طريقة، وتسجيل أي عجز على الكاشير"
      />
      <Card>
        <CardHeader>
          <CardTitle>الشيفتات المقفولة</CardTitle>
        </CardHeader>
        <CardBody>
          <ListFilters state={list} dateRange>
            {companyWide && (
              <Field label="الفرع">
                <Select value={branchFilter} onChange={(e) => setFilter("branchId", e.target.value)}>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>{branch.name}</option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="حالة التقفيل">
              <Select value={reconciliationStatus} onChange={(e) => setFilter("reconciliationStatus", e.target.value)}>
                {RECONCILIATION_FILTER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
                <option value="ALL">الكل</option>
              </Select>
            </Field>
          </ListFilters>
          <p className="mt-3 text-xs text-slate-500">
            الشيفتات اللي فرقها لسه مستني مراجعة المدير مش بتظهر هنا لحد ما تتراجع من شاشة الطلبات.
          </p>
        </CardBody>
        <CardBody className="p-0">
          <Table>
            <THead>
              <TR>
                <TH>الكاشير</TH>
                <TH>الفتح</TH>
                <TH>القفل</TH>
                <TH>الطلبات</TH>
                <TH>كاش</TH>
                <TH>كارت/محفظة</TH>
                <TH>أخرى</TH>
                <TH>فرق الدرج</TH>
                <TH>التقفيل</TH>
                <TH>إجراء</TH>
              </TR>
            </THead>
            <TBody>
              {shifts.length === 0 && (
                <TR>
                  <TD colSpan={10} className="text-center text-slate-500">
                    {shiftsQuery.isLoading ? "جاري التحميل..." : "مفيش شيفتات"}
                  </TD>
                </TR>
              )}
              {shifts.map((shift) => (
                <TR key={shift.id}>
                  <TD className="font-semibold">{shift.cashierName ?? "—"}</TD>
                  <TD>{new Date(shift.openedAt).toLocaleString("ar-EG")}</TD>
                  <TD>{shift.closedAt ? new Date(shift.closedAt).toLocaleString("ar-EG") : "—"}</TD>
                  <TD>{shift.orderCount}</TD>
                  <TD>{formatMoney(shift.cashSales)}</TD>
                  <TD>{formatMoney(shift.cardSales)}</TD>
                  <TD>{formatMoney(shift.otherSales)}</TD>
                  <TD className={(shift.cashVariance ?? 0) < 0 ? "font-bold text-red-600" : ""}>{formatMoney(shift.cashVariance ?? 0)}</TD>
                  <TD>
                    {shift.reconciliationStatus === "RECONCILED" ? (
                      <Badge tone={shift.shortageAmount > 0 ? "warning" : "success"}>
                        {shift.shortageAmount > 0
                          ? `اتقفل بعجز ${formatMoney(shift.shortageAmount)} (${shift.shortageResolution === "PURCHASE" ? "مشتريات" : "سلفة"})`
                          : "اتقفل"}
                      </Badge>
                    ) : (
                      <Badge tone="info">محتاج تقفيل</Badge>
                    )}
                  </TD>
                  <TD>
                    <Button size="sm" variant={shift.reconciliationStatus === "RECONCILED" ? "secondary" : "primary"} onClick={() => selectShift(shift.id)}>
                      {shift.reconciliationStatus === "RECONCILED" ? "عرض" : "مراجعة وتقفيل"}
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {shiftsQuery.data && (
            <Pagination
              total={shiftsQuery.data.total}
              limit={shiftsQuery.data.limit}
              offset={shiftsQuery.data.offset}
              onPageChange={list.setPage}
              isFetching={shiftsQuery.isFetching}
            />
          )}
        </CardBody>
      </Card>
    </div>
  );
}
