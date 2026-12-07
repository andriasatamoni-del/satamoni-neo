import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../api/client";
import { useAuth } from "../auth/AuthContext";

export interface Company {
  id: string;
  code: string;
  name: string;
  nameEn: string | null;
  isDefault: boolean;
  isActive: boolean;
  legalName?: string | null;
  taxRegistrationNumber?: string | null;
  commercialRegister?: string | null;
  taxOffice?: string | null;
  address?: string | null;
  phone?: string | null;
  vatRegistered?: boolean;
  defaultIntercompanyMarkupPct?: number;
}

export const ALL_COMPANIES = "all";
export const GROUP_VIEW_LABEL = "كل الشركات (عرض غير مجمّع)";
const STORAGE_KEY = "satamoni-neo:company";

interface CompanyContextValue {
  companies: Company[];
  selection: string;
  setSelection: (value: string) => void;
  companyId: string | null;
  current: Company | null;
  isMultiCompany: boolean;
  isGroupView: boolean;
}

const CompanyContext = createContext<CompanyContextValue | null>(null);

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(value: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    return;
  }
}

export function resolveSelection(companies: Company[], stored: string | null): string {
  if (companies.length === 0) return ALL_COMPANIES;
  if (companies.length === 1) return companies[0].id;
  if (stored === ALL_COMPANIES || companies.some((c) => c.id === stored)) return stored as string;
  return (companies.find((c) => c.isDefault) ?? companies[0]).id;
}

export function CompanyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ["companies", user?.id ?? null],
    queryFn: () => apiRequest<Company[]>("/companies"),
    enabled: !!user,
  });
  const companies = useMemo(() => query.data ?? [], [query.data]);
  const [stored, setStored] = useState<string | null>(() => readStored());
  const selection = resolveSelection(companies, stored);

  const setSelection = useCallback((value: string) => {
    setStored(value);
    writeStored(value);
  }, []);

  const value = useMemo<CompanyContextValue>(() => {
    const current = companies.find((c) => c.id === selection) ?? null;
    return {
      companies,
      selection,
      setSelection,
      companyId: current?.id ?? null,
      current,
      isMultiCompany: companies.length > 1,
      isGroupView: companies.length > 1 && selection === ALL_COMPANIES,
    };
  }, [companies, selection, setSelection]);

  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

export function useCompany(): CompanyContextValue {
  const ctx = useContext(CompanyContext);
  if (ctx) return ctx;
  return {
    companies: [],
    selection: ALL_COMPANIES,
    setSelection: () => undefined,
    companyId: null,
    current: null,
    isMultiCompany: false,
    isGroupView: false,
  };
}

export function withCompany(path: string, companyId: string | null): string {
  if (!companyId) return path;
  return `${path}${path.includes("?") ? "&" : "?"}companyId=${encodeURIComponent(companyId)}`;
}
