import type { RealDBConfig, Schema, StorageAdapter } from './types'
import { Collection } from './collection'
import { MemoryAdapter } from './adapters/memory.adapter'

/**
 * RealDB — the main database class.
 *
 * Holds a named set of typed `Collection`s backed by a pluggable `StorageAdapter`.
 *
 * @example
 * ```ts
 * import { RealDB } from 'realdb'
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private collections: Map<string, Collection<any>> = new Map()
  private opened = false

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
    this.opened = true
    return this
  }

  /**
   * Close and destroy the underlying adapter (frees resources).
   * After calling `close()`, you must call `open()` again before using the DB.
   */
  async close(): Promise<void> {
    await this.adapter.destroy()
    this.collections.clear()
    this.opened = false
  }

  // ─── Collection access ──────────────────────────────────────────────────────

  /**
   * Get (or lazily create) a typed `Collection<T>`.
   *
   * Collections are singletons within a RealDB instance — calling
   * `db.collection('tasks')` twice returns the same object.
   *
   * @param name    Collection name (used as the storage key prefix).
   * @param schema  Optional schema for default values and field metadata.
   */
  collection<T extends object>(name: string, schema?: Schema<T>): Collection<T> {
    if (this.collections.has(name)) {
      return this.collections.get(name) as Collection<T>
    }
    const col = new Collection<T>(name, this.adapter, schema)
    this.collections.set(name, col)

    // If already open, init the new collection immediately
    if (this.opened) {
      col._init().catch((err) =>
        console.error(`[realdb] failed to init collection "${name}":`, err)
      )
    }

    return col
  }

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

  /** The active storage adapter. */
  get adapterName(): string {
    return this.adapter.name
  }
}
