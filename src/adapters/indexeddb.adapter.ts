import type { DocumentId, StorageAdapter } from '../types'

const STORE_NAME = 'documents'
const COLLECTION_INDEX = 'by_collection'

interface StoredRecord {
  __key: string
  __collection: string
  __id: DocumentId
  data: unknown
}

export interface IndexedDBAdapterOptions {
  /** Database name inside IndexedDB. */
  dbName?: string
  /** Optional custom `IDBFactory` (defaults to global `indexedDB`). */
  indexedDB?: IDBFactory
}

/**
 * IndexedDBAdapter — asynchronous, high-capacity browser persistence backed by
 * native IndexedDB with zero external dependencies.
 *
 * Uses a single `'documents'` object store indexed by collection name so new
 * collections can be added dynamically without triggering IndexedDB version
 * upgrade deadlocks across open browser tabs.
 */
export class IndexedDBAdapter implements StorageAdapter {
  readonly name = 'indexeddb'

  private readonly dbName: string
  private readonly factory?: IDBFactory
  private dbPromise: Promise<IDBDatabase> | null = null

  constructor(nameOrOptions: string | IndexedDBAdapterOptions) {
    if (typeof nameOrOptions === 'string') {
      this.dbName = nameOrOptions
    } else {
      this.dbName = nameOrOptions.dbName ?? 'realdb'
      this.factory = nameOrOptions.indexedDB
    }
  }

  private get idb(): IDBFactory {
    const f = this.factory ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined)
    if (!f) {
      throw new Error(
        '[realdb] IndexedDB is not available in this environment. Use MemoryAdapter, LocalStorageAdapter, or FileAdapter (@waelio/realdb/node).'
      )
    }
    return f
  }

  private key(collectionName: string, id: DocumentId): string {
    return `${collectionName}::${id}`
  }

  private openDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise

    const idb = this.idb
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = idb.open(`realdb:${this.dbName}`, 1)

      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: '__key' })
          store.createIndex(COLLECTION_INDEX, '__collection', { unique: false })
        }
      }

      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          this.dbPromise = null
        }
        resolve(db)
      }

      req.onerror = () => {
        this.dbPromise = null
        reject(req.error ?? new Error('[realdb] Failed to open IndexedDB database'))
      }
    })

    return this.dbPromise
  }

  private wrapRequest<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('[realdb] IndexedDB request failed'))
    })
  }

  private awaitTransaction(tx: IDBTransaction): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('[realdb] IndexedDB transaction failed'))
      tx.onabort = () => reject(tx.error ?? new Error('[realdb] IndexedDB transaction aborted'))
    })
  }

  async init(_collectionName: string): Promise<void> {
    await this.openDB()
  }

  async getAll(collectionName: string): Promise<unknown[]> {
    const db = await this.openDB()
    const tx = db.transaction(STORE_NAME, 'readonly')
    const index = tx.objectStore(STORE_NAME).index(COLLECTION_INDEX)
    const records = await this.wrapRequest<StoredRecord[]>(index.getAll(collectionName))
    return records.map((r) => r.data)
  }

  async getById(collectionName: string, id: DocumentId): Promise<unknown | null> {
    const db = await this.openDB()
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const record = await this.wrapRequest<StoredRecord | undefined>(
      store.get(this.key(collectionName, id))
    )
    return record ? record.data : null
  }

  async put(collectionName: string, doc: unknown): Promise<void> {
    await this.putMany(collectionName, [doc])
  }

  async putMany(collectionName: string, docs: unknown[]): Promise<void> {
    if (docs.length === 0) return
    const db = await this.openDB()
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const done = this.awaitTransaction(tx)

    for (const doc of docs) {
      const d = doc as { id: DocumentId }
      const record: StoredRecord = {
        __key: this.key(collectionName, d.id),
        __collection: collectionName,
        __id: d.id,
        data: doc,
      }
      store.put(record)
    }

    await done
  }

  async delete(collectionName: string, id: DocumentId): Promise<void> {
    await this.deleteMany(collectionName, [id])
  }

  async deleteMany(collectionName: string, ids: DocumentId[]): Promise<void> {
    if (ids.length === 0) return
    const db = await this.openDB()
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const done = this.awaitTransaction(tx)

    for (const id of ids) {
      store.delete(this.key(collectionName, id))
    }

    await done
  }

  async clear(collectionName: string): Promise<void> {
    const db = await this.openDB()
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const index = store.index(COLLECTION_INDEX)
    const done = this.awaitTransaction(tx)

    const keys = await this.wrapRequest<IDBValidKey[]>(index.getAllKeys(collectionName))
    for (const k of keys) {
      store.delete(k)
    }

    await done
  }

  async listCollections(): Promise<string[]> {
    const db = await this.openDB()
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const records = await this.wrapRequest<StoredRecord[]>(store.getAll())
    const names = new Set<string>()
    for (const r of records) {
      names.add(r.__collection)
    }
    return Array.from(names)
  }

  async close(): Promise<void> {
    if (!this.dbPromise) return
    const db = await this.dbPromise
    this.dbPromise = null
    db.close()
  }

  async destroy(): Promise<void> {
    await this.close()
    const idb = this.idb
    await new Promise<void>((resolve, reject) => {
      const req = idb.deleteDatabase(`realdb:${this.dbName}`)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error ?? new Error('[realdb] Failed to delete IndexedDB'))
      req.onblocked = () => resolve()
    })
  }
}
