import type { Request } from "express";

export type AuditAction = "CREATE" | "UPDATE" | "DELETE";

export interface AuditActor {
  id: string | number | null;
  email?: string | null;
}

export interface AuditEntry {
  action: AuditAction;
  /** Entity type, e.g. "USER". Inferred from the first path segment unless mapped. */
  entityType: string;
  entityId: string | number | null;
  entityName: string | null;
  /** Request body with sensitive keys removed. */
  changes: Record<string, unknown> | null;
  actor: AuditActor;
  method: string;
  path: string;
  statusCode: number;
  ip: string | null;
  userAgent: string | null;
  timestamp: Date;
}

export interface AuditStore {
  save(entry: AuditEntry): void | Promise<void>;
}

export interface AuditTrailOptions {
  /** Where entries are written. */
  store: AuditStore;
  /** Resolves who made the request. Defaults to `req.user` ({ id, email }). */
  getActor?: (req: Request) => AuditActor | null | undefined;
  /**
   * Path prefix(es) removed before inferring the entity type, e.g. `"/api/v1"`, so
   * `/api/v1/users/3` is recorded as `USERS`. The saved `path` keeps the full URL.
   */
  basePath?: string | string[];
  /** Maps the first path segment (after `basePath`) to an entity type, e.g. `{ "exit-orders": "EXIT_ORDER" }`. */
  entities?: Record<string, string>;
  /** Path prefixes that are never audited, e.g. `["/auth/login"]`. */
  exclude?: string[];
  /** Body keys removed (at any depth) before saving. Merged with the defaults. */
  redact?: string[];
  /** Body keys checked, in order, to build a readable entity name. */
  nameKeys?: string[];
  /** Called when the store or `getActor` throws. Auditing never breaks the request. */
  onError?: (error: unknown, entry: AuditEntry) => void;
}
