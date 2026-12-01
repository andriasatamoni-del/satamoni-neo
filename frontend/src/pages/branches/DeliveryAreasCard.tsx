import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { errorMessage } from "../../shared/api/errorMessage";
import { Badge } from "../../shared/ui/Badge";
import { Button } from "../../shared/ui/Button";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Field, Input, Select } from "../../shared/ui/Field";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import type { DeliveryArea } from "../callcenter/callCenterOrder";

interface BranchOption { id: string; name: string; }

interface AreaForm { name: string; branchId: string; deliveryFee: string; }

const EMPTY_FORM: AreaForm = { name: "", branchId: "", deliveryFee: "" };

export function deliveryAreaBody(form: AreaForm) {
  return { name: form.name.trim(), branchId: form.branchId || null, deliveryFee: Number(form.deliveryFee) || 0 };
}

export function DeliveryAreasCard() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<AreaForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);

  const areasQuery = useQuery({ queryKey: ["delivery-areas"], queryFn: () => apiRequest<DeliveryArea[]>("/delivery-areas") });
  const branchesQuery = useQuery({ queryKey: ["branches", "options"], queryFn: () => apiRequest<BranchOption[]>("/branches") });
  const branches = branchesQuery.data ?? [];
  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? "—";

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["delivery-areas"] });

  const save = useMutation({
    mutationFn: () =>
      editingId
        ? apiRequest(`/delivery-areas/${editingId}`, { method: "PATCH", body: deliveryAreaBody(form) })
        : apiRequest("/delivery-areas", { method: "POST", body: deliveryAreaBody(form) }),
    onSuccess: () => {
      setForm(EMPTY_FORM);
      setEditingId(null);
      invalidate();
    },
  });

  const toggle = useMutation({
    mutationFn: (area: DeliveryArea) => apiRequest(`/delivery-areas/${area.id}`, { method: "PATCH", body: { isActive: !area.isActive } }),
    onSuccess: invalidate,
  });

  function startEdit(area: DeliveryArea) {
    setEditingId(area.id);
    setForm({ name: area.name, branchId: area.branchId ?? "", deliveryFee: String(area.deliveryFee) });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  const areas = areasQuery.data ?? [];

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>مناطق التوصيل ({areas.length})</CardTitle>
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-sm text-slate-500">
          كل منطقة ليها الفرع اللي بيوصّلها ورسوم التوصيل. الكول سنتر بيقترح الفرع والرسوم أوتوماتيك لما منطقة عنوان العميل تطابق اسم منطقة هنا.
        </p>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4" aria-label="منطقة توصيل">
          <Field label="اسم المنطقة">
            <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="الفرع اللي بيوصّل">
            <Select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
              <option value="">- من غير فرع -</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
          <Field label="رسوم التوصيل">
            <Input type="number" min="0" step="0.5" value={form.deliveryFee} onChange={(e) => setForm({ ...form, deliveryFee: e.target.value })} />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" disabled={save.isPending}>{editingId ? "حفظ التعديل" : "إضافة"}</Button>
            {editingId && (
              <Button type="button" variant="secondary" onClick={() => { setEditingId(null); setForm(EMPTY_FORM); }}>إلغاء</Button>
            )}
          </div>
        </form>
        {(save.error || toggle.error) && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{errorMessage(save.error ?? toggle.error)}</p>
        )}

        <Table>
          <THead>
            <TR>
              <TH>المنطقة</TH>
              <TH>الفرع</TH>
              <TH>الرسوم</TH>
              <TH>الحالة</TH>
              <TH> </TH>
            </TR>
          </THead>
          <TBody>
            {areas.map((area) => (
              <TR key={area.id}>
                <TD className="font-semibold text-slate-900">{area.name}</TD>
                <TD>{branchName(area.branchId)}</TD>
                <TD>{area.deliveryFee}ج</TD>
                <TD>{area.isActive ? <Badge tone="success">شغّالة</Badge> : <Badge tone="neutral">متوقفة</Badge>}</TD>
                <TD>
                  <div className="flex gap-1.5">
                    <Button type="button" size="sm" variant="secondary" onClick={() => startEdit(area)}>تعديل</Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => toggle.mutate(area)}>
                      {area.isActive ? "إيقاف" : "تشغيل"}
                    </Button>
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {areasQuery.isSuccess && areas.length === 0 && <EmptyState>مفيش مناطق توصيل لسه</EmptyState>}
      </CardBody>
    </Card>
  );
}
