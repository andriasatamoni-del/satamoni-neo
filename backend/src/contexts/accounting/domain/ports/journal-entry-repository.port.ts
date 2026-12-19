import type { JournalEntry } from "../journal-entry.aggregate";
import type { PageRequest } from "../../../../shared/http/list-query.dto";

export interface JournalEntryListFilter {
  branchId?: string;
  companyId?: string;
  sourceType?: string;
  status?: string;
  q?: string;
  from?: string;
  to?: string;
  sort?: string;
  order?: "asc" | "desc";
}

export interface JournalEntryRepositoryPort {
  save(entry: JournalEntry): Promise<void>;
  markReversed(entryId: string, reversedAt: Date): Promise<void>;
  postEntry(entryId: string, postedAt: Date, postedBy: string | null): Promise<void>;
  findById(id: string): Promise<JournalEntry | null>;
  list(filter?: { branchId?: string; sourceType?: string }): Promise<JournalEntry[]>;
  search(filter: JournalEntryListFilter, page?: PageRequest): Promise<{ entries: JournalEntry[]; total: number }>;
  findBySource(sourceType: string, sourceId: string): Promise<JournalEntry[]>;
}

export const JOURNAL_ENTRY_REPOSITORY = Symbol("JOURNAL_ENTRY_REPOSITORY");
