import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { RealDB, LocalStorageAdapter, IndexedDBAdapter, MemoryAdapter } from '../src/index'
import { FileAdapter } from '../src/node'

interface Note {
  title: string
  pinned: boolean
}

// ─── Minimal Storage mock for LocalStorageAdapter ─────────────────────────────

class MockStorage implements Storage {
  private map = new Map<string, string>()

  get length(): number {
    return this.map.size
  }

  clear(): void {
    this.map.clear()
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

// ─── Minimal spec-faithful IDBFactory test double ─────────────────────────────

function createMockIDBFactory(): IDBFactory {
  const databases = new Map<string, Map<string, Map<string, Record<string, unknown>>>>()

  function makeReq<T>(executor: () => T): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    } as unknown as IDBRequest<T>

    queueMicrotask(() => {
      try {
        ;(req as unknown as { result: T }).result = executor()
        req.onsuccess?.(new Event('success'))
      } catch (err) {
        ;(req as unknown as { error: unknown }).error = err
        req.onerror?.(new Event('error'))
      }
    })
    return req
  }

  return {
    open(name: string): IDBOpenDBRequest {
      const req = {
        result: undefined as unknown as IDBDatabase,
        error: null,
        onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      } as unknown as IDBOpenDBRequest

      queueMicrotask(() => {
        const isNew = !databases.has(name)
        if (isNew) {
          databases.set(name, new Map())
        }
        const stores = databases.get(name)!

        const db = {
          onversionchange: null as (() => void) | null,
          objectStoreNames: {
            contains: (storeName: string) => stores.has(storeName),
          },
          createObjectStore: (storeName: string) => {
            if (!stores.has(storeName)) stores.set(storeName, new Map())
            return {
              createIndex: () => ({}),
            }
          },
          transaction: (storeName: string) => {
            const storeMap = stores.get(storeName)!
            const tx = {
              error: null,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              objectStore: () => ({
                get: (key: string) => makeReq(() => storeMap.get(key)),
                getAll: () => makeReq(() => Array.from(storeMap.values())),
                put: (val: Record<string, unknown>) =>
                  makeReq(() => {
                    storeMap.set(String(val.__key), structuredClone(val))
                    return val.__key
                  }),
                delete: (key: string) =>
                  makeReq(() => {
                    storeMap.delete(key)
                    return undefined
                  }),
                index: () => ({
                  getAll: (colName: string) =>
                    makeReq(() =>
                      Array.from(storeMap.values()).filter((v) => v.__collection === colName)
                    ),
                  getAllKeys: (colName: string) =>
                    makeReq(() =>
                      Array.from(storeMap.values())
                        .filter((v) => v.__collection === colName)
                        .map((v) => String(v.__key))
                    ),
                }),
              }),
            } as unknown as IDBTransaction

            // Complete after all queued microtasks for requests in this tx
            setTimeout(() => tx.oncomplete?.(new Event('complete')), 0)
            return tx
          },
          close: () => undefined,
        } as unknown as IDBDatabase

        ;(req as unknown as { result: IDBDatabase }).result = db
        if (isNew) {
          req.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent)
        }
        req.onsuccess?.(new Event('success'))
      })

      return req
    },
    deleteDatabase(name: string): IDBOpenDBRequest {
      return makeReq(() => {
        databases.delete(name)
        return undefined
      }) as unknown as IDBOpenDBRequest
    },
  } as unknown as IDBFactory
}

// ─── MemoryAdapter ────────────────────────────────────────────────────────────

describe('MemoryAdapter', () => {
  it('supports putMany, deleteMany, and listCollections', async () => {
    const adapter = new MemoryAdapter()
    const db = new RealDB({ name: 'mem', adapter })
    await db.open()

    const notes = db.collection<Note>('notes')
    const created = await notes.insertMany([
      { title: 'One', pinned: true },
      { title: 'Two', pinned: false },
      { title: 'Three', pinned: true },
    ])

    expect(created).toHaveLength(3)
    expect(await adapter.listCollections()).toContain('notes')

    const removed = await notes.deleteMany({ filter: [{ field: 'pinned', op: 'eq', value: true }] })
    expect(removed).toBe(2)
    expect(await notes.count()).toBe(1)

    await db.close()
  })
})

// ─── LocalStorageAdapter ──────────────────────────────────────────────────────

