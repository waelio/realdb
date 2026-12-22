import type { DocumentId, StorageAdapter } from '../types'

/**
 * MemoryAdapter — stores all data in a plain JavaScript Map.
 *
 * Ideal for:
 * - Unit tests
 * - Server-side rendering / edge runtimes
 * - Ephemeral session state
 *
 * Data is NOT persisted across page reloads or process restarts.
 */
export class MemoryAdapter implements StorageAdapter {
  readonly name = 'memory'

  private store: Map<string, Map<DocumentId, unknown>> = new Map()

  private getCollection(collectionName: string): Map<DocumentId, unknown> {
    if (!this.store.has(collectionName)) {
      this.store.set(collectionName, new Map())
    }
    return this.store.get(collectionName)!
  }

  async init(_collectionName: string): Promise<void> {
    // Nothing to do for in-memory store
  }

  async getAll(collectionName: string): Promise<unknown[]> {
    return Array.from(this.getCollection(collectionName).values())
  }

  async getById(collectionName: string, id: DocumentId): Promise<unknown | null> {
    return this.getCollection(collectionName).get(id) ?? null
  }

  async put(collectionName: string, doc: unknown): Promise<void> {
    const d = doc as { id: DocumentId }
    this.getCollection(collectionName).set(d.id, doc)
  }

  async putMany(collectionName: string, docs: unknown[]): Promise<void> {
    const col = this.getCollection(collectionName)
    for (const doc of docs) {
      const d = doc as { id: DocumentId }
      col.set(d.id, doc)
    }
  }

  async delete(collectionName: string, id: DocumentId): Promise<void> {
    this.getCollection(collectionName).delete(id)
  }

  async deleteMany(collectionName: string, ids: DocumentId[]): Promise<void> {
    const col = this.getCollection(collectionName)
    for (const id of ids) {
      col.delete(id)
    }
  }

  async clear(collectionName: string): Promise<void> {
    this.getCollection(collectionName).clear()
  }

  async listCollections(): Promise<string[]> {
    return Array.from(this.store.keys())
  }

  async destroy(): Promise<void> {
    this.store.clear()
  }
}
