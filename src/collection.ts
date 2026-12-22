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
  WatchCallback,
  WatchOptions,
} from './types'
import {
  applyFilters,
  compareValues,
  deepClone,
  generateId,
  getNestedValue,
  now,
  validateDocument,
} from './utils'

export type ExternalChangeNotifier = (
  collectionName: string,
  event?: ChangeEvent<object>
) => void

interface ActiveWatcher<T extends object> {
  options: QueryOptions<T>
  callback: WatchCallback<T>
  lastSignature: string | null
  active: boolean
  runSeq: number
}

/**
 * Collection<T> — a typed, reactive table inside a RealDB database.
 *
 * Wraps a StorageAdapter and adds:
 * - Full CRUD with auto-generated `id`, `createdAt`, `updatedAt`
 * - Runtime `Schema` defaults & validation
 * - Query engine (filter → sort → limit/offset)
 * - Pub/sub change events (`subscribe`) and reactive live queries (`watch`)
 */
export class Collection<T extends object> {
  private subscribers: Set<SubscriberCallback<T>> = new Set()
  private watchers: Set<ActiveWatcher<T>> = new Set()
  private initPromise: Promise<void> | null = null

  constructor(
    private readonly collectionName: string,
    private readonly adapter: StorageAdapter,
    private readonly schema?: Schema<T>,
    private readonly onLocalMutation?: ExternalChangeNotifier
  ) {}

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  /** Called by RealDB on open (and lazily awaited on first operation). */
  async _init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.adapter.init(this.collectionName).catch((err) => {
        this.initPromise = null
        throw err
      })
    }
    return this.initPromise
  }

  private async ensureInit(): Promise<void> {
    await this._init()
  }

  /** Internal cleanup called by `RealDB.close()`. */
  _reset(): void {
    this.initPromise = null
    this.subscribers.clear()
    this.watchers.forEach((w) => {
      w.active = false
    })
    this.watchers.clear()
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  private emit(
    type: ChangeType,
    document: Document<T>,
    previous?: Document<T>,
    broadcast = true
  ): void {
    const event: ChangeEvent<T> = { type, document, previous }
    this.subscribers.forEach((cb) => {
      try {
        cb(event)
      } catch (err) {
        console.error(`[realdb] subscriber error in "${this.collectionName}":`, err)
      }
    })
    if (broadcast) {
      this.onLocalMutation?.(this.collectionName, event as ChangeEvent<object>)
    }
  }

  private notifyWatchers(): void {
    if (this.watchers.size === 0) return
    this.watchers.forEach((watcher) => {
      void this.evaluateWatcher(watcher)
    })
  }

  private async evaluateWatcher(watcher: ActiveWatcher<T>, force = false): Promise<void> {
    if (!watcher.active) return
    const seq = ++watcher.runSeq
    try {
      const results = await this.find(watcher.options)
      if (!watcher.active || seq !== watcher.runSeq) return
      const signature = JSON.stringify(results)
      if (!force && signature === watcher.lastSignature) return
      watcher.lastSignature = signature
      try {
        watcher.callback(results)
      } catch (err) {
        console.error(`[realdb] watch callback error in "${this.collectionName}":`, err)
      }
    } catch (err) {
      console.error(`[realdb] watch query error in "${this.collectionName}":`, err)
    }
  }

  /**
   * Internal hook called by `RealDB` when another browser tab mutates this collection.
   */
  _handleExternalChange(event?: ChangeEvent<T>): void {
    if (event) {
      this.emit(event.type, event.document, event.previous, false)
    }
    this.notifyWatchers()
  }

  private applyDefaults(data: Partial<T>): Partial<T> {
    if (!this.schema?.fields) return data
    const result = { ...data } as Record<string, unknown>
    for (const [field, rawDef] of Object.entries(this.schema.fields)) {
      const def = rawDef as FieldDefinition | undefined
      if (result[field] === undefined && def && def.default !== undefined) {
        result[field] =
          typeof def.default === 'function' ? (def.default as () => unknown)() : deepClone(def.default)
      }
    }
    return result as Partial<T>
  }

  private buildDocumentForInsert(data: Partial<T>, forcedId?: DocumentId): Document<T> {
    const withDefaults = this.applyDefaults(data)
    const raw = withDefaults as Record<string, unknown>

    validateDocument(this.collectionName, raw, this.schema)

    const timestamp = now()
    const id =
      forcedId ??
      (typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : generateId())

    return {
      ...(withDefaults as T),
      id,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
  }

  private applySort<U extends object>(docs: Document<U>[], options: QueryOptions<T>): Document<U>[] {
    if (!options.sort || options.sort.length === 0) return docs
    return [...docs].sort((a, b) => {
      for (const clause of options.sort!) {
        const field = clause.field as string
        const av = getNestedValue(a, field)
        const bv = getNestedValue(b, field)
        if (av === bv) continue
        if (av === undefined || av === null) return 1
        if (bv === undefined || bv === null) return -1
        const cmp = compareValues(av, bv)
        if (cmp !== 0) {
          return clause.direction === 'desc' ? -cmp : cmp
        }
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
   */
  async insert(data: Partial<T>): Promise<Document<T>> {
    await this.ensureInit()
    const doc = this.buildDocumentForInsert(data)
    await this.adapter.put(this.collectionName, deepClone(doc))
    this.emit('insert', doc)
    this.notifyWatchers()
    return doc
  }

  /**
   * Insert many documents in a single call.
   * All documents are validated before any write occurs.
   *
   * @param items  Array of partial T objects.
   * @returns      Array of stored `Document<T>` in insertion order.
   */
  async insertMany(items: Partial<T>[]): Promise<Document<T>[]> {
    await this.ensureInit()
    if (items.length === 0) return []

    const docs = items.map((item) => this.buildDocumentForInsert(item))
    const cloned = docs.map((d) => deepClone(d))

    if (this.adapter.putMany) {
      await this.adapter.putMany(this.collectionName, cloned)
    } else {
      for (const doc of cloned) {
        await this.adapter.put(this.collectionName, doc)
      }
    }

    for (const doc of docs) {
      this.emit('insert', doc)
    }
    this.notifyWatchers()
    return docs
  }

  // ─── READ ────────────────────────────────────────────────────────────────────

  /**
   * Find a single document by its `id`.
   *
   * @returns The document, or `null` if not found.
   */
  async findById(id: DocumentId): Promise<Document<T> | null> {
    await this.ensureInit()
    const raw = await this.adapter.getById(this.collectionName, id)
    return raw ? deepClone(raw as Document<T>) : null
  }

  /**
   * Find all documents that match the given query options.
   *
   * Supports filter, sort (including dot-separated nested paths), limit, and offset.
   */
  async find(options: QueryOptions<T> = {}): Promise<Document<T>[]> {
    await this.ensureInit()
    const raw = await this.adapter.getAll(this.collectionName)
    let docs = raw.map((r) => deepClone(r as Document<T>))

    if (options.filter && options.filter.length > 0) {
      docs = applyFilters(docs, options.filter)
    }

    docs = this.applySort(docs, options) as Document<T>[]

    if (options.offset !== undefined && options.offset > 0) {
      docs = docs.slice(options.offset)
    }
    if (options.limit !== undefined) {
      docs = docs.slice(0, Math.max(0, options.limit))
    }

    return docs
  }

  /**
   * Find the first document matching the given query options, or `null`.
   */
  async findOne(options: QueryOptions<T> = {}): Promise<Document<T> | null> {
    const results = await this.find({ ...options, limit: 1 })
    return results[0] ?? null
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
   */
  async update(id: DocumentId, patch: Partial<T>): Promise<Document<T> | null> {
    await this.ensureInit()
    const existing = await this.findById(id)
    if (!existing) return null

    const updated: Document<T> = {
      ...existing,
      ...patch,
      id,
      createdAt: existing.createdAt,
      updatedAt: now(),
    }

    validateDocument(this.collectionName, updated as Record<string, unknown>, this.schema)

    await this.adapter.put(this.collectionName, deepClone(updated))
    this.emit('update', updated, existing)
    this.notifyWatchers()
    return updated
  }

  /**
   * Partially update all documents matching the given filters.
   *
   * @returns Array of updated documents.
   */
  async updateMany(
    options: Pick<QueryOptions<T>, 'filter'>,
    patch: Partial<T>
  ): Promise<Document<T>[]> {
    await this.ensureInit()
    const matches = await this.find(options)
    if (matches.length === 0) return []

    const timestamp = now()
    const pairs = matches.map((existing) => {
      const updated: Document<T> = {
        ...existing,
        ...patch,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: timestamp,
      }
      validateDocument(this.collectionName, updated as Record<string, unknown>, this.schema)
      return { existing, updated }
    })

    const cloned = pairs.map((p) => deepClone(p.updated))
    if (this.adapter.putMany) {
      await this.adapter.putMany(this.collectionName, cloned)
    } else {
      for (const doc of cloned) {
        await this.adapter.put(this.collectionName, doc)
      }
    }

    for (const { existing, updated } of pairs) {
      this.emit('update', updated, existing)
    }
    this.notifyWatchers()
    return pairs.map((p) => p.updated)
  }

  /**
   * Replace an entire document (aside from `id` and `createdAt`).
   *
   * @returns The new document, or `null` if not found.
   */
  async replace(id: DocumentId, data: T): Promise<Document<T> | null> {
    await this.ensureInit()
    const existing = await this.findById(id)
    if (!existing) return null

    const withDefaults = this.applyDefaults(data)
    const replaced: Document<T> = {
      ...(withDefaults as T),
      id,
      createdAt: existing.createdAt,
      updatedAt: now(),
    }

    validateDocument(this.collectionName, replaced as Record<string, unknown>, this.schema)

    await this.adapter.put(this.collectionName, deepClone(replaced))
    this.emit('update', replaced, existing)
    this.notifyWatchers()
    return replaced
  }

  /**
   * Update a document if `id` exists, otherwise insert a new document with that `id`.
   */
  async upsert(id: DocumentId, data: Partial<T>): Promise<Document<T>> {
    await this.ensureInit()
    const existing = await this.findById(id)
    if (existing) {
      const updated = await this.update(id, data)
      return updated!
    }

    const doc = this.buildDocumentForInsert(data, id)
    await this.adapter.put(this.collectionName, deepClone(doc))
    this.emit('insert', doc)
    this.notifyWatchers()
    return doc
  }

  // ─── DELETE ──────────────────────────────────────────────────────────────────

  /**
   * Delete a document by `id`.
   *
   * @returns `true` if deleted, `false` if not found.
   */
  async delete(id: DocumentId): Promise<boolean> {
    await this.ensureInit()
    const existing = await this.findById(id)
    if (!existing) return false

    await this.adapter.delete(this.collectionName, id)
    this.emit('delete', existing, existing)
    this.notifyWatchers()
    return true
  }

  /**
   * Delete all documents matching the given filters, or ALL documents if no filter is given.
   *
   * @returns Count of deleted documents.
   */
  async deleteMany(options: Pick<QueryOptions<T>, 'filter'> = {}): Promise<number> {
    await this.ensureInit()
    const toDelete = await this.find(options)
    if (toDelete.length === 0) return 0

    const ids = toDelete.map((d) => d.id)
    if (this.adapter.deleteMany) {
      await this.adapter.deleteMany(this.collectionName, ids)
    } else {
      for (const id of ids) {
        await this.adapter.delete(this.collectionName, id)
      }
    }

    toDelete.forEach((d) => this.emit('delete', d, d))
    this.notifyWatchers()
    return toDelete.length
  }

  /** Wipe all documents in this collection. */
  async clear(): Promise<void> {
    await this.ensureInit()
    const existing = this.subscribers.size > 0 ? await this.find() : []
    await this.adapter.clear(this.collectionName)
    if (existing.length > 0) {
      existing.forEach((d) => this.emit('delete', d, d))
    } else {
      this.onLocalMutation?.(this.collectionName)
    }
    this.notifyWatchers()
  }

  /**
   * Internal bulk loader used by `RealDB.import()`.
   */
  async _importDocuments(rawDocs: unknown[], merge: boolean): Promise<void> {
    await this.ensureInit()
    if (!merge) {
      await this.adapter.clear(this.collectionName)
    }
    if (rawDocs.length > 0) {
      const normalized = rawDocs.map((item) => {
        const record = deepClone(item as Record<string, unknown>)
        const timestamp = now()
        if (typeof record.id !== 'string' || record.id.length === 0) {
          record.id = generateId()
        }
        if (typeof record.createdAt !== 'string') {
          record.createdAt = timestamp
        }
        if (typeof record.updatedAt !== 'string') {
          record.updatedAt = timestamp
        }
        validateDocument(this.collectionName, record, this.schema)
        return record
      })

      if (this.adapter.putMany) {
        await this.adapter.putMany(this.collectionName, normalized)
      } else {
        for (const doc of normalized) {
          await this.adapter.put(this.collectionName, doc)
        }
      }
    }
    this.onLocalMutation?.(this.collectionName)
    this.notifyWatchers()
  }

  // ─── SUBSCRIPTIONS & LIVE QUERIES ────────────────────────────────────────────

  /**
   * Subscribe to all changes in this collection.
   *
   * @param callback  Called with a `ChangeEvent<T>` on every insert / update / delete.
   * @returns         A `Subscription` with an `unsubscribe()` method.
   */
  subscribe(callback: SubscriberCallback<T>): Subscription {
    this.subscribers.add(callback)
    return {
      unsubscribe: () => this.subscribers.delete(callback),
    }
  }

  /**
   * Watch a live query — immediately emits the current matching documents (unless
   * `watchOptions.emitInitial === false`) and automatically re-emits whenever mutations
   * change the query's result set.
   */
  watch(callback: WatchCallback<T>): Subscription
  watch(
    options: QueryOptions<T>,
    callback: WatchCallback<T>,
    watchOptions?: WatchOptions
  ): Subscription
  watch(
    optionsOrCallback: QueryOptions<T> | WatchCallback<T>,
    maybeCallback?: WatchCallback<T>,
    watchOptions: WatchOptions = {}
  ): Subscription {
    const isShorthand = typeof optionsOrCallback === 'function'
    const options: QueryOptions<T> = isShorthand
      ? { sort: [{ field: 'createdAt', direction: 'desc' }] }
      : optionsOrCallback
    const callback: WatchCallback<T> = isShorthand ? optionsOrCallback : maybeCallback!

    const watcher: ActiveWatcher<T> = {
      options,
      callback,
      lastSignature: null,
      active: true,
      runSeq: 0,
    }

    this.watchers.add(watcher)

    if (watchOptions.emitInitial !== false) {
      void this.evaluateWatcher(watcher, true)
    }

    return {
      unsubscribe: () => {
        watcher.active = false
        this.watchers.delete(watcher)
      },
    }
  }

  /** Number of active `subscribe()` listeners on this collection. */
  get subscriberCount(): number {
    return this.subscribers.size
  }

  /** Number of active live `watch()` queries on this collection. */
  get watcherCount(): number {
    return this.watchers.size
  }

  /** The schema this collection was created with, if any. */
  get schemaDefinition(): Schema<T> | undefined {
    return this.schema
  }
}
