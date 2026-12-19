import { Badge } from "../../shared/ui/Badge";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Field, Input, Select, Textarea } from "../../shared/ui/Field";
import type { Branch } from "../orders/posTypes";
import { EXPECTED_DELIVERY_CHOICES, type DeliveryArea, type DeliveryPlan } from "./callCenterOrder";

export function DeliveryPlanCard({
  plan,
  branches,
  areas,
  suggestedBranchId,
  areaFee,
  canOverrideFee,
  onChange,
}: {
  plan: DeliveryPlan;
  branches: readonly Branch[];
  areas: readonly DeliveryArea[];
  suggestedBranchId: string;
  areaFee: number;
  canOverrideFee: boolean;
  onChange: (patch: Partial<DeliveryPlan>) => void;
}) {
  const activeAreas = areas.filter((area) => area.isActive);
  const overridingSuggestion = suggestedBranchId !== "" && plan.branchId !== "" && plan.branchId !== suggestedBranchId;
  const suggestedName = branches.find((b) => b.id === suggestedBranchId)?.name;

  function chooseArea(areaId: string) {
    const area = activeAreas.find((a) => a.id === areaId);
    onChange({ areaId, feeOverride: "", ...(area?.branchId && branches.some((b) => b.id === area.branchId) ? { branchId: area.branchId } : {}) });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>التوصيل</CardTitle>
      </CardHeader>
      <CardBody className="space-y-3">
        <Field label="المنطقة">
          <Select value={plan.areaId} onChange={(e) => chooseArea(e.target.value)} aria-label="منطقة التوصيل">
            <option value="">- منطقة مش متسجلة -</option>
            {activeAreas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
          </Select>
        </Field>

        <Field label="الفرع اللي هيوصّل">
          <Select value={plan.branchId} onChange={(e) => onChange({ branchId: e.target.value })} aria-label="الفرع اللي هيوصّل">
            <option value="">- اختار الفرع -</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}{b.id === suggestedBranchId ? " (المقترح)" : ""}</option>
            ))}
          </Select>
        </Field>
        {suggestedName && !overridingSuggestion && <Badge tone="success">الفرع المقترح للمنطقة: {suggestedName}</Badge>}
        {overridingSuggestion && <Badge tone="warning">غيّرت الفرع المقترح ({suggestedName})</Badge>}

        <Field label="رسوم التوصيل">
          {canOverrideFee ? (
            <Input
              type="number"
              min="0"
              step="0.5"
              aria-label="رسوم التوصيل"
              placeholder={String(areaFee)}
              value={plan.feeOverride}
              onChange={(e) => onChange({ feeOverride: e.target.value })}
            />
          ) : (
            <p className="py-2 text-sm font-semibold text-slate-800" aria-label="رسوم التوصيل">{areaFee}ج</p>
          )}
        </Field>

        <Field label="التوصيل المتوقع خلال">
          <Select value={plan.expectedMinutes} onChange={(e) => onChange({ expectedMinutes: e.target.value })} aria-label="التوصيل المتوقع خلال">
            <option value="">- مش محدد -</option>
            {EXPECTED_DELIVERY_CHOICES.map((minutes) => <option key={minutes} value={minutes}>{minutes} دقيقة</option>)}
          </Select>
        </Field>

        <Field label="ملاحظات الطلب">
          <Textarea rows={2} maxLength={500} value={plan.notes} onChange={(e) => onChange({ notes: e.target.value })} aria-label="ملاحظات الطلب" />
        </Field>
      </CardBody>
    </Card>
  );
}
