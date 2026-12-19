// مقارنة الفترات في القوائم المالية: حساب فترة المقارنة ودمج السطور بالكود

export type CompareMode = "none" | "prev" | "year" | "custom";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const parse = (s: string) => new Date(`${s}T00:00:00Z`);
const lastDayOfMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

/** نفس اليوم بعد/قبل كام شهر، ولو اليوم مش موجود (31 أو 29 فبراير) ياخد آخر يوم في الشهر */
export function shiftMonths(date: string, months: number): string {
  const d = parse(date);
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + months;
  const y = Math.floor(total / 12);
  const m0 = total - y * 12;
  return iso(new Date(Date.UTC(y, m0, Math.min(d.getUTCDate(), lastDayOfMonth(y, m0)))));
}

const isMonthStart = (s: string) => s.endsWith("-01");
const isMonthEnd = (s: string) => {
  const d = parse(s);
  return d.getUTCDate() === lastDayOfMonth(d.getUTCFullYear(), d.getUTCMonth());
};

/**
 * فترة المقارنة لقائمة الدخل.
 * prev: الفترة اللي قبلها مباشرة بنفس الطول (ولو الفترة شهور كاملة، بتبقى نفس عدد الشهور اللي قبلها).
 * year: نفس التواريخ السنة اللي فاتت.
 */
export function comparisonRange(from: string, to: string, mode: "prev" | "year"): { from: string; to: string } {
  if (mode === "year") {
    const end = isMonthEnd(to) ? monthEnd(shiftMonths(to, -12)) : shiftMonths(to, -12);
    return { from: shiftMonths(from, -12), to: end };
  }
  if (isMonthStart(from) && isMonthEnd(to)) {
    const f = parse(from);
    const t = parse(to);
    const months = (t.getUTCFullYear() - f.getUTCFullYear()) * 12 + (t.getUTCMonth() - f.getUTCMonth()) + 1;
    const prevFrom = shiftMonths(from, -months);
    return { from: prevFrom, to: iso(new Date(parse(from).getTime() - 86_400_000)) };
  }
  const days = Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000) + 1;
  const prevTo = new Date(parse(from).getTime() - 86_400_000);
  const prevFrom = new Date(prevTo.getTime() - (days - 1) * 86_400_000);
  return { from: iso(prevFrom), to: iso(prevTo) };
}

function monthEnd(date: string): string {
  const d = parse(date);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
}

/** تاريخ المقارنة للميزانية: prev = آخر يوم في الشهر اللي قبله، year = نفس التاريخ السنة اللي فاتت */
export function comparisonDate(asOf: string, mode: "prev" | "year"): string {
  if (mode === "year") return isMonthEnd(asOf) ? monthEnd(shiftMonths(asOf, -12)) : shiftMonths(asOf, -12);
  const d = parse(asOf);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)));
}

export interface CompareRow {
  key: string;
  code: string;
  name: string;
  current: number;
  previous: number;
  change: number;
  /** نسبة التغيير - null لو الفترة اللي قبلها صفر */
  changePct: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function changeOf(current: number, previous: number): { change: number; changePct: number | null } {
  const change = round2(current - previous);
  return { change, changePct: Math.abs(previous) < 0.005 ? null : round2((change / Math.abs(previous)) * 100) };
}

/** دمج سطور الفترتين بالكود: الحساب اللي ظاهر في فترة واحدة بس بياخد صفر في التانية */
export function mergeByCode<T extends { code: string; name: string }>(
  current: T[],
  previous: T[],
  value: (l: T) => number
): CompareRow[] {
  const rows = new Map<string, CompareRow>();
  for (const l of current) rows.set(l.code, { key: l.code, code: l.code, name: l.name, current: value(l), previous: 0, change: 0, changePct: null });
  for (const l of previous) {
    const r = rows.get(l.code);
    if (r) r.previous = value(l);
    else rows.set(l.code, { key: l.code, code: l.code, name: l.name, current: 0, previous: value(l), change: 0, changePct: null });
  }
  return [...rows.values()]
    .map((r) => ({ ...r, ...changeOf(r.current, r.previous) }))
    .sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
}
