import type { AuditEntry, AuditStore } from "../types.js";
import { COLUMNS, type Column } from "./columns.js";

/** Anything with a promise-based `query(sql, params)`, like a `mysql2/promise` pool. */
export interface MysqlQueryable {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

export interface MysqlStoreOptions {
  /** Table name. Default: `audit_logs`. */
  table?: string;
  /**
   * Create the table on first write if it does not exist, and add columns introduced
   * by newer versions to an existing one. Default: `true`.
   */
  createTable?: boolean;
}

const TYPES: Record<Column["kind"], (column: Column) => string> = {
  text: (c) => `VARCHAR(${c.size})`,
  json: () => "JSON",
  int: () => "SMALLINT",
  datetime: () => "DATETIME",
};

const definition = (column: Column) =>
  `\`${column.name}\` ${TYPES[column.kind](column)}${column.required ? " NOT NULL" : ""}`;

/** MySQL "Duplicate column name": another process added the column first. */
const isDuplicateColumn = (error: unknown) => {
  const { errno, code } = (error ?? {}) as { errno?: number; code?: string };
  return errno === 1060 || code === "ER_DUP_FIELDNAME";
};

/** Reads column names from a SHOW COLUMNS result, as returned by mysql2 (`[rows, fields]`) or a plain row array. */
function columnNames(result: unknown): Set<string> {
  const rows = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  const names = new Set<string>();
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const field = (row as { Field?: unknown; field?: unknown })?.Field ?? (row as { field?: unknown })?.field;
      if (typeof field === "string") names.add(field);
    }
  }
  return names;
}

/** Store for MySQL / MariaDB. Works with a `mysql2/promise` pool or connection. */
export function mysqlStore(db: MysqlQueryable, options: MysqlStoreOptions = {}): AuditStore {
  const { table = "audit_logs", createTable = true } = options;

  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
    throw new TypeError(`express-audit-trail: invalid table name "${table}"`);
  }

  /**
   * Prepares the table once and resolves to the columns to write.
   * Tables created by 0.1.x lack the newer columns: with `createTable` they are added,
   * otherwise only the columns that exist are written, so an upgrade never breaks inserts.
   */
  const prepare = async (): Promise<Column[]> => {
    if (createTable) {
      await db.query(
        `CREATE TABLE IF NOT EXISTS \`${table}\` (
          id INT AUTO_INCREMENT PRIMARY KEY,
          ${COLUMNS.map(definition).join(",\n          ")},
          INDEX idx_entity (entity_type, entity_id),
          INDEX idx_user (user_id),
          INDEX idx_created_at (created_at)
        )`,
      );
    }

    let existing: Set<string>;
    try {
      existing = columnNames(await db.query(`SHOW COLUMNS FROM \`${table}\``));
    } catch {
      return COLUMNS; // Cannot inspect the table: write everything, as 0.1.x did.
    }
    if (existing.size === 0) return COLUMNS;

    const missing = COLUMNS.filter((column) => !existing.has(column.name));
    if (createTable) {
      for (const column of missing) {
        try {
          await db.query(`ALTER TABLE \`${table}\` ADD COLUMN ${definition(column)}`);
        } catch (error) {
          if (!isDuplicateColumn(error)) throw error;
        }
      }
      return COLUMNS;
    }
    return COLUMNS.filter((column) => existing.has(column.name));
  };

  let ready: Promise<Column[]> | null = null;
  const columns = () => {
    ready ??= prepare().catch((error) => {
      ready = null; // Try again on the next write.
      throw error;
    });
    return ready;
  };

  return {
    async save(entry: AuditEntry) {
      const cols = await columns();
      await db.query(
        `INSERT INTO \`${table}\` (${cols.map((c) => c.name).join(", ")})
         VALUES (${cols.map(() => "?").join(", ")})`,
        cols.map((column) => column.value(entry)),
      );
    },
  };
}
