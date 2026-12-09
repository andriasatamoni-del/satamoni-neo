import { sql, type SQL } from "drizzle-orm";
import { journalEntries } from "./accounting.tables";

// قيد إقفال السنة (وعكسه لو السنة اتفتحت تاني) بيصفّر الإيرادات والمصروفات في الأرباح المرحّلة. لازم يتشال من
// قائمة الدخل وربحية الفروع، وإلا إقفال سنة 2025 (مؤرخ 1/1/2026) يطلع كإيراد بالسالب في يناير 2026.
export function notYearEndClosing(): SQL {
  return sql`not (${journalEntries.source_type} = 'year_end_closing' or (${journalEntries.source_type} = 'reversal' and ${journalEntries.reversal_of_entry_id} in (select je2.id from journal_entries je2 where je2.source_type = 'year_end_closing')))`;
}
