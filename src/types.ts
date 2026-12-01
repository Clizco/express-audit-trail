import type { Request } from "express";

export type AuditAction = "CREATE" | "UPDATE" | "DELETE";

export interface AuditActor {
  id: string | number | null;
  email?: string | null;
  role?: string | null;
}

export interface AuditEntry {
  action: AuditAction;
  /** Entity type, e.g. "USER". Inferred from the first path segment unless mapped or set per route. */
  entityType: string;
  entityId: string | number | null;
  entityName: string | null;
  /** Request body with sensitive keys removed. */
  changes: Record<string, unknown> | null;
  /** State of the entity before the request, if the route provided it (see `setAudit`). Redacted. */
  before: Record<string, unknown> | null;
  /** Extra details the route attached (see `setAudit`). Redacted. */
  meta: Record<string, unknown> | null;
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

/**
 * Details a route can add to, or override in, its audit entry.
 * Set them with `setAudit(res, { ... })` or by assigning `res.locals.audit`.
 */
export interface AuditOverrides {
  /** Do not record this request. */
  skip?: boolean;
  entityType?: string;
  entityId?: string | number | null;
  entityName?: string | null;
  /** The entity as it was before this request, e.g. the row you loaded before updating it. */
  before?: unknown;
  /** Anything else worth keeping, e.g. `{ reason: "requested by customer" }`. */
  meta?: Record<string, unknown>;
}

export interface AuditTrailOptions {
  /** Where entries are written. */
  store: AuditStore;
  /** Resolves who made the request. Defaults to `req.user` ({ id, email, role }). */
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
  /** Return `true` to not audit a request. Runs before the route. */
  skip?: (req: Request) => boolean;
  /**
   * Keys removed (at any depth) from `changes`, `before` and `meta`. Merged with the defaults.
   * A key is removed when it contains one of these as a whole word, in any naming style:
   * `password` removes `user_password` and `userPassword`, but not `passwordless`.
   */
  redact?: string[];
  /** Body keys checked, in order, to build a readable entity name. */
  nameKeys?: string[];
  /** Called when the store, `getActor` or `skip` throws. Auditing never breaks the request. */
  onError?: (error: unknown, entry: AuditEntry) => void;
}
