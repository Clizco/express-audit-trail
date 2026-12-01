# express-audit-trail

[![npm](https://img.shields.io/npm/v/express-audit-trail?color=cb3837&logo=npm)](https://www.npmjs.com/package/express-audit-trail)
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
  "actor": { "id": 7, "email": "ana@example.com" },
  "method": "PUT",
  "path": "/vehicles/42",
  "statusCode": 200,
  "ip": "203.0.113.10",
  "userAgent": "Mozilla/5.0 ...",
  "timestamp": "2026-10-05T14:32:10.000Z"
}
```

Extracted from a production fleet-management platform, where it keeps the change history of 18 API modules.

## Features

- ✅ **Zero config** — audits every successful `POST`, `PUT`, `PATCH` and `DELETE`
- 🔒 **Redacts secrets** — `password`, `token`, `secret`, `apiKey`… removed at any depth
- 🧩 **Pluggable storage** — memory, MySQL/MariaDB, or any database with a 3-line adapter
- 🚀 **Never slows requests** — entries are written after the response is sent
- 🛡️ **Never breaks requests** — storage errors go to `onError`, not to your users
- 📦 **TypeScript, ESM and CommonJS**, zero runtime dependencies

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
app.use(authMiddleware); // sets req.user = { id, email }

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

## Options

| Option | Default | Description |
|---|---|---|
| `store` | — | **Required.** Where entries are saved. |
| `getActor(req)` | `req.user` → `{ id, email }` | Who made the request. |
| `basePath` | — | Prefix (or list of prefixes) removed before inferring the entity type. With `basePath: "/api/v1"`, `/api/v1/users/3` is recorded as `USERS` instead of `API`. The saved `path` keeps the full URL. |
| `entities` | `{}` | Maps the first path segment (after `basePath`) to an entity type. Unmapped segments become `UPPER_SNAKE_CASE` (`/exit-orders` → `EXIT_ORDERS`). |
| `exclude` | `[]` | Path prefixes that are never audited. |
| `redact` | `[]` | Extra body keys to remove (added to the defaults). Matching is case-insensitive and partial: `password` also removes `user_password`. |
| `nameKeys` | `["name", "title", "email", "username", "slug"]` | Body/response keys used for a readable `entityName`. |
| `onError(error, entry)` | `console.error` | Called when the store or `getActor` throws. If `getActor` throws, the entry is still saved with an unknown actor. |

The entity id comes from the response (`id`, `_id`, `insertId`), then `req.params.id`, then `req.body.id`.

## Stores

### MySQL / MariaDB

```js
mysqlStore(pool, { table: "audit_logs", createTable: true });
```

Works with any object that has a promise-based `query(sql, params)`, such as a `mysql2/promise` pool. Text values longer than their column (for example an `entityName` over 255 characters) are truncated, so strict SQL mode never rejects an entry.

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

// PostgreSQL
const pgStore = {
  save: (e) =>
    pool.query(
      "INSERT INTO audit_logs (action, entity_type, entity_id, actor_id, changes) VALUES ($1, $2, $3, $4, $5)",
      [e.action, e.entityType, e.entityId, e.actor.id, e.changes]
    ),
};
```

## Example

```bash
npm run build
node example/server.js
```

Then `POST /products` and open `GET /audit-logs`.

## License

[MIT](LICENSE) © [Abraham Gonzalez](https://github.com/Clizco)
