// ─── Primitive & Document types ──────────────────────────────────────────────

export type Primitive = string | number | boolean | null | undefined

export type DocumentId = string

export interface BaseDocument {
  id: DocumentId
  createdAt: string
  updatedAt: string
}

export type Document<T extends object = object> = BaseDocument & T

// ─── Schema definitions ───────────────────────────────────────────────────────

export type FieldType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'date'
  | 'object'
  | 'array'
  | 'id'

export interface FieldDefinition {
  type: FieldType
  required?: boolean
  default?: unknown | (() => unknown)
  index?: boolean
  /** Optional custom validator returning `true` if valid, or `false` / error message if invalid. */
  validate?: (value: unknown) => boolean | string
}

export type SchemaFields<T extends object> = {
  [K in keyof T]?: FieldDefinition
}

export interface Schema<T extends object = object> {
  name: string
  fields: SchemaFields<T>
  primaryKey?: keyof T
}

// ─── Query API ────────────────────────────────────────────────────────────────

export type FilterOperator =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'nin'
  | 'contains'
  | 'icontains'
  | 'startsWith'
  | 'istartsWith'
  | 'endsWith'
  | 'iendsWith'
  | 'regex'
  | 'exists'
  | 'arrayContains'

export interface FilterCondition<T> {
  field: keyof T | string
  op: FilterOperator
  value: Primitive | Primitive[] | RegExp
}

export type SortDirection = 'asc' | 'desc'

export interface SortClause<T> {
  field: keyof T | string
  direction: SortDirection
}

export interface QueryOptions<T extends object> {
  filter?: FilterCondition<T>[]
  sort?: SortClause<T>[]
  limit?: number
  offset?: number
}

// ─── Subscription / Reactive ──────────────────────────────────────────────────

export type ChangeType = 'insert' | 'update' | 'delete'

export interface ChangeEvent<T extends object> {
  type: ChangeType
  document: Document<T>
  previous?: Document<T>
}

export type SubscriberCallback<T extends object> = (event: ChangeEvent<T>) => void

export type WatchCallback<T extends object> = (documents: Document<T>[]) => void

export interface WatchOptions {
  /** Whether to immediately run the query and invoke the callback upon subscribing. Defaults to `true`. */
  emitInitial?: boolean
}

export interface Subscription {
  unsubscribe: () => void
}

// ─── Storage adapter interface ────────────────────────────────────────────────

export interface StorageAdapter {
  readonly name: string
  init(collectionName: string): Promise<void>
  getAll(collectionName: string): Promise<unknown[]>
  getById(collectionName: string, id: DocumentId): Promise<unknown | null>
  put(collectionName: string, doc: unknown): Promise<void>
  /** Optional batch put for atomic / faster bulk inserts and updates. */
  putMany?(collectionName: string, docs: unknown[]): Promise<void>
  delete(collectionName: string, id: DocumentId): Promise<void>
  /** Optional batch delete for atomic / faster bulk removals. */
  deleteMany?(collectionName: string, ids: DocumentId[]): Promise<void>
  clear(collectionName: string): Promise<void>
  /** Optional method to list all collection names currently stored in the adapter. */
  listCollections?(): Promise<string[]>
  /** Optional graceful close that flushes & releases handles without deleting persisted data. */
  close?(): Promise<void>
  /** Destroy the adapter and wipe its stored data. */
  destroy(): Promise<void>
}

// ─── Snapshots (export / import) ──────────────────────────────────────────────

export interface DatabaseSnapshot {
  version: number
  name: string
  exportedAt: string
  collections: Record<string, unknown[]>
}

export interface ImportOptions {
  /** When `true`, merges imported documents with existing ones instead of clearing each collection first. */
  merge?: boolean
}

// ─── Database config ──────────────────────────────────────────────────────────

export interface RealDBConfig {
  name: string
  adapter?: StorageAdapter
  version?: number
  /**
   * Enable cross-tab reactive synchronization in browsers via `BroadcastChannel`.
   * Defaults to `false`.
   */
  syncTabs?: boolean
  /** Custom `BroadcastChannel` name (defaults to `realdb:<name>`). */
  channelName?: string
}
