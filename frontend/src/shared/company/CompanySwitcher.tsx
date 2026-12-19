import { ALL_COMPANIES, GROUP_VIEW_LABEL, useCompany } from "./CompanyContext";

export function CompanySwitcher() {
  const { companies, selection, setSelection, isMultiCompany, current } = useCompany();
  if (!isMultiCompany) {
    return current ? <span className="hidden text-sm font-medium text-slate-500 sm:inline">{current.name}</span> : null;
  }
  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      <span className="hidden sm:inline">الشركة</span>
      <select
        aria-label="الشركة"
        value={selection}
        onChange={(e) => setSelection(e.target.value)}
        className="max-w-[12rem] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-medium text-slate-800 focus:border-brand-500 focus:outline-none"
      >
        {companies.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value={ALL_COMPANIES}>{GROUP_VIEW_LABEL}</option>
      </select>
    </label>
  );
}
