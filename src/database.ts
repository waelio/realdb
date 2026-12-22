import type {
  ChangeEvent,
  DatabaseSnapshot,
  ImportOptions,
  RealDBConfig,
  Schema,
  StorageAdapter,
} from './types'
import { Collection } from './collection'
import { MemoryAdapter } from './adapters/memory.adapter'
import { deepClone, generateId, now } from './utils'

interface BroadcastPayload {
  sourceId: string
  collection: string
  event?: ChangeEvent<object>
}

/**
 * RealDB — the main database class.
 *
 * Holds a named set of typed `Collection`s backed by a pluggable `StorageAdapter`.
 *
 * @example
 * ```ts
 * import { RealDB } from '@waelio/realdb'
 *
 * interface Task { title: string; done: boolean }
 *
 * const db = new RealDB({ name: 'myApp' })
 * await db.open()
 *
 * const tasks = db.collection<Task>('tasks')
 *
 * await tasks.insert({ title: 'Build realdb', done: false })
 * const all = await tasks.findAll()
 * ```
 */
export class RealDB {
  private readonly adapter: StorageAdapter
  private readonly instanceId = generateId()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private collections: Map<string, Collection<any>> = new Map()
  private opened = false
  private channel: BroadcastChannel | null = null

  constructor(private readonly config: RealDBConfig) {
    this.adapter = config.adapter ?? new MemoryAdapter()
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  /**
   * Open the database and initialise all registered collections.
   * Must be called before any reads or writes.
   */
  async open(): Promise<this> {
    if (this.opened) return this
    await Promise.all([...this.collections.values()].map((col) => col._init()))
    this.setupBroadcastChannel()
    this.opened = true
    return this
  }

  /**
   * Close the database cleanly.
   *
   * For persistent adapters that implement `close()` (such as `IndexedDBAdapter`
   * and `FileAdapter`), handles are flushed and released without deleting stored
   * data. For legacy/ephemeral adapters without `close()`, `destroy()` is called.
   *
   * After calling `close()`, call `open()` again before reusing the instance.
   */
  async close(): Promise<void> {
    this.teardownBroadcastChannel()
    this.collections.forEach((col) => col._reset())
    if (this.adapter.close) {
      await this.adapter.close()
    } else {
      await this.adapter.destroy()
    }
    this.collections.clear()
    this.opened = false
  }

  /**
   * Close the database AND wipe all data stored in the underlying adapter.
   */
  async destroy(): Promise<void> {
    this.teardownBroadcastChannel()
    this.collections.forEach((col) => col._reset())
    await this.adapter.destroy()
    this.collections.clear()
    this.opened = false
  }

  // ─── Cross-tab sync ─────────────────────────────────────────────────────────

  private setupBroadcastChannel(): void {
    if (!this.config.syncTabs) return
    if (typeof BroadcastChannel === 'undefined') return
    if (this.channel) return

    const channelName = this.config.channelName ?? `realdb:${this.config.name}`
    const channel = new BroadcastChannel(channelName)
    channel.onmessage = (msg: MessageEvent<BroadcastPayload>) => {
      const data = msg.data
      if (!data || data.sourceId === this.instanceId) return
      const col = this.collections.get(data.collection)
      if (col) {
        col._handleExternalChange(data.event)
      }
    }
    this.channel = channel
  }

  private teardownBroadcastChannel(): void {
    if (this.channel) {
      this.channel.close()
      this.channel = null
    }
  }

  private notifyExternal = (collectionName: string, event?: ChangeEvent<object>): void => {
    if (!this.channel) return
    const payload: BroadcastPayload = {
      sourceId: this.instanceId,
      collection: collectionName,
      event: event ? deepClone(event) : undefined,
    }
    try {
      this.channel.postMessage(payload)
    } catch {
      // Ignore postMessage errors if channel is closing
    }
  }

  // ─── Collection access ──────────────────────────────────────────────────────

  /**
   * Get (or lazily create) a typed `Collection<T>`.
   *
   * Collections are singletons within a RealDB instance — calling
   * `db.collection('tasks')` twice returns the same object.
   *
   * @param name    Collection name (used as the storage key prefix).
   * @param schema  Optional schema for default values and runtime validation.
   */
  collection<T extends object>(name: string, schema?: Schema<T>): Collection<T> {
    if (this.collections.has(name)) {
      return this.collections.get(name) as Collection<T>
    }
    const col = new Collection<T>(name, this.adapter, schema, this.notifyExternal)
    this.collections.set(name, col)

    // Eagerly start init when already open; individual operations also await ensureInit()
    if (this.opened) {
      col._init().catch((err) =>
        console.error(`[realdb] failed to init collection "${name}":`, err)
      )
    }

    return col
  }

  // ─── Snapshots (export / import) ────────────────────────────────────────────

  /**
   * Export all collections into a portable JSON-serialisable snapshot.
   */
  async export(): Promise<DatabaseSnapshot> {
    const names = new Set<string>(this.collections.keys())
    if (this.adapter.listCollections) {
      const persisted = await this.adapter.listCollections()
      persisted.forEach((n) => names.add(n))
    }

    const collections: Record<string, unknown[]> = {}
    for (const name of names) {
      await this.adapter.init(name)
      const docs = await this.adapter.getAll(name)
      collections[name] = docs.map((d) => deepClone(d))
    }

    return {
      version: this.version,
      name: this.config.name,
      exportedAt: now(),
      collections,
    }
  }

  /**
   * Restore collections from a snapshot produced by `db.export()`.
   */
  async import(snapshot: DatabaseSnapshot, options: ImportOptions = {}): Promise<void> {
    const merge = options.merge ?? false
    for (const [name, docs] of Object.entries(snapshot.collections)) {
      const col = this.collection<Record<string, unknown>>(name)
      await col._importDocuments(docs, merge)
    }
  }

  // ─── Introspection ──────────────────────────────────────────────────────────

  /** List all collection names currently registered with this instance. */
  get collectionNames(): string[] {
    return Array.from(this.collections.keys())
  }

  /** Whether `open()` has been called and the database is ready. */
  get isOpen(): boolean {
    return this.opened
  }

  /** The database name from the config. */
  get name(): string {
    return this.config.name
  }

  /** The database schema version from the config (defaults to `1`). */
  get version(): number {
    return this.config.version ?? 1
  }

  /** The active storage adapter name. */
  get adapterName(): string {
    return this.adapter.name
  }
}
