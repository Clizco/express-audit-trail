import type { NextFunction, Request, RequestHandler, Response } from "express";
import { DEFAULT_REDACT, sanitize } from "./sanitize.js";
import type { AuditAction, AuditActor, AuditEntry, AuditOverrides, AuditTrailOptions } from "./types.js";

const ACTION_BY_METHOD: Record<string, AuditAction> = {
  POST: "CREATE",
  PUT: "UPDATE",
  PATCH: "UPDATE",
  DELETE: "DELETE",
};

const DEFAULT_NAME_KEYS = ["name", "title", "email", "username", "slug"];

type AnyRecord = Record<string, unknown>;

const asRecord = (value: unknown): AnyRecord =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : {};

const asId = (value: unknown): string | number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  return null;
};

const asText = (value: unknown): string | null => (typeof value === "string" ? value : null);

function defaultGetActor(req: Request): AuditActor {
  const user = asRecord((req as Request & { user?: unknown }).user);
  return {
    id: asId(user.id ?? user._id),
    email: asText(user.email),
    role: asText(user.role),
  };
}

const unknownActor = (): AuditActor => ({ id: null, email: null, role: null });

function entityTypeFor(segment: string, entities: Record<string, string>): string {
  if (entities[segment]) return entities[segment];
  return segment ? segment.replace(/-/g, "_").toUpperCase() : "UNKNOWN";
}

/** Normalizes base paths to "/a/b" form, longest first so the most specific one wins. */
function normalizeBasePaths(basePath: string | string[] | undefined): string[] {
  const list = Array.isArray(basePath) ? basePath : basePath ? [basePath] : [];
  return list
    .map((base) => "/" + base.split("/").filter(Boolean).join("/"))
    .filter((base) => base !== "/")
    .sort((a, b) => b.length - a.length);
}

/** Removes the first matching base path, only on a segment boundary ("/api" never strips "/apiary"). */
function stripBasePath(path: string, basePaths: string[]): string {
  for (const base of basePaths) {
    if (path === base) return "/";
    if (path.startsWith(base + "/")) return path.slice(base.length);
  }
  return path;
}

/** Sanitized copy of an object (or array, e.g. a bulk request), or null when there is nothing to keep. */
function cleanRecord(value: unknown, redactKeys: string[]): AnyRecord | null {
  const cleaned = sanitize(value, redactKeys);
  return cleaned && typeof cleaned === "object" && Object.keys(cleaned).length > 0
    ? (cleaned as AnyRecord)
    : null;
}

/**
 * Adds details to the audit entry of the current request, or overrides inferred ones.
 * Several calls are merged; later values win.
 *
 * @example
 * const before = await users.findById(req.params.id);
 * await users.update(req.params.id, req.body);
 * setAudit(res, { before, meta: { reason: req.body.reason } });
 */
export function setAudit(res: Response, overrides: AuditOverrides): void {
  const current = asRecord(res.locals.audit) as AuditOverrides;
  res.locals.audit = { ...current, ...overrides };
}

/**
 * Express middleware that records every successful POST, PUT, PATCH and DELETE.
 *
 * The entry is written after the response is sent, so auditing never slows
 * down or breaks a request.
 */
export function auditTrail(options: AuditTrailOptions): RequestHandler {
  const {
    store,
    getActor = defaultGetActor,
    entities = {},
    exclude = [],
    skip,
    redact = [],
    nameKeys = DEFAULT_NAME_KEYS,
    onError = (error) => console.error("[express-audit-trail]", error),
  } = options;

  if (!store || typeof store.save !== "function") {
    throw new TypeError("express-audit-trail: `store` with a save() method is required");
  }

  const redactKeys = [...DEFAULT_REDACT, ...redact];
  const basePaths = normalizeBasePaths(options.basePath);

  /** Reports an error without ever letting it escape: a throwing onError must not crash the app. */
  const report = (error: unknown, entry: AuditEntry) => {
    try {
      onError(error, entry);
    } catch (onErrorFailure) {
      console.error("[express-audit-trail] onError threw while handling:", error, onErrorFailure);
    }
  };

  return function auditTrailMiddleware(req: Request, res: Response, next: NextFunction) {
    const action = ACTION_BY_METHOD[req.method];
    const path = (req.originalUrl || req.url || "").split("?")[0];

    if (!action || exclude.some((prefix) => path.startsWith(prefix))) {
      return next();
    }

    // User code: a throwing skip() must not break the request. Audit it and report the error.
    const userErrors: unknown[] = [];
    if (skip) {
      try {
        if (skip(req)) return next();
      } catch (error) {
        userErrors.push(error);
      }
    }

    let responseBody: unknown;
    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      responseBody = body;
      return originalJson(body);
    };

    const recordEntry = () => {
      if (res.statusCode < 200 || res.statusCode >= 400) return;

      const overrides = asRecord(res.locals.audit) as AuditOverrides;
      if (overrides.skip) return;

      const body = asRecord(req.body);
      const result = asRecord(responseBody);
      const params = asRecord(req.params);
      const segment = stripBasePath(path, basePaths).split("/").filter(Boolean)[0] ?? "";
      const entityType = overrides.entityType || entityTypeFor(segment, entities);

      const entityId =
        overrides.entityId !== undefined
          ? overrides.entityId
          : (asId(result.id) ??
            asId(result._id) ??
            asId(result.insertId) ??
            asId(params.id) ??
            asId(body.id));

      const nameSource = { ...result, ...body };
      const nameKey = nameKeys.find((key) => asId(nameSource[key]) !== null);
      const entityName =
        overrides.entityName !== undefined
          ? overrides.entityName
          : nameKey
            ? String(nameSource[nameKey])
            : entityId !== null
              ? `${entityType} #${entityId}`
              : null;

      let actor = unknownActor();
      try {
        actor = getActor(req) ?? actor;
      } catch (error) {
        userErrors.push(error);
      }

      const entry: AuditEntry = {
        action,
        entityType,
        entityId,
        entityName,
        changes: cleanRecord(req.body, redactKeys),
        before: cleanRecord(overrides.before, redactKeys),
        meta: cleanRecord(overrides.meta, redactKeys),
        actor,
        method: req.method,
        path,
        statusCode: res.statusCode,
        ip: req.ip ?? null,
        userAgent: req.get("user-agent") ?? null,
        timestamp: new Date(),
      };

      for (const error of userErrors) report(error, entry);

      Promise.resolve()
        .then(() => store.save(entry))
        .catch((error) => report(error, entry));
    };

    // This runs after the response is sent, outside Express's error handling:
    // anything that escapes here would be an uncaught exception and crash the process.
    res.on("finish", () => {
      try {
        recordEntry();
      } catch (error) {
        console.error("[express-audit-trail] failed to build audit entry:", error);
      }
    });

    next();
  };
}
