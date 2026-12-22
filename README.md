# @waelio/realdb

> A **zero-dependency, local-first, reactive database** for JavaScript & TypeScript.  
> Works in browsers, Node.js, and edge runtimes — dual ESM & CommonJS.

```ts
import { RealDB, IndexedDBAdapter } from '@waelio/realdb'

interface Task { title: string; done: boolean; priority?: number }

const db = new RealDB({
  name: 'myApp',
  adapter: new IndexedDBAdapter('myApp'),
  syncTabs: true, // keep live queries synced across browser tabs
})
await db.open()

const tasks = db.collection<Task>('tasks')

// Live reactive query — emits immediately and whenever matching rows change
const sub = tasks.watch(
  {
    filter: [{ field: 'done', op: 'eq', value: false }],
    sort:   [{ field: 'priority', direction: 'desc' }],
  },
  (openTasks) => {
    console.log('Open tasks:', openTasks)
  }
)

const task = await tasks.insert({ title: 'Build realdb', done: false, priority: 10 })
await tasks.update(task.id, { done: true })

sub.unsubscribe()
```

---

## Features

- 🔷 **Fully typed** — generics flow end-to-end, from schema to query results
- ⚡ **Reactive** — event streams (`collection.subscribe()`) and deduplicated **live queries** (`collection.watch()`)
- 🔄 **Cross-tab sync** — optional `BroadcastChannel` sync across browser tabs (`syncTabs: true`)
- 🛡️ **Runtime schema validation** — enforce `required`, `type`, `default`, and custom `validate()` rules
- 🔌 **Pluggable adapters** — `MemoryAdapter`, `LocalStorageAdapter`, `IndexedDBAdapter`, and Node `FileAdapter` (`@waelio/realdb/node`)
- 📦 **Zero runtime dependencies** — works anywhere that speaks ES2020+ (ESM & CJS)

---

## Installation

```bash
npm install @waelio/realdb
```

---

## Storage Adapters

| Adapter | Import | Persists? | Best For |
|---------|--------|-----------|----------|
| `MemoryAdapter` | `'@waelio/realdb'` | ❌ No | Tests, SSR, edge runtimes |
| `LocalStorageAdapter` | `'@waelio/realdb'` | ✅ Yes | Simple browser persistence (< 5 MB) |
| `IndexedDBAdapter` | `'@waelio/realdb'` | ✅ Yes | Production browser apps (async, high capacity) |
| `FileAdapter` | `'@waelio/realdb/node'` | ✅ Yes | Node.js, CLI tools, Electron, backend services |

### Node.js File Persistence

```ts
import { RealDB } from '@waelio/realdb'
import { FileAdapter } from '@waelio/realdb/node'

const db = new RealDB({
  name: 'cli-app',
  adapter: new FileAdapter({ filePath: './data/store.json', pretty: true }),
})
await db.open()
```

### Custom Adapters

Bring your own backend by implementing `StorageAdapter`:

```ts
import type { StorageAdapter } from '@waelio/realdb'

class MyAdapter implements StorageAdapter {
  name = 'my-adapter'
  async init(collection: string) { /* ... */ }
  async getAll(collection: string) { /* ... */ }
  async getById(collection: string, id: string) { /* ... */ }
  async put(collection: string, doc: unknown) { /* ... */ }
  async delete(collection: string, id: string) { /* ... */ }
  async clear(collection: string) { /* ... */ }
  async destroy() { /* ... */ }
  // Optional hooks: putMany, deleteMany, listCollections, close
}
```

---

## Query API

### Filters

```ts
await tasks.find({
  filter: [
    { field: 'done',      op: 'eq',            value: false },
    { field: 'priority',  op: 'gte',           value: 2 },
    { field: 'title',     op: 'icontains',     value: 'realdb' },
    { field: 'tags',      op: 'arrayContains', value: 'typescript' },
    { field: 'createdAt', op: 'gte',           value: '2026-01-01T00:00:00.000Z' },
  ],
})
```

