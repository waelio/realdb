export interface ValidationIssue {
  field: string
  message: string
}

/**
 * Thrown when a document fails runtime schema validation.
 */
export class ValidationError extends Error {
  readonly issues: ValidationIssue[]

  constructor(collectionName: string, issues: ValidationIssue[]) {
    const summary = issues.map((i) => `${i.field}: ${i.message}`).join('; ')
    super(`[realdb] Validation failed in collection "${collectionName}": ${summary}`)
    this.name = 'ValidationError'
    this.issues = issues
    Object.setPrototypeOf(this, new.target.prototype)
  }
}
