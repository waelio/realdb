/**
 * realdb — end-to-end tests
 *
 * These tests exercise the full public API as a consumer would use it:
 *   import { RealDB, ... } from 'realdb'
 *
 * No internals are imported — only the public barrel (src/index.ts).
 * Each scenario is a complete story: open → use → close.
 */

import {
  RealDB,
  MemoryAdapter,
  generateId,
  type Document,
  type ChangeEvent,
  type Subscription,
} from '../src/index'

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function openDB(name = 'e2e-db'): Promise<RealDB> {
  const db = new RealDB({ name, adapter: new MemoryAdapter() })
  await db.open()
  return db
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

// ─── Interfaces ───────────────────────────────────────────────────────────────

interface User {
  name: string
  email: string
  age: number
  role: 'admin' | 'user' | 'guest'
}

interface Post {
  title: string
  body: string
  authorId: string
  tags: string[]
  published: boolean
  views: number
}

interface Comment {
  postId: string
  authorId: string
  text: string
}

// ─── Scenario 1: Multi-collection blog ────────────────────────────────────────

describe('E2E — multi-collection blog scenario', () => {
  let db: RealDB

  beforeEach(async () => {
    db = await openDB('blog')
  })

  afterEach(async () => {
    await db.close()
  })

  it('creates users, posts, and comments; then queries relationships', async () => {
    const users = db.collection<User>('users')
    const posts = db.collection<Post>('posts')
    const comments = db.collection<Comment>('comments')

    // ── Seed users ──
    const alice = await users.insert({ name: 'Alice', email: 'alice@example.com', age: 30, role: 'admin' })
    const bob   = await users.insert({ name: 'Bob',   email: 'bob@example.com',   age: 25, role: 'user'  })
    const carol = await users.insert({ name: 'Carol', email: 'carol@example.com', age: 22, role: 'guest' })

    expect(await users.count()).toBe(3)

    // ── Seed posts ──
    const post1 = await posts.insert({
      title: 'Intro to realdb',
      body: 'realdb is a local-first database...',
      authorId: alice.id,
      tags: ['typescript', 'database'],
      published: true,
      views: 120,
    })

    await posts.insert({
      title: 'Draft post',
      body: 'Coming soon...',
      authorId: alice.id,
      tags: ['draft'],
      published: false,
      views: 0,
    })

    const post3 = await posts.insert({
      title: 'Bob writes too',
      body: 'Hello from Bob!',
      authorId: bob.id,
      tags: ['typescript', 'intro'],
      published: true,
      views: 42,
    })

    // ── Comments ──
    await comments.insertMany([
      { postId: post1.id, authorId: bob.id,   text: 'Great article!' },
      { postId: post1.id, authorId: carol.id, text: 'Very helpful, thanks.' },
      { postId: post3.id, authorId: alice.id, text: 'Nice one Bob.' },
    ])

    // ── Query: published posts sorted by views desc ──
    const published = await posts.find({
      filter: [{ field: 'published', op: 'eq', value: true }],
      sort:   [{ field: 'views', direction: 'desc' }],
    })

    expect(published).toHaveLength(2)
    expect(published[0].title).toBe('Intro to realdb')
    expect(published[1].title).toBe('Bob writes too')

    // ── Query: comments on post1 ──
    const post1Comments = await comments.find({
      filter: [{ field: 'postId', op: 'eq', value: post1.id }],
    })
    expect(post1Comments).toHaveLength(2)

    // ── Query: posts by Alice ──
    const alicePosts = await posts.find({
      filter: [{ field: 'authorId', op: 'eq', value: alice.id }],
    })
    expect(alicePosts).toHaveLength(2)

    // ── Query: admins by age ──
    const youngAdmins = await users.find({
      filter: [
        { field: 'role', op: 'eq', value: 'admin' },
        { field: 'age',  op: 'lte', value: 30 },
      ],
    })
    expect(youngAdmins).toHaveLength(1)
    expect(youngAdmins[0].name).toBe('Alice')

    // ── Verify collection isolation ──
    expect(db.collectionNames).toEqual(expect.arrayContaining(['users', 'posts', 'comments']))
  })
})

// ─── Scenario 2: Reactive live counter ───────────────────────────────────────

describe('E2E — reactive live counter', () => {
  it('accumulates events in correct order across insert/update/delete', async () => {
    const db = await openDB('reactive')
    const items = db.collection<{ label: string; count: number }>('items')

    const log: Array<{ type: string; label: string; count: number }> = []

    const sub: Subscription = items.subscribe((e: ChangeEvent<{ label: string; count: number }>) => {
      log.push({ type: e.type, label: e.document.label, count: e.document.count })
    })

    const a = await items.insert({ label: 'alpha', count: 0 })
    const b = await items.insert({ label: 'beta',  count: 10 })

    await items.update(a.id, { count: 1 })
    await items.update(b.id, { count: 11 })
    await items.delete(a.id)

    expect(log).toEqual([
      { type: 'insert', label: 'alpha', count: 0 },
      { type: 'insert', label: 'beta',  count: 10 },
      { type: 'update', label: 'alpha', count: 1 },
      { type: 'update', label: 'beta',  count: 11 },
      { type: 'delete', label: 'alpha', count: 1 },
    ])

    sub.unsubscribe()

    // After unsub, further writes must NOT appear in log
    await items.update(b.id, { count: 999 })
    expect(log).toHaveLength(5)

    await db.close()
  })
})

// ─── Scenario 3: Multiple independent subscribers ─────────────────────────────

describe('E2E — multiple subscribers', () => {
  it('all subscribers receive the same events independently', async () => {
    const db = await openDB('multi-sub')
    const tasks = db.collection<{ title: string; done: boolean }>('tasks')

    const received: Record<string, string[]> = { sub1: [], sub2: [], sub3: [] }

    const sub1 = tasks.subscribe((e) => received.sub1.push(`${e.type}:${e.document.title}`))
    const sub2 = tasks.subscribe((e) => received.sub2.push(`${e.type}:${e.document.title}`))
    const sub3 = tasks.subscribe((e) => received.sub3.push(`${e.type}:${e.document.title}`))

    const t = await tasks.insert({ title: 'Ship it', done: false })
    await tasks.update(t.id, { done: true })

    // Unsub sub2 before delete
    sub2.unsubscribe()
    await tasks.delete(t.id)

    expect(received.sub1).toEqual(['insert:Ship it', 'update:Ship it', 'delete:Ship it'])
    expect(received.sub2).toEqual(['insert:Ship it', 'update:Ship it'])      // missed delete
    expect(received.sub3).toEqual(['insert:Ship it', 'update:Ship it', 'delete:Ship it'])

    sub1.unsubscribe()
    sub3.unsubscribe()
    await db.close()
  })
})

// ─── Scenario 4: Pagination ───────────────────────────────────────────────────

describe('E2E — pagination', () => {
  it('pages through 50 records correctly', async () => {
    const db = await openDB('pagination')
    const records = db.collection<{ index: number; value: string }>('records')

    // Insert 50 records
    await records.insertMany(
      Array.from({ length: 50 }, (_, i) => ({ index: i, value: `item-${i}` }))
    )

    expect(await records.count()).toBe(50)

    // Collect pages of 10
    const pages: Document<{ index: number; value: string }>[][] = []
    for (let page = 0; page < 5; page++) {
      const result = await records.find({
        sort:   [{ field: 'index', direction: 'asc' }],
        limit:  10,
        offset: page * 10,
      })
      pages.push(result)
    }

    // Every page has 10 items
    pages.forEach((p) => expect(p).toHaveLength(10))

    // No overlap between pages
    const allIds = pages.flat().map((d) => d.id)
    const uniqueIds = new Set(allIds)
    expect(uniqueIds.size).toBe(50)

    // Items are in order
    const allIndexes = pages.flat().map((d) => d.index)
    expect(allIndexes).toEqual(Array.from({ length: 50 }, (_, i) => i))

    await db.close()
  })
})

// ─── Scenario 5: deleteMany and clear ────────────────────────────────────────

describe('E2E — bulk operations', () => {
  let db: RealDB

  beforeEach(async () => { db = await openDB('bulk') })
  afterEach(async () => { await db.close() })

  it('deleteMany removes matching documents only', async () => {
    const tasks = db.collection<{ title: string; done: boolean }>('tasks')

    await tasks.insertMany([
      { title: 'A', done: true  },
      { title: 'B', done: false },
      { title: 'C', done: true  },
      { title: 'D', done: false },
    ])

    const deleted = await tasks.deleteMany({
      filter: [{ field: 'done', op: 'eq', value: true }],
    })

    expect(deleted).toBe(2)
    expect(await tasks.count()).toBe(2)

    const remaining = await tasks.findAll()
    expect(remaining.every((t) => !t.done)).toBe(true)
  })

  it('clear wipes all documents', async () => {
    const tasks = db.collection<{ title: string; done: boolean }>('tasks')
    await tasks.insertMany([
      { title: 'X', done: false },
      { title: 'Y', done: true  },
    ])
    await tasks.clear()
    expect(await tasks.count()).toBe(0)
  })
})

// ─── Scenario 6: ID generation & uniqueness ──────────────────────────────────

describe('E2E — ID generation', () => {
  it('generates unique IDs for 1000 concurrent inserts', async () => {
    const db = await openDB('ids')
    const items = db.collection<{ v: number }>('items')

    const docs = await Promise.all(
      Array.from({ length: 1000 }, (_, i) => items.insert({ v: i }))
    )

    const ids = docs.map((d) => d.id)
    const unique = new Set(ids)
    expect(unique.size).toBe(1000)

    await db.close()
  })

  it('generateId() returns a valid UUID v4 format', () => {
    const id = generateId()
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
  })
})

// ─── Scenario 7: replace() ────────────────────────────────────────────────────

describe('E2E — replace', () => {
  it('fully replaces a document, preserving id and createdAt', async () => {
    const db = await openDB('replace')
    const products = db.collection<{ name: string; price: number; stock: number }>('products')

    const original = await products.insert({ name: 'Widget', price: 9.99, stock: 100 })

    // Wait 2ms to ensure updatedAt > createdAt
    await delay(2)
    const replaced = await products.replace(original.id, { name: 'Super Widget', price: 14.99, stock: 50 })

    expect(replaced).not.toBeNull()
    expect(replaced!.id).toBe(original.id)
    expect(replaced!.createdAt).toBe(original.createdAt)
    expect(replaced!.updatedAt > original.updatedAt).toBe(true)
    expect(replaced!.name).toBe('Super Widget')
    expect(replaced!.price).toBe(14.99)
    expect(replaced!.stock).toBe(50)

    await db.close()
  })
})

// ─── Scenario 8: Filter operators ─────────────────────────────────────────────

describe('E2E — all filter operators', () => {
  let db: RealDB

  interface Product { name: string; category: string; price: number; inStock: boolean }

  beforeEach(async () => {
    db = await openDB('filters')
    const p = db.collection<Product>('products')
    await p.insertMany([
      { name: 'Apple',  category: 'fruit',  price: 1.20, inStock: true  },
      { name: 'Banana', category: 'fruit',  price: 0.50, inStock: true  },
      { name: 'Carrot', category: 'veggie', price: 0.80, inStock: false },
      { name: 'Durian', category: 'fruit',  price: 15.0, inStock: true  },
      { name: 'Eggplant', category: 'veggie', price: 2.0, inStock: true },
    ])
  })

  afterEach(() => db.close())

  const products = () => db.collection<Product>('products')

  it('eq / neq', async () => {
    expect(await products().count({ filter: [{ field: 'category', op: 'eq',  value: 'fruit'  }] })).toBe(3)
    expect(await products().count({ filter: [{ field: 'category', op: 'neq', value: 'fruit'  }] })).toBe(2)
  })

  it('gt / gte / lt / lte', async () => {
    expect(await products().count({ filter: [{ field: 'price', op: 'gt',  value: 1.0  }] })).toBe(3)
    expect(await products().count({ filter: [{ field: 'price', op: 'gte', value: 1.20 }] })).toBe(3)
    expect(await products().count({ filter: [{ field: 'price', op: 'lt',  value: 1.0  }] })).toBe(2)
    expect(await products().count({ filter: [{ field: 'price', op: 'lte', value: 0.80 }] })).toBe(2)
  })

  it('in / nin', async () => {
    const r1 = await products().find({ filter: [{ field: 'name', op: 'in',  value: ['Apple', 'Carrot'] }] })
    expect(r1).toHaveLength(2)
    const r2 = await products().find({ filter: [{ field: 'name', op: 'nin', value: ['Apple', 'Carrot'] }] })
    expect(r2).toHaveLength(3)
  })

  it('contains / startsWith / endsWith', async () => {
    expect(await products().count({ filter: [{ field: 'name', op: 'contains',   value: 'an'  }] })).toBe(3) // Banana, Durian, Eggplant
    expect(await products().count({ filter: [{ field: 'name', op: 'startsWith', value: 'B'   }] })).toBe(1) // Banana
    expect(await products().count({ filter: [{ field: 'name', op: 'endsWith',   value: 'ant' }] })).toBe(1) // Eggplant
  })

  it('combined filters (AND)', async () => {
    const result = await products().find({
      filter: [
        { field: 'category', op: 'eq',  value: 'fruit' },
        { field: 'price',    op: 'lt',  value: 5.0     },
        { field: 'inStock',  op: 'eq',  value: true    },
      ],
    })
    expect(result).toHaveLength(2) // Apple, Banana
    expect(result.map((r) => r.name).sort()).toEqual(['Apple', 'Banana'])
  })
})
