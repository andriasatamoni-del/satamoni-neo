import { describe, expect, it } from "vitest";
import { suggestChildCode, type ChartAccount } from "./ChartOfAccountsTree";

const acc = (id: string, code: string, parentAccountId: string | null = null, isPostable = false): ChartAccount =>
  ({ id, code, name: code, accountType: "ASSET", isActive: true, isPostable, parentAccountId });

describe("suggestChildCode", () => {
  it("continues the sibling numbering with the same width", () => {
    const parent = acc("p", "1.1.2");
    const accounts = [parent, acc("a", "1.1.2.01", "p", true), acc("b", "1.1.2.03", "p", true)];
    expect(suggestChildCode(parent, accounts)).toBe("1.1.2.04");
  });

  it("starts a new level for a heading with no children", () => {
    expect(suggestChildCode(acc("p", "2.1"), [acc("p", "2.1")])).toBe("2.1.1");
    expect(suggestChildCode(acc("q", "2.1.1.1"), [acc("q", "2.1.1.1")])).toBe("2.1.1.1.01");
  });

  it("returns empty for a root account", () => {
    expect(suggestChildCode(null, [])).toBe("");
  });
});
