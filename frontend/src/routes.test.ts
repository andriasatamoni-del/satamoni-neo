import { describe, expect, it } from "vitest";
import { STAFF_ROUTES, canOpenPath, canOpenRoute, navItemsFor } from "./routes";
import { SEEDED_ROLES, seededUser } from "./test/seedRoles";
import { PERMISSION } from "./shared/auth/permissions";

const navPaths = (role: string) => navItemsFor(seededUser(role)).map((i) => i.to);

describe("STAFF_ROUTES", () => {
  it("has unique paths", () => {
    const paths = STAFF_ROUTES.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("never uses an empty permission list (that would hide the page from everyone)", () => {
    for (const route of STAFF_ROUTES) {
      if (route.perm !== null) expect(route.perm.length, route.path).toBeGreaterThan(0);
    }
  });
});

describe("sidebar per seeded role", () => {
  it("admin sees every page that is not hidden from the sidebar", () => {
    expect(navPaths("admin")).toEqual(STAFF_ROUTES.filter((r) => !("hiddenFromNav" in r && r.hiddenFromNav)).map((r) => r.path));
  });

  it("cashier does not see accounting, users, audit log, treasuries or HR", () => {
    const paths = navPaths("cashier");
    for (const hidden of ["/accounting", "/users", "/audit-log", "/treasuries", "/hr-payroll"]) {
      expect(paths).not.toContain(hidden);
    }
    expect(paths).toEqual(
      expect.arrayContaining(["/", "/me", "/orders", "/order-tracking"])
    );
  });

  it("employee only sees home and their own profile", () => {
    expect(navPaths("employee")).toEqual(["/", "/me"]);
  });

  it("kitchen only sees the kitchen screen besides home and their profile", () => {
    expect(navPaths("kitchen")).toEqual(["/", "/me", "/kds"]);
    expect(canOpenPath(seededUser("kitchen"), "/orders")).toBe(false);
  });

  it("branch manager reaches the kitchen screen from the sidebar", () => {
    expect(navPaths("branch_manager")).toContain("/kds");
  });

  it("cashier and branch manager reach order tracking from the sidebar", () => {
    expect(navPaths("cashier")).toContain("/order-tracking");
    expect(navPaths("branch_manager")).toContain("/order-tracking");
    expect(navPaths("kitchen")).not.toContain("/order-tracking");
  });

  it("callcenter reaches order tracking once it holds the order permissions migration 0021 grants", () => {
    const callcenter = seededUser("callcenter");
    const withOrders = { ...callcenter, permissions: [...callcenter.permissions, PERMISSION.ORDERS_VIEW, PERMISSION.ORDERS_CREATE] };
    expect(navItemsFor(withOrders).map((i) => i.to)).toContain("/order-tracking");
  });

  it("driver sees system settings but no POS", () => {
    expect(navPaths("driver")).toEqual(["/", "/me", "/pos-settings"]);
  });

  it("callcenter sees the call center screen, CRM, customers and the menu", () => {
    expect(navPaths("callcenter")).toEqual(["/", "/me", "/callcenter", "/crm", "/customers", "/catalog"]);
  });

  it("only the call center and admin reach the call center screen", () => {
    expect(navPaths("admin")).toContain("/callcenter");
    for (const role of ["cashier", "branch_manager", "kitchen", "driver", "employee", "accountant"]) {
      expect(canOpenPath(seededUser(role), "/callcenter"), role).toBe(false);
    }
  });

  it("every role sees home and their profile", () => {
    for (const { key: role } of SEEDED_ROLES) expect(navPaths(role).slice(0, 2), role).toEqual(["/", "/me"]);
  });
});

describe("route access", () => {
  it("a route without perm is open to any logged-in user only", () => {
    expect(canOpenRoute(seededUser("employee"), { perm: null })).toBe(true);
    expect(canOpenRoute(null, { perm: null })).toBe(false);
  });

  it("canOpenPath follows the route config and ignores query strings", () => {
    expect(canOpenPath(seededUser("cashier"), "/orders?tab=x")).toBe(true);
    expect(canOpenPath(seededUser("cashier"), "/accounting")).toBe(false);
  });

  it("pages hidden from the sidebar stay reachable by URL", () => {
    const admin = seededUser("admin");
    for (const path of ["/loyalty", "/hr-payroll"]) {
      expect(navPaths("admin")).not.toContain(path);
      expect(canOpenPath(admin, path)).toBe(true);
    }
  });

  it("canOpenPath leaves unknown paths visible (the router shows NotFound)", () => {
    expect(canOpenPath(seededUser("employee"), "/no-such-page")).toBe(true);
  });

  it("follows permission edits, not roles: a cashier given accounting.view can open accounting", () => {
    const cashier = seededUser("cashier");
    const edited = { ...cashier, permissions: [...cashier.permissions, "accounting.view" as const] };
    expect(navItemsFor(edited).map((i) => i.to)).toContain("/accounting");
  });

  it("keeps back-office screens out of the cashier's menu and home tiles", () => {
    const cashier = seededUser("cashier");
    for (const path of ["/kds", "/catalog", "/printing", "/pos-settings"]) {
      expect(navPaths("cashier"), path).not.toContain(path);
      expect(canOpenPath(cashier, path), path).toBe(false);
    }
    expect(navPaths("cashier")).toEqual(expect.arrayContaining(["/orders", "/order-tracking"]));
    expect(navPaths("admin")).toEqual(expect.arrayContaining(["/kds", "/catalog", "/printing", "/pos-settings"]));
  });
});
