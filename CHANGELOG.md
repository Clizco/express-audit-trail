# Changelog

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
