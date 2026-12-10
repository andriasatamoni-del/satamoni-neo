import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { withCompany } from "../../shared/company/CompanyContext";
import { useBranchOptions } from "../../shared/auth/useBranchOptions";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input, Select } from "../../shared/ui/Field";
import { Badge } from "../../shared/ui/Badge";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import type { ChartAccount } from "./ChartOfAccountsTree";
import { AccountSelect, type AccountRef, money, round2, today, useActions, usePostable } from "./monthEndShared";

type Kind = "ISSUE" | "SETTLE" | "RETURN";
interface Holder {
  id: string;
  name: string;
  branchId: string | null;
  branchName: string | null;
  account: AccountRef;
  isActive: boolean;
  notes: string | null;
  balance: number;
  lastMovement: string | null;
  oldestOpenIssue: string | null;
}
interface Tx {
  id: string;
  kind: Kind;
  kindLabel: string;
  date: string;
  amount: number;
  description: string | null;
  cashAccount: { code: string; name: string } | null;
  status: "ACTIVE" | "VOIDED";
  voidReason: string | null;
  lines: { account: string; amount: number; description: string | null }[];
}

const KIND_LABEL: Record<Kind, string> = { ISSUE: "صرف عهدة", SETTLE: "تسوية بفواتير", RETURN: "رد نقدية" };
const emptyHolder = { name: "", branchId: "", accountId: "", isActive: true, notes: "" };
const emptyLine = { accountId: "", amount: "", description: "" };
const daysSince = (d: string) => Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);

