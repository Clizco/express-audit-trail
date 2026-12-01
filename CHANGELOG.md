# Changelog

## 0.2.0 — 2026-12-01

### Added

- `setAudit(res, { ... })` (or `res.locals.audit`): a route can attach the entity's previous state (`before`), extra details (`meta`), override `entityType` / `entityId` / `entityName`, or `skip` the entry.
- `AuditEntry.before` and `AuditEntry.meta`, both redacted like `changes`.
- `actor.role`: the default `getActor` now also reads `req.user.role`.
- `skip(req)` option to not audit some requests. If it throws, the request is still audited and the error goes to `onError`.
- `postgresStore(pool, { table, createTable })` for PostgreSQL (`pg` Pool or Client), with `JSONB` columns, indexes, schema-qualified tables, and safe startup when several app instances create the table at once.
- New default redacted keys: `privateKey`, `cookie`, `cardNumber`, `cvv`.
- Tests now run against Express 4 and Express 5.

### Changed

- **Redaction matches whole words instead of any substring.** `password` still removes `user_password`, `userPassword` and `PASSWORD_HASH`, and `apiKey` now also removes `x-api-key` and `apikey`, but `secret` no longer removes `secretary` and `token` no longer removes `tokenizer`. If you relied on partial matches, add those keys to `redact`.
- `mysqlStore` writes three new columns: `before_state`, `meta`, `user_role`. With `createTable: true` (the default) they are added to existing tables automatically. With `createTable: false`, only the columns your table has are written, so nothing breaks; see the README for the `ALTER TABLE`.
- `AuditEntry` has two new required fields (`before`, `meta`). Custom stores are unaffected; code that builds `AuditEntry` objects by hand (e.g. tests) must add them.

## 0.1.2 — 2026-12-01

### Fixed

- A `getActor` that throws no longer crashes the process. The error goes to `onError` and the entry is still saved with an unknown actor.
- An `onError` that throws no longer causes an unhandled rejection.
- `mysqlStore` truncates text values to their column size, so strict SQL mode no longer rejects (and loses) entries with long names, paths or user agents.

### Added

- `basePath` option: strip prefixes like `/api/v1` before inferring the entity type. Without it, every route under `/api` was recorded as `API`.

### Changed

- Build tooling: tsup 9 and TypeScript 6.0.3; removed the esbuild override (tsup 9 ships a patched esbuild).
- TypeScript 7 is on hold: tsup 9.0.0 still loads the `typescript` compiler API directly when generating declarations, which TypeScript 7 no longer provides.

## 0.1.1 — 2026-12-01

- Maintenance release, no API or behavior changes.
- Updated dev dependencies (express 5.3.0, vitest 5.1.2, supertest 7.3.2, @types/node 26.6.11).
- Resolved all `npm audit` findings in the dev toolchain (body-parser, qs, vite, esbuild via override).

## 0.1.0 — 2026-10-05

- Initial release.
