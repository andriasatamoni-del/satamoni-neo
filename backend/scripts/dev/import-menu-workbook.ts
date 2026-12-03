/*
 * استيراد المنيو والمكونات والريسبي وأسعار طلبات من شيت تكلفة المنيو (Cost Control) للبرنامج.
 *
 * بيستخدم الـAPI بتاع البرنامج نفسه (نفس التحققات بتاعة الشاشات) - لازم `pnpm dev` يكون شغّال.
 * آمن إنك تشغّله أكتر من مرة: أي حاجة موجودة بنفس الاسم بيعدّيها.
 *
 * الاستخدام:
 *   pnpm import:menu "D:\path\to\menu-cost.xlsx"
 *   (اختياري) IMPORT_API=http://localhost:4100 IMPORT_EMAIL=... IMPORT_PASSWORD=...
 *
 * الشيتات المستخدمة: «المكونات»، «المنيو»، «الريسبي»، «أسعار طلبات».
 */
import ExcelJS from "exceljs";
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const API = process.env.IMPORT_API ?? "http://localhost:4100";
const EMAIL = process.env.IMPORT_EMAIL ?? "admin@satamoni.dev";
const PASSWORD = process.env.IMPORT_PASSWORD ?? "admin123";
const DEFAULT_VARIANT = "عادي";

type Row = (string | number | null)[];

function cellValue(v: ExcelJS.CellValue): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "string") return typeof v === "string" ? v.trim() : v;
  if (typeof v === "object" && "result" in v) return cellValue(v.result as ExcelJS.CellValue);
  if (typeof v === "object" && "richText" in v) return v.richText.map((t) => t.text).join("").trim();
  return String(v);
}

// القراءة بطريقة الـstreaming: بتتجاهل الرسوم البيانية والصور اللي في الشيت (exceljs العادي بيقع عليها).
// أسماء الشيتات بتتقري بعد الشيتات نفسها، فبنقرا الكل ونربط الاسم بعد كده (sheetN.xml = الشيت رقم N في الترتيب).
async function readSheets(file: string, names: Record<string, number>): Promise<Record<string, Row[]>> {
  const byFile = new Map<number, { number: number; values: Row }[]>();
  const reader: any = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: "cache", hyperlinks: "ignore", styles: "ignore", worksheets: "emit", entries: "emit" } as any);
  for await (const ws of reader) {
    const rows: { number: number; values: Row }[] = [];
    for await (const row of ws as any) {
      const values = (row.values as ExcelJS.CellValue[]).slice(1).map(cellValue);
      if (values.some((v) => v !== null && v !== "")) rows.push({ number: row.number, values });
    }
    byFile.set(Number(ws.id), rows);
  }
  const sheets: { name: string; id: number }[] = reader.model?.sheets ?? [];
  const out: Record<string, Row[]> = {};
  for (const [name, headerRows] of Object.entries(names)) {
    const index = sheets.findIndex((s) => s.name.trim() === name);
    if (index < 0) throw new Error(`الشيت «${name}» مش موجود في الملف`);
    const rows = byFile.get(index + 1) ?? byFile.get(sheets[index].id);
    if (!rows) throw new Error(`مش قادر أقرا الشيت «${name}»`);
    out[name] = rows.filter((r) => r.number > headerRows).map((r) => r.values);
  }
  return out;
}

const num = (v: unknown): number | null => (typeof v === "number" ? v : v != null && v !== "" && !isNaN(Number(v)) ? Number(v) : null);

// «بيتزا مارجريتا وسط» -> { base: «بيتزا مارجريتا», size: «وسط» }
const SIZE_SUFFIXES: [RegExp, string][] = [
  [/\s+حجم اكبر$/, "كبير"],
  [/\s+مخصوص$/, "كبير"],
  [/\s+\(?وسط\)?$/, "وسط"],
  [/\s+\(?كبير\)?$/, "كبير"],
];
function splitSize(name: string): { base: string; size: string } {
  for (const [re, size] of SIZE_SUFFIXES) if (re.test(name)) return { base: name.replace(re, "").trim(), size };
  return { base: name, size: DEFAULT_VARIANT };
}

