import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../shared/api/client";
import { Input, Select } from "../../shared/ui/Field";
import { Button } from "../../shared/ui/Button";
import type { ChartAccount } from "./ChartOfAccountsTree";

export const money = (n: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const today = () => new Date().toISOString().slice(0, 10);
export const thisMonth = () => new Date().toISOString().slice(0, 7);
export const prevMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return d.toISOString().slice(0, 7);
};
export const isPeriod = (p: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p);

export interface AccountRef { id: string; code: string; name: string }

/** الحسابات اللي ينفع نسجل عليها، مترتبة بالكود */
export function usePostable(accounts: ChartAccount[]) {
  return useMemo(
    () => accounts.filter((a) => a.isActive && a.isPostable !== false).sort((x, y) => x.code.localeCompare(y.code, "en", { numeric: true })),
    [accounts]
  );
}

export function AccountSelect({
  value,
  onChange,
  options,
  placeholder = "اختار الحساب",
}: {
  value: string;
  onChange: (v: string) => void;
  options: ChartAccount[];
  placeholder?: string;
}) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {options.map((a) => (
        <option key={a.id} value={a.id}>
          {a.code} {a.name}
        </option>
      ))}
    </Select>
  );
}

/** رسالة نجاح/خطأ موحدة + mutation بيعمل invalidate لكل الحسابات */
export function useActions() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // لازم تتنده في أول الكومبوننت بنفس الترتيب كل مرة (زي أي hook)
  function action<TVars, TRes>(fn: (v: TVars) => Promise<TRes>, success: (r: TRes, v: TVars) => string | null) {
    return useMutation({
      mutationFn: fn,
      onSuccess: (r: TRes, v: TVars) => {
        setError(null);
        setDone(success(r, v));
        queryClient.invalidateQueries({ queryKey: ["accounting"] });
      },
      onError: (err) => {
        setDone(null);
        setError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع");
      },
    });
  }
  const messages = (
    <>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {done && <p className="text-sm text-emerald-700">{done}</p>}
    </>
  );
  return { action, messages, clear: () => { setError(null); setDone(null); } };
}

export function Stat({ label, value, hint, strong, tone }: { label: string; value: number; hint?: string; strong?: boolean; tone?: "good" | "bad" }) {
  const color = tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-red-700" : "";
  return (
    <div className={`rounded border p-2 ${strong ? "border-slate-400 bg-slate-50" : "border-slate-200"}`}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`font-mono ${strong ? "text-lg font-bold" : ""} ${color}`}>{money(value)}</div>
      {hint && <div className="text-xs text-slate-400">{hint}</div>}
    </div>
  );
}

/** زرار «إلغاء» بيطلب السبب في نفس السطر قبل التأكيد */
export function VoidInline({ pending, onConfirm }: { pending: boolean; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState<string | null>(null);
  if (reason === null)
    return (
      <Button size="sm" variant="ghost" onClick={() => setReason("")}>
        إلغاء
      </Button>
    );
  return (
    <span className="flex items-center gap-1">
      <Input value={reason} placeholder="السبب" onChange={(e) => setReason(e.target.value)} />
      <Button size="sm" variant="danger" disabled={!reason.trim() || pending} onClick={() => onConfirm(reason.trim())}>
        تأكيد
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setReason(null)}>
        رجوع
      </Button>
    </span>
  );
}
