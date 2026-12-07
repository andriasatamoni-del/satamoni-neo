import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../../shared/api/client";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Select } from "../../shared/ui/Field";
import { Badge } from "../../shared/ui/Badge";
import { TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";

interface AccountRef { id: string; code: string; name: string }
export interface PostingRoleRow {
  role: string;
  label: string;
  legacyCode: string | null;
  perBranch: boolean;
  account: AccountRef | null;
  branches: { branchId: string; account: AccountRef }[];
  resolvedAccount: AccountRef | null;
  usesLegacyFallback: boolean;
}
interface Overview { companyId: string; roles: PostingRoleRow[] }
interface ChartAccount { id: string; code: string; name: string; isActive: boolean; isPostable?: boolean }

export function PostingAccountsPanel({ companyId, accounts, canEdit }: { companyId: string; accounts: ChartAccount[]; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["accounting", "posting-accounts", companyId],
    queryFn: () => apiRequest<Overview>(`/accounting/posting-accounts?companyId=${companyId}`),
  });
  const onDone = {
    onSuccess: (data: Overview) => {
      setError(null);
      queryClient.setQueryData(["accounting", "posting-accounts", companyId], data);
      queryClient.invalidateQueries({ queryKey: ["accounting", "readiness"] });
    },
    onError: (err: unknown) => setError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  };
  const setMapping = useMutation({
    mutationFn: (input: { role: string; accountId: string }) =>
      apiRequest<Overview>("/accounting/posting-accounts", { method: "PUT", body: { companyId, ...input } }),
    ...onDone,
  });
  const applyDefaults = useMutation({
    mutationFn: (includeManual: boolean) =>
      apiRequest<Overview>("/accounting/posting-accounts/apply-defaults", { method: "POST", body: { companyId, includeManual } }),
    ...onDone,
  });

  const postable = accounts.filter((a) => a.isActive && a.isPostable !== false);
  const rows = query.data?.roles ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>ربط حسابات الترحيل التلقائي</CardTitle>
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-sm text-slate-500">
          كل قيد تلقائي (بيع، تكلفة، مخزون، رواتب، فروق كاش...) بيترحّل على الحساب المربوط هنا لشركته. الحسابات اللي عليها علامة "حساب قديم"
          لسه بتترحّل على كود الدليل القديم لحد ما المحاسب يغيّرها.
        </p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={applyDefaults.isPending} onClick={() => applyDefaults.mutate(false)}>
              كمّل الربط الناقص من الدليل الجديد
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={applyDefaults.isPending}
              onClick={() => {
                if (window.confirm("ده هينقل كل القيود الجاية للدليل الجديد (حتى الحسابات القديمة). متأكد إن المحاسب وافق وعمل قيد نقل الأرصدة؟")) applyDefaults.mutate(true);
              }}
            >
              انقل كل الربط للدليل الجديد
            </Button>
          </div>
        )}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
        <Table>
          <THead>
            <TR>
              <TH>الاستخدام</TH>
              <TH>الحساب الحالي</TH>
              <TH>ربط على مستوى الفروع</TH>
              {canEdit && <TH>تغيير</TH>}
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.role}>
                <TD className="font-medium text-slate-800">{r.label}</TD>
                <TD>
                  {r.resolvedAccount ? (
                    <span className="flex flex-wrap items-center gap-2">
                      {r.resolvedAccount.code} - {r.resolvedAccount.name}
                      {r.usesLegacyFallback && <Badge tone="warning">حساب قديم</Badge>}
                    </span>
                  ) : r.branches.length > 0 ? (
                    <span className="text-slate-500">حسب الفرع</span>
                  ) : (
                    <Badge tone="danger">مش مربوط</Badge>
                  )}
                </TD>
                <TD>{r.branches.length > 0 ? `${r.branches.length} فرع` : "-"}</TD>
                {canEdit && (
                  <TD>
                    <Select
                      aria-label={`حساب ${r.label}`}
                      value={r.account?.id ?? ""}
                      disabled={setMapping.isPending}
                      onChange={(e) => e.target.value && setMapping.mutate({ role: r.role, accountId: e.target.value })}
                    >
                      <option value="">اختار حساب</option>
                      {postable.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} - {a.name}
                        </option>
                      ))}
                    </Select>
                  </TD>
                )}
              </TR>
            ))}
          </TBody>
        </Table>
      </CardBody>
    </Card>
  );
}