// «اضافة مشروم (فطير وسط)» -> أقسام الفطير الحادق، حجم وسط. اللي مش واضح بيتساب يظهر مع الكل (يتعدّل من الشاشة)
function addonRule(name: string, categoryNames: string[]): { categories: string[]; size: string | null } | null {
  const tags = [...name.matchAll(/\(([^)]+)\)/g)].map((m) => m[1].trim());
  const text = tags.join(" ");
  const size = /(^|\s)(وسط|M|Medium)(\s|$)/i.test(text) ? "وسط" : /(^|\s)(كبير|L|Large)(\s|$)/i.test(text) ? "كبير" : null;
  const regular = (part: string) => categoryNames.filter((c) => c.includes(part) && !c.includes("صيامي"));
  const fasting = (part: string) => categoryNames.filter((c) => c.includes(part) && c.includes("صيامي"));
  let cats: string[] = [];
  if (/مخصوص/.test(text)) cats = fasting("البيتزا");
  else if (/بيتزا/.test(text) || /حشو للاطراف/.test(name)) cats = regular("البيتزا");
  else if (/فطير/.test(text)) cats = regular("الفطير الحادق");
  else if (/شيكولاتة|قشطة|مكسرات/.test(name)) cats = [...regular("الفطير الحلو"), ...regular("الكريب")];
  else if (/^صوص/.test(name)) cats = regular("البطاطس");
  if (cats.length === 0 && !size) return null;
  return { categories: cats, size };
}

