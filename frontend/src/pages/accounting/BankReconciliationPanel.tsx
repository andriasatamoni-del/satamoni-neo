import { useEffect, useMemo, useState } from "react";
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
import { AccountSelect, type AccountRef, Stat, isPeriod, money, prevMonth, round2, useActions, usePostable } from "./monthEndShared";

interface StatementLine {
  id: string;
  date: string;
  description: string | null;
  reference: string | null;
  amount: number;
  matchKind: "AUTO" | "MANUAL" | "POSTED" | null;
  matched: { journalLineId: string; entryId: string; date: string; description: string | null } | null;
}
interface LedgerLine {
  journalLineId: string;
  entryId: string;
  date: string;
  description: string | null;
  sourceType: string;
  amount: number;
}
interface Reconciliation {
  account: AccountRef;
  period: string;
  startDate: string | null;
  bookBalance: number;
  statementBalance: number | null;
  statementLines: StatementLine[];
  outstanding: LedgerLine[];
  outstandingTotal: number;
  unrecordedTotal: number;
  difference: number | null;
}
interface ParsedLine { date: string; description?: string; reference?: string; amount: number }

const MATCH_LABEL = { AUTO: "تلقائي", MANUAL: "يدوي", POSTED: "اتسجّل قيد" } as const;

function parseDate(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}
const num = (s: string | undefined) => {
  const v = Number((s ?? "").replace(/[,\s]/g, "").replace(/^\((.*)\)$/, "-$1"));
  return Number.isFinite(v) ? v : 0;
};

/**
 * لصق من الإكسيل: كل سطر = تاريخ | بيان | مبلغ (موجب إيداع، سالب سحب)
 * أو تاريخ | بيان | سحب | إيداع. أي سطر من غير تاريخ صحيح (العناوين مثلا) بيتساب.
 */
export function parseStatement(text: string): { lines: ParsedLine[]; ignored: number } {
  const lines: ParsedLine[] = [];
  let ignored = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const cols = raw.split("\t").map((c) => c.trim());
    const date = parseDate(cols[0] ?? "");
    if (!date) {
      ignored++;
      continue;
    }
    let amount: number;
    let reference: string | undefined;
    if (cols.length >= 4) {
      amount = round2(num(cols[cols.length - 1]) - num(cols[cols.length - 2]));
      if (cols.length >= 5) reference = cols[2] || undefined;
    } else amount = round2(num(cols[2]));
    if (amount === 0) {
      ignored++;
      continue;
    }
    lines.push({ date, description: cols[1] || undefined, reference, amount });
  }
  return { lines, ignored };
}

