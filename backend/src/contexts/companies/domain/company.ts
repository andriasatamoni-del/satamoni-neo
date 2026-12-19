export const SATAMONI_COMPANY_ID = "00000000-0000-4000-8000-00000000c001";
export const VANDA_TRADE_COMPANY_ID = "00000000-0000-4000-8000-00000000c002";

export const COMPANY_CODE = {
  SATAMONI: "satamoni",
  VANDA_TRADE: "vanda_trade",
} as const;

export interface Company {
  id: string;
  code: string;
  name: string;
  nameEn: string | null;
  legalName: string | null;
  taxRegistrationNumber: string | null;
  commercialRegister: string | null;
  taxOffice: string | null;
  address: string | null;
  phone: string | null;
  vatRegistered: boolean;
  defaultIntercompanyMarkupPct: number;
  isDefault: boolean;
  isActive: boolean;
}
