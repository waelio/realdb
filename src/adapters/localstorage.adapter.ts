import type { DocumentId, StorageAdapter } from '../types'

/**
 * LocalStorageAdapter — persists data using `window.localStorage` (or any
 * `Storage`-compatible backend such as `sessionStorage`).
 *
 * Best for:
 * - Browser apps that need simple persistence without IndexedDB
 * - Small to medium datasets (< 5 MB total localStorage quota)
 *
 * Each collection is stored as a JSON map under `realdb:<dbName>:<collectionName>`.
 */
export class LocalStorageAdapter implements StorageAdapter {
  readonly name = 'localstorage'

  constructor(
    private readonly dbName: string,
    private readonly customStorage?: Storage
  ) {}

  private get storage(): Storage | undefined {
    if (this.customStorage) return this.customStorage
    return typeof localStorage !== 'undefined' ? localStorage : undefined
  }

  private get prefix(): string {
    return `realdb:${this.dbName}:`
  }

  private key(collectionName: string): string {
    return `${this.prefix}${collectionName}`
  }

  private load(collectionName: string): Record<DocumentId, unknown> {
    const store = this.storage
    if (!store) return {}
    const raw = store.getItem(this.key(collectionName))
    if (!raw) return {}
    try {
      return JSON.parse(raw) as Record<DocumentId, unknown>
    } catch {
      return {}
    }
  }

  private save(collectionName: string, data: Record<DocumentId, unknown>): void {
    const store = this.storage
    if (!store) return
    store.setItem(this.key(collectionName), JSON.stringify(data))
  }

  async init(_collectionName: string): Promise<void> {
    // No async init needed for localStorage
  }

  async getAll(collectionName: string): Promise<unknown[]> {
    return Object.values(this.load(collectionName))
  }

  async getById(collectionName: string, id: DocumentId): Promise<unknown | null> {
    return this.load(collectionName)[id] ?? null
  }

  async put(collectionName: string, doc: unknown): Promise<void> {
    const data = this.load(collectionName)
    const d = doc as { id: DocumentId }
    data[d.id] = doc
    this.save(collectionName, data)
  }

  async putMany(collectionName: string, docs: unknown[]): Promise<void> {
    if (docs.length === 0) return
    const data = this.load(collectionName)
    for (const doc of docs) {
      const d = doc as { id: DocumentId }
      data[d.id] = doc
    }
    this.save(collectionName, data)
  }

  async delete(collectionName: string, id: DocumentId): Promise<void> {
    const data = this.load(collectionName)
    delete data[id]
    this.save(collectionName, data)
  }

  async deleteMany(collectionName: string, ids: DocumentId[]): Promise<void> {
    if (ids.length === 0) return
    const data = this.load(collectionName)
    for (const id of ids) {
      delete data[id]
    }
    this.save(collectionName, data)
  }

  async clear(collectionName: string): Promise<void> {
    this.storage?.removeItem(this.key(collectionName))
  }

  async listCollections(): Promise<string[]> {
    const store = this.storage
    if (!store) return []
    const names: string[] = []
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (k && k.startsWith(this.prefix)) {
        names.push(k.slice(this.prefix.length))
      }
    }
    return names
  }

  async close(): Promise<void> {
    // Keep persisted data intact on close()
  }

  async destroy(): Promise<void> {
    const store = this.storage
    if (!store) return
    const keysToRemove: string[] = []
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (k && k.startsWith(this.prefix)) keysToRemove.push(k)
    }
    keysToRemove.forEach((k) => store.removeItem(k))
  }
}
