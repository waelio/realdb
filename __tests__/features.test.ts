import {
  RealDB,
  MemoryAdapter,
  ValidationError,
  compareValues,
  deepClone,
  type Document,
  type Schema,
  type StorageAdapter,
} from '../src/index'

interface Task {
  title: string
  done: boolean
  priority?: number
  tags?: string[]
  meta?: { owner: string; score: number }
  dueDate?: string
}

function tick(ms = 10): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

// ─── Bug fixes & Query Engine ─────────────────────────────────────────────────

describe('Core bug fixes & expanded query engine', () => {
  it('handles limit: 0 correctly (returns empty array)', async () => {
    const db = new RealDB({ name: 'limit-zero' })
    await db.open()
    const tasks = db.collection<Task>('tasks')
    await tasks.insertMany([
      { title: 'A', done: false },
      { title: 'B', done: true },
    ])

    expect(await tasks.find({ limit: 0 })).toEqual([])
    await db.close()
  })

  it('sorts by nested dot-separated field paths', async () => {
    const db = new RealDB({ name: 'nested-sort' })
    await db.open()
    const tasks = db.collection<Task>('tasks')
    await tasks.insertMany([
      { title: 'Low', done: false, meta: { owner: 'Carol', score: 10 } },
      { title: 'High', done: false, meta: { owner: 'Alice', score: 90 } },
      { title: 'Mid', done: false, meta: { owner: 'Bob', score: 50 } },
    ])

    const byScoreDesc = await tasks.find({ sort: [{ field: 'meta.score', direction: 'desc' }] })
    expect(byScoreDesc.map((t) => t.title)).toEqual(['High', 'Mid', 'Low'])

    const byOwnerAsc = await tasks.find({ sort: [{ field: 'meta.owner', direction: 'asc' }] })
    expect(byOwnerAsc.map((t) => t.meta?.owner)).toEqual(['Alice', 'Bob', 'Carol'])
    await db.close()
  })

  it('supports gt/gte/lt/lte on ISO date strings', async () => {
    const db = new RealDB({ name: 'date-filter' })
    await db.open()
    const tasks = db.collection<Task>('tasks')
    await tasks.insertMany([
      { title: 'Jan', done: false, dueDate: '2026-01-15T00:00:00.000Z' },
      { title: 'Jun', done: false, dueDate: '2026-06-15T00:00:00.000Z' },
      { title: 'Dec', done: false, dueDate: '2026-12-15T00:00:00.000Z' },
    ])

    const secondHalf = await tasks.find({
      filter: [{ field: 'dueDate', op: 'gte', value: '2026-06-15T00:00:00.000Z' }],
      sort: [{ field: 'dueDate', direction: 'asc' }],
    })
    expect(secondHalf.map((t) => t.title)).toEqual(['Jun', 'Dec'])

    const beforeJune = await tasks.find({
      filter: [{ field: 'dueDate', op: 'lt', value: '2026-06-15T00:00:00.000Z' }],
    })
    expect(beforeJune.map((t) => t.title)).toEqual(['Jan'])
    await db.close()
  })

  it('protects generated id from undefined overwrite on insert()', async () => {
    const db = new RealDB({ name: 'id-protect' })
    await db.open()
    const tasks = db.collection<Task & { id?: string }>('tasks')
    const doc = await tasks.insert({ id: undefined, title: 'Safe', done: false })

    expect(typeof doc.id).toBe('string')
    expect(doc.id.length).toBeGreaterThan(0)
    await db.close()
  })

  it('populates event.previous on delete() and emits events on clear()', async () => {
    const db = new RealDB({ name: 'events' })
    await db.open()
    const tasks = db.collection<Task>('tasks')
    const doc = await tasks.insert({ title: 'Remove me', done: false })

    let deletePrev: Document<Task> | undefined
    tasks.subscribe((e) => {
      if (e.type === 'delete') deletePrev = e.previous
    })

    await tasks.delete(doc.id)
    expect(deletePrev?.id).toBe(doc.id)

    await tasks.insertMany([
      { title: 'One', done: false },
      { title: 'Two', done: false },
    ])
    const clearedIds: string[] = []
    tasks.subscribe((e) => {
      if (e.type === 'delete') clearedIds.push(e.document.id)
    })
    await tasks.clear()
    expect(clearedIds).toHaveLength(2)
    await db.close()
  })

  it('awaits async adapter init on lazy db.collection() after db.open()', async () => {
    let initialized = false
    const inner = new MemoryAdapter()
    const slowAdapter: StorageAdapter = {
      name: 'slow-memory',
      async init(col) {
        await tick(25)
        initialized = true
        await inner.init(col)
      },
      getAll: (c) => inner.getAll(c),
      getById: (c, id) => inner.getById(c, id),
      put: async (c, d) => {
        if (!initialized) throw new Error('adapter not initialized yet!')
        return inner.put(c, d)
      },
      delete: (c, id) => inner.delete(c, id),
      clear: (c) => inner.clear(c),
      destroy: () => inner.destroy(),
    }

    const db = new RealDB({ name: 'lazy-init', adapter: slowAdapter })
    await db.open()
    const tasks = db.collection<Task>('tasks')
    const doc = await tasks.insert({ title: 'Waited for init', done: false })

    expect(initialized).toBe(true)
    expect(doc.title).toBe('Waited for init')
    await db.close()
  })

  it('supports new filter operators: icontains, istartsWith, iendsWith, regex, exists, arrayContains', async () => {
    const db = new RealDB({ name: 'ops' })
    await db.open()
    const tasks = db.collection<Task>('tasks')
    await tasks.insertMany([
      { title: 'Build RealDB', done: false, priority: 3, tags: ['ts', 'db'] },
      { title: 'Write Docs', done: true, tags: ['docs'] },
      { title: 'Ship Release', done: false, priority: 1, tags: ['release', 'ts'] },
    ])

    expect(
      await tasks.count({ filter: [{ field: 'title', op: 'icontains', value: 'realdb' }] })
    ).toBe(1)
    expect(
      await tasks.count({ filter: [{ field: 'title', op: 'istartsWith', value: 'write' }] })
    ).toBe(1)
    expect(
      await tasks.count({ filter: [{ field: 'title', op: 'iendsWith', value: 'RELEASE' }] })
    ).toBe(1)
    expect(
      await tasks.count({ filter: [{ field: 'title', op: 'regex', value: /^(Build|Ship)/ }] })
    ).toBe(2)
    expect(
      await tasks.count({ filter: [{ field: 'priority', op: 'exists', value: true }] })
    ).toBe(2)
    expect(
      await tasks.count({ filter: [{ field: 'priority', op: 'exists', value: false }] })
    ).toBe(1)
    expect(
      await tasks.count({ filter: [{ field: 'tags', op: 'arrayContains', value: 'ts' }] })
    ).toBe(2)

    await db.close()
  })

  it('supports findOne(), upsert(), and updateMany()', async () => {
    const db = new RealDB({ name: 'crud-extras' })
    await db.open()
    const tasks = db.collection<Task>('tasks')

    // upsert inserts when missing
    const inserted = await tasks.upsert('custom-1', { title: 'Draft', done: false, priority: 1 })
    expect(inserted.id).toBe('custom-1')
    expect(inserted.done).toBe(false)

    // upsert updates when existing
    const updated = await tasks.upsert('custom-1', { done: true })
    expect(updated.id).toBe('custom-1')
    expect(updated.title).toBe('Draft')
    expect(updated.done).toBe(true)

    await tasks.insertMany([
      { title: 'Open 1', done: false, priority: 2 },
      { title: 'Open 2', done: false, priority: 5 },
    ])

    const highest = await tasks.findOne({
      filter: [{ field: 'done', op: 'eq', value: false }],
      sort: [{ field: 'priority', direction: 'desc' }],
    })
    expect(highest?.title).toBe('Open 2')

    const batch = await tasks.updateMany(
      { filter: [{ field: 'done', op: 'eq', value: false }] },
      { done: true }
    )
    expect(batch).toHaveLength(2)
    expect(await tasks.count({ filter: [{ field: 'done', op: 'eq', value: true }] })).toBe(3)

    await db.close()
  })
})