// تسوية البنك: كشف البنك قصاد حساب البنك في الدفاتر، والفرق لازم يطلع صفر
export function BankReconciliationPanel({ companyId, accounts, canManage }: { companyId: string; accounts: ChartAccount[]; canManage: boolean }) {
  const { branches } = useBranchOptions();
  const postable = usePostable(accounts);
  const bankAccounts = postable.filter((a) => a.accountType === "ASSET" && a.code.startsWith("1.1.2"));
  const [accountId, setAccountId] = useState("");
  const [period, setPeriod] = useState(prevMonth());
  const [paste, setPaste] = useState<string | null>(null);
  const [balance, setBalance] = useState("");
  const [matching, setMatching] = useState<string | null>(null);
  const [posting, setPosting] = useState<{ id: string; counterAccountId: string; description: string; branchId: string } | null>(null);
  const { action, messages, clear } = useActions();

  useEffect(() => {
    if (!accountId && bankAccounts.length) setAccountId(bankAccounts[0].id);
  }, [accountId, bankAccounts]);

  const ready = !!accountId && isPeriod(period);
  const repQuery = useQuery({
    queryKey: ["accounting", "bank-rec", companyId, accountId, period],
    queryFn: () => apiRequest<Reconciliation>(withCompany(`/accounting/bank-reconciliation?accountId=${accountId}&period=${period}`, companyId)),
    enabled: ready,
  });
  const r = repQuery.data;
  useEffect(() => setBalance(r?.statementBalance == null ? "" : String(r.statementBalance)), [r?.statementBalance, accountId, period]);

  const parsed = useMemo(() => (paste ? parseStatement(paste) : null), [paste]);
  const importLines = action(
    () => apiRequest<{ inserted: number; skipped: number }>("/accounting/bank-reconciliation/import", { method: "POST", body: { companyId, accountId, lines: parsed!.lines } }),
    (res) => {
      setPaste(null);
      return `اتضاف ${res.inserted} سطر${res.skipped ? ` - ${res.skipped} مكرر اتساب` : ""}`;
    }
  );
  const saveBalance = action(
    () =>
      apiRequest("/accounting/bank-reconciliation/balance", {
        method: "PUT",
        body: { companyId, accountId, period, balance: balance.trim() === "" ? null : num(balance) },
      }),
    () => "رصيد الكشف اتحفظ"
  );
  const autoMatch = action(
    () => apiRequest<{ matched: number }>("/accounting/bank-reconciliation/auto-match", { method: "POST", body: { companyId, accountId, period } }),
    (res) => (res.matched ? `اتطابق ${res.matched} سطر تلقائي` : "مفيش أسطر جديدة اتطابقت - المبلغ لازم يكون زي بعض والتاريخ في حدود أسبوع")
  );
  const match = action(
    (v: { id: string; journalLineId: string }) => apiRequest(`/accounting/bank-reconciliation/lines/${v.id}/match`, { method: "POST", body: { companyId, journalLineId: v.journalLineId } }),
    () => {
      setMatching(null);
      return "اتطابق";
    }
  );
  const unmatch = action(
    (id: string) => apiRequest(`/accounting/bank-reconciliation/lines/${id}/unmatch`, { method: "POST", body: { companyId } }),
    () => "المطابقة اتشالت"
  );
  const post = action(
    () =>
      apiRequest(`/accounting/bank-reconciliation/lines/${posting!.id}/post`, {
        method: "POST",
        body: { companyId, counterAccountId: posting!.counterAccountId, description: posting!.description || undefined, branchId: posting!.branchId || undefined },
      }),
    () => {
      setPosting(null);
      return "اتعمل قيد للسطر ده واتطابق";
    }
  );
  const deleteLine = action(
    (id: string) => apiRequest(withCompany(`/accounting/bank-reconciliation/lines/${id}`, companyId), { method: "DELETE" }),
    () => "السطر اتمسح (ولو كان له قيد اتعكس)"
  );

  const diff = r?.difference;
  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>تسوية البنك</CardTitle>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="الحساب"><AccountSelect value={accountId} onChange={(v) => { clear(); setAccountId(v); }} options={bankAccounts} placeholder="اختار البنك" /></Field>
          <Field label="الشهر"><Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-xs text-slate-500">
          الصق كشف البنك، اكتب رصيد آخر الشهر من الكشف، ودوس مطابقة تلقائية. اللي يفضل من غير مطابقة: مصاريف بنك أو فوايد لسه مش متسجلة عندك (اعملها قيد من هنا)،
          أو قيود عندك لسه ماظهرتش في البنك. التسوية بتبدأ من أول تاريخ في الكشوف اللي اتلصقت.
        </p>
        {messages}
        {bankAccounts.length === 0 && <p className="text-sm text-amber-700">مفيش حسابات بنوك (1.1.2) في الدليل</p>}

        {r && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <Stat label="رصيد الدفاتر آخر الشهر" value={r.bookBalance} />
              <Stat label="+ مش متسجل عندنا (من الكشف)" value={r.unrecordedTotal} />
              <Stat label="رصيد الكشف" value={r.statementBalance ?? 0} hint={r.statementBalance == null ? "لسه ماتكتبش" : undefined} />
              <Stat label="+ لسه ماظهرش في البنك" value={r.outstandingTotal} />
              <Stat
                label="الفرق"
                value={diff ?? 0}
                strong
                tone={diff == null ? undefined : Math.abs(diff) < 0.005 ? "good" : "bad"}
                hint={diff == null ? "اكتب رصيد الكشف" : Math.abs(diff) < 0.005 ? "متطابق" : "فيه حاجة ناقصة"}
              />
              <div className="rounded border border-slate-200 p-2 text-xs text-slate-500">بداية التسوية<div className="font-mono text-sm text-slate-800">{r.startDate ?? "-"}</div></div>
            </div>

            {canManage && (
              <div className="flex flex-wrap items-end gap-2">
                <Field label={`رصيد الكشف آخر ${period}`}><Input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} /></Field>
                <Button variant="secondary" disabled={saveBalance.isPending} onClick={() => saveBalance.mutate(undefined)}>احفظ الرصيد</Button>
                <Button variant="secondary" onClick={() => { clear(); setPaste(paste == null ? "" : null); }}>لصق كشف</Button>
                <Button disabled={autoMatch.isPending} onClick={() => autoMatch.mutate(undefined)}>مطابقة تلقائية</Button>
              </div>
            )}

            {paste != null && (
              <div className="space-y-2 rounded border border-slate-200 p-3">
                <p className="text-xs text-slate-500">
                  انسخ من الإكسيل وحط هنا. الأعمدة: التاريخ | البيان | المبلغ (موجب إيداع، سالب سحب) - أو التاريخ | البيان | [مرجع] | سحب | إيداع. العناوين بتتساب لوحدها، والسطر المكرر مش بيتضاف مرتين.
                </p>
                <textarea
                  className="h-40 w-full rounded border border-slate-300 p-2 font-mono text-xs"
                  dir="ltr"
                  value={paste}
                  onChange={(e) => setPaste(e.target.value)}
                />
                {parsed && (
                  <div className="flex items-center gap-2 text-sm">
                    <span>
                      {parsed.lines.length} سطر - إيداع <span className="font-mono">{money(parsed.lines.filter((l) => l.amount > 0).reduce((t, l) => t + l.amount, 0))}</span> - سحب{" "}
                      <span className="font-mono">{money(-parsed.lines.filter((l) => l.amount < 0).reduce((t, l) => t + l.amount, 0))}</span>
                      {parsed.ignored > 0 && <span className="text-slate-500"> ({parsed.ignored} سطر اتساب)</span>}
                    </span>
                    <Button className="ms-auto" disabled={!parsed.lines.length || importLines.isPending} onClick={() => importLines.mutate(undefined)}>ضيف للكشف</Button>
                  </div>
                )}
              </div>
            )}

            <div>
              <h4 className="mb-2 text-sm font-semibold">كشف البنك - {period}</h4>
              {r.statementLines.length === 0 ? (
                <EmptyState>مفيش أسطر كشف في الشهر ده</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <THead>
                      <TR>
                        <TH>التاريخ</TH>
                        <TH>البيان</TH>
                        <TH>المبلغ</TH>
                        <TH>المطابقة</TH>
                        <TH />
                      </TR>
                    </THead>
                    <TBody>
                      {r.statementLines.map((s) => {
                        const candidates = r.outstanding.filter((o) => round2(o.amount) === round2(s.amount));
                        return (
                          <TR key={s.id} className={s.matched ? "" : "bg-amber-50"}>
                            <TD className="text-xs">{s.date}</TD>
                            <TD className="text-xs">{s.description ?? "-"}{s.reference && <span className="block text-slate-500">{s.reference}</span>}</TD>
                            <TD className={`font-mono ${s.amount > 0 ? "text-emerald-700" : "text-red-700"}`}>{money(s.amount)}</TD>
                            <TD className="text-xs">
                              {s.matched ? (
                                <>
                                  <Badge>{MATCH_LABEL[s.matchKind!]}</Badge>
                                  <span className="block text-slate-500">{s.matched.date} {s.matched.description ?? ""}</span>
                                </>
                              ) : matching === s.id ? (
                                <Select value="" onChange={(e) => e.target.value && match.mutate({ id: s.id, journalLineId: e.target.value })}>
                                  <option value="">{candidates.length ? "اختار القيد" : "مفيش قيد بنفس المبلغ"}</option>
                                  {candidates.map((c) => <option key={c.journalLineId} value={c.journalLineId}>{c.date} - {c.description ?? c.sourceType}</option>)}
                                </Select>
                              ) : (
                                <span className="text-amber-700">مش متطابق</span>
                              )}
                            </TD>
                            <TD>
                              {canManage && (
                                <div className="flex gap-1">
                                  {s.matched && s.matchKind !== "POSTED" && <Button size="sm" variant="ghost" disabled={unmatch.isPending} onClick={() => unmatch.mutate(s.id)}>فك</Button>}
                                  {!s.matched && (
                                    <>
                                      <Button size="sm" variant="ghost" onClick={() => setMatching(matching === s.id ? null : s.id)}>طابق</Button>
                                      <Button size="sm" variant="ghost" onClick={() => setPosting({ id: s.id, counterAccountId: "", description: s.description ?? "", branchId: "" })}>اعمل قيد</Button>
                                    </>
                                  )}
                                  <Button size="sm" variant="ghost" disabled={deleteLine.isPending} onClick={() => deleteLine.mutate(s.id)}>مسح</Button>
                                </div>
                              )}
                            </TD>
                          </TR>
                        );
                      })}
                    </TBody>
                  </Table>
                </div>
              )}
            </div>

            {posting && (
              <div className="grid gap-3 rounded border border-slate-300 p-3 sm:grid-cols-4">
                <Field label="الحساب المقابل (مصاريف بنكية، فوايد...)">
                  <AccountSelect value={posting.counterAccountId} onChange={(v) => setPosting({ ...posting, counterAccountId: v })} options={postable.filter((a) => a.id !== accountId)} />
                </Field>
                <Field label="البيان"><Input value={posting.description} onChange={(e) => setPosting({ ...posting, description: e.target.value })} /></Field>
                <Field label="الفرع">
                  <Select value={posting.branchId} onChange={(e) => setPosting({ ...posting, branchId: e.target.value })}>
                    <option value="">عام</option>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </Select>
                </Field>
                <div className="flex items-end gap-2">
                  <Button disabled={!posting.counterAccountId || post.isPending} onClick={() => post.mutate(undefined)}>سجّل القيد</Button>
                  <Button variant="ghost" onClick={() => setPosting(null)}>رجوع</Button>
                </div>
              </div>
            )}

            <div>
              <h4 className="mb-2 text-sm font-semibold">قيود عندنا لسه ماظهرتش في كشف البنك (لحد آخر {period})</h4>
              {r.outstanding.length === 0 ? (
                <EmptyState>مفيش</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <THead>
                      <TR>
                        <TH>التاريخ</TH>
                        <TH>البيان</TH>
                        <TH>المبلغ</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {r.outstanding.map((o) => (
                        <TR key={o.journalLineId}>
                          <TD className="text-xs">{o.date}</TD>
                          <TD className="text-xs">{o.description ?? o.sourceType}</TD>
                          <TD className={`font-mono ${o.amount > 0 ? "text-emerald-700" : "text-red-700"}`}>{money(o.amount)}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
              )}
            </div>
          </>
        )}
        {ready && !r && <p className="text-sm text-slate-500">{repQuery.isError ? "مقدرناش نجيب التسوية" : "جاري التحميل..."}</p>}
      </CardBody>
    </Card>
  );
}
