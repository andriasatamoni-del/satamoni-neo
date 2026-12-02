import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "../../shared/ui/Badge";
import { Button } from "../../shared/ui/Button";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Field, Input } from "../../shared/ui/Field";
import { AddressFields, EMPTY_ADDRESS, type AddressForm } from "../../shared/customers/AddressFields";
import { errorMessage } from "../../shared/api/errorMessage";
import { lookupCustomers, MIN_LOOKUP_LENGTH, primaryPhone, registerCustomer } from "../orders/posCustomer";
import type { CallCenterCustomer } from "./callCenterOrder";

export function PhoneLookupCard({
  areaNames,
  canRegister,
  onSelect,
}: {
  areaNames: readonly string[];
  canRegister: boolean;
  onSelect: (customer: CallCenterCustomer, phone: string) => void;
}) {
  const [input, setInput] = useState("");
  const [phone, setPhone] = useState("");

  const lookup = useQuery({
    queryKey: ["customers", "lookup", phone],
    queryFn: () => lookupCustomers(phone) as Promise<CallCenterCustomer[]>,
    enabled: phone.length >= MIN_LOOKUP_LENGTH,
  });

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setPhone(input.trim());
  }

  function choose(customer: CallCenterCustomer) {
    const matching = customer.phones.find((p) => p.phone === phone)?.phone ?? primaryPhone(customer);
    onSelect(customer, matching);
  }

  const results = lookup.data ?? [];
  const searched = phone.length >= MIN_LOOKUP_LENGTH && lookup.isSuccess;

  return (
    <Card>
      <CardHeader>
        <CardTitle>رقم تليفون العميل</CardTitle>
      </CardHeader>
      <CardBody className="space-y-3">
        <form onSubmit={handleSearch} className="flex gap-2">
          <Input
            autoFocus
            dir="ltr"
            inputMode="tel"
            aria-label="رقم التليفون"
            placeholder="01xxxxxxxxx"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="flex-1 text-lg"
          />
          <Button type="submit" disabled={input.trim().length < MIN_LOOKUP_LENGTH}>بحث</Button>
        </form>

        {lookup.isFetching && <p className="text-sm text-slate-400">بيدوّر...</p>}
        {lookup.isError && <p className="text-sm text-red-600">{errorMessage(lookup.error)}</p>}

        {results.length > 0 && (
          <ul className="space-y-2">
            {results.map((customer) => (
              <li key={customer.id}>
                <button
                  type="button"
                  onClick={() => choose(customer)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-start hover:border-brand-400 hover:bg-brand-50"
                >
                  <span className="font-semibold text-slate-900">{customer.name ?? "بدون اسم"}</span>
                  {customer.isBlocked && <Badge tone="danger" className="ms-2">محظور</Badge>}
                  <span className="block text-xs text-slate-500" dir="ltr">{customer.phones.map((p) => p.phone).join(" · ")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {searched && results.length === 0 && (
          canRegister ? (
            <QuickCustomerForm key={phone} phone={phone} areaNames={areaNames} onCreated={(customer) => onSelect(customer, primaryPhone(customer))} />
          ) : (
            <p className="text-sm text-amber-700">مفيش عميل بالرقم ده، ومعندكش صلاحية تسجيل عملاء جداد.</p>
          )
        )}
      </CardBody>
    </Card>
  );
}

function QuickCustomerForm({ phone, areaNames, onCreated }: { phone: string; areaNames: readonly string[]; onCreated: (customer: CallCenterCustomer) => void }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState<AddressForm>(EMPTY_ADDRESS);
  const register = useMutation({
    mutationFn: () => registerCustomer({ name, phone, extraPhones: [], addresses: [address] }) as Promise<CallCenterCustomer>,
    onSuccess: onCreated,
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    register.mutate();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/40 p-3" aria-label="عميل جديد">
      <p className="text-sm font-semibold text-amber-800">مفيش عميل بالرقم ده. سجّله بسرعة:</p>
      <Field label="الاسم">
        <Input required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="الموبايل">
        <Input value={phone} readOnly dir="ltr" aria-label="موبايل العميل الجديد" />
      </Field>
      <AddressFields value={address} onChange={setAddress} areaOptions={areaNames} />
      {register.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{errorMessage(register.error)}</p>}
      <Button type="submit" disabled={register.isPending} className="w-full">
        {register.isPending ? "بيتسجّل..." : "حفظ العميل"}
      </Button>
    </form>
  );
}
