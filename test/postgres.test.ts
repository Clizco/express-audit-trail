import { describe, expect, it, vi } from "vitest";
import { postgresStore, type AuditEntry } from "../src/index.js";

const entry: AuditEntry = {
  action: "UPDATE",
  entityType: "USERS",
  entityId: 3,
  entityName: "Ana",
  changes: { name: "Ana" },
  before: { name: "Old" },
  meta: { reason: "typo" },
  actor: { id: 7, email: "ana@example.com", role: "admin" },
  method: "PUT",
  path: "/users/3",
  statusCode: 200,
  ip: "127.0.0.1",
  userAgent: "test",
  timestamp: new Date("2026-01-01T00:00:00Z"),
};

/** A fake `pg` pool: `query(text, values)` resolving to `{ rows }`. */
const fakePool = () => vi.fn(async (_text: string, _values?: unknown[]) => ({ rows: [] }));

const sqlOf = (query: ReturnType<typeof fakePool>, prefix: string) =>
  query.mock.calls.filter(([sql]) => sql.trimStart().startsWith(prefix));

describe("postgresStore", () => {
  it("creates the table and indexes once, then inserts with numbered parameters", async () => {
    const query = fakePool();
    const store = postgresStore({ query });

    await store.save(entry);
    await store.save(entry);

    expect(sqlOf(query, "CREATE TABLE IF NOT EXISTS \"audit_logs\"")).toHaveLength(1);
    expect(sqlOf(query, "CREATE INDEX IF NOT EXISTS")).toHaveLength(3);
    const inserts = sqlOf(query, "INSERT INTO");
    expect(inserts).toHaveLength(2);
    expect(inserts[0][0]).toContain("$16");
    expect(inserts[0][0]).not.toContain("$17");
    expect(inserts[0][1]).toEqual([
      "UPDATE", "USERS", "3", "Ana", '{"name":"Ana"}', '{"name":"Old"}', '{"reason":"typo"}',
      "7", "ana@example.com", "admin", "PUT", "/users/3", 200, "127.0.0.1", "test", entry.timestamp,
    ]);
  });

  it("adds missing columns to an existing table", async () => {
    const query = fakePool();
    await postgresStore({ query }).save(entry);

    const alters = sqlOf(query, "ALTER TABLE").map(([sql]) => sql).join("\n");
    expect(alters).toMatch(/ADD COLUMN IF NOT EXISTS "before_state" JSONB/);
    expect(alters).toMatch(/ADD COLUMN IF NOT EXISTS "meta" JSONB/);
    expect(alters).toMatch(/ADD COLUMN IF NOT EXISTS "user_role" VARCHAR\(100\)/);
  });

  it("supports a schema-qualified table and skips schema setup when disabled", async () => {
    const query = fakePool();
    await postgresStore({ query }, { table: "audit.logs", createTable: false }).save(entry);

    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][0]).toContain('INSERT INTO "audit"."logs"');
  });

  it("does not split characters when truncating", async () => {
    const query = fakePool();
    await postgresStore({ query }, { createTable: false }).save({ ...entry, entityName: "😀".repeat(300) });

    expect(query.mock.calls[0][1]?.[3]).toBe("😀".repeat(255));
  });

  it("tolerates another process creating the table, index or column at the same time", async () => {
    // Real Postgres errors when several app instances run CREATE ... IF NOT EXISTS concurrently.
    const raced = new Set<string>();
    const raceOnce = (code: string) => (sql: string) => {
      if (raced.has(code)) return;
      raced.add(code);
      throw Object.assign(new Error(`race ${code} on ${sql.slice(0, 20)}`), { code });
    };
    const races: [string, (sql: string) => void][] = [
      ["CREATE TABLE", raceOnce("42P07")],
      ["ALTER TABLE", raceOnce("42701")],
      ["CREATE INDEX", raceOnce("23505")],
    ];
    const query = vi.fn(async (sql: string) => {
      for (const [prefix, race] of races) if (sql.startsWith(prefix)) race(sql);
      return { rows: [] };
    });

    await expect(postgresStore({ query }).save(entry)).resolves.toBeUndefined();
    expect(raced.size).toBe(3);
    expect(sqlOf(query, "INSERT INTO")).toHaveLength(1);
  });

  it("retries the setup after a failure", async () => {
    let fail = true;
    const query = vi.fn(async (sql: string) => {
      if (sql.startsWith("CREATE TABLE") && fail) {
        fail = false;
        throw new Error("db down");
      }
      return { rows: [] };
    });
    const store = postgresStore({ query });

    await expect(store.save(entry)).rejects.toThrow("db down");
    await expect(store.save(entry)).resolves.toBeUndefined();
  });

  it("rejects unsafe table names", () => {
    expect(() => postgresStore({ query: vi.fn() }, { table: 'logs"; DROP TABLE users; --' })).toThrow(TypeError);
    expect(() => postgresStore({ query: vi.fn() }, { table: "a.b.c" })).toThrow(TypeError);
  });
});
