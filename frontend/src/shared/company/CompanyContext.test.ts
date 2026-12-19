import { describe, expect, test } from "vitest";
import { ALL_COMPANIES, resolveSelection, withCompany, type Company } from "./CompanyContext";

const satamoni: Company = { id: "s", code: "satamoni", name: "شركة مطاعم ستاموني", nameEn: null, isDefault: true, isActive: true };
const vanda: Company = { id: "v", code: "vanda_trade", name: "فاندا تريد", nameEn: null, isDefault: false, isActive: true };

describe("company selection", () => {
  test("a single-company user is always on their own company, whatever was stored", () => {
    expect(resolveSelection([satamoni], "v")).toBe("s");
    expect(resolveSelection([satamoni], ALL_COMPANIES)).toBe("s");
  });

  test("a multi-company user keeps a valid stored choice, including the group view", () => {
    expect(resolveSelection([satamoni, vanda], "v")).toBe("v");
    expect(resolveSelection([satamoni, vanda], ALL_COMPANIES)).toBe(ALL_COMPANIES);
  });

  test("an unknown stored choice falls back to the default company", () => {
    expect(resolveSelection([vanda, satamoni], "gone")).toBe("s");
    expect(resolveSelection([vanda, satamoni], null)).toBe("s");
  });

  test("withCompany appends companyId only when a company is chosen", () => {
    expect(withCompany("/accounting/accounts", null)).toBe("/accounting/accounts");
    expect(withCompany("/accounting/accounts", "v")).toBe("/accounting/accounts?companyId=v");
    expect(withCompany("/x?asOf=2026-12-01", "v")).toBe("/x?asOf=2026-12-01&companyId=v");
  });
});
