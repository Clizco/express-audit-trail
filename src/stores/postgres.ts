import type { AuditEntry, AuditStore } from "../types.js";
import { COLUMNS, type Column } from "./columns.js";

/** Anything with a promise-based `query(text, values)`, like a `pg` Pool or Client. */
export interface PostgresQueryable {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

export interface PostgresStoreOptions {
  /** Table name, optionally schema-qualified (`"audit.logs"`). Default: `audit_logs`. */
  table?: string;
  /**
   * Create the table and its indexes on first write if they do not exist, and add
   * columns introduced by newer versions to an existing table. Default: `true`.
   */
  createTable?: boolean;
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** duplicate_table (also duplicate index), duplicate_column, unique_violation on the catalog. */
const CONCURRENT_DDL = new Set(["42P07", "42701", "23505"]);

const TYPES: Record<Column["kind"], (column: Column) => string> = {
  text: (c) => `VARCHAR(${c.size})`,
  json: () => "JSONB",
  int: () => "SMALLINT",
  datetime: () => "TIMESTAMPTZ",
};

const definition = (column: Column) =>
  `"${column.name}" ${TYPES[column.kind](column)}${column.required ? " NOT NULL" : ""}`;

/** Store for PostgreSQL. Works with a `pg` Pool or Client. */
export function postgresStore(db: PostgresQueryable, options: PostgresStoreOptions = {}): AuditStore {
  const { table = "audit_logs", createTable = true } = options;

  const parts = table.split(".");
  if (parts.length > 2 || !parts.every((part) => IDENTIFIER.test(part))) {
    throw new TypeError(`express-audit-trail: invalid table name "${table}"`);
  }
  const quoted = parts.map((part) => `"${part}"`).join(".");
  // Index names live in the table's schema and must be unique there.
  const indexPrefix = parts[parts.length - 1];

  /**
   * Runs a schema statement, ignoring the errors Postgres raises when another process
   * (e.g. a second app instance starting at the same time) ran the same
   * `... IF NOT EXISTS` statement concurrently: the object exists either way.
   */
  const ensure = async (sql: string) => {
    try {
      await db.query(sql);
    } catch (error) {
      if (!CONCURRENT_DDL.has((error as { code?: string } | null)?.code ?? "")) throw error;
    }
  };

  const prepare = async () => {
    await ensure(
      `CREATE TABLE IF NOT EXISTS ${quoted} (
        "id" BIGSERIAL PRIMARY KEY,
        ${COLUMNS.map(definition).join(",\n        ")}
      )`,
    );
    // Tables created by an older version lack the newer columns.
    for (const column of COLUMNS.filter((c) => !c.required)) {
      await ensure(`ALTER TABLE ${quoted} ADD COLUMN IF NOT EXISTS ${definition(column)}`);
    }
    await ensure(
      `CREATE INDEX IF NOT EXISTS "${indexPrefix}_entity_idx" ON ${quoted} ("entity_type", "entity_id")`,
    );
    await ensure(`CREATE INDEX IF NOT EXISTS "${indexPrefix}_user_idx" ON ${quoted} ("user_id")`);
    await ensure(`CREATE INDEX IF NOT EXISTS "${indexPrefix}_created_at_idx" ON ${quoted} ("created_at")`);
  };

  let ready: Promise<void> | null = null;
  const ensureTable = () => {
    if (!createTable) return Promise.resolve();
    ready ??= prepare().catch((error) => {
      ready = null; // Try again on the next write.
      throw error;
    });
    return ready;
  };

  const insert = `INSERT INTO ${quoted} (${COLUMNS.map((c) => `"${c.name}"`).join(", ")})
    VALUES (${COLUMNS.map((c, i) => `$${i + 1}${c.kind === "json" ? "::jsonb" : ""}`).join(", ")})`;

  return {
    async save(entry: AuditEntry) {
      await ensureTable();
      await db.query(
        insert,
        COLUMNS.map((column) => column.value(entry)),
      );
    },
  };
}
