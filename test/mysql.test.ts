import { describe, expect, it, vi } from "vitest";
import { mysqlStore, type AuditEntry } from "../src/index.js";

const entry: AuditEntry = {
  action: "CREATE",
  entityType: "USERS",
  entityId: 1,
  entityName: "Ana",
  changes: { name: "Ana" },
  before: null,
  meta: null,
  actor: { id: 7, email: "ana@example.com", role: "admin" },
  method: "POST",
  path: "/users",
  statusCode: 201,
  ip: "127.0.0.1",
  userAgent: "test",
  timestamp: new Date("2026-01-01T00:00:00Z"),
};

const ALL_COLUMNS = [
  "id", "action", "entity_type", "entity_id", "entity_name", "changes", "before_state", "meta",
  "user_id", "user_email", "user_role", "method", "path", "status_code", "ip_address", "user_agent",
  "created_at",
];
/** Columns of a table created by 0.1.x. */
const OLD_COLUMNS = ALL_COLUMNS.filter((c) => !["before_state", "meta", "user_role"].includes(c));

/** A fake mysql2 pool: SHOW COLUMNS answers like mysql2 ([rows, fields]); everything else returns []. */
function fakeDb(columns: string[] | Error = ALL_COLUMNS, alter?: (sql: string) => unknown) {
  return vi.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.startsWith("SHOW COLUMNS")) {
      if (columns instanceof Error) throw columns;
      return [columns.map((Field) => ({ Field })), []];
    }
    if (sql.startsWith("ALTER TABLE") && alter) return alter(sql);
    return [];
  });
}

const sqlOf = (query: ReturnType<typeof fakeDb>, prefix: string) =>
  query.mock.calls.filter(([sql]) => sql.trimStart().startsWith(prefix));

const insertColumns = (sql: string) =>
  sql.slice(sql.indexOf("(") + 1, sql.indexOf(")")).split(",").map((c) => c.trim());

describe("mysqlStore", () => {
  it("creates the table once and inserts every column", async () => {
    const query = fakeDb();
    const store = mysqlStore({ query });

    await store.save(entry);
    await store.save({ ...entry, before: { name: "Old" }, meta: { reason: "typo" } });

    expect(sqlOf(query, "CREATE TABLE")).toHaveLength(1);
    expect(sqlOf(query, "SHOW COLUMNS")).toHaveLength(1);
    const inserts = sqlOf(query, "INSERT INTO");
    expect(inserts).toHaveLength(2);
    expect(insertColumns(inserts[0][0])).toEqual(ALL_COLUMNS.filter((c) => c !== "id"));
    expect(inserts[0][1]).toEqual([
      "CREATE", "USERS", "1", "Ana", '{"name":"Ana"}', null, null, "7", "ana@example.com", "admin",
      "POST", "/users", 201, "127.0.0.1", "test", entry.timestamp,
    ]);
    expect(inserts[1][1]?.slice(5, 7)).toEqual(['{"name":"Old"}', '{"reason":"typo"}']);
  });

  it("adds the 0.2.0 columns to a table created by 0.1.x", async () => {
    const query = fakeDb(OLD_COLUMNS);

    await mysqlStore({ query }).save(entry);

    const alters = sqlOf(query, "ALTER TABLE").map(([sql]) => sql);
    expect(alters).toHaveLength(3);
    expect(alters.join("\n")).toMatch(/ADD COLUMN `before_state` JSON/);
    expect(alters.join("\n")).toMatch(/ADD COLUMN `meta` JSON/);
    expect(alters.join("\n")).toMatch(/ADD COLUMN `user_role` VARCHAR\(100\)/);
    expect(insertColumns(sqlOf(query, "INSERT INTO")[0][0])).toContain("before_state");
  });

  it("ignores a duplicate-column error when another process added the column first", async () => {
    const duplicate = Object.assign(new Error("Duplicate column name"), { errno: 1060 });
    const query = fakeDb(OLD_COLUMNS, () => {
      throw duplicate;
    });

    await expect(mysqlStore({ query }).save(entry)).resolves.toBeUndefined();
    expect(sqlOf(query, "INSERT INTO")).toHaveLength(1);
  });

  it("with createTable: false, never alters the table and only writes columns that exist", async () => {
    const query = fakeDb(OLD_COLUMNS);

    await mysqlStore({ query }, { createTable: false, table: "logs" }).save({ ...entry, before: { a: 1 } });

    expect(sqlOf(query, "CREATE TABLE")).toHaveLength(0);
    expect(sqlOf(query, "ALTER TABLE")).toHaveLength(0);
    const [sql, params] = sqlOf(query, "INSERT INTO")[0];
    expect(sql).toContain("INSERT INTO `logs`");
    expect(insertColumns(sql)).toEqual(OLD_COLUMNS.filter((c) => c !== "id"));
    expect(params).toHaveLength(OLD_COLUMNS.length - 1);
  });

  it("writes every column when the table columns cannot be read", async () => {
    const query = fakeDb(new Error("SHOW not allowed"));

    await mysqlStore({ query }, { createTable: false }).save(entry);

    expect(insertColumns(sqlOf(query, "INSERT INTO")[0][0])).toHaveLength(ALL_COLUMNS.length - 1);
  });

  it("retries the schema check after a failure", async () => {
    let fail = true;
    const query = vi.fn(async (sql: string) => {
      if (sql.startsWith("CREATE TABLE") && fail) {
        fail = false;
        throw new Error("db down");
      }
      return sql.startsWith("SHOW COLUMNS") ? [ALL_COLUMNS.map((Field) => ({ Field })), []] : [];
    });
    const store = mysqlStore({ query });

    await expect(store.save(entry)).rejects.toThrow("db down");
    await expect(store.save(entry)).resolves.toBeUndefined();
  });

  it("truncates long values to their column size without splitting characters", async () => {
    const query = fakeDb();
    await mysqlStore({ query }).save({
      ...entry,
      entityName: "😀".repeat(300),
      path: "/" + "a".repeat(600),
      userAgent: "u".repeat(600),
      actor: { id: "x".repeat(150), email: "e".repeat(300), role: "r".repeat(150) },
    });

    const params = sqlOf(query, "INSERT INTO")[0][1] as unknown[];
    expect(params[3]).toBe("😀".repeat(255));
    expect(params[7]).toBe("x".repeat(100));
    expect(params[8]).toBe("e".repeat(255));
    expect(params[9]).toBe("r".repeat(100));
    expect(params[11]).toBe("/" + "a".repeat(499));
    expect(params[14]).toBe("u".repeat(500));
  });

  it("rejects unsafe table names", () => {
    expect(() => mysqlStore({ query: vi.fn() }, { table: "logs; DROP TABLE users" })).toThrow(TypeError);
  });
});
