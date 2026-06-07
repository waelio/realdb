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
  default?: Primitive | (() => Primitive)
  index?: boolean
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
  | 'startsWith'
  | 'endsWith'

export interface FilterCondition<T> {
  field: keyof T | string
  op: FilterOperator
  value: Primitive | Primitive[]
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
  delete(collectionName: string, id: DocumentId): Promise<void>
  clear(collectionName: string): Promise<void>
  destroy(): Promise<void>
}

// ─── Database config ──────────────────────────────────────────────────────────

export interface RealDBConfig {
  name: string
  adapter?: StorageAdapter
  version?: number
}
