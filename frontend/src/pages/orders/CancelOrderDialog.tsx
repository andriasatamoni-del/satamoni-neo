import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { errorMessage } from "../../shared/api/errorMessage";
import { Field, Textarea } from "../../shared/ui/Field";
import { FormDialog } from "../../shared/ui/FormDialog";
import { formatPrice } from "./posLabels";
import type { Order } from "./posTypes";

export const CANCELLATION_REASON_MIN_LENGTH = 3;
export const CANCELLATION_REASON_MAX_LENGTH = 300;

export function isCancellable(order: Order): boolean {
  return order.status === "preparing" || order.status === "out_for_delivery";
}

export function CancelOrderDialog({ order, onCancelled, onClose }: { order: Order; onCancelled: () => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const cancel = useMutation({
    mutationFn: (trimmedReason: string) => apiRequest(`/orders/${order.id}/cancel`, { method: "PATCH", body: { reason: trimmedReason } }),
    onSuccess: onCancelled,
  });

  function submit() {
    const trimmed = reason.trim();
    if (trimmed.length < CANCELLATION_REASON_MIN_LENGTH) {
      setValidationError("اكتب سبب الإلغاء");
      return;
    }
    setValidationError(null);
    cancel.mutate(trimmed);
  }

  return (
    <FormDialog
      title="إلغاء الطلب"
      submitLabel="تأكيد الإلغاء"
      isSubmitting={cancel.isPending}
      error={validationError ?? errorMessage(cancel.error)}
      onSubmit={submit}
      onClose={onClose}
    >
      <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
        الطلب بـ {formatPrice(order.total)} هيتلغى، والمخزون هيرجع، وقيد البيع هيتعكس. الإلغاء مش بيترجع فيه.
      </p>
      <Field label="سبب الإلغاء">
        <Textarea
          aria-label="سبب الإلغاء"
          required
          maxLength={CANCELLATION_REASON_MAX_LENGTH}
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="مثلاً: العميل لغى الطلب"
        />
      </Field>
    </FormDialog>
  );
}
