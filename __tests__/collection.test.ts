import { RealDB } from '../src/database'
import { MemoryAdapter } from '../src/adapters/memory.adapter'
import type { Document } from '../src/types'

// ─── Fixtures ─────────────────────────────────────────────────────────────────

interface Task {
  title: string
  done: boolean
  priority?: number
}

async function makeDB(): Promise<RealDB> {
  const db = new RealDB({ name: 'test', adapter: new MemoryAdapter() })
  await db.open()
  return db
}

// ─── RealDB ───────────────────────────────────────────────────────────────────

describe('RealDB', () => {
  it('opens and reports isOpen', async () => {
    const db = await makeDB()
    expect(db.isOpen).toBe(true)
    expect(db.name).toBe('test')
    expect(db.adapterName).toBe('memory')
    await db.close()
    expect(db.isOpen).toBe(false)
  })

  it('returns the same collection instance on repeated calls', async () => {
    const db = await makeDB()
    const a = db.collection<Task>('tasks')
    const b = db.collection<Task>('tasks')
    expect(a).toBe(b)
    await db.close()
  })

  it('lists registered collection names', async () => {
    const db = await makeDB()
    db.collection<Task>('tasks')
    db.collection<Task>('notes')
    expect(db.collectionNames).toEqual(expect.arrayContaining(['tasks', 'notes']))
    await db.close()
  })
})

// ─── Collection — CRUD ────────────────────────────────────────────────────────

describe('Collection — CRUD', () => {
  let db: RealDB

  beforeEach(async () => {
    db = await makeDB()
  })

  afterEach(async () => {
    await db.close()
  })

  it('inserts a document and returns it with metadata', async () => {
    const tasks = db.collection<Task>('tasks')
    const doc = await tasks.insert({ title: 'Hello', done: false })

    expect(doc.id).toBeDefined()
    expect(doc.createdAt).toBeDefined()
    expect(doc.updatedAt).toBeDefined()
    expect(doc.title).toBe('Hello')
    expect(doc.done).toBe(false)
  })

  it('findById returns the document', async () => {
    const tasks = db.collection<Task>('tasks')
    const inserted = await tasks.insert({ title: 'Find me', done: false })
    const found = await tasks.findById(inserted.id)

    expect(found).not.toBeNull()
    expect(found!.id).toBe(inserted.id)
    expect(found!.title).toBe('Find me')
  })

  it('findById returns null for unknown id', async () => {
    const tasks = db.collection<Task>('tasks')
    const found = await tasks.findById('does-not-exist')
    expect(found).toBeNull()
  })

  it('findAll returns all documents', async () => {
    const tasks = db.collection<Task>('tasks')
    await tasks.insertMany([
      { title: 'A', done: false },
      { title: 'B', done: true },
      { title: 'C', done: false },
    ])
    const all = await tasks.findAll()
    expect(all).toHaveLength(3)
  })

  it('updates a document partially', async () => {
    const tasks = db.collection<Task>('tasks')
    const doc = await tasks.insert({ title: 'Original', done: false })
    await new Promise((r) => setTimeout(r, 2)) // ensure updatedAt > createdAt
    const updated = await tasks.update(doc.id, { done: true })

    expect(updated).not.toBeNull()
    expect(updated!.done).toBe(true)
    expect(updated!.title).toBe('Original')
    expect(updated!.updatedAt > doc.updatedAt).toBe(true)
  })

  it('update returns null for missing doc', async () => {
    const tasks = db.collection<Task>('tasks')
    const result = await tasks.update('ghost', { done: true })
    expect(result).toBeNull()
  })

  it('deletes a document', async () => {
    const tasks = db.collection<Task>('tasks')
    const doc = await tasks.insert({ title: 'Delete me', done: false })
    const wasDeleted = await tasks.delete(doc.id)
    expect(wasDeleted).toBe(true)
    expect(await tasks.findById(doc.id)).toBeNull()
  })

  it('delete returns false for missing doc', async () => {
    const tasks = db.collection<Task>('tasks')
    expect(await tasks.delete('nope')).toBe(false)
  })

  it('count returns correct number', async () => {
    const tasks = db.collection<Task>('tasks')
    await tasks.insertMany([
      { title: 'A', done: false },
      { title: 'B', done: true },
    ])
    expect(await tasks.count()).toBe(2)
    expect(await tasks.count({ filter: [{ field: 'done', op: 'eq', value: true }] })).toBe(1)
  })
})

