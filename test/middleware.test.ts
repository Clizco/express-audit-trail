import express, { type Request } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { auditTrail, memoryStore, type AuditStore } from "../src/index.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

function createApp(options: Partial<Parameters<typeof auditTrail>[0]> = {}) {
  const store = memoryStore();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as Request & { user?: unknown }).user = { id: 7, email: "ana@example.com" };
    next();
  });
  app.use(auditTrail({ store, ...options }));

  app.get("/users", (_req, res) => res.json([]));
  app.post("/users", (req, res) => res.status(201).json({ id: 42, ...req.body }));
  app.put("/users/:id", (req, res) => res.json({ ok: true }));
  app.delete("/users/:id", (_req, res) => res.status(204).end());
  app.post("/exit-orders", (_req, res) => res.status(201).json({ insertId: 5 }));
  app.post("/auth/login", (_req, res) => res.json({ token: "x" }));
  app.post("/fail", (_req, res) => res.status(400).json({ error: "bad" }));

  return { app, store };
}

describe("auditTrail", () => {
  it("records a CREATE with actor, id from the response and a readable name", async () => {
    const { app, store } = createApp();
    await request(app).post("/users").send({ name: "Ana", email: "ana@example.com" });
    await flush();

    expect(store.entries).toHaveLength(1);
    expect(store.entries[0]).toMatchObject({
      action: "CREATE",
      entityType: "USERS",
      entityId: 42,
      entityName: "Ana",
      actor: { id: 7, email: "ana@example.com" },
      method: "POST",
      path: "/users",
      statusCode: 201,
    });
  });

  it("maps PUT/PATCH to UPDATE and DELETE to DELETE, taking the id from params", async () => {
    const { app, store } = createApp();
    await request(app).put("/users/3").send({ name: "Bea" });
    await request(app).delete("/users/9");
    await flush();

    expect(store.entries.map((e) => [e.action, e.entityId])).toEqual([
      ["UPDATE", "3"],
      ["DELETE", "9"],
    ]);
  });

  it("ignores reads, failed requests and excluded paths", async () => {
    const { app, store } = createApp({ exclude: ["/auth"] });
    await request(app).get("/users");
    await request(app).post("/fail").send({});
    await request(app).post("/auth/login").send({ password: "x" });
    await flush();

    expect(store.entries).toHaveLength(0);
  });

  it("redacts sensitive keys at any depth", async () => {
    const { app, store } = createApp({ redact: ["pin"] });
    await request(app)
      .post("/users")
      .send({ name: "Ana", user_password: "secret", profile: { pin: "1234", city: "Panama" } });
    await flush();

    expect(store.entries[0].changes).toEqual({ name: "Ana", profile: { city: "Panama" } });
  });

  it("uses the entity map and falls back to the response insertId", async () => {
    const { app, store } = createApp({ entities: { "exit-orders": "EXIT_ORDER" } });
    await request(app).post("/exit-orders").send({ reason: "rental" });
    await flush();

    expect(store.entries[0]).toMatchObject({
      entityType: "EXIT_ORDER",
      entityId: 5,
      entityName: "EXIT_ORDER #5",
    });
  });

  it("supports a custom getActor", async () => {
    const { app, store } = createApp({ getActor: (req) => ({ id: req.get("x-user-id") ?? null }) });
    await request(app).post("/users").set("x-user-id", "u-1").send({ name: "Ana" });
    await flush();

    expect(store.entries[0].actor).toEqual({ id: "u-1" });
  });

  it("never breaks the request when the store fails", async () => {
    const onError = vi.fn();
    const failing: AuditStore = { save: () => Promise.reject(new Error("db down")) };
    const { app } = createApp({ store: failing, onError });

    const res = await request(app).post("/users").send({ name: "Ana" });
    await flush();

    expect(res.status).toBe(201);
    expect(onError).toHaveBeenCalledOnce();
  });

  it("never crashes the process when getActor throws, and still saves the entry", async () => {
    const uncaught = vi.fn();
    process.prependListener("uncaughtException", uncaught);
    const onError = vi.fn();
    const { app, store } = createApp({
      onError,
      getActor: () => {
        throw new Error("bad token");
      },
    });

    const res = await request(app).post("/users").send({ name: "Ana" });
    await flush();
    process.off("uncaughtException", uncaught);

    expect(res.status).toBe(201);
    expect(uncaught).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(store.entries).toHaveLength(1);
    expect(store.entries[0].actor).toEqual({ id: null, email: null });
  });

  it("never crashes the process when onError itself throws", async () => {
    const unhandled = vi.fn();
    process.prependListener("unhandledRejection", unhandled);
    const failing: AuditStore = { save: () => Promise.reject(new Error("db down")) };
    const { app } = createApp({
      store: failing,
      onError: () => {
        throw new Error("logger down");
      },
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(app).post("/users").send({ name: "Ana" });
    await flush();
    process.off("unhandledRejection", unhandled);
    consoleError.mockRestore();

    expect(res.status).toBe(201);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("strips basePath before inferring the entity type", async () => {
    const store = memoryStore();
    const app = express();
    app.use(express.json());
    app.use(auditTrail({ store, basePath: "/api/v1" }));
    const router = express.Router();
    router.put("/users/:id", (_req, res) => res.json({ ok: true }));
    router.post("/apiary", (_req, res) => res.status(201).json({ id: 1 }));
    app.use("/api/v1", router);
    app.post("/api/v1x/things", (_req, res) => res.status(201).json({ id: 2 }));

    await request(app).put("/api/v1/users/3").send({ name: "Bea" });
    await request(app).post("/api/v1/apiary").send({});
    await request(app).post("/api/v1x/things").send({});
    await flush();

    expect(store.entries.map((e) => [e.entityType, e.entityId, e.path])).toEqual([
      ["USERS", "3", "/api/v1/users/3"],
      ["APIARY", 1, "/api/v1/apiary"],
      // Not under the base path on a segment boundary, so it is left untouched.
      ["API", 2, "/api/v1x/things"],
    ]);
  });

  it("accepts several base paths", async () => {
    const store = memoryStore();
    const app = express();
    app.use(express.json());
    app.use(auditTrail({ store, basePath: ["/api/v1", "/api/v2/"] }));
    app.post("/api/v1/users", (_req, res) => res.status(201).json({ id: 1 }));
    app.post("/api/v2/orders", (_req, res) => res.status(201).json({ id: 2 }));

    await request(app).post("/api/v1/users").send({});
    await request(app).post("/api/v2/orders").send({});
    await flush();

    expect(store.entries.map((e) => e.entityType)).toEqual(["USERS", "ORDERS"]);
  });

  it("requires a store", () => {
    // @ts-expect-error testing runtime validation
    expect(() => auditTrail({})).toThrow(TypeError);
  });
});
