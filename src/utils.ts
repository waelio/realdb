import type {
  Document,
  FieldDefinition,
  FieldType,
  FilterCondition,
  FilterOperator,
  Primitive,
  Schema,
} from './types'
import { ValidationError, type ValidationIssue } from './errors'

// ─── ID generation ────────────────────────────────────────────────────────────

/**
 * Generate a unique document ID.
 * Uses `crypto.randomUUID()` when available (Node ≥ 18, modern browsers),
 * falls back to a Math.random-based UUID v4.
 */
export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  // Fallback UUID v4
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

/** Returns an ISO-8601 timestamp string for right now. */
export function now(): string {
  return new Date().toISOString()
}

// ─── Deep helpers ─────────────────────────────────────────────────────────────

/**
 * Deeply clones a document or value.
 * Uses `structuredClone` when available, falling back to JSON round-trip.
 */
export function deepClone<T>(value: T): T {
  if (value === undefined || value === null || typeof value !== 'object') {
    return value
  }
  if (typeof structuredClone === 'function') {
    return structuredClone(value)
  }
  return JSON.parse(JSON.stringify(value)) as T
}

// ─── Nested path & comparison helpers ─────────────────────────────────────────

/**
 * Read a potentially dot-separated nested property path from an object.
 */
export function getNestedValue(obj: object, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc !== null && typeof acc === 'object' && key in acc) {
      return (acc as Record<string, unknown>)[key]
    }
    return undefined
  }, obj)
}

/**
 * Compare two values for ordering (numbers, strings/ISO dates, booleans, Dates).
 * Returns -1, 0, or 1. `null` / `undefined` sort after defined values.
 */
export function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === undefined || a === null) return 1
  if (b === undefined || b === null) return -1

  if (a instanceof Date && b instanceof Date) {
    return a.getTime() < b.getTime() ? -1 : a.getTime() > b.getTime() ? 1 : 0
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a < b ? -1 : 1
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return a < b ? -1 : 1
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return a === b ? 0 : a ? 1 : -1
  }

  const sa = String(a)
  const sb = String(b)
  return sa < sb ? -1 : sa > sb ? 1 : 0
}

// ─── Filter engine ────────────────────────────────────────────────────────────

function toComparable(value: unknown): number | string | null {
  if (typeof value === 'number') return Number.isNaN(value) ? null : value
  if (typeof value === 'string') return value
  if (value instanceof Date) return value.getTime()
  return null
}

function compareOrdered(fieldValue: unknown, target: unknown): number | null {
  if (fieldValue instanceof Date && typeof target === 'string') {
    const parsed = Date.parse(target)
    if (Number.isNaN(parsed)) return null
    const t = fieldValue.getTime()
    return t === parsed ? 0 : t < parsed ? -1 : 1
  }
  if (typeof fieldValue === 'string' && target instanceof Date) {
    const parsed = Date.parse(fieldValue)
    if (Number.isNaN(parsed)) return null
    const t = target.getTime()
    return parsed === t ? 0 : parsed < t ? -1 : 1
  }
  const a = toComparable(fieldValue)
  const b = toComparable(target)
  if (a === null || b === null || typeof a !== typeof b) return null
  return a === b ? 0 : a < b ? -1 : 1
}

function applyOp(
  fieldValue: unknown,
  op: FilterOperator,
  value: Primitive | Primitive[] | RegExp
): boolean {
  const fv = fieldValue as Primitive

  switch (op) {
    case 'eq':
      return fv === value
    case 'neq':
      return fv !== value
    case 'gt': {
      const cmp = compareOrdered(fieldValue, value)
      return cmp !== null && cmp > 0
    }
    case 'gte': {
      const cmp = compareOrdered(fieldValue, value)
      return cmp !== null && cmp >= 0
    }
    case 'lt': {
      const cmp = compareOrdered(fieldValue, value)
      return cmp !== null && cmp < 0
    }
    case 'lte': {
      const cmp = compareOrdered(fieldValue, value)
      return cmp !== null && cmp <= 0
    }
    case 'in':
      return Array.isArray(value) && value.includes(fv)
    case 'nin':
      return Array.isArray(value) && !value.includes(fv)
    case 'contains':
      return typeof fv === 'string' && typeof value === 'string' && fv.includes(value)
    case 'icontains':
      return (
        typeof fv === 'string' &&
        typeof value === 'string' &&
        fv.toLowerCase().includes(value.toLowerCase())
      )
    case 'startsWith':
      return typeof fv === 'string' && typeof value === 'string' && fv.startsWith(value)
    case 'istartsWith':
      return (
        typeof fv === 'string' &&
        typeof value === 'string' &&
        fv.toLowerCase().startsWith(value.toLowerCase())
      )
    case 'endsWith':
      return typeof fv === 'string' && typeof value === 'string' && fv.endsWith(value)
    case 'iendsWith':
      return (
        typeof fv === 'string' &&
        typeof value === 'string' &&
        fv.toLowerCase().endsWith(value.toLowerCase())
      )
    case 'regex': {
      if (typeof fv !== 'string') return false
      if (value instanceof RegExp) return value.test(fv)
      if (typeof value === 'string') {
        try {
          return new RegExp(value).test(fv)
        } catch {
          return false
        }
      }
      return false
    }
    case 'exists': {
      const exists = fieldValue !== undefined && fieldValue !== null
      return value ? exists : !exists
    }
    case 'arrayContains':
      return Array.isArray(fieldValue) && fieldValue.includes(value)
    default:
      return false
  }
}

/**
 * Filters an array of documents against a list of `FilterCondition`s.
 * All conditions are AND-ed together.
 */
export function applyFilters<T extends object>(
  docs: Document<T>[],
  conditions: FilterCondition<T>[]
): Document<T>[] {
  return docs.filter((doc) =>
    conditions.every((cond) => {
      const val = getNestedValue(doc, cond.field as string)
      return applyOp(val, cond.op, cond.value)
    })
  )
}

// ─── Schema validation ────────────────────────────────────────────────────────

function matchesFieldType(value: unknown, expected: FieldType): boolean {
  switch (expected) {
    case 'string':
    case 'id':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && !Number.isNaN(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'date':
      if (value instanceof Date) return !Number.isNaN(value.getTime())
      if (typeof value === 'string') return !Number.isNaN(Date.parse(value))
      return false
    case 'array':
      return Array.isArray(value)
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value)
    default:
      return true
  }
}

/**
 * Validates a document's fields against a `Schema`.
 * Throws `ValidationError` if any required field is missing, has the wrong type,
 * or fails its custom `validate` callback.
 */
export function validateDocument<T extends object>(
  collectionName: string,
  data: Record<string, unknown>,
  schema?: Schema<T>
): void {
  if (!schema?.fields) return

  const issues: ValidationIssue[] = []

  for (const [field, rawDef] of Object.entries(schema.fields)) {
    const def = rawDef as FieldDefinition | undefined
    if (!def) continue

    const val = data[field]

    if (val === undefined || val === null) {
      if (def.required) {
        issues.push({ field, message: 'is required' })
      }
      continue
    }

    if (!matchesFieldType(val, def.type)) {
      issues.push({ field, message: `expected type "${def.type}"` })
      continue
    }

    if (def.validate) {
      const verdict = def.validate(val)
      if (verdict === false) {
        issues.push({ field, message: 'failed custom validation' })
      } else if (typeof verdict === 'string') {
        issues.push({ field, message: verdict })
      }
    }
  }

  if (issues.length > 0) {
    throw new ValidationError(collectionName, issues)
  }
}
