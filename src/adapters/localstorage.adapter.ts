import type { DocumentId, StorageAdapter } from '../types'

/**
 * LocalStorageAdapter — persists data using `window.localStorage`.
 *
 * Best for:
 * - Browser apps that need simple persistence without IndexedDB complexity
 * - Small to medium datasets (< 5 MB total localStorage quota)
 *
 * Each collection is stored as a single JSON-serialised Map under
 * the key `realdb:<dbName>:<collectionName>`.
 */
export class LocalStorageAdapter implements StorageAdapter {
  readonly name = 'localstorage'

  constructor(private readonly dbName: string) {}

  private key(collectionName: string): string {
    return `realdb:${this.dbName}:${collectionName}`
  }

  private load(collectionName: string): Record<DocumentId, unknown> {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(this.key(collectionName))
    if (!raw) return {}
    try {
      return JSON.parse(raw) as Record<DocumentId, unknown>
    } catch {
      return {}
    }
  }

  private save(collectionName: string, data: Record<DocumentId, unknown>): void {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(this.key(collectionName), JSON.stringify(data))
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

  async delete(collectionName: string, id: DocumentId): Promise<void> {
    const data = this.load(collectionName)
    delete data[id]
    this.save(collectionName, data)
  }

  async clear(collectionName: string): Promise<void> {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(this.key(collectionName))
    }
  }

  async destroy(): Promise<void> {
    if (typeof localStorage === 'undefined') return
    const prefix = `realdb:${this.dbName}:`
    const keysToRemove: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith(prefix)) keysToRemove.push(k)
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k))
  }
}