| Operator | Description |
|----------|-------------|
| `eq` / `neq` | Equal / not equal |
| `gt` / `gte` / `lt` / `lte` | Comparisons on numbers, ISO date strings, and `Date` values |
| `in` / `nin` | Value in / not in array |
| `contains` / `icontains` | String contains (case-sensitive / case-insensitive) |
| `startsWith` / `istartsWith` | String prefix (case-sensitive / case-insensitive) |
| `endsWith` / `iendsWith` | String suffix (case-sensitive / case-insensitive) |
| `regex` | Regular expression match (`RegExp` or pattern string) |
| `exists` | Field is defined & non-null (`true`) or missing/null (`false`) |
| `arrayContains` | Array field contains the specified value |

### Sort, Limit, Offset

Supports dot-separated nested field paths (e.g., `'meta.score'`):

```ts
await tasks.find({
  sort:   [{ field: 'meta.score', direction: 'desc' }],
  limit:  20,
  offset: 40,
})
```

---

## Schema Defaults & Validation

```ts
import { RealDB, ValidationError, type Schema } from '@waelio/realdb'

interface User {
  name: string
  age: number
  active: boolean
}

const userSchema: Schema<User> = {
  name: 'users',
  fields: {
    name:   { type: 'string', required: true },
    age:    { type: 'number', required: true, validate: (v) => (v as number) >= 0 || 'must be >= 0' },
    active: { type: 'boolean', default: true },
  },
}

const users = db.collection<User>('users', userSchema)

try {
  await users.insert({ name: 'Alice', age: -1 })
} catch (err) {
  if (err instanceof ValidationError) {
    console.log(err.issues) // [{ field: 'age', message: 'must be >= 0' }]
  }
}
```

---

## Reactive Subscriptions & Live Queries

### Event Stream (`subscribe`)

```ts
const sub = tasks.subscribe((event) => {
  // event.type     → 'insert' | 'update' | 'delete'
  // event.document → the new/current document
  // event.previous → the old document (update/delete)
})

sub.unsubscribe()
```

### Live Query (`watch`)

```ts
const sub = tasks.watch(
  { filter: [{ field: 'done', op: 'eq', value: false }] },
  (pendingTasks) => {
    render(pendingTasks)
  }
)

sub.unsubscribe()
```

---

## Snapshots (Export & Import)

```ts
const snapshot = await db.export()
await otherDb.import(snapshot)                 // replaces collections
await otherDb.import(snapshot, { merge: true }) // merges documents
```

---

## API Reference

### `RealDB`

| Method / Property | Description |
|---|---|
| `new RealDB(config)` | Create a database instance (`name`, `adapter?`, `version?`, `syncTabs?`, `channelName?`) |
| `db.open()` | Open the database |
| `db.close()` | Close cleanly (preserves data for persistent adapters) |
| `db.destroy()` | Close and wipe all persisted adapter data |
| `db.collection<T>(name, schema?)` | Get or create a typed collection |
| `db.export()` | Export all collections to a JSON snapshot |
| `db.import(snapshot, options?)` | Restore collections from a snapshot |
| `db.collectionNames` | Array of registered collection names |
| `db.isOpen` | Whether the DB is open |
| `db.name` / `db.version` / `db.adapterName` | Database metadata |

### `Collection<T>`

| Method | Description |
|---|---|
| `insert(data)` | Create a new document |
| `insertMany(items)` | Create multiple documents atomically |
| `findById(id)` | Find one by ID |
| `findOne(options?)` | Find first matching document or `null` |
| `find(options?)` | Find with filter/sort/limit/offset |
| `findAll()` | All documents, newest first |
| `count(options?)` | Count matching documents |
| `update(id, patch)` | Partial update |
| `updateMany(options, patch)` | Partial update for all matching documents |
| `replace(id, data)` | Full replace |
| `upsert(id, data)` | Update if `id` exists, otherwise insert with that `id` |
| `delete(id)` | Delete one |
| `deleteMany(options?)` | Delete matching |
| `clear()` | Wipe collection and notify subscribers/watchers |
| `subscribe(callback)` | Watch low-level change events |
| `watch(options?, callback, watchOptions?)` | Subscribe to a live reactive query |

---

## License

MIT © [Peace Marshal](https://waelio.com)
