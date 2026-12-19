import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { Badge, StatusBadge } from "../../shared/ui/Badge";
import { Button } from "../../shared/ui/Button";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import type { Paginated } from "../../shared/api/usePaginatedQuery";
import { AddAddressDialog } from "../orders/CustomerDialogs";
import { formatPrice } from "../orders/posLabels";
import type { Order, OrderLine } from "../orders/posTypes";
import { areaForAddress, type CallCenterCustomer, type DeliveryArea } from "./callCenterOrder";

interface Complaint {
  id: string;
  category: string | null;
  description: string;
  status: string;
  createdAt: string;
}

export const RECENT_ORDERS_LIMIT = 5;

export function CustomerCard({
  customer,
  phone,
  addressId,
  areas,
  branchName,
  canSeeComplaints,
  canAddAddress,
  describeOrderLine,
  onAddressChange,
  onCustomerUpdated,
  onRepeat,
  onClear,
}: {
  customer: CallCenterCustomer;
  phone: string;
  addressId: string;
  areas: readonly DeliveryArea[];
  branchName: (branchId: string) => string;
  canSeeComplaints: boolean;
  canAddAddress: boolean;
  describeOrderLine: (line: OrderLine) => string;
  onAddressChange: (addressId: string) => void;
  onCustomerUpdated: (customer: CallCenterCustomer, addressId: string) => void;
  onRepeat: (order: Order) => void;
  onClear: () => void;
}) {
  const [addingAddress, setAddingAddress] = useState(false);

  const recentOrders = useQuery({
    queryKey: ["orders", "customer", customer.id],
    queryFn: () =>
      apiRequest<Paginated<Order>>(
        `/orders?customerId=${customer.id}&paginate=1&limit=${RECENT_ORDERS_LIMIT}&sort=createdAt&order=desc`
      ),
  });

  const latestComplaint = useQuery({
    queryKey: ["crm", "latest-complaint", phone],
    queryFn: () => apiRequest<Complaint | null>(`/crm/customers/${encodeURIComponent(phone)}/complaints/latest`),
    enabled: canSeeComplaints && phone !== "",
  });

  return (
    <Card>
      <CardHeader className="flex items-center justify-between">
        <CardTitle>
          {customer.name ?? "بدون اسم"} <span className="text-sm font-normal text-slate-500" dir="ltr">{phone}</span>
        </CardTitle>
        <Button type="button" size="sm" variant="secondary" onClick={onClear}>عميل تاني</Button>
      </CardHeader>
      <CardBody className="space-y-4">
        {customer.isBlocked && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">العميل محظور{customer.blockReason ? `: ${customer.blockReason}` : ""}</p>
        )}
        {customer.notes && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">📌 {customer.notes}</p>}
        {latestComplaint.data && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="latest-complaint">
            ⚠️ آخر شكوى ({new Date(latestComplaint.data.createdAt).toLocaleDateString("ar-EG")}): {latestComplaint.data.description}{" "}
            <StatusBadge status={latestComplaint.data.status} />
          </p>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-700">عنوان التوصيل</span>
            {canAddAddress && (
              <Button type="button" size="sm" variant="secondary" onClick={() => setAddingAddress(true)}>+ عنوان</Button>
            )}
          </div>
          {customer.addresses.length === 0 && <p className="text-sm text-amber-700">العميل مالوش عنوان. ضيف عنوان الأول.</p>}
          {customer.addresses.map((address) => {
            const area = areaForAddress(areas, address);
            return (
              <label key={address.id} className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm has-[:checked]:border-brand-400 has-[:checked]:bg-brand-50">
                <input type="radio" name="callcenter-address" checked={address.id === addressId} onChange={() => onAddressChange(address.id)} className="mt-1" />
                <span className="flex-1">
                  {address.label && <span className="font-semibold">{address.label}: </span>}
                  {address.addressDetails}
                  {address.distinguishingMark && <span className="block text-xs text-slate-500">علامة مميزة: {address.distinguishingMark}</span>}
                </span>
                {area ? <Badge tone="info">{area.name}</Badge> : address.area ? <Badge tone="warning">منطقة مش متسجلة</Badge> : null}
              </label>
            );
          })}
        </div>

        <div className="space-y-2 border-t border-slate-100 pt-3">
          <span className="text-sm font-semibold text-slate-700">آخر الطلبات</span>
          {recentOrders.isLoading && <p className="text-sm text-slate-400">بيتحمّل...</p>}
          {recentOrders.data?.items.length === 0 && <p className="text-sm text-slate-400">مفيش طلبات قبل كده</p>}
          <ul className="space-y-2">
            {recentOrders.data?.items.map((order) => (
              <li key={order.id} className="rounded-lg border border-slate-100 px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span>{order.createdAt ? new Date(order.createdAt).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" }) : ""} · {branchName(order.branchId)}</span>
                  <span className="font-bold text-slate-900">{formatPrice(order.total)}</span>
                </div>
                <p className="mt-1 text-slate-700">{order.items.map((line) => `${describeOrderLine(line)} × ${line.quantity}`).join("، ")}</p>
                <div className="mt-1 flex items-center justify-between">
                  <StatusBadge status={order.status} />
                  <Button type="button" size="sm" variant="secondary" onClick={() => onRepeat(order)}>كرّر الطلب</Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </CardBody>

      {addingAddress && (
        <AddAddressDialog
          customer={customer}
          onAdded={(updated, newAddressId) => {
            setAddingAddress(false);
            onCustomerUpdated(updated as CallCenterCustomer, newAddressId);
          }}
          onClose={() => setAddingAddress(false)}
        />
      )}
    </Card>
  );
}
