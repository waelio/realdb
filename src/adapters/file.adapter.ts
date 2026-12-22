import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { DocumentId, StorageAdapter } from '../types'

export interface FileAdapterOptions {
  /** Absolute or relative path to the JSON file on disk. */
  filePath: string
  /** Pretty-print JSON output for readability (defaults to `false`). */
  pretty?: boolean
}

type PersistedShape = Record<string, Record<DocumentId, unknown>>

/**
 * FileAdapter — zero-dependency JSON file persistence for Node.js, Electron,
 * CLI tools, and backend services.
 *
 * Import from `@waelio/realdb/node` so browser bundles never pull in `node:fs`.
 *
 * Features:
 * - Atomic writes (write to temp file + rename) to avoid file corruption
 * - Serialized write queue so concurrent mutations never lose updates
 * - Preserves data on `close()`; removes the file on `destroy()`
 */
export class FileAdapter implements StorageAdapter {
  readonly name = 'file'

  private readonly filePath: string
  private readonly pretty: boolean
  private store: PersistedShape | null = null
  private queue: Promise<void> = Promise.resolve()

  constructor(filePathOrOptions: string | FileAdapterOptions) {
    if (typeof filePathOrOptions === 'string') {
      this.filePath = path.resolve(filePathOrOptions)
      this.pretty = false
    } else {
      this.filePath = path.resolve(filePathOrOptions.filePath)
      this.pretty = filePathOrOptions.pretty ?? false
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async ensureLoaded(): Promise<PersistedShape> {
    if (this.store) return this.store
    try {
      const raw = await readFile(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        this.store = parsed as PersistedShape
      } else {
        this.store = {}
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        this.store = {}
      } else {
        throw err
      }
    }
    return this.store
  }

  private async flush(): Promise<void> {
    if (!this.store) return
    const dir = path.dirname(this.filePath)
    await mkdir(dir, { recursive: true })
    const content = this.pretty ? `${JSON.stringify(this.store, null, 2)}\n` : JSON.stringify(this.store)
    const tmpPath = `${this.filePath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    await writeFile(tmpPath, content, 'utf8')
    await rename(tmpPath, this.filePath)
  }

  async init(collectionName: string): Promise<void> {
    await this.enqueue(async () => {
      const store = await this.ensureLoaded()
      if (!store[collectionName]) {
        store[collectionName] = {}
      }
    })
  }

  async getAll(collectionName: string): Promise<unknown[]> {
    return this.enqueue(async () => {
      const store = await this.ensureLoaded()
      return Object.values(store[collectionName] ?? {})
    })
  }

  async getById(collectionName: string, id: DocumentId): Promise<unknown | null> {
    return this.enqueue(async () => {
      const store = await this.ensureLoaded()
      return store[collectionName]?.[id] ?? null
    })
  }

  async put(collectionName: string, doc: unknown): Promise<void> {
    await this.putMany(collectionName, [doc])
  }

  async putMany(collectionName: string, docs: unknown[]): Promise<void> {
    if (docs.length === 0) return
    await this.enqueue(async () => {
      const store = await this.ensureLoaded()
      if (!store[collectionName]) {
        store[collectionName] = {}
      }
      for (const doc of docs) {
        const d = doc as { id: DocumentId }
        store[collectionName][d.id] = doc
      }
      await this.flush()
    })
  }

  async delete(collectionName: string, id: DocumentId): Promise<void> {
    await this.deleteMany(collectionName, [id])
  }

  async deleteMany(collectionName: string, ids: DocumentId[]): Promise<void> {
    if (ids.length === 0) return
    await this.enqueue(async () => {
      const store = await this.ensureLoaded()
      const col = store[collectionName]
      if (!col) return
      let changed = false
      for (const id of ids) {
        if (id in col) {
          delete col[id]
          changed = true
        }
      }
      if (changed) {
        await this.flush()
      }
    })
  }

  async clear(collectionName: string): Promise<void> {
    await this.enqueue(async () => {
      const store = await this.ensureLoaded()
      store[collectionName] = {}
      await this.flush()
    })
  }

  async listCollections(): Promise<string[]> {
    return this.enqueue(async () => {
      const store = await this.ensureLoaded()
      return Object.keys(store)
    })
  }

  async close(): Promise<void> {
    await this.enqueue(async () => {
      this.store = null
    })
  }

  async destroy(): Promise<void> {
    await this.enqueue(async () => {
      this.store = null
      await rm(this.filePath, { force: true })
    })
  }
}
