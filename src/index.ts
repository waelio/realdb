// ─── Core ─────────────────────────────────────────────────────────────────────
export { RealDB } from './database'
export { Collection } from './collection'

// ─── Adapters ─────────────────────────────────────────────────────────────────
export { MemoryAdapter } from './adapters/memory.adapter'
export { LocalStorageAdapter } from './adapters/localstorage.adapter'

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
  Subscription,

  // Config
  RealDBConfig,
  StorageAdapter,
} from './types'

// ─── Utilities ────────────────────────────────────────────────────────────────
export { generateId, now, deepClone, applyFilters } from './utils'
