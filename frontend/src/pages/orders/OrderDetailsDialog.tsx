import { createPortal } from "react-dom";
import { Badge } from "../../shared/ui/Badge";
import { Button } from "../../shared/ui/Button";
import { formatPrice, orderTypeLabel } from "./posLabels";
import type { Order, OrderLine } from "./posTypes";

export function OrderDetailsDialog({
  order,
  statusLabel,
  describeOrderLine,
  onEdit,
  onCancel,
  onClose,
  note,
}: {
  order: Order;
  statusLabel: string;
  describeOrderLine: (line: OrderLine) => string;
  onEdit?: () => void;
  onCancel?: () => void;
  onClose: () => void;
  note?: string;
}) {
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="تفاصيل الأوردر"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-xl bg-white p-4 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">
            {order.orderNumber ? `أوردر #${order.orderNumber}` : "تفاصيل الأوردر"}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">×</button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone="neutral">{orderTypeLabel(order.orderType)}</Badge>
          <Badge tone="info">{statusLabel}</Badge>
          {order.tableNumber && <span>ترابيزة {order.tableNumber}</span>}
        </div>
        {(order.customerName || order.customerPhone || order.addressDetails) && (
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
            {order.customerName} <span dir="ltr">{order.customerPhone}</span>
            {order.addressDetails && <p className="text-xs text-slate-500">{order.addressDetails}</p>}
          </div>
        )}
        <ul className="divide-y divide-slate-100 text-sm">
          {order.items.map((line) => (
            <li key={line.id} className="flex justify-between gap-3 py-2">
              <span>{describeOrderLine(line)} × {line.quantity}</span>
              <span className="shrink-0 font-semibold">{formatPrice(line.lineTotal + line.addons.reduce((s, a) => s + a.lineTotal, 0))}</span>
            </li>
          ))}
        </ul>
        <div className="space-y-1 border-t border-slate-200 pt-2 text-sm">
          {order.discount > 0 && <div className="flex justify-between"><span>خصم</span><span>- {formatPrice(order.discount)}</span></div>}
          {(order.deliveryFee ?? 0) > 0 && <div className="flex justify-between"><span>التوصيل</span><span>{formatPrice(order.deliveryFee ?? 0)}</span></div>}
          <div className="flex justify-between text-base font-bold text-slate-900"><span>الإجمالي</span><span>{formatPrice(order.total)}</span></div>
        </div>
        {order.customerNotes && <p className="text-xs font-semibold text-amber-700">📝 {order.customerNotes}</p>}
        {note && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">{note}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {onCancel && <Button type="button" variant="danger" onClick={onCancel}>إلغاء الأوردر كله</Button>}
          {onEdit && <Button type="button" onClick={onEdit}>تعديل الأوردر / شيل صنف</Button>}
          <Button type="button" variant="secondary" onClick={onClose}>قفل</Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
