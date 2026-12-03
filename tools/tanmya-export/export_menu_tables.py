"""
تصدير جداول المنيو والفروع والمناطق من تنمية (قراءة فقط) لملفات CSV على جهازك.

- بيتصل بمستخدم report_ro (SELECT بس)، وكلمة السر من متغير البيئة SATAMONI_RO_PASSWORD.
- مفيش أي INSERT/UPDATE/DELETE، والاتصال نفسه readonly.
- مفيش أي جدول عملاء أو موظفين أو مستخدمين في القائمة (ممنوع بيانات عملاء).

الاستخدام (من cmd):
    set SATAMONI_RO_PASSWORD=...        (لو مش متسجّلة عندك أصلًا)
    python tools\\tanmya-export\\export_menu_tables.py --branch ibrahimia
الناتج: فولدر tanmya_menu_export\\<branch> جنب مكان التشغيل.
"""
import argparse
import csv
import os
import sys
from pathlib import Path

import pyodbc

BRANCHES = {
    "moharambek": ("10.194.16.251", "DbSatamoniRecipeNEW2024"),
    "ibrahimia": ("10.194.16.95", "DbSatamoniRecipeNEW2025"),
    "asafra": ("10.194.16.23", "DbSatamoniRecipeNEW2025"),
    "warehouse": ("10.194.16.179", "DbBunduqMarket2025"),
}

# جداول مرجعية بس - المنيو والأحجام والإضافات والأقسام والطباعة والفروع والمناطق والأسعار
TABLES = [
    "TblBranchInfo", "TblStoreInfo", "TblAreaInfo",
    "TblProductInfo", "TblProductCategoryInfo", "TblProductSectionInfo", "TblProductSizeInfo",
    "TblProductMenuInfo", "TblProductMenuCategoryInfo", "TblShowInSalesMenuInfo",
    "TblProductSubDescription", "TblProductSubDescriptionType", "TblProductSubDescriptionTypeInfo",
    "TblProductBasicDescriptionInfo", "TblProductNatureInfo", "TblProductLocationInfo",
    "tblProductPrintLocation", "tblProductPrintLocationType",
    "TblPaymentTypeInfo", "TblOperationInfo",
    # المخزن
    "MenuItemsPrices", "TblPriceListInfo", "TblProductPriceListInfo", "TblProductUnitInfo", "TblProductGroupInfo",
]

FORBIDDEN = ("customer", "employee", "user", "vendor", "ledger", "refstock", "refcash", "callerid")


def connect(server: str, database: str):
    password = os.environ.get("SATAMONI_RO_PASSWORD")
    if not password:
        sys.exit("متغير البيئة SATAMONI_RO_PASSWORD مش موجود")
    drivers = [d for d in pyodbc.drivers() if "ODBC Driver" in d and "SQL Server" in d]
    driver = sorted(drivers)[-1] if drivers else "SQL Server"
    extra = ";Encrypt=no" if driver != "SQL Server" else ""
    conn_str = f"DRIVER={{{driver}}};SERVER={server};DATABASE={database};UID=report_ro;PWD={password}{extra};ApplicationIntent=ReadOnly"
    return pyodbc.connect(conn_str, readonly=True, timeout=15)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--branch", choices=BRANCHES.keys(), required=True)
    parser.add_argument("--out", default="tanmya_menu_export")
    args = parser.parse_args()

    server, database = BRANCHES[args.branch]
    out = Path(args.out) / args.branch
    out.mkdir(parents=True, exist_ok=True)
    conn = connect(server, database)
    cur = conn.cursor()

    existing = {r[0].lower(): r[0] for r in cur.execute("SELECT name FROM sys.tables").fetchall()}
    schema_lines = []
    for wanted in TABLES:
        assert not any(f in wanted.lower() for f in FORBIDDEN), wanted
        table = existing.get(wanted.lower())
        if not table:
            continue
        cur.execute(f"SELECT * FROM [dbo].[{table}]")
        cols = [c[0] for c in cur.description]
        rows = cur.fetchall()
        schema_lines.append(f"{table} ({len(rows)} rows): {', '.join(cols)}")
        with open(out / f"{table}.csv", "w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            w.writerow(cols)
            w.writerows(rows)
        print(f"OK  {table}: {len(rows)}")

    (out / "_schema.txt").write_text("\n".join(schema_lines), encoding="utf-8")
    conn.close()
    print(f"\nخلص. الملفات في: {out.resolve()}")


if __name__ == "__main__":
    main()
