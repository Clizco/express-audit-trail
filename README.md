# express-audit-trail

[![npm](https://img.shields.io/npm/v/express-audit-trail?color=cb3837&logo=npm)](https://www.npmjs.com/package/express-audit-trail)
[![npm downloads](https://img.shields.io/npm/dm/express-audit-trail?color=cb3837)](https://www.npmjs.com/package/express-audit-trail)
[![CI](https://github.com/Clizco/express-audit-trail/actions/workflows/ci.yml/badge.svg)](https://github.com/Clizco/express-audit-trail/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/types-included-3178C6?logo=typescript&logoColor=white)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Automatic audit logging for Express.** One middleware records *who* created, updated or deleted *what*, *when* and *from where* — with sensitive fields removed and pluggable storage.

```js
app.use(auditTrail({ store: mysqlStore(pool) }));
```

```json
{
  "action": "UPDATE",
  "entityType": "VEHICLES",
  "entityId": "42",
  "entityName": "ABC-123",
  "changes": { "status": "in_workshop" },
  "before": { "status": "available" },
  "meta": null,
  "actor": { "id": 7, "email": "ana@example.com", "role": "admin" },
  "method": "PUT",
  "path": "/vehicles/42",
  "statusCode": 200,
  "ip": "203.0.113.10",
  "userAgent": "Mozilla/5.0 ...",
  "timestamp": "2026-10-05T14:32:10.000Z"
}
```

Extracted from a production fleet-management platform, where it keeps the change history of 18 API modules.

## Why

Sooner or later someone asks *"who changed this, and what was it before?"* — a customer, your support team, or an auditor. Adding a log call to every route is tedious and easy to forget; database triggers don't know which user made the request. `express-audit-trail` sits at the HTTP layer, where both the user and the data are known, so one line covers every route you have today and every route you add tomorrow.

## Quick start (no database)

Try it in 30 seconds with the in-memory store:

```js
import express from "express";
import { auditTrail, memoryStore } from "express-audit-trail";

const store = memoryStore();
const app = express();

app.use(express.json());
app.use(auditTrail({ store }));

app.post("/products", (req, res) => res.status(201).json({ id: 1, ...req.body }));
app.get("/audit-logs", (_req, res) => res.json(store.entries));

app.listen(3000);
```

```bash
curl -X POST localhost:3000/products -H "Content-Type: application/json" -d '{"name":"Laptop","password":"hunter2"}'
curl localhost:3000/audit-logs
# → [{ "action": "CREATE", "entityType": "PRODUCTS", "entityId": 1, "entityName": "Laptop",
#      "changes": { "name": "Laptop" }, ... }]   ← the password never reaches the log
```

When you're ready, swap `memoryStore()` for `mysqlStore(pool)` or `postgresStore(pool)`.

## Features

- ✅ **Zero config** — audits every successful `POST`, `PUT`, `PATCH` and `DELETE`
- 🕰️ **Before and after** — routes can attach the previous state, so you see what actually changed
- 🔒 **Redacts secrets** — `password`, `token`, `secret`, `apiKey`, `cookie`… removed at any depth
- 🧩 **Pluggable storage** — memory, MySQL/MariaDB, PostgreSQL, or any database with a 3-line adapter
- 🚀 **Never slows requests** — entries are written after the response is sent
- 🛡️ **Never breaks requests** — storage errors go to `onError`, not to your users
- 📦 **TypeScript, ESM and CommonJS**, Express 4 and 5, zero runtime dependencies

## Install

```bash
npm install express-audit-trail
```

## Usage

```js
import express from "express";
import mysql from "mysql2/promise";
import { auditTrail, mysqlStore } from "express-audit-trail";

const pool = mysql.createPool(process.env.DATABASE_URL);
const app = express();

app.use(express.json());
app.use(authMiddleware); // sets req.user = { id, email, role }

app.use(
  auditTrail({
    store: mysqlStore(pool), // creates the `audit_logs` table on first write
    basePath: "/api",
    exclude: ["/api/auth"],
    entities: { "exit-orders": "EXIT_ORDER" },
  })
);
```

Mount it **after** your body parser and auth middleware, and **before** your routes.

## Per-route details

Most of an entry is inferred. When a route knows more, it can say so with `setAudit`:

```js
import { setAudit } from "express-audit-trail";

app.put("/api/users/:id", async (req, res) => {
  const before = await users.findById(req.params.id);
  const updated = await users.update(req.params.id, req.body);

  setAudit(res, { before, meta: { reason: req.body.reason } });
  res.json(updated);
});

app.patch("/api/users/:id/status", async (req, res) => {
  const user = await users.setActive(req.params.id, req.body.active);
  // Override what would be inferred from the URL ("USERS" and the body)
  setAudit(res, { entityType: "USER_STATUS", entityName: user.email });
  res.json(user);
});

app.post("/api/cache/rebuild", (req, res) => {
  setAudit(res, { skip: true }); // not worth auditing
  // ...
});
```

| Field | Description |
|---|---|
| `before` | The entity before the change. Saved as `before`, with sensitive keys removed. |
| `meta` | Any extra details, e.g. a reason or a related id. Sensitive keys removed. |
| `entityType`, `entityId`, `entityName` | Replace the inferred values. |
| `skip` | `true` to not record this request. |

Several `setAudit` calls are merged. Plain JavaScript can also assign `res.locals.audit = { ... }`.

## Options

| Option | Default | Description |
|---|---|---|
| `store` | — | **Required.** Where entries are saved. |
| `getActor(req)` | `req.user` → `{ id, email, role }` | Who made the request. |
| `basePath` | — | Prefix (or list of prefixes) removed before inferring the entity type. With `basePath: "/api/v1"`, `/api/v1/users/3` is recorded as `USERS` instead of `API`. The saved `path` keeps the full URL. |
| `entities` | `{}` | Maps the first path segment (after `basePath`) to an entity type. Unmapped segments become `UPPER_SNAKE_CASE` (`/exit-orders` → `EXIT_ORDERS`). |
| `exclude` | `[]` | Path prefixes that are never audited. |
| `skip(req)` | — | Return `true` to not audit a request. Runs before the route. |
| `redact` | `[]` | Extra keys to remove from `changes`, `before` and `meta` (added to the defaults). A key is removed when it contains the term as whole words, in any naming style: `password` removes `user_password`, `userPassword` and `PASSWORD_HASH`, but not `passwordless`; `apiKey` removes `x-api-key` and `apikey`. |
| `nameKeys` | `["name", "title", "email", "username", "slug"]` | Body/response keys used for a readable `entityName`. |
| `onError(error, entry)` | `console.error` | Called when the store, `getActor` or `skip` throws. The request is never affected, and the entry is still saved when possible. |

The entity id comes from `setAudit`, then the response (`id`, `_id`, `insertId`), then `req.params.id`, then `req.body.id`.

## Stores

### MySQL / MariaDB

```js
mysqlStore(pool, { table: "audit_logs", createTable: true });
```

Works with any object that has a promise-based `query(sql, params)`, such as a `mysql2/promise` pool. Text values longer than their column (for example an `entityName` over 255 characters) are truncated, so strict SQL mode never rejects an entry.

**Upgrading from 0.1.x:** with `createTable: true` (the default), the `before_state`, `meta` and `user_role` columns are added to your existing table on the first write. With `createTable: false`, entries keep working with the old columns; add the new ones when you want that data:

```sql
ALTER TABLE audit_logs
  ADD COLUMN before_state JSON,
  ADD COLUMN meta JSON,
  ADD COLUMN user_role VARCHAR(100);
```

### PostgreSQL

```js
import pg from "pg";
import { postgresStore } from "express-audit-trail";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
app.use(auditTrail({ store: postgresStore(pool) }));
```

Works with a `pg` Pool or Client. Creates the table (`JSONB` for `changes`, `before_state` and `meta`) and its indexes on first write; several app instances starting at once are fine. Options: `table` (may include a schema, e.g. `"audit.logs"`) and `createTable`.

### Memory

```js
const store = memoryStore({ limit: 1000 });
store.find({ entityType: "USERS", action: "DELETE" });
```

Great for tests and demos.

### Your own

A store is any object with a `save(entry)` method:

```js
// MongoDB
const mongoStore = { save: (entry) => db.collection("audit_logs").insertOne(entry) };
```

## Example

```bash
npm run build
node example/server.js
```

Then, in another terminal:

```bash
curl -X POST localhost:3000/api/products -H "Content-Type: application/json" -d '{"name":"Laptop","price":900}'
curl -X PUT localhost:3000/api/products/1 -H "Content-Type: application/json" -H "x-reason: price update" -d '{"price":850}'
curl localhost:3000/api/audit-logs
```

The `PUT` entry includes `before` (the old price) and `meta.reason`.

## Contributing

Issues and pull requests are welcome — bug reports, new stores (MongoDB, SQLite, Prisma…) or docs fixes. Run `npm test` before opening a PR.

If `express-audit-trail` saves you some time, a ⭐ on GitHub helps other developers find it.

## License

[MIT](LICENSE) © [Abraham Gonzalez](https://github.com/Clizco)