// ─── Reactive Live Queries (`watch`) ──────────────────────────────────────────

describe('Collection — reactive live queries (watch)', () => {
  it('emits initial results, reacts to matching changes, and deduplicates unrelated writes', async () => {
    const db = new RealDB({ name: 'watch-db' })
    await db.open()
    const tasks = db.collection<Task>('tasks')
    await tasks.insert({ title: 'Initial', done: false })

    const snapshots: string[][] = []
    const sub = tasks.watch(
      {
        filter: [{ field: 'done', op: 'eq', value: false }],
        sort: [{ field: 'title', direction: 'asc' }],
      },
      (docs) => snapshots.push(docs.map((d) => d.title))
    )

    await tick()
    expect(snapshots).toEqual([['Initial']])
    expect(tasks.watcherCount).toBe(1)

    // Unrelated insert (done: true) should NOT trigger a duplicate emission
    await tasks.insert({ title: 'Already Done', done: true })
    await tick()
    expect(snapshots).toEqual([['Initial']])

    // Matching insert triggers emission
    const b = await tasks.insert({ title: 'Beta', done: false })
    await tick()
    expect(snapshots).toEqual([['Initial'], ['Beta', 'Initial']])

    // Marking Beta done removes it from live query
    await tasks.update(b.id, { done: true })
    await tick()
    expect(snapshots).toEqual([['Initial'], ['Beta', 'Initial'], ['Initial']])

    // clear() updates live query to []
    await tasks.clear()
    await tick()
    expect(snapshots[snapshots.length - 1]).toEqual([])

    sub.unsubscribe()
    expect(tasks.watcherCount).toBe(0)

    await tasks.insert({ title: 'After Unsub', done: false })
    await tick()
    expect(snapshots).toHaveLength(4)

    await db.close()
  })
})