describe('LocalStorageAdapter', () => {
  it('persists CRUD & batch ops and preserves data on close() vs destroy()', async () => {
    const storage = new MockStorage()
    const db = new RealDB({
      name: 'notes-app',
      adapter: new LocalStorageAdapter('notes-app', storage),
    })
    await db.open()

    const notes = db.collection<Note>('notes')
    const [a, b] = await notes.insertMany([
      { title: 'First', pinned: true },
      { title: 'Second', pinned: false },
    ])

    await notes.update(b.id, { pinned: true })
    expect(await notes.count({ filter: [{ field: 'pinned', op: 'eq', value: true }] })).toBe(2)
    expect(await notes.findById(a.id)).toMatchObject({ title: 'First', pinned: true })

    // Closing must preserve persisted localStorage data
    await db.close()
    expect(storage.length).toBeGreaterThan(0)

    // Reopen and verify data survived
    const db2 = new RealDB({
      name: 'notes-app',
      adapter: new LocalStorageAdapter('notes-app', storage),
    })
    await db2.open()
    const notes2 = db2.collection<Note>('notes')
    expect(await notes2.count()).toBe(2)

    await notes2.deleteMany({ filter: [{ field: 'title', op: 'eq', value: 'First' }] })
    expect(await notes2.count()).toBe(1)

    // destroy() wipes persisted keys for this DB only
    storage.setItem('other:key', 'keep-me')
    expect(await db2.export()).toBeDefined()
    const lsAdapter = new LocalStorageAdapter('notes-app', storage)
    expect(await lsAdapter.listCollections()).toContain('notes')
    await lsAdapter.put('notes', { id: 'solo', title: 'Solo', pinned: false })
    await lsAdapter.putMany('notes', [])
    await lsAdapter.delete('notes', 'solo')
    await lsAdapter.deleteMany('notes', [])
    await lsAdapter.clear('notes')
    expect(await lsAdapter.getAll('notes')).toEqual([])

    await db2.destroy()
    expect(storage.getItem('other:key')).toBe('keep-me')
    expect(storage.getItem('realdb:notes-app:notes')).toBeNull()
  })

  it('recovers cleanly from corrupted JSON and works safely when localStorage is absent', async () => {
    const storage = new MockStorage()
    storage.setItem('realdb:corrupt:notes', '{not valid json')
    const adapter = new LocalStorageAdapter('corrupt', storage)
    expect(await adapter.getAll('notes')).toEqual([])
    expect(await adapter.getById('notes', 'missing')).toBeNull()

    // No global localStorage in Node env — should gracefully no-op
    const ssrAdapter = new LocalStorageAdapter('ssr-db')
    expect(await ssrAdapter.getAll('notes')).toEqual([])
    expect(await ssrAdapter.listCollections()).toEqual([])
    await ssrAdapter.put('notes', { id: '1' })
    await ssrAdapter.clear('notes')
    await ssrAdapter.destroy()
  })
})

// ─── IndexedDBAdapter ─────────────────────────────────────────────────────────

describe('IndexedDBAdapter', () => {
  it('persists CRUD, batch ops, clear, and survives close/reopen', async () => {
    const mockIDB = createMockIDBFactory()
    const adapter = new IndexedDBAdapter({ dbName: 'idb-test', indexedDB: mockIDB })
    // Calling close before opening should be a safe no-op
    await adapter.close()

    const db = new RealDB({ name: 'idb-test', adapter })
    await db.open()

    const notes = db.collection<Note>('notes')
    const solo = await notes.insert({ title: 'Solo', pinned: false })
    expect(await notes.findById('missing')).toBeNull()
    expect((await notes.findById(solo.id))?.title).toBe('Solo')

    await adapter.putMany('notes', [])
    await adapter.deleteMany('notes', [])

    const inserted = await notes.insertMany([
      { title: 'Alpha', pinned: true },
      { title: 'Beta', pinned: false },
      { title: 'Gamma', pinned: true },
    ])

    expect(await notes.count()).toBe(4)
    expect((await notes.findById(inserted[0].id))?.title).toBe('Alpha')
    expect(await adapter.listCollections()).toEqual(['notes'])

    await notes.delete(inserted[1].id)
    expect(await notes.count()).toBe(3)

    // Close and reopen with a new adapter pointing at the same IDBFactory
    await db.close()

    const db2 = new RealDB({
      name: 'idb-test',
      adapter: new IndexedDBAdapter({ dbName: 'idb-test', indexedDB: mockIDB }),
    })
    await db2.open()
    const notes2 = db2.collection<Note>('notes')
    expect(await notes2.count()).toBe(3)

    await notes2.clear()
    expect(await notes2.count()).toBe(0)

    await db2.destroy()
  })

  it('throws a helpful error when indexedDB is unavailable', async () => {
    const adapter = new IndexedDBAdapter('missing-idb')
    await expect(adapter.init('notes')).rejects.toThrow(/IndexedDB is not available/)
  })
})

// ─── FileAdapter (@waelio/realdb/node) ────────────────────────────────────────

describe('FileAdapter (@waelio/realdb/node)', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'realdb-file-test-'))
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('persists data atomically across restarts and serializes concurrent writes', async () => {
    const filePath = path.join(tmpDir, 'nested', 'store.json')
    const db = new RealDB({
      name: 'file-db',
      adapter: new FileAdapter({ filePath, pretty: true }),
    })
    await db.open()

    const notes = db.collection<Note>('notes')

    // Fire 20 concurrent inserts to verify write queue prevents lost updates
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        notes.insert({ title: `Note ${i}`, pinned: i % 2 === 0 })
      )
    )

    expect(await notes.count()).toBe(20)
    expect(await notes.findById('missing')).toBeNull()

    // Verify pretty-printed valid JSON on disk
    const raw = await fs.readFile(filePath, 'utf8')
    expect(raw).toContain('\n  "notes"')

    // Close (data stays on disk) and reopen fresh instance
    await db.close()

    const fileAdapter2 = new FileAdapter(filePath)
    const db2 = new RealDB({
      name: 'file-db',
      adapter: fileAdapter2,
    })
    await db2.open()
    const notes2 = db2.collection<Note>('notes')
    expect(await notes2.count()).toBe(20)

    await fileAdapter2.putMany('notes', [])
    await fileAdapter2.deleteMany('notes', [])
    await fileAdapter2.delete('notes', 'non-existent')

    const removed = await notes2.deleteMany({ filter: [{ field: 'pinned', op: 'eq', value: false }] })
    expect(removed).toBe(10)
    expect(await notes2.count()).toBe(10)

    // Snapshot export from persisted FileAdapter
    const snap = await db2.export()
    expect(snap.collections.notes).toHaveLength(10)

    await notes2.clear()
    expect(await notes2.count()).toBe(0)

    // destroy() removes file from disk
    await db2.destroy()
    await expect(fs.access(filePath)).rejects.toThrow()
  })
})
