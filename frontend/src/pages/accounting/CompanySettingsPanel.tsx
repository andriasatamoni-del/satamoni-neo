import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../../shared/api/client";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input } from "../../shared/ui/Field";
import { useCompany } from "../../shared/company/CompanyContext";

const TEXT_FIELDS = [
  ["name", "اسم الشركة"],
  ["legalName", "الاسم القانوني"],
  ["taxRegistrationNumber", "رقم التسجيل الضريبي"],
  ["commercialRegister", "السجل التجاري"],
  ["taxOffice", "مأمورية الضرائب"],
  ["address", "العنوان"],
  ["phone", "التليفون"],
] as const;

type FormState = Record<(typeof TEXT_FIELDS)[number][0], string> & { defaultIntercompanyMarkupPct: string };

export function CompanySettingsPanel({ companyId }: { companyId: string }) {
  const queryClient = useQueryClient();
  const { companies } = useCompany();
  const company = companies.find((c) => c.id === companyId);
  const [form, setForm] = useState<FormState | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!company) return;
    setForm({
      name: company.name,
      legalName: company.legalName ?? "",
      taxRegistrationNumber: company.taxRegistrationNumber ?? "",
      commercialRegister: company.commercialRegister ?? "",
      taxOffice: company.taxOffice ?? "",
      address: company.address ?? "",
      phone: company.phone ?? "",
      defaultIntercompanyMarkupPct: String(company.defaultIntercompanyMarkupPct ?? 0),
    });
  }, [company]);

  const save = useMutation({
    mutationFn: (f: FormState) =>
      apiRequest(`/companies/${companyId}`, {
        method: "PATCH",
        body: {
          name: f.name,
          legalName: f.legalName || null,
          taxRegistrationNumber: f.taxRegistrationNumber || null,
          commercialRegister: f.commercialRegister || null,
          taxOffice: f.taxOffice || null,
          address: f.address || null,
          phone: f.phone || null,
          defaultIntercompanyMarkupPct: Number(f.defaultIntercompanyMarkupPct) || 0,
        },
      }),
    onSuccess: () => {
      setMessage({ ok: true, text: "اتحفظت بيانات الشركة" });
      queryClient.invalidateQueries({ queryKey: ["companies"] });
    },
    onError: (err) => setMessage({ ok: false, text: err instanceof ApiError ? err.message : "حصل خطأ غير متوقع" }),
  });

  if (!company || !form) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>بيانات الشركة - {company.name}</CardTitle>
      </CardHeader>
      <CardBody>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            save.mutate(form);
          }}
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
        >
          {TEXT_FIELDS.map(([key, label]) => (
            <Field key={key} label={label}>
              <Input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} required={key === "name"} />
            </Field>
          ))}
          <Field label="هامش البيع للشركة الشقيقة (%)">
            <Input
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={form.defaultIntercompanyMarkupPct}
              onChange={(e) => setForm({ ...form, defaultIntercompanyMarkupPct: e.target.value })}
            />
          </Field>
          <div className="flex items-end gap-3 md:col-span-2">
            <Button type="submit" disabled={save.isPending}>
              حفظ
            </Button>
            {message && <p className={`text-sm font-medium ${message.ok ? "text-emerald-700" : "text-red-700"}`}>{message.text}</p>}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