// ─── Runtime Schema Validation ────────────────────────────────────────────────

describe('Collection — schema defaults & validation', () => {
  interface User {
    name: string
    age: number
    active: boolean
    tags: string[]
  }

  const userSchema: Schema<User> = {
    name: 'users',
    fields: {
      name: { type: 'string', required: true },
      age: {
        type: 'number',
        required: true,
        validate: (v) => (typeof v === 'number' && v >= 0 ? true : 'must be non-negative'),
      },
      active: { type: 'boolean', default: true },
      tags: { type: 'array', default: () => ['member'] },
    },
  }

  it('applies defaults (including cloned/factory defaults) and validates required/type/custom rules', async () => {
    const db = new RealDB({ name: 'schema-db' })
    await db.open()
    const users = db.collection<User>('users', userSchema)

    const alice = await users.insert({ name: 'Alice', age: 30 })
    expect(alice.active).toBe(true)
    expect(alice.tags).toEqual(['member'])

    // Missing required field
    await expect(users.insert({ age: 25 })).rejects.toThrow(ValidationError)

    // Wrong type
    await expect(
      users.insert({ name: 'Bad', age: 'not-a-number' as unknown as number })
    ).rejects.toThrow(/expected type "number"/)

    // Custom validator message
    try {
      await users.insert({ name: 'Neg', age: -5 })
      fail('Expected ValidationError')
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError)
      expect((err as ValidationError).issues).toEqual([
        { field: 'age', message: 'must be non-negative' },
      ])
    }

    // Atomic insertMany: if second item is invalid, first item is NOT persisted
    await expect(
      users.insertMany([
        { name: 'Valid', age: 20 },
        { name: 'Invalid', age: -1 },
      ])
    ).rejects.toThrow(ValidationError)
    expect(await users.count()).toBe(1)

    // Update validation
    await expect(users.update(alice.id, { age: -10 })).rejects.toThrow(ValidationError)

    await db.close()
  })
})

// ─── Snapshots (export / import) ──────────────────────────────────────────────

describe('RealDB — export() and import()', () => {
  it('exports and imports snapshots in replace and merge modes', async () => {
    const db1 = new RealDB({ name: 'source', version: 2 })
    await db1.open()
    const tasks1 = db1.collection<Task>('tasks')
    const saved = await tasks1.insert({ title: 'Portable', done: false })

    const snapshot = await db1.export()
    expect(snapshot.name).toBe('source')
    expect(snapshot.version).toBe(2)
    expect(snapshot.collections.tasks).toHaveLength(1)

    const db2 = new RealDB({ name: 'target' })
    await db2.open()
    const tasks2 = db2.collection<Task>('tasks')
    await tasks2.insert({ title: 'Existing', done: true })

    // Replace mode (default)
    await db2.import(snapshot)
    expect(await tasks2.count()).toBe(1)
    expect((await tasks2.findById(saved.id))?.title).toBe('Portable')

    // Merge mode
    await tasks2.insert({ title: 'Local Extra', done: false })
    await db2.import(snapshot, { merge: true })
    expect(await tasks2.count()).toBe(2)

    await db1.close()
    await db2.close()
  })
})

// ─── Cross-tab sync (BroadcastChannel) ────────────────────────────────────────

