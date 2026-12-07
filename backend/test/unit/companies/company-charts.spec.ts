import { loadChart, loadPostingDefaults, parseChart, parseCsvLine } from "../../../src/contexts/companies/infrastructure/seed/company-charts.seed";
import { POSTING_ROLES, postingRoleDefinition } from "../../../src/contexts/accounting/domain/posting-role";

describe("company chart seed data", () => {
  const charts = { satamoni: loadChart("satamoni"), vanda_trade: loadChart("vanda_trade") };
  const defaults = loadPostingDefaults();

  test("quoted CSV cells keep their commas", () => {
    expect(parseCsvLine('1.2,الأصول الثابتة,"Property, Plant and Equipment",مدين,تجميعي,yes')[2]).toBe("Property, Plant and Equipment");
  });

  test.each(Object.entries(charts))("%s: codes are unique, every account has its parent and a known root type", (_name, rows) => {
    const codes = rows.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const row of rows) {
      if (row.parentCode) expect(codes).toContain(row.parentCode);
      expect(["ASSET", "LIABILITY", "EQUITY", "REVENUE", "COGS", "EXPENSE"]).toContain(row.accountType);
    }
    expect(rows.find((r) => r.code === "3.5")).toMatchObject({ isPostable: true, accountType: "EQUITY", normalBalance: "CREDIT" });
  });

  test("Satamoni: group/detail, contra accounts and inactive platform accounts are read from the sheet", () => {
    const byCode = new Map(charts.satamoni.map((r) => [r.code, r]));
    expect(byCode.get("1.1.1.1")).toMatchObject({ isPostable: false, normalBalance: "DEBIT" });
    expect(byCode.get("1.2.9")).toMatchObject({ isPostable: true, normalBalance: "CREDIT", accountType: "ASSET" });
    expect(byCode.get("4.3.1")).toMatchObject({ normalBalance: "DEBIT", accountType: "REVENUE" });
    expect(byCode.get("6.1.7")).toMatchObject({ normalBalance: "CREDIT", accountType: "EXPENSE" });
    expect(["1.1.4.2", "1.1.4.3", "4.1.4", "6.3.2", "6.3.3"].map((c) => byCode.get(c)!.isActive)).toEqual([false, false, false, false, false]);
    expect(charts.satamoni.filter((r) => !r.isActive)).toHaveLength(5);
  });

  test("Vanda Trade: every account is active and 6.10 is a postable child of 6", () => {
    expect(charts.vanda_trade.every((r) => r.isActive)).toBe(true);
    expect(charts.vanda_trade.find((r) => r.code === "6.10")).toMatchObject({ parentCode: "6", isPostable: true });
  });

  test.each(Object.entries(defaults))("%s posting defaults point at postable, active accounts of the same company's chart", (company, list) => {
    const byCode = new Map(charts[company as keyof typeof charts].map((r) => [r.code, r]));
    for (const d of list) {
      const codes = [d.code, ...(d.branches ?? []).map((b) => b.code)].filter((c): c is string => !!c);
      expect(codes.length).toBeGreaterThan(0);
      for (const code of codes) {
        expect({ role: d.role, code, postable: byCode.get(code)?.isPostable, active: byCode.get(code)?.isActive }).toEqual({ role: d.role, code, postable: true, active: true });
      }
    }
  });

  test("Satamoni keeps legacy-backed roles manual so live postings do not move without the accountant", () => {
    for (const d of defaults.satamoni) {
      expect({ role: d.role, auto: d.auto }).toEqual({ role: d.role, auto: postingRoleDefinition(d.role).legacyCode === null });
    }
  });

  test("Vanda Trade maps every role the automatic postings need", () => {
    const mapped = new Set(defaults.vanda_trade.map((d) => d.role));
    for (const role of POSTING_ROLES.filter((r) => r.legacyCode !== null)) expect(mapped).toContain(role.role);
  });

  test("a CSV without a parent row is rejected", () => {
    expect(() => parseChart("code,name_ar,name_en,nature,type,active\n1.1,x,y,مدين,تفصيلي,yes\n")).toThrow(/parent/);
  });
  test("every account carries a plain-language guide, and no wallet phone number is stored", () => {
    for (const company of ["satamoni", "vanda_trade"]) {
      const chart = loadChart(company);
      expect(chart.filter((r) => !r.description).map((r) => r.code)).toEqual([]);
      expect(chart.some((r) => /01[0-25]\d{8}/.test(JSON.stringify(r)))).toBe(false);
    }
    const instapay = loadChart("satamoni").find((r) => r.code === "1.1.3.1.01")!;
    expect(instapay.increasesWhen).toBeTruthy();
    expect(instapay.decreasesWhen).toBeTruthy();
  });

  test("Satamoni has a postable general supplier account under each supplier heading", () => {
    const chart = loadChart("satamoni");
    expect(chart.find((r) => r.code === "2.1.1.1.01")).toMatchObject({ isPostable: true, parentCode: "2.1.1.1", normalBalance: "CREDIT" });
    expect(chart.find((r) => r.code === "2.1.1.2.01")).toMatchObject({ isPostable: true, parentCode: "2.1.1.2" });
    expect(loadPostingDefaults().satamoni.find((d) => d.role === "supplier_payable")).toMatchObject({ code: "2.1.1.1.01", auto: false });
  });
});
