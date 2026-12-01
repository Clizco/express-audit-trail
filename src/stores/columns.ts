import type { AuditEntry } from "../types.js";

/**
 * Cuts `value` to at most `max` characters, counted as code points like MySQL and
 * PostgreSQL do, so strict mode never rejects the row and emoji are never split.
 */
export function fit(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (value.length <= max) return value;
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

const idText = (id: string | number | null | undefined): string | null =>
  id === null || id === undefined ? null : String(id);

const json = (value: unknown): string | null => (value ? JSON.stringify(value) : null);

export type ColumnKind = "text" | "json" | "int" | "datetime";

export interface Column {
  name: string;
  kind: ColumnKind;
  /** Max length for text columns. */
  size?: number;
  required?: boolean;
  value(entry: AuditEntry): unknown;
}

/** Every column of the audit table, in insert order. Shared by the SQL stores. */
export const COLUMNS: Column[] = [
  { name: "action", kind: "text", size: 20, required: true, value: (e) => fit(e.action, 20) },
  { name: "entity_type", kind: "text", size: 100, required: true, value: (e) => fit(e.entityType, 100) },
  { name: "entity_id", kind: "text", size: 100, value: (e) => fit(idText(e.entityId), 100) },
  { name: "entity_name", kind: "text", size: 255, value: (e) => fit(e.entityName, 255) },
  { name: "changes", kind: "json", value: (e) => json(e.changes) },
  // Added in 0.2.0; tables created by 0.1.x get them on the next start (see each store).
  { name: "before_state", kind: "json", value: (e) => json(e.before) },
  { name: "meta", kind: "json", value: (e) => json(e.meta) },
  { name: "user_id", kind: "text", size: 100, value: (e) => fit(idText(e.actor.id), 100) },
  { name: "user_email", kind: "text", size: 255, value: (e) => fit(e.actor.email, 255) },
  { name: "user_role", kind: "text", size: 100, value: (e) => fit(e.actor.role, 100) },
  { name: "method", kind: "text", size: 10, required: true, value: (e) => fit(e.method, 10) },
  { name: "path", kind: "text", size: 500, required: true, value: (e) => fit(e.path, 500) },
  { name: "status_code", kind: "int", required: true, value: (e) => e.statusCode },
  { name: "ip_address", kind: "text", size: 64, value: (e) => fit(e.ip, 64) },
  { name: "user_agent", kind: "text", size: 500, value: (e) => fit(e.userAgent, 500) },
  { name: "created_at", kind: "datetime", required: true, value: (e) => e.timestamp },
];
