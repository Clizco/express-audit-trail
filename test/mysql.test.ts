import { describe, expect, it, vi } from "vitest";
import { mysqlStore, type AuditEntry } from "../src/index.js";

const entry: AuditEntry = {
  action: "CREATE",
  entityType: "USERS",
  entityId: 1,
  entityName: "Ana",
  changes: { name: "Ana" },
  actor: { id: 7, email: "ana@example.com" },
  method: "POST",
  path: "/users",
  statusCode: 201,
  ip: "127.0.0.1",
  userAgent: "test",
  timestamp: new Date("2026-01-01T00:00:00Z"),
};

describe("mysqlStore", () => {
  it("creates the table once and inserts entries", async () => {
    const query = vi.fn().mockResolvedValue([]);
    const store = mysqlStore({ query });

    await store.save(entry);
    await store.save(entry);

    const creates = query.mock.calls.filter(([sql]) => sql.includes("CREATE TABLE"));
    const inserts = query.mock.calls.filter(([sql]) => sql.includes("INSERT INTO"));
    expect(creates).toHaveLength(1);
    expect(inserts).toHaveLength(2);
    expect(inserts[0][1]).toEqual([
      "CREATE", "USERS", "1", "Ana", '{"name":"Ana"}', "7", "ana@example.com",
      "POST", "/users", 201, "127.0.0.1", "test", entry.timestamp,
    ]);
  });

  it("skips table creation when disabled", async () => {
    const query = vi.fn().mockResolvedValue([]);
    await mysqlStore({ query }, { createTable: false, table: "logs" }).save(entry);

    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][0]).toContain("INSERT INTO `logs`");
  });

  it("truncates long values to their column size without splitting characters", async () => {
    const query = vi.fn().mockResolvedValue([]);
    const long: AuditEntry = {
      ...entry,
      entityName: "😀".repeat(300),
      path: "/" + "a".repeat(600),
      userAgent: "u".repeat(600),
      actor: { id: "x".repeat(150), email: "e".repeat(300) },
    };

    await mysqlStore({ query }, { createTable: false }).save(long);

    const params = query.mock.calls[0][1] as unknown[];
    expect(params[3]).toBe("😀".repeat(255));
    expect(params[5]).toBe("x".repeat(100));
    expect(params[6]).toBe("e".repeat(255));
    expect(params[8]).toBe("/" + "a".repeat(499));
    expect(params[11]).toBe("u".repeat(500));
  });

  it("rejects unsafe table names", () => {
    expect(() => mysqlStore({ query: vi.fn() }, { table: "logs; DROP TABLE users" })).toThrow(TypeError);
  });
});
