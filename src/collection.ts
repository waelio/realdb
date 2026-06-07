import type {
  Document,
  DocumentId,
  FieldDefinition,
  QueryOptions,
  Schema,
  StorageAdapter,
  SubscriberCallback,
  Subscription,
  ChangeEvent,
  ChangeType,
} from './types'
import { applyFilters, deepClone, generateId, now } from './utils'

/**
 * Collection<T> — a typed, reactive table inside a RealDB database.
 *
 * Wraps a StorageAdapter and adds:
 * - Full CRUD with auto-generated `id`, `createdAt`, `updatedAt`
 * - In-memory query engine (filter → sort → limit/offset)
 * - Pub/sub change events for reactive UIs
 */
export class Collection<T extends object> {
  private subscribers: Set<SubscriberCallback<T>> = new Set()

  constructor(
    private readonly collectionName: string,
    private readonly adapter: StorageAdapter,
    private readonly schema?: Schema<T>
  ) {}

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  /** Called once by RealDB on open — initialises the underlying adapter. */
  async _init(): Promise<void> {
    await this.adapter.init(this.collectionName)
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  private emit(type: ChangeType, document: Document<T>, previous?: Document<T>): void {
    const event: ChangeEvent<T> = { type, document, previous }
    this.subscribers.forEach((cb) => {
      try {
        cb(event)
      } catch (err) {
        console.error(`[realdb] subscriber error in "${this.collectionName}":`, err)
      }
    })
  }

  private applyDefaults(data: Partial<T>): Partial<T> {
    if (!this.schema?.fields) return data
    const result = { ...data } as Record<string, unknown>
    for (const [field, rawDef] of Object.entries(this.schema.fields)) {
      const def = rawDef as FieldDefinition | undefined
      if (result[field] === undefined && def && def.default !== undefined) {
        result[field] = typeof def.default === 'function' ? (def.default as () => unknown)() : def.default
      }
    }
    return result as Partial<T>
  }

  private applySort<U extends object>(docs: Document<U>[], options: QueryOptions<T>): Document<U>[] {
    if (!options.sort || options.sort.length === 0) return docs
    return [...docs].sort((a, b) => {
      for (const clause of options.sort!) {
        const field = clause.field as string
        const av = (a as Record<string, unknown>)[field]
        const bv = (b as Record<string, unknown>)[field]
        if (av === bv) continue
        if (av === undefined || av === null) return 1
        if (bv === undefined || bv === null) return -1
        const cmp = (av as string | number) < (bv as string | number) ? -1 : 1
        return clause.direction === 'desc' ? -cmp : cmp
      }
      return 0
    })
  }

  // ─── CREATE ─────────────────────────────────────────────────────────────────

  /**
   * Insert a new document into the collection.
   *
   * @param data  Partial fields of type T. `id`, `createdAt`, `updatedAt` are auto-set.
   * @returns     The fully resolved `Document<T>` that was stored.
   *
   * @example
   * const task = await tasks.insert({ title: 'Buy milk', done: false })
   */
  async insert(data: Partial<T>): Promise<Document<T>> {
    const withDefaults = this.applyDefaults(data)
    const timestamp = now()
    const doc: Document<T> = {
      id: generateId(),
      createdAt: timestamp,
      updatedAt: timestamp,
      ...(withDefaults as T),
    }
    await this.adapter.put(this.collectionName, deepClone(doc))
    this.emit('insert', doc)
    return doc
  }

  /**
   * Insert many documents in a single call.
   *
   * @param items  Array of partial T objects.
   * @returns      Array of stored `Document<T>` in insertion order.
   */
  async insertMany(items: Partial<T>[]): Promise<Document<T>[]> {
    return Promise.all(items.map((item) => this.insert(item)))
  }

  // ─── READ ────────────────────────────────────────────────────────────────────

  /**
   * Find a single document by its `id`.
   *
   * @returns The document, or `null` if not found.
   */
  async findById(id: DocumentId): Promise<Document<T> | null> {
    const raw = await this.adapter.getById(this.collectionName, id)
    return raw ? deepClone(raw as Document<T>) : null
  }

  /**
   * Find all documents that match the given query options.
   *
   * Supports filter, sort, limit, and offset.
   *
   * @example
   * const done = await tasks.find({
   *   filter: [{ field: 'done', op: 'eq', value: true }],
   *   sort:   [{ field: 'createdAt', direction: 'desc' }],
   *   limit:  10,
   * })
   */
  async find(options: QueryOptions<T> = {}): Promise<Document<T>[]> {
    const raw = await this.adapter.getAll(this.collectionName)
    let docs = raw.map((r) => deepClone(r as Document<T>))

    if (options.filter && options.filter.length > 0) {
      docs = applyFilters(docs, options.filter)
    }

    docs = this.applySort(docs, options) as Document<T>[]

    if (options.offset) docs = docs.slice(options.offset)
    if (options.limit) docs = docs.slice(0, options.limit)

    return docs
  }

  /**
   * Return every document in the collection, newest first.
   * Shorthand for `find({ sort: [{ field: 'createdAt', direction: 'desc' }] })`.
   */
  async findAll(): Promise<Document<T>[]> {
    return this.find({ sort: [{ field: 'createdAt', direction: 'desc' }] })
  }

  /**
   * Count documents matching optional filters.
   */
  async count(options: Pick<QueryOptions<T>, 'filter'> = {}): Promise<number> {
    const results = await this.find(options)
    return results.length
  }

  // ─── UPDATE ──────────────────────────────────────────────────────────────────

  /**
   * Partially update a document by `id`.
   * Only provided keys are changed; `updatedAt` is refreshed automatically.
   *
   * @returns The updated document, or `null` if not found.
   *
   * @example
   * const updated = await tasks.update('abc-123', { done: true })
   */
  async update(id: DocumentId, patch: Partial<T>): Promise<Document<T> | null> {
    const existing = await this.findById(id)
    if (!existing) return null

    const updated: Document<T> = {
      ...existing,
      ...patch,
      id,
      createdAt: existing.createdAt,
      updatedAt: now(),
    }

    await this.adapter.put(this.collectionName, deepClone(updated))
    this.emit('update', updated, existing)
    return updated
  }

  /**
   * Replace an entire document (aside from `id` and `createdAt`).
   *
   * @returns The new document, or `null` if not found.
   */
  async replace(id: DocumentId, data: T): Promise<Document<T> | null> {
    const existing = await this.findById(id)
    if (!existing) return null

    const replaced: Document<T> = {
      ...(data as T),
      id,
      createdAt: existing.createdAt,
      updatedAt: now(),
    }

    await this.adapter.put(this.collectionName, deepClone(replaced))
    this.emit('update', replaced, existing)
    return replaced
  }

  // ─── DELETE ──────────────────────────────────────────────────────────────────

  /**
   * Delete a document by `id`.
   *
   * @returns `true` if deleted, `false` if not found.
   */
  async delete(id: DocumentId): Promise<boolean> {
    const existing = await this.findById(id)
    if (!existing) return false

    await this.adapter.delete(this.collectionName, id)
    this.emit('delete', existing)
    return true
  }

  /**
   * Delete all documents matching the given filters, or ALL documents if no filter is given.
   *
   * @returns Count of deleted documents.
   */
  async deleteMany(options: Pick<QueryOptions<T>, 'filter'> = {}): Promise<number> {
    const toDelete = await this.find(options)
    await Promise.all(toDelete.map((d) => this.adapter.delete(this.collectionName, d.id)))
    toDelete.forEach((d) => this.emit('delete', d))
    return toDelete.length
  }

  /** Wipe all documents in this collection. */
  async clear(): Promise<void> {
    await this.adapter.clear(this.collectionName)
  }

  // ─── SUBSCRIPTIONS ───────────────────────────────────────────────────────────

  /**
   * Subscribe to all changes in this collection.
   *
   * @param callback  Called with a `ChangeEvent<T>` on every insert / update / delete.
   * @returns         A `Subscription` with an `unsubscribe()` method.
   *
   * @example
   * const sub = tasks.subscribe((event) => {
   *   console.log(event.type, event.document)
   * })
   * // Later:
   * sub.unsubscribe()
   */
  subscribe(callback: SubscriberCallback<T>): Subscription {
    this.subscribers.add(callback)
    return {
      unsubscribe: () => this.subscribers.delete(callback),
    }
  }

  /** Number of active subscribers on this collection. */
  get subscriberCount(): number {
    return this.subscribers.size
  }

  /** The schema this collection was created with, if any. */
  get schemaDefinition(): Schema<T> | undefined {
    return this.schema
  }
}
