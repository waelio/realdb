# Changelog

All notable changes to `@waelio/realdb` will be documented in this file.

## [0.2.0] - 2026-12-22

### Added
- **`IndexedDBAdapter`** (`@waelio/realdb`) — zero-dependency asynchronous browser persistence backed by native IndexedDB using a single indexed object store (avoids version-upgrade deadlocks when adding dynamic collections).
- **`FileAdapter`** (`@waelio/realdb/node`) — zero-dependency JSON file persistence for Node.js, Electron, and CLI apps with atomic temp-file writes and a serialized write queue.
- **Reactive Live Queries (`collection.watch()`)** — immediately emits current matching documents and automatically re-emits when mutations change the query result (deduplicated against unrelated writes).
- **Runtime Schema Validation (`ValidationError`)** — enforces `required`, `type` (`string`, `number`, `boolean`, `date`, `object`, `array`, `id`), and custom `validate()` rules on `insert`, `insertMany`, `update`, `updateMany`, `replace`, and `upsert`.
- **Cross-Tab Sync (`syncTabs: true`)** — propagates mutations to `subscribe()` and `watch()` listeners across open browser tabs via `BroadcastChannel`.
- **Snapshots (`db.export()` / `db.import()`)** — portable JSON export and restore (replace or `merge: true` mode).
- **Expanded CRUD & Query Operators** — added `findOne()`, `upsert()`, `updateMany()`, batch `putMany()`/`deleteMany()` adapter hooks, and filter operators `icontains`, `istartsWith`, `iendsWith`, `regex`, `exists`, and `arrayContains`.
- **Graceful Persistence Lifecycle** — `db.close()` now preserves stored data for persistent adapters (`LocalStorageAdapter`, `IndexedDBAdapter`, `FileAdapter`), while `db.destroy()` explicitly wipes stored data.
- **CI Workflow** — added GitHub Actions CI across Node.js 18, 20, and 22.

### Fixed
- Fixed lazy `db.collection()` race condition after `db.open()` by awaiting per-collection initialization before reads/writes.
- Fixed `find({ limit: 0 })` returning all documents instead of `[]`.
- Fixed `gt`/`gte`/`lt`/`lte` filters so they compare ISO date strings and `Date` values in addition to numbers.
- Fixed `sort` clauses on nested dot-separated field paths (e.g., `meta.score`).
- Protected auto-generated `id`, `createdAt`, and `updatedAt` fields from accidental `undefined` overwrites in `insert()`.
- Populated `event.previous` on `delete` events and emitted reactive updates on `clear()`.
- Prevented concurrent `insertMany()` write races by validating upfront and writing via `putMany()` or sequentially.
- Upgraded `devDependencies` (ESLint 9 flat config, TypeScript 5.7, updated Jest toolchain) to clear Dependabot alerts.

## [0.1.1] - 2026-12-22

### Fixed
- Added dual CommonJS (`lib/`) and ESM (`lib/esm/`) build pipeline (`tsconfig.esm.json` + `scripts/fix-esm.mjs`) and fixed `package.json` `exports` so `@waelio/realdb` works cleanly in Node ESM, CJS, browsers, and bundlers.

## [0.1.0] - Initial Release

- Core `RealDB`, `Collection`, `MemoryAdapter`, `LocalStorageAdapter`, basic query engine, and `subscribe()`.