describe('RealDB — cross-tab sync via BroadcastChannel', () => {
  const OriginalBC = globalThis.BroadcastChannel

  afterEach(() => {
    globalThis.BroadcastChannel = OriginalBC
  })

  it('propagates changes from Tab A to Tab B subscribers and live watchers', async () => {
    const channels = new Map<string, Set<FakeBC>>()

    class FakeBC {
      onmessage: ((ev: MessageEvent) => void) | null = null
      constructor(private readonly name: string) {
        if (!channels.has(name)) channels.set(name, new Set())
        channels.get(name)!.add(this)
      }
      postMessage(data: unknown): void {
        for (const peer of channels.get(this.name) ?? []) {
          if (peer !== this) {
            peer.onmessage?.({ data } as MessageEvent)
          }
        }
      }
      close(): void {
        channels.get(this.name)?.delete(this)
      }
    }

    globalThis.BroadcastChannel = FakeBC as unknown as typeof BroadcastChannel

    // Shared underlying storage (simulating shared IndexedDB / localStorage across two browser tabs)
    const sharedAdapter = new MemoryAdapter()
    const tabA = new RealDB({ name: 'shared-app', adapter: sharedAdapter, syncTabs: true })
    const tabB = new RealDB({ name: 'shared-app', adapter: sharedAdapter, syncTabs: true })
    await tabA.open()
    await tabB.open()

    const tasksA = tabA.collection<Task>('tasks')
    const tasksB = tabB.collection<Task>('tasks')

    const subEventsB: string[] = []
    tasksB.subscribe((e) => subEventsB.push(`${e.type}:${e.document.title}`))

    const watchSnapshotsB: string[][] = []
    tasksB.watch((docs) => watchSnapshotsB.push(docs.map((d) => d.title)))
    await tick()

    await tasksA.insert({ title: 'From Tab A', done: false })
    await tick()

    expect(subEventsB).toEqual(['insert:From Tab A'])
    expect(watchSnapshotsB).toEqual([[], ['From Tab A']])

    await tabA.close()
    await tabB.close()
  })
})

// ─── Additional edge-case coverage ────────────────────────────────────────────

describe('Utilities & edge cases', () => {
  it('compareValues and deepClone handle primitives, Dates, booleans, and null/undefined', () => {
    expect(compareValues(null, 1)).toBe(1)
    expect(compareValues(1, undefined)).toBe(-1)
    expect(compareValues(false, true)).toBe(-1)
    expect(compareValues(true, false)).toBe(1)
    expect(compareValues(new Date(100), new Date(200))).toBe(-1)
    expect(compareValues(new Date(200), new Date(100))).toBe(1)
    expect(compareValues(new Date(100), new Date(100))).toBe(0)
    expect(compareValues({ a: 1 }, 'b')).toBeLessThanOrEqual(1)
    expect(deepClone(undefined)).toBeUndefined()
    expect(deepClone(42)).toBe(42)
  })

  it('handles string regex (valid & invalid), watch(emitInitial: false), empty batches, and date/object schema types', async () => {
    interface EventDoc {
      title: string
      when: string
      meta: Record<string, unknown>
      code?: string
    }

    const eventSchema: Schema<EventDoc> = {
      name: 'events',
      fields: {
        title: { type: 'string', required: true },
        when: { type: 'date', required: true },
        meta: { type: 'object', default: { source: 'web' } },
        code: { type: 'id', validate: (v) => v === 'OK' },
      },
    }

    const db = new RealDB({ name: 'edge-db' })
    await db.open()
    const events = db.collection<EventDoc>('events', eventSchema)
    expect(events.schemaDefinition).toBe(eventSchema)

    expect(await events.insertMany([])).toEqual([])
    expect(await events.updateMany({ filter: [] }, { title: 'x' })).toEqual([])
    expect(await events.deleteMany({ filter: [] })).toBe(0)
    expect(await events.replace('missing', { title: 'x', when: '2026-01-01', meta: {} })).toBeNull()

    const watchHits: number[] = []
    const sub = events.watch(
      { filter: [{ field: 'title', op: 'regex', value: '^Launch' }] },
      (docs) => watchHits.push(docs.length),
      { emitInitial: false }
    )

    await events.insert({ title: 'Launch Day', when: '2026-05-01T00:00:00.000Z', code: 'OK' })
    await tick()
    expect(watchHits).toEqual([1])
    sub.unsubscribe()

    // Invalid regex string returns 0 matches rather than throwing
    expect(await events.count({ filter: [{ field: 'title', op: 'regex', value: '[invalid' }] })).toBe(0)

    // Invalid date, object, and boolean-false custom validator throw ValidationError
    await expect(events.insert({ title: 'Bad Date', when: 'not-a-date' })).rejects.toThrow(ValidationError)
    await expect(
      events.insert({ title: 'Bad Meta', when: '2026-05-01', meta: [] as unknown as Record<string, unknown> })
    ).rejects.toThrow(ValidationError)
    await expect(
      events.insert({ title: 'Bad Code', when: '2026-05-01', code: 'NOPE' })
    ).rejects.toThrow(/failed custom validation/)

    await db.close()
  })
})
