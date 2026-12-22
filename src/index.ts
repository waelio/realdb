// ─── Core ─────────────────────────────────────────────────────────────────────
export { RealDB } from './database'
export { Collection } from './collection'
export { ValidationError } from './errors'
export type { ValidationIssue } from './errors'

// ─── Adapters ─────────────────────────────────────────────────────────────────
export { MemoryAdapter } from './adapters/memory.adapter'
export { LocalStorageAdapter } from './adapters/localstorage.adapter'
export { IndexedDBAdapter } from './adapters/indexeddb.adapter'
export type { IndexedDBAdapterOptions } from './adapters/indexeddb.adapter'

// ─── Types ────────────────────────────────────────────────────────────────────
export type {
  // Documents
  BaseDocument,
  Document,
  DocumentId,
  Primitive,

  // Schema
  Schema,
  SchemaFields,
  FieldDefinition,
  FieldType,

  // Query
  QueryOptions,
  FilterCondition,
  FilterOperator,
  SortClause,
  SortDirection,

  // Reactive
  ChangeEvent,
  ChangeType,
  SubscriberCallback,
  WatchCallback,
  WatchOptions,
  Subscription,

  // Snapshots
  DatabaseSnapshot,
  ImportOptions,

  // Config
  RealDBConfig,
  StorageAdapter,
} from './types'

// ─── Utilities ────────────────────────────────────────────────────────────────
export {
  generateId,
  now,
  deepClone,
  applyFilters,
  getNestedValue,
  compareValues,
  validateDocument,
} from './utils'
