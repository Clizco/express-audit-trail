import type { NextFunction, Request, RequestHandler, Response } from "express";
import { DEFAULT_REDACT, sanitize } from "./sanitize.js";
import type { AuditAction, AuditActor, AuditEntry, AuditTrailOptions } from "./types.js";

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

function defaultGetActor(req: Request): AuditActor {
  const user = asRecord((req as Request & { user?: unknown }).user);
  return {
    id: asId(user.id ?? user._id),
    email: typeof user.email === "string" ? user.email : null,
  };
}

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

const NO_ACTOR: AuditActor = { id: null, email: null };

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

    let responseBody: unknown;
    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      responseBody = body;
      return originalJson(body);
    };

    const recordEntry = () => {
      if (res.statusCode < 200 || res.statusCode >= 400) return;

      const body = asRecord(req.body);
      const result = asRecord(responseBody);
      const params = asRecord(req.params);
      const segment = stripBasePath(path, basePaths).split("/").filter(Boolean)[0] ?? "";
      const entityType = entityTypeFor(segment, entities);

      const entityId =
        asId(result.id) ??
        asId(result._id) ??
        asId(result.insertId) ??
        asId(params.id) ??
        asId(body.id);

      const nameSource = { ...result, ...body };
      const nameKey = nameKeys.find((key) => asId(nameSource[key]) !== null);
      const entityName = nameKey
        ? String(nameSource[nameKey])
        : entityId !== null
          ? `${entityType} #${entityId}`
          : null;

      const changes = sanitize(req.body, redactKeys) as AnyRecord | null;

      // getActor is user code: if it throws, keep the entry with an unknown actor and report it.
      let actor: AuditActor = NO_ACTOR;
      let actorError: { error: unknown } | null = null;
      try {
        actor = getActor(req) ?? NO_ACTOR;
      } catch (error) {
        actorError = { error };
      }

      const entry: AuditEntry = {
        action,
        entityType,
        entityId,
        entityName,
        changes: changes && Object.keys(changes).length > 0 ? changes : null,
        actor,
        method: req.method,
        path,
        statusCode: res.statusCode,
        ip: req.ip ?? null,
        userAgent: req.get("user-agent") ?? null,
        timestamp: new Date(),
      };

      if (actorError) report(actorError.error, entry);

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