// العُهد: فلوس بتتصرف لمدير فرع أو موظف، بيسويها بفواتير مصاريف أو يرد الباقي - والرصيد لكل شخص
export function CustodyPanel({ companyId, accounts, canManage }: { companyId: string; accounts: ChartAccount[]; canManage: boolean }) {
  const { branches } = useBranchOptions();
  const postable = usePostable(accounts);
  const custodyAccounts = postable.filter((a) => a.accountType === "ASSET" && a.code.startsWith("1.1.7"));
  const cashAccounts = postable.filter((a) => a.accountType === "ASSET" && (a.code.startsWith("1.1.1") || a.code.startsWith("1.1.2")));
  const expenseAccounts = postable.filter((a) => ["EXPENSE", "COGS"].includes(a.accountType) || (a.accountType === "ASSET" && !a.code.startsWith("1.1.7")));

  const [holderForm, setHolderForm] = useState<typeof emptyHolder & { id: string | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const [tx, setTx] = useState({ date: today(), amount: "", cashAccountId: "", description: "" });
  const [lines, setLines] = useState([emptyLine]);
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(null);
  const { action, messages, clear } = useActions();

  const holdersQuery = useQuery({
    queryKey: ["accounting", "custody", companyId],
    queryFn: () => apiRequest<Holder[]>(withCompany("/accounting/custody", companyId)),
  });
  const txQuery = useQuery({
    queryKey: ["accounting", "custody-tx", companyId, openId],
    queryFn: () => apiRequest<Tx[]>(withCompany(`/accounting/custody/${openId}/transactions`, companyId)),
    enabled: !!openId,
  });
  const holders = holdersQuery.data ?? [];
  const open = holders.find((h) => h.id === openId) ?? null;

  const saveHolder = action(
    () =>
      apiRequest<Holder>(holderForm!.id ? `/accounting/custody/${holderForm!.id}` : "/accounting/custody", {
        method: holderForm!.id ? "PUT" : "POST",
        body: {
          companyId,
          name: holderForm!.name.trim(),
          branchId: holderForm!.branchId || undefined,
          accountId: holderForm!.accountId,
          isActive: holderForm!.isActive,
          notes: holderForm!.notes || undefined,
        },
      }),
    (h) => {
      setHolderForm(null);
      return `اتحفظ "${h.name}"`;
    }
  );
  const settleLines = lines.filter((l) => l.accountId && Number(l.amount) > 0);
  const settleTotal = round2(settleLines.reduce((t, l) => t + Number(l.amount), 0));
  const record = action(
    () =>
      apiRequest<{ id: string; balance: number }>(`/accounting/custody/${openId}/transactions`, {
        method: "POST",
        body: {
          companyId,
          kind,
          date: tx.date,
          description: tx.description || undefined,
          ...(kind === "SETTLE"
            ? { lines: settleLines.map((l) => ({ accountId: l.accountId, amount: Number(l.amount), description: l.description || undefined })) }
            : { amount: Number(tx.amount), cashAccountId: tx.cashAccountId }),
        },
      }),
    (r) => {
      setKind(null);
      setTx((t) => ({ ...t, amount: "", description: "" }));
      setLines([emptyLine]);
      return `اتسجّل - الرصيد دلوقتي ${money(r.balance)}`;
    }
  );
  const voidTx = action(
    (v: { id: string; reason: string }) => apiRequest(`/accounting/custody/transactions/${v.id}/void`, { method: "POST", body: { companyId, reason: v.reason } }),
    () => {
      setVoiding(null);
      return "الحركة اتلغت واتعمل لها قيد عكسي";
    }
  );

  const total = round2(holders.reduce((t, h) => t + h.balance, 0));
  const canRecord =
    kind === "SETTLE"
      ? settleLines.length > 0 && settleTotal <= (open?.balance ?? 0) + 0.001
      : Number(tx.amount) > 0 && !!tx.cashAccountId && (kind !== "RETURN" || Number(tx.amount) <= (open?.balance ?? 0) + 0.001);

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>العُهد</CardTitle>
        {canManage && !holderForm && (
          <Button size="sm" onClick={() => { clear(); setHolderForm({ ...emptyHolder, id: null, accountId: custodyAccounts[0]?.id ?? "" }); }}>
            + صاحب عهدة
          </Button>
        )}
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-xs text-slate-500">
          صرف العهدة: من الخزنة لحساب العهدة. التسوية: الفواتير بتتسجل مصاريف وتنزل من العهدة. الرد: الباقي يرجع الخزنة. الرصيد محسوب لكل شخص لوحده حتى لو أكتر من شخص على نفس الحساب.
        </p>
        {messages}

        {holderForm && (
          <div className="grid gap-3 rounded border border-slate-200 p-3 sm:grid-cols-3">
            <Field label="الاسم"><Input value={holderForm.name} onChange={(e) => setHolderForm({ ...holderForm, name: e.target.value })} /></Field>
            <Field label="الفرع">
              <Select value={holderForm.branchId} onChange={(e) => setHolderForm({ ...holderForm, branchId: e.target.value })}>
                <option value="">عام</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="حساب العهدة">
              <AccountSelect value={holderForm.accountId} onChange={(v) => setHolderForm({ ...holderForm, accountId: v })} options={custodyAccounts.length ? custodyAccounts : postable.filter((a) => a.accountType === "ASSET")} />
            </Field>
            <Field label="الحالة">
              <Select value={holderForm.isActive ? "1" : "0"} onChange={(e) => setHolderForm({ ...holderForm, isActive: e.target.value === "1" })}>
                <option value="1">شغال</option>
                <option value="0">متوقف</option>
              </Select>
            </Field>
            <Field label="ملاحظات"><Input value={holderForm.notes} onChange={(e) => setHolderForm({ ...holderForm, notes: e.target.value })} /></Field>
            <div className="flex items-end gap-2">
              <Button disabled={!holderForm.name.trim() || !holderForm.accountId || saveHolder.isPending} onClick={() => saveHolder.mutate(undefined)}>حفظ</Button>
              <Button variant="ghost" onClick={() => setHolderForm(null)}>رجوع</Button>
            </div>
          </div>
        )}

        {holders.length === 0 ? (
          <EmptyState>{holdersQuery.isLoading ? "جاري التحميل..." : "مفيش أصحاب عهد لسه"}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <THead>
                <TR>
                  <TH>الاسم</TH>
                  <TH>الحساب</TH>
                  <TH>الرصيد</TH>
                  <TH>آخر حركة</TH>
                  <TH>أقدم صرف مفتوح</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {holders.map((h) => (
                  <TR key={h.id} className={`${h.isActive ? "" : "opacity-50"} ${openId === h.id ? "bg-slate-50" : ""}`}>
                    <TD className="text-sm">
                      {h.name}
                      {!h.isActive && <Badge className="ms-1">متوقف</Badge>}
                      {h.branchName && <span className="block text-xs text-slate-500">{h.branchName}</span>}
                    </TD>
                    <TD className="text-xs"><span className="font-mono">{h.account.code}</span> {h.account.name}</TD>
                    <TD className="font-mono font-semibold">{money(h.balance)}</TD>
                    <TD className="text-xs">{h.lastMovement ?? "-"}</TD>
                    <TD className="text-xs">
                      {h.oldestOpenIssue ? (
                        <span className={daysSince(h.oldestOpenIssue) > 30 ? "text-red-700" : ""}>
                          {h.oldestOpenIssue} ({daysSince(h.oldestOpenIssue)} يوم)
                        </span>
                      ) : (
                        "-"
                      )}
                    </TD>
                    <TD>
                      <div className="flex gap-1">
                        <Button size="sm" variant={openId === h.id ? "primary" : "secondary"} onClick={() => { clear(); setKind(null); setOpenId(openId === h.id ? null : h.id); }}>
                          الحركات
                        </Button>
                        {canManage && (
                          <Button size="sm" variant="ghost" onClick={() => { clear(); setHolderForm({ id: h.id, name: h.name, branchId: h.branchId ?? "", accountId: h.account.id, isActive: h.isActive, notes: h.notes ?? "" }); }}>
                            تعديل
                          </Button>
                        )}
                      </div>
                    </TD>
                  </TR>
                ))}
                <TR>
                  <TD className="text-sm font-semibold" colSpan={2}>الإجمالي</TD>
                  <TD className="font-mono font-bold">{money(total)}</TD>
                  <TD colSpan={3} />
                </TR>
              </TBody>
            </Table>
          </div>
        )}

        {open && (
          <div className="space-y-3 rounded border border-slate-300 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold">{open.name} - رصيد {money(open.balance)}</h4>
              {canManage && open.isActive &&
                (Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                  <Button key={k} size="sm" variant={kind === k ? "primary" : "secondary"} disabled={k !== "ISSUE" && open.balance <= 0} onClick={() => { clear(); setKind(kind === k ? null : k); }}>
                    + {KIND_LABEL[k]}
                  </Button>
                ))}
            </div>

            {kind && (
              <div className="grid gap-3 rounded border border-slate-200 p-3 sm:grid-cols-3">
                <Field label="التاريخ"><Input type="date" value={tx.date} onChange={(e) => setTx({ ...tx, date: e.target.value })} /></Field>
                {kind !== "SETTLE" && (
                  <>
                    <Field label={kind === "RETURN" ? `المبلغ المردود (الرصيد ${money(open.balance)})` : "المبلغ"}>
                      <Input inputMode="decimal" value={tx.amount} onChange={(e) => setTx({ ...tx, amount: e.target.value })} />
                    </Field>
                    <Field label={kind === "ISSUE" ? "اتصرف من" : "اترد على"}>
                      <AccountSelect value={tx.cashAccountId} onChange={(v) => setTx({ ...tx, cashAccountId: v })} options={cashAccounts} placeholder="اختار الخزنة أو البنك" />
                    </Field>
                  </>
                )}
                <Field label="البيان"><Input value={tx.description} onChange={(e) => setTx({ ...tx, description: e.target.value })} /></Field>
                {kind === "SETTLE" && (
                  <div className="space-y-2 sm:col-span-3">
                    {lines.map((l, i) => (
                      <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_2fr_auto]">
                        <AccountSelect value={l.accountId} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, accountId: v } : x)))} options={expenseAccounts} placeholder="حساب المصروف" />
                        <Input inputMode="decimal" placeholder="المبلغ" value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                        <Input placeholder="الفاتورة / البيان" value={l.description} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                        <Button size="sm" variant="ghost" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</Button>
                      </div>
                    ))}
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setLines([...lines, emptyLine])}>+ فاتورة</Button>
                      <span className={`text-sm ${settleTotal > open.balance + 0.001 ? "text-red-700" : "text-slate-600"}`}>
                        إجمالي الفواتير <span className="font-mono">{money(settleTotal)}</span> - يفضل في العهدة <span className="font-mono">{money(round2(open.balance - settleTotal))}</span>
                      </span>
                    </div>
                  </div>
                )}
                <div className="flex items-end sm:col-span-3">
                  <Button className="ms-auto" disabled={!canRecord || record.isPending} onClick={() => record.mutate(undefined)}>
                    {record.isPending ? "جاري التسجيل..." : "سجّل"}
                  </Button>
                </div>
              </div>
            )}

            {(txQuery.data ?? []).length === 0 ? (
              <EmptyState>{txQuery.isLoading ? "جاري التحميل..." : "مفيش حركات"}</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <THead>
                    <TR>
                      <TH>التاريخ</TH>
                      <TH>النوع</TH>
                      <TH>المبلغ</TH>
                      <TH>التفاصيل</TH>
                      <TH />
                    </TR>
                  </THead>
                  <TBody>
                    {(txQuery.data ?? []).map((t) => (
                      <TR key={t.id} className={t.status === "VOIDED" ? "opacity-50" : ""}>
                        <TD className="text-xs">{t.date}</TD>
                        <TD className="text-xs">{t.kindLabel}{t.status === "VOIDED" && <Badge className="ms-1">ملغي</Badge>}</TD>
                        <TD className={`font-mono ${t.kind === "ISSUE" ? "text-emerald-700" : "text-red-700"}`}>{t.kind === "ISSUE" ? "+" : "-"}{money(t.amount)}</TD>
                        <TD className="text-xs">
                          {t.description && <span className="block">{t.description}</span>}
                          {t.cashAccount && <span className="block text-slate-500">{t.cashAccount.code} {t.cashAccount.name}</span>}
                          {t.lines.map((l, i) => (
                            <span key={i} className="block text-slate-500">{l.account}: <span className="font-mono">{money(l.amount)}</span>{l.description ? ` - ${l.description}` : ""}</span>
                          ))}
                          {t.status === "VOIDED" && t.voidReason && <span className="block text-slate-500">سبب الإلغاء: {t.voidReason}</span>}
                        </TD>
                        <TD>
                          {canManage && t.status === "ACTIVE" &&
                            (voiding?.id === t.id ? (
                              <div className="flex gap-1">
                                <Input value={voiding.reason} placeholder="السبب" onChange={(e) => setVoiding({ id: t.id, reason: e.target.value })} />
                                <Button size="sm" variant="danger" disabled={!voiding.reason.trim() || voidTx.isPending} onClick={() => voidTx.mutate(voiding)}>تأكيد</Button>
                                <Button size="sm" variant="ghost" onClick={() => setVoiding(null)}>لا</Button>
                              </div>
                            ) : (
                              <Button size="sm" variant="ghost" onClick={() => setVoiding({ id: t.id, reason: "" })}>إلغاء</Button>
                            ))}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
