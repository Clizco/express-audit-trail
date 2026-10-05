import type { AuditEntry, AuditStore } from "../types.js";

export interface MemoryStore extends AuditStore {
  /** All saved entries, oldest first. */
  readonly entries: AuditEntry[];
  /** Entries matching every given field. */
  find(filter?: Partial<Pick<AuditEntry, "action" | "entityType" | "entityId">>): AuditEntry[];
  clear(): void;
}

/** In-memory store. Useful for tests, demos and small apps. */
export function memoryStore({ limit = 1000 }: { limit?: number } = {}): MemoryStore {
  const entries: AuditEntry[] = [];

  return {
    entries,
    save(entry) {
      entries.push(entry);
      if (entries.length > limit) entries.splice(0, entries.length - limit);
    },
    find(filter = {}) {
      return entries.filter((entry) =>
        Object.entries(filter).every(([key, value]) => entry[key as keyof AuditEntry] === value),
      );
    },
    clear() {
      entries.length = 0;
    },
  };
}