// ─── Collection — Queries ─────────────────────────────────────────────────────

describe('Collection — queries', () => {
  let db: RealDB

  beforeEach(async () => {
    db = await makeDB()
    const tasks = db.collection<Task>('tasks')
    await tasks.insertMany([
      { title: 'Alpha', done: false, priority: 1 },
      { title: 'Beta', done: true, priority: 2 },
      { title: 'Gamma', done: false, priority: 3 },
      { title: 'Delta', done: true, priority: 1 },
    ])
  })

  afterEach(async () => await db.close())

  it('filters with eq', async () => {
    const tasks = db.collection<Task>('tasks')
    const result = await tasks.find({ filter: [{ field: 'done', op: 'eq', value: true }] })
    expect(result).toHaveLength(2)
    expect(result.every((d) => d.done)).toBe(true)
  })

  it('filters with gt', async () => {
    const tasks = db.collection<Task>('tasks')
    const result = await tasks.find({ filter: [{ field: 'priority', op: 'gt', value: 1 }] })
    expect(result).toHaveLength(2)
  })

  it('filters with contains', async () => {
    const tasks = db.collection<Task>('tasks')
    const result = await tasks.find({ filter: [{ field: 'title', op: 'contains', value: 'lt' }] })
    expect(result).toHaveLength(1)
    expect(result[0].title).toBe('Delta')
  })

  it('sorts ascending', async () => {
    const tasks = db.collection<Task>('tasks')
    const result = await tasks.find({ sort: [{ field: 'priority', direction: 'asc' }] })
    const priorities = result.map((d) => d.priority)
    expect(priorities).toEqual([...priorities].sort((a, b) => (a ?? 0) - (b ?? 0)))
  })

  it('sorts descending', async () => {
    const tasks = db.collection<Task>('tasks')
    const result = await tasks.find({ sort: [{ field: 'priority', direction: 'desc' }] })
    const priorities = result.map((d) => d.priority!)
    for (let i = 0; i < priorities.length - 1; i++) {
      expect(priorities[i]).toBeGreaterThanOrEqual(priorities[i + 1])
    }
  })

  it('limit and offset work', async () => {
    const tasks = db.collection<Task>('tasks')
    const all = await tasks.find({ sort: [{ field: 'title', direction: 'asc' }] })
    const page = await tasks.find({
      sort:   [{ field: 'title', direction: 'asc' }],
      limit:  2,
      offset: 1,
    })
    // all = [Alpha, Beta, Delta, Gamma] asc; page[0] should be Beta (index 1)
    expect(page).toHaveLength(2)
    expect(page[0].id).toBe(all[1].id)
  })
})

// ─── Collection — Subscriptions ───────────────────────────────────────────────

describe('Collection — subscriptions', () => {
  let db: RealDB

  beforeEach(async () => {
    db = await makeDB()
  })

  afterEach(async () => await db.close())

  it('fires insert events', async () => {
    const tasks = db.collection<Task>('tasks')
    const events: string[] = []
    const sub = tasks.subscribe((e) => events.push(e.type))

    await tasks.insert({ title: 'Watch me', done: false })
    expect(events).toEqual(['insert'])

    sub.unsubscribe()
    await tasks.insert({ title: 'Silent', done: false })
    expect(events).toHaveLength(1)
  })

  it('fires update events with previous value', async () => {
    const tasks = db.collection<Task>('tasks')
    const doc = await tasks.insert({ title: 'Before', done: false })

    let capturedPrevious: Document<Task> | undefined

    const sub = tasks.subscribe((e) => {
      if (e.type === 'update') capturedPrevious = e.previous
    })

    await tasks.update(doc.id, { done: true })

    expect(capturedPrevious).toBeDefined()
    expect(capturedPrevious!.done).toBe(false)
    sub.unsubscribe()
  })

  it('fires delete events', async () => {
    const tasks = db.collection<Task>('tasks')
    const doc = await tasks.insert({ title: 'Bye', done: false })

    let deleted: Document<Task> | undefined
    const sub = tasks.subscribe((e) => {
      if (e.type === 'delete') deleted = e.document
    })

    await tasks.delete(doc.id)
    expect(deleted?.id).toBe(doc.id)
    sub.unsubscribe()
  })
})