let token = "";
async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(`${API}${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Error(`البرنامج مش شغال على ${API} - شغّل pnpm dev في cmd تاني واستنى لحد ما يقوم، وبعدين جرّب تاني`);
    }
    // البرنامج بيحد عدد الطلبات في الدقيقة - نستنى ونعيد
    if (res.status !== 429 || attempt >= 20) break;
    const wait = Number(res.headers.get("retry-after")) || 10;
    if (attempt === 0) process.stdout.write(`(مستني ${wait} ثانية بسبب حد الطلبات...)\n`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}

// المسار ممكن ييجي فيه \\ مكررة من pnpm، أو نسبي لفولدر المشروع، أو ويندوز مخبي الامتداد (menu.xlsx.xlsx)
function findFile(arg: string): string {
  const cleaned = arg.replace(/\\{2,}/g, "\\");
  const base = process.env.INIT_CWD ?? process.cwd();
  const candidates = [cleaned, resolve(base, cleaned)].flatMap((p) => [p, `${p}.xlsx`]);
  const found = candidates.find((p) => existsSync(p));
  if (found) return found;
  const dir = dirname(resolve(base, cleaned));
  let hint = "";
  try {
    const xlsx = readdirSync(dir).filter((f) => /\.xlsx$/i.test(f));
    hint = xlsx.length ? `\nملفات الإكسيل الموجودة في ${dir}:\n- ${xlsx.join("\n- ")}` : `\nمفيش ملفات إكسيل في ${dir}`;
  } catch {
    hint = `\nالفولدر ${dir} مش موجود`;
  }
  throw new Error(`مش لاقي الملف: ${cleaned}${hint}`);
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  if (!arg) throw new Error('حدد مسار ملف الإكسيل: pnpm import:menu "D:\\...\\file.xlsx"');
  const file = findFile(arg);
  const sheets = await readSheets(file, { "المكونات": 1, "المنيو": 1, "الريسبي": 1, "أسعار طلبات": 10 });

  const ingredients = sheets["المكونات"]
    .filter((r) => r[0])
    .map((r) => ({ name: String(r[0]), unit: String(r[1] ?? "قطعة"), unitCost: num(r[2]) ?? 0 }));
  const menu = sheets["المنيو"]
    .filter((r) => r[1])
    .map((r) => ({ category: String(r[0] ?? ""), name: String(r[1]), price: num(r[2]) ?? 0 }));
  const recipeLines = sheets["الريسبي"]
    .filter((r) => r[0] && r[1] && num(r[2]) !== null)
    .map((r) => ({ item: String(r[0]), ingredient: String(r[1]), quantity: num(r[2]) as number, unit: r[3] ? String(r[3]) : null }));
  const talabat = new Map<string, number>();
  for (const r of sheets["أسعار طلبات"]) {
    const price = num(r[5]);
    if (r[2] && price !== null) talabat.set(String(r[2]), price);
  }

  console.log(`في الملف: ${ingredients.length} مكون، ${menu.length} صنف/حجم، ${recipeLines.length} سطر ريسبي، ${talabat.size} سعر طلبات`);

  token = (await api<{ token: string }>("POST", "/auth/login", { email: EMAIL, password: PASSWORD })).token;

  // 1) المكونات -> أصناف المخزون
  const stock = new Map<string, string>();
  for (const it of await api<{ id: string; name: string }[]>("GET", "/inventory/items")) stock.set(it.name.trim(), it.id);
  let newStock = 0;
  for (const ing of ingredients) {
    if (stock.has(ing.name)) continue;
    const created = await api<{ id: string }>("POST", "/inventory/items", { name: ing.name, unit: ing.unit, unitCost: ing.unitCost, itemType: "raw" });
    stock.set(ing.name, created.id);
    newStock++;
  }
  console.log(`أصناف المخزون: ${newStock} جديد`);

  const linesByItem = new Map<string, typeof recipeLines>();
  for (const l of recipeLines) linesByItem.set(l.item, [...(linesByItem.get(l.item) ?? []), l]);

  // 2) الأقسام (عادي/صيامي)
  const categories = new Map<string, string>();
  for (const c of await api<{ id: string; name: string }[]>("GET", "/catalog/categories")) categories.set(c.name.trim(), c.id);
  const categoryOrder: string[] = [];
  for (const m of menu) {
    const name = m.category.replace(/^قسم\s+/, "").trim();
    if (name !== "الإضافات" && !categoryOrder.includes(name)) categoryOrder.push(name);
  }
  for (const [i, name] of categoryOrder.entries()) {
    if (categories.has(name)) continue;
    const created = await api<{ id: string }>("POST", "/catalog/categories", { name, displayOrder: i + 1, menuGroup: name.includes("صيامي") ? "fasting" : "regular" });
    categories.set(name, created.id);
  }

  // 3) تجميع الأحجام تحت صنف واحد
  type Variant = { label: string; price: number; talabatPrice: number; sourceName: string };
  const items = new Map<string, { kind: "item" | "addon"; category: string | null; variants: Variant[] }>();
  for (const m of menu) {
    const isAddon = m.category.includes("الإضافات");
    const { base, size } = isAddon ? { base: m.name, size: DEFAULT_VARIANT } : splitSize(m.name);
    const category = isAddon ? null : m.category.replace(/^قسم\s+/, "").trim();
    const entry = items.get(base) ?? { kind: isAddon ? "addon" : "item", category, variants: [] };
    entry.variants.push({ label: size, price: m.price, talabatPrice: talabat.get(m.name) ?? m.price, sourceName: m.name });
    items.set(base, entry);
  }

  // 4) الريسبي + الأصناف
  const existing = new Set((await api<{ name: string }[]>("GET", "/catalog/items?kind=all")).map((i) => i.name.trim()));
  let newItems = 0;
  const warnings: string[] = [];
  for (const [name, item] of items) {
    if (existing.has(name)) continue;
    const variants = [];
    for (const v of item.variants) {
      const lines = linesByItem.get(v.sourceName) ?? [];
      const ingredientsInput = lines
        .filter((l) => stock.has(l.ingredient))
        .map((l) => ({ ingredientItemId: stock.get(l.ingredient)!, quantity: l.quantity, unit: l.unit }));
      if (lines.length === 0) warnings.push(`${v.sourceName}: مالوش ريسبي`);
      let recipeId: string | undefined;
      if (ingredientsInput.length) {
        const label = v.label === DEFAULT_VARIANT ? name : `${name} - ${v.label}`;
        recipeId = (await api<{ id: string }>("POST", "/catalog/recipes", { recipeType: "sellable_variant", name: label, ingredients: ingredientsInput })).id;
      }
      variants.push({ label: v.label, price: v.price, talabatPrice: v.talabatPrice, recipeId });
    }
    await api("POST", "/catalog/items", {
      name,
      kind: item.kind,
      categoryId: item.category ? categories.get(item.category) : undefined,
      variants,
    });
    newItems++;
  }
  console.log(`الأصناف: ${newItems} جديد (من ${items.size})`);

  // 5) الإضافات: تظهر مع أنهي أقسام وأنهي حجم (من اسمها) - بس للإضافات اللي لسه مالهاش قواعد
  const allItems = await api<{ id: string; name: string; kind: string; addonCategoryIds?: string[]; addonSizeLabel?: string | null }[]>("GET", "/catalog/items?kind=all");
  let ruled = 0;
  for (const addon of allItems.filter((i) => i.kind === "addon")) {
    if ((addon.addonCategoryIds?.length ?? 0) > 0 || addon.addonSizeLabel) continue;
    const rule = addonRule(addon.name, [...categories.keys()]);
    if (!rule) continue;
    await api("PATCH", `/catalog/items/${addon.id}`, {
      addonCategoryIds: rule.categories.map((c) => categories.get(c)!).filter(Boolean),
      addonSizeLabel: rule.size,
    });
    ruled++;
  }
  console.log(`الإضافات: ${ruled} اتربطت بأقسامها وأحجامها`);
  if (warnings.length) console.log(`تنبيهات:\n- ${warnings.join("\n- ")}`);
  console.log("خلص ✔");
}

main().catch((err) => {
  console.error(`فشل: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
