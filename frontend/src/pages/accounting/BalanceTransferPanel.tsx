import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../../shared/api/client";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input, Select } from "../../shared/ui/Field";
import { TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import type { ChartAccount } from "./ChartOfAccountsTree";

interface TransferRow {
  fromAccountId: string;
  fromCode: string;
  fromName: string;
  accountType: string;
  branchId: string | null;
  branchName: string | null;
  netDebit: number;
  suggestedAccountId: string | null;
}
interface TransferPreview { rows: TransferRow[]; legacyAccounts: number }
interface TransferResult { entries: number; linesMoved: number; rolesSwitched: boolean; deactivated: number }

const fmt = (n: number) => n.toLocaleString("ar-EG", { maximumFractionDigits: 2 });
const rowKey = (r: Pick<TransferRow, "fromAccountId" | "branchId">) => `${r.fromAccountId}|${r.branchId ?? ""}`;
const today = () => new Date().toISOString().slice(0, 10);

// نقل أرصدة الدليل القديم (1100/4100/...) لشجرة الحسابات الجديدة بقيد واحد لكل فرع، مع تحويل الربط التلقائي.
export function BalanceTransferPanel({ companyId, accounts }: { companyId: string; accounts: ChartAccount[] }) {
  const queryClient = useQueryClient();
  const [asOf, setAsOf] = useState(today());
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [switchRoles, setSwitchRoles] = useState(true);
  const [deactivate, setDeactivate] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TransferResult | null>(null);

  const preview = useQuery({
    queryKey: ["accounting", "balance-transfer", companyId, asOf],
    queryFn: () => apiRequest<TransferPreview>(`/accounting/balance-transfer/preview?companyId=${companyId}&asOf=${asOf}`),
  });
  const rows = useMemo(() => preview.data?.rows ?? [], [preview.data]);

  useEffect(() => {
    setTargets((prev) => {
      const next = { ...prev };
      for (const r of rows) if (!next[rowKey(r)] && r.suggestedAccountId) next[rowKey(r)] = r.suggestedAccountId;
      return next;
    });
  }, [rows]);

  const candidates = useMemo(
    () =>
      accounts
        .filter((a) => a.isActive && a.isPostable !== false && a.code.includes("."))
        .sort((x, y) => x.code.localeCompare(y.code, "en", { numeric: true })),
    [accounts]
  );

  const mapped = rows.filter((r) => targets[rowKey(r)]);
  const execute = useMutation({
    mutationFn: () =>
      apiRequest<TransferResult>("/accounting/balance-transfer", {
        method: "POST",
        body: {
          companyId,
          entryDate: asOf,
          mappings: mapped.map((r) => ({ fromAccountId: r.fromAccountId, branchId: r.branchId, toAccountId: targets[rowKey(r)] })),
          switchPostingRoles: switchRoles,
          deactivateLegacy: deactivate,
        },
      }),
    onSuccess: (res) => {
      setError(null);
      setResult(res);
      queryClient.invalidateQueries({ queryKey: ["accounting"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  });

  if (!preview.data || (preview.data.legacyAccounts === 0 && !result)) return null;

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>نقل الأرصدة من الدليل القديم للشجرة الجديدة</CardTitle>
        <Field label="تاريخ قيد النقل (الأرصدة لحد اليوم ده)">
          <Input type="date" value={asOf} onChange={(e) => { setAsOf(e.target.value); setResult(null); }} />
        </Field>
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-sm text-slate-600">
          الحسابات القديمة (1100، 4100...) بتتقفل على صفر، ورصيد كل واحد فيها بيتنقل زي ما هو للحساب الجديد اللي تختاره، بقيد واحد لكل فرع.
          الحساب الجديد لازم يكون من نفس النوع. راجع الاقتراحات قبل التنفيذ.
        </p>
        {result && (
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800" data-testid="balance-transfer-done">
            تم: {result.linesMoved} رصيد اتنقل في {result.entries} قيد
            {result.rolesSwitched ? "، والترحيل التلقائي بقى على الشجرة الجديدة" : ""}
            {result.deactivated ? `، واتوقف ${result.deactivated} حساب قديم` : ""}.
          </p>
        )}
        {rows.length === 0 ? (
          <p className="text-sm text-slate-500">مفيش أرصدة على الحسابات القديمة لحد التاريخ ده.</p>
        ) : (
          <Table>
            <THead>
              <TR><TH>الحساب القديم</TH><TH>الفرع</TH><TH>الرصيد</TH><TH>ينتقل إلى</TH></TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={rowKey(r)}>
                  <TD><span className="font-mono text-xs">{r.fromCode}</span> {r.fromName}</TD>
                  <TD>{r.branchName ?? "عام (من غير فرع)"}</TD>
                  <TD className="font-mono">{fmt(Math.abs(r.netDebit))} {r.netDebit >= 0 ? "مدين" : "دائن"}</TD>
                  <TD>
                    <Select
                      value={targets[rowKey(r)] ?? ""}
                      onChange={(e) => setTargets({ ...targets, [rowKey(r)]: e.target.value })}
                      data-testid={`transfer-target-${r.fromCode}`}
                    >
                      <option value="">(سيبه زي ما هو)</option>
                      {candidates.filter((a) => a.accountType === r.accountType).map((a) => (
                        <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
                      ))}
                    </Select>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        <div className="space-y-2 text-sm text-slate-700">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={switchRoles} onChange={(e) => setSwitchRoles(e.target.checked)} />
            حوّل الترحيل التلقائي (البيع، الكاش، المخزون، الرواتب...) للحسابات الجديدة حسب الربط الافتراضي
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={deactivate} onChange={(e) => setDeactivate(e.target.checked)} />
            وقّف الحسابات القديمة اللي رصيدها بقى صفر
          </label>
        </div>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
        <Button
          type="button"
          disabled={execute.isPending || (mapped.length === 0 && !switchRoles)}
          onClick={() => {
            const unmapped = rows.length - mapped.length;
            const msg = `هيترحّل قيد نقل بتاريخ ${asOf} لـ ${mapped.length} رصيد${unmapped ? ` (و${unmapped} هيفضلوا على الحسابات القديمة)` : ""}. متأكد؟`;
            if (window.confirm(msg)) execute.mutate();
          }}
        >
          نفّذ قيد النقل
        </Button>
      </CardBody>
    </Card>
  );
}
