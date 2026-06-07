import type { Document, FilterCondition, FilterOperator, Primitive } from './types'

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

/** Shallow-safe deep clone via JSON round-trip (no functions / Dates as objects). */
export function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

// ─── Filter engine ────────────────────────────────────────────────────────────

function getNestedValue(obj: object, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc !== null && typeof acc === 'object' && key in acc) {
      return (acc as Record<string, unknown>)[key]
    }
    return undefined
  }, obj)
}

function applyOp(fieldValue: unknown, op: FilterOperator, value: Primitive | Primitive[]): boolean {
  const fv = fieldValue as Primitive

  switch (op) {
    case 'eq':
      return fv === value
    case 'neq':
      return fv !== value
    case 'gt':
      return typeof fv === 'number' && typeof value === 'number' && fv > value
    case 'gte':
      return typeof fv === 'number' && typeof value === 'number' && fv >= value
    case 'lt':
      return typeof fv === 'number' && typeof value === 'number' && fv < value
    case 'lte':
      return typeof fv === 'number' && typeof value === 'number' && fv <= value
    case 'in':
      return Array.isArray(value) && value.includes(fv as never)
    case 'nin':
      return Array.isArray(value) && !value.includes(fv as never)
    case 'contains':
      return typeof fv === 'string' && typeof value === 'string' && fv.includes(value)
    case 'startsWith':
      return typeof fv === 'string' && typeof value === 'string' && fv.startsWith(value)
    case 'endsWith':
      return typeof fv === 'string' && typeof value === 'string' && fv.endsWith(value)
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
