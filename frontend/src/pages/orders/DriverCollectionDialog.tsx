import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { errorMessage } from "../../shared/api/errorMessage";
import { Field, Input, Select, Textarea } from "../../shared/ui/Field";
import { FormDialog } from "../../shared/ui/FormDialog";
import { formatPrice } from "./posLabels";

interface PendingDriver { driverId: string; driverName: string; pendingOrderCount: number; pendingCash: number; }
interface SettlementPreview { driverId: string; orderCount: number; codExpected: number; codCollected: number; expectedHandover: number; bonusTotal: number; }

// تحصيل مجمّع من الطيار: كل أوردراته اللي اتسلّمت ولسه فلوسها معاه في تسوية واحدة
export function DriverCollectionDialog({ branchId, onDone, onClose }: { branchId: string; onDone: () => void; onClose: () => void }) {
  const [driverId, setDriverId] = useState("");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const pendingQuery = useQuery({
    queryKey: ["delivery", "settlements", "pending-drivers", branchId],
    queryFn: () => apiRequest<PendingDriver[]>(`/delivery/settlements/pending-drivers?branchId=${branchId}`),
  });
  const previewQuery = useQuery({
    queryKey: ["delivery", "settlements", "preview", driverId],
    queryFn: () => apiRequest<SettlementPreview>(`/delivery/settlements/preview?driverId=${driverId}`),
    enabled: !!driverId,
  });
  const preview = previewQuery.data;

  const settle = useMutation({
    mutationFn: () =>
      apiRequest("/delivery/settlements", {
        method: "POST",
        body: { driverId, branchId, actualHandover: Number(amount), notes: notes.trim() || undefined },
      }),
    onSuccess: onDone,
  });

  function submit() {
    if (!driverId) return setValidationError("اختار الطيار");
    if (amount === "" || !Number.isFinite(Number(amount)) || Number(amount) < 0) return setValidationError("اكتب المبلغ اللي الطيار سلّمه");
    setValidationError(null);
    settle.mutate();
  }

  const drivers = pendingQuery.data ?? [];
  const variance = preview && amount !== "" ? Number(amount) - preview.expectedHandover : 0;

  return (
    <FormDialog
      title="تحصيل من الطيارين"
      submitLabel="تسجيل التحصيل"
      isSubmitting={settle.isPending}
      error={validationError ?? errorMessage(settle.error) ?? errorMessage(pendingQuery.error)}
      onSubmit={submit}
      onClose={onClose}
    >
      {pendingQuery.isSuccess && drivers.length === 0 ? (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">مفيش طيارين معاهم فلوس أوردرات لسه متحصّلتش.</p>
      ) : (
        <Field label="الطيار">
          <Select
            aria-label="الطيار"
            value={driverId}
            onChange={(e) => {
              setDriverId(e.target.value);
              setAmount("");
            }}
          >
            <option value="">اختار الطيار</option>
            {drivers.map((d) => (
              <option key={d.driverId} value={d.driverId}>
                {d.driverName} - {d.pendingOrderCount} أوردر · {formatPrice(d.pendingCash)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {preview && (
        <>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
            <p>عدد الأوردرات: <b>{preview.orderCount}</b></p>
            <p>المفروض يسلّم: <b>{formatPrice(preview.expectedHandover)}</b></p>
          </div>
          <Field label="المبلغ اللي سلّمه فعلاً">
            <Input
              aria-label="المبلغ اللي سلّمه فعلاً"
              type="number"
              min={0}
              step="0.01"
              value={amount}
              placeholder={String(preview.expectedHandover)}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          {amount !== "" && variance !== 0 && (
            <p className={`rounded-lg px-3 py-2 text-sm font-bold ${variance < 0 ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
              {variance < 0 ? `عجز ${formatPrice(-variance)}` : `زيادة ${formatPrice(variance)}`} - هيتسجّل ويحتاج مراجعة المدير
            </p>
          )}
          <Field label="ملاحظات (اختياري)">
            <Textarea aria-label="ملاحظات" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </>
      )}
    </FormDialog>
  );
}
