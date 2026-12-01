import type { AuditEntry, AuditStore } from "../types.js";

/** Anything with a promise-based `query(sql, params)`, like a `mysql2/promise` pool. */
export interface MysqlQueryable {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

export interface MysqlStoreOptions {
  /** Table name. Default: `audit_logs`. */
  table?: string;
  /** Create the table on first write if it does not exist. Default: `true`. */
  createTable?: boolean;
}

/**
 * Cuts `value` to at most `max` characters, as MySQL counts them (code points),
 * so strict mode never rejects the row and emoji are never split in half.
 */
function fit(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (value.length <= max) return value;
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

const idText = (id: string | number | null): string | null => (id === null ? null : String(id));

/** Store for MySQL / MariaDB. Works with a `mysql2/promise` pool or connection. */
export function mysqlStore(db: MysqlQueryable, options: MysqlStoreOptions = {}): AuditStore {
  const { table = "audit_logs", createTable = true } = options;

  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
    throw new TypeError(`express-audit-trail: invalid table name "${table}"`);
  }

  let ready: Promise<unknown> | null = null;
  const ensureTable = () => {
    if (!createTable) return Promise.resolve();
    ready ??= db
      .query(
        `CREATE TABLE IF NOT EXISTS \`${table}\` (
          id INT AUTO_INCREMENT PRIMARY KEY,
          action VARCHAR(20) NOT NULL,
          entity_type VARCHAR(100) NOT NULL,
          entity_id VARCHAR(100),
          entity_name VARCHAR(255),
          changes JSON,
          user_id VARCHAR(100),
          user_email VARCHAR(255),
          method VARCHAR(10) NOT NULL,
          path VARCHAR(500) NOT NULL,
          status_code SMALLINT NOT NULL,
          ip_address VARCHAR(64),
          user_agent VARCHAR(500),
          created_at DATETIME NOT NULL,
          INDEX idx_entity (entity_type, entity_id),
          INDEX idx_user (user_id),
          INDEX idx_created_at (created_at)
        )`,
      )
      .catch((error) => {
        ready = null;
        throw error;
      });
    return ready;
  };

  return {
    async save(entry: AuditEntry) {
      await ensureTable();
      await db.query(
        `INSERT INTO \`${table}\`
          (action, entity_type, entity_id, entity_name, changes, user_id, user_email,
           method, path, status_code, ip_address, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        // Sizes match the CREATE TABLE above.
        [
          fit(entry.action, 20),
          fit(entry.entityType, 100),
          fit(idText(entry.entityId), 100),
          fit(entry.entityName, 255),
          entry.changes ? JSON.stringify(entry.changes) : null,
          fit(idText(entry.actor.id ?? null), 100),
          fit(entry.actor.email, 255),
          fit(entry.method, 10),
          fit(entry.path, 500),
          entry.statusCode,
          fit(entry.ip, 64),
          fit(entry.userAgent, 500),
          entry.timestamp,
        ],
      );
    },
  };
}
