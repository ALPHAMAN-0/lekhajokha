import { readdirSync, readFileSync } from 'node:fs'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

/**
 * Runs the real migration in an in-memory Postgres and checks the rules that
 * keep each shop private and the sync correct. The few things Supabase itself
 * provides (the two roles, auth.uid(), the users table and its habit of
 * granting everything in the public schema) are recreated below.
 */

const SUPABASE_STANDINS = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
`

const ALICE = '11111111-1111-4111-8111-111111111111'
const BOB = '22222222-2222-4222-8222-222222222222'

type Row = Record<string, unknown>
interface PushResult {
  table: string
  id: string
  status: 'applied' | 'lost' | 'rejected'
  row?: Row
  error?: string
}

let pg: PGlite
let counter = 0

/** A fresh, valid UUID for each test row. */
function uuid(): string {
  counter += 1
  return `aaaaaaaa-aaaa-4aaa-8aaa-${String(counter).padStart(12, '0')}`
}

/** Runs the callback the way PostgREST would: as one role, for one logged-in user, in one transaction. */
function as<T>(user: string | null, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return pg.transaction(async (tx) => {
    await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`)
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? ''])
    return fn(tx)
  })
}

async function ensureShop(user: string, name = 'Shop'): Promise<string> {
  return as(user, async (tx) => {
    const { rows } = await tx.query<{ shop: { id: string } }>('select public.ensure_shop($1) as shop', [name])
    return rows[0].shop.id
  })
}

async function push(user: string, shop: string, rows: { table: string; row: Row }[]) {
  return as(user, async (tx) => {
    const { rows: out } = await tx.query<{ r: { results: PushResult[]; server_time: number } }>(
      'select public.push_changes($1::uuid, $2::text::jsonb) as r',
      [shop, JSON.stringify(rows)],
    )
    return out[0].r
  })
}

async function pull(user: string, shop: string, after = 0, limit = 500) {
  return as(user, async (tx) => {
    const { rows } = await tx.query<{ r: { rows: { table: string; row: Row }[]; next: number; has_more: boolean } }>(
      'select public.pull_changes($1::uuid, $2::bigint, $3::integer) as r',
      [shop, after, limit],
    )
    return rows[0].r
  })
}

function party(overrides: Row = {}): { table: string; row: Row } {
  return {
    table: 'parties',
    row: { id: uuid(), type: 'customer', name: 'Karim', phone: '', note: '', created_at: new Date().toISOString(), edited_ms: 1000, deleted_at: null, ...overrides },
  }
}

function ledger(partyId: string, overrides: Row = {}): { table: string; row: Row } {
  return {
    table: 'ledger_entries',
    row: {
      id: uuid(), party_id: partyId, direction: 'gave', amount_poisha: 50_000, entry_date: '2026-12-25', note: '',
      created_at: new Date().toISOString(), edited_ms: 1000, deleted_at: null, ...overrides,
    },
  }
}

function cash(overrides: Row = {}): { table: string; row: Row } {
  return {
    table: 'cash_entries',
    row: {
      id: uuid(), direction: 'in', amount_poisha: 10_000, category: 'sale', note: '', entry_date: '2026-12-25',
      created_at: new Date().toISOString(), edited_ms: 1000, deleted_at: null, ...overrides,
    },
  }
}

async function historyCount(shop: string, reason: string): Promise<number> {
  const { rows } = await pg.query<{ n: number }>('select count(*)::int as n from public.row_history where shop_id = $1 and reason = $2', [shop, reason])
  return rows[0].n
}

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(SUPABASE_STANDINS)
  // Every migration, in the order of its number, the way a new project would run them.
  const folder = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync(new URL(file, folder), 'utf8'))
  }
  await pg.query('insert into auth.users (id) values ($1), ($2)', [ALICE, BOB])
}, 60_000)

describe('who can reach what', () => {
  it('gives a visitor who is not logged in nothing at all', async () => {
    for (const table of ['shops', 'parties', 'ledger_entries', 'cash_entries', 'row_history']) {
      await expect(as(null, (tx) => tx.query(`select * from public.${table}`))).rejects.toThrow(/permission denied/)
    }
    await expect(as(null, (tx) => tx.query(`select public.ensure_shop('x')`))).rejects.toThrow(/permission denied/)
    await expect(as(null, (tx) => tx.query(`select nextval('public.row_history_id_seq')`))).rejects.toThrow(/permission denied/)
  })

  it('creates one shop per account, however often it is asked', async () => {
    const first = await ensureShop(ALICE, 'Rahim Store')
    expect(await ensureShop(ALICE, 'Another name')).toBe(first)
    expect(await ensureShop(BOB, 'Bob Store')).not.toBe(first)
  })

  it('hides one account\'s shop and rows from another', async () => {
    const aliceShop = await ensureShop(ALICE)
    const bobShop = await ensureShop(BOB)
    const karim = party()
    expect((await push(ALICE, aliceShop, [karim, ledger(karim.row.id as string), cash()])).results.every((r) => r.status === 'applied')).toBe(true)

    await as(BOB, async (tx) => {
      expect((await tx.query('select id from public.shops')).rows).toEqual([{ id: bobShop }])
      for (const table of ['parties', 'ledger_entries', 'cash_entries', 'row_history']) {
        expect((await tx.query(`select * from public.${table} where shop_id = $1`, [aliceShop])).rows).toEqual([])
      }
    })
    await expect(push(BOB, aliceShop, [party()])).rejects.toThrow(/shop not found/)
    await expect(pull(BOB, aliceShop)).rejects.toThrow(/shop not found/)
  })

  it('refuses writing straight into another account\'s shop', async () => {
    const aliceShop = await ensureShop(ALICE)
    await expect(
      as(BOB, (tx) =>
        tx.query(`insert into public.parties (shop_id, id, type, name, edited_ms, server_seq) values ($1, $2, 'customer', 'x', 1, 0)`, [aliceShop, uuid()]),
      ),
    ).rejects.toThrow(/row-level security/)
    await as(BOB, async (tx) => {
      const changed = await tx.query(`update public.parties set name = 'hacked' where shop_id = $1`, [aliceShop])
      expect(changed.affectedRows).toBe(0)
    })
    await expect(as(BOB, (tx) => tx.query(`update public.shops set owner_id = $1 where owner_id = $2`, [BOB, ALICE]))).resolves.toMatchObject({ affectedRows: 0 })
  })

  it('ignores a shop id written inside a pushed row', async () => {
    const aliceShop = await ensureShop(ALICE)
    const bobShop = await ensureShop(BOB)
    const sneaky = party({ shop_id: aliceShop, name: 'Sneaky' })
    expect((await push(BOB, bobShop, [sneaky])).results[0].status).toBe('applied')
    const { rows } = await pg.query<{ shop_id: string }>('select shop_id from public.parties where id = $1', [sneaky.row.id])
    expect(rows).toEqual([{ shop_id: bobShop }])
  })

  it('stops an entry from pointing at a person in another shop, without failing the rest of the batch', async () => {
    const aliceShop = await ensureShop(ALICE)
    const bobShop = await ensureShop(BOB)
    const alicePerson = party()
    await push(ALICE, aliceShop, [alicePerson])

    const fine = cash()
    const { results } = await push(BOB, bobShop, [ledger(alicePerson.row.id as string), fine])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'applied'])
  })

  it('lets nobody delete rows', async () => {
    const aliceShop = await ensureShop(ALICE)
    await expect(as(ALICE, (tx) => tx.query('delete from public.parties where shop_id = $1', [aliceShop]))).rejects.toThrow(/permission denied/)
  })
})

describe('sending changes', () => {
  it('numbers every change, so the trigger in the private schema runs for a logged-in user', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ server_seq: 999_999 })
    const { results } = await push(ALICE, shop, [person])
    expect(results[0].status).toBe('applied')
    const seq = results[0].row?.server_seq as number
    expect(seq).toBeGreaterThan(0)
    // A number sent by the device is ignored.
    expect(seq).toBeLessThan(999_999)
  })

  it('lets the newer edit win and keeps the replaced version', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ name: 'Old name', edited_ms: 1000 })
    await push(ALICE, shop, [person])
    const before = await historyCount(shop, 'replaced')

    const { results } = await push(ALICE, shop, [{ table: 'parties', row: { ...person.row, name: 'New name', edited_ms: 2000 } }])
    expect(results[0]).toMatchObject({ status: 'applied', row: { name: 'New name', edited_ms: 2000 } })
    expect(await historyCount(shop, 'replaced')).toBe(before + 1)
  })

  it('turns down an older edit, returns the server\'s copy and keeps the loser', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ name: 'Current', edited_ms: 5000 })
    await push(ALICE, shop, [person])
    const before = await historyCount(shop, 'lost')

    const { results } = await push(ALICE, shop, [{ table: 'parties', row: { ...person.row, name: 'Stale', edited_ms: 4000 } }])
    expect(results[0]).toMatchObject({ status: 'lost', row: { name: 'Current' } })
    expect(await historyCount(shop, 'lost')).toBe(before + 1)
  })

  it('treats the same edit sent twice as done, with no history', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ edited_ms: 3000 })
    const entry = ledger(person.row.id as string, { edited_ms: 3000, deleted_at: '2026-12-25T10:00:00.000Z' })
    await push(ALICE, shop, [person, entry])
    const before = (await historyCount(shop, 'lost')) + (await historyCount(shop, 'replaced'))

    const { results } = await push(ALICE, shop, [person, entry])
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied'])
    expect((await historyCount(shop, 'lost')) + (await historyCount(shop, 'replaced'))).toBe(before)
  })

  it('keeps the server\'s copy when a different edit carries the very same time, and saves the other', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ name: 'First', edited_ms: 7000 })
    await push(ALICE, shop, [person])
    const before = await historyCount(shop, 'lost')

    const { results } = await push(ALICE, shop, [{ table: 'parties', row: { ...person.row, name: 'Second' } }])
    expect(results[0]).toMatchObject({ status: 'lost', row: { name: 'First' } })
    expect(await historyCount(shop, 'lost')).toBe(before + 1)
  })

  it('refuses a row with no edit time instead of treating it as newest', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ name: 'Kept', edited_ms: 1000 })
    await push(ALICE, shop, [person])

    const { edited_ms: _dropped, ...withoutTime } = person.row
    const { results } = await push(ALICE, shop, [{ table: 'parties', row: { ...withoutTime, name: 'Overwrite' } }])
    expect(results[0].status).toBe('rejected')
    const { rows } = await pg.query<{ name: string }>('select name from public.parties where id = $1', [person.row.id])
    expect(rows[0].name).toBe('Kept')
  })

  it('pulls an edit time from the future back to the server\'s clock', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ edited_ms: Date.now() + 86_400_000 })
    const { results, server_time } = await push(ALICE, shop, [person])
    expect(results[0].row?.edited_ms).toBeLessThanOrEqual(server_time)
  })

  it('refuses amounts and dates that make no sense', async () => {
    const shop = await ensureShop(ALICE)
    const person = party()
    await push(ALICE, shop, [person])
    const id = person.row.id as string

    const { results } = await push(ALICE, shop, [
      ledger(id, { amount_poisha: 0 }),
      ledger(id, { amount_poisha: 1_000_000_000_001 }),
      ledger(id, { entry_date: 'infinity' }),
      ledger(id, { entry_date: '1999-12-31' }),
      ledger(id, { direction: 'sideways' }),
      cash({ entry_date: '2101-01-01' }),
      cash({ deleted_at: 'infinity' }),
      party({ name: '' }),
      { table: 'shops', row: { id: uuid(), edited_ms: 1 } },
      ledger(id),
    ])
    expect(results.map((r) => r.status)).toEqual([...Array(9).fill('rejected'), 'applied'])
  })

  it('replaces a broken creation time with the server\'s', async () => {
    const shop = await ensureShop(ALICE)
    const { results } = await push(ALICE, shop, [party({ created_at: '1970-01-01T00:00:00.000Z' }), party({ created_at: 'infinity' })])
    for (const result of results) {
      expect(result.status).toBe('applied')
      expect(Date.parse(result.row?.created_at as string)).toBeGreaterThan(Date.now() - 60_000)
    }
  })

  it('refuses more than 200 rows at once', async () => {
    const shop = await ensureShop(ALICE)
    await expect(push(ALICE, shop, Array.from({ length: 201 }, () => cash()))).rejects.toThrow(/too many rows/)
  })
})

describe('limits', () => {
  it('fails the whole push for a fault that is not the row\'s, instead of calling the row refused', async () => {
    const shop = await ensureShop(ALICE)
    const person = party()
    // A database in read-only mode (a paused or recovering project) cannot take any row.
    const attempt = pg.transaction(async (tx) => {
      await tx.exec('set local role authenticated')
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [ALICE])
      await tx.exec('set transaction read only')
      return tx.query('select public.push_changes($1::uuid, $2::text::jsonb) as r', [shop, JSON.stringify([person])])
    })
    await expect(attempt).rejects.toThrow(/read-only/)
    // The device keeps the row and sends it again; then it goes in.
    const { results } = await push(ALICE, shop, [person])
    expect(results[0].status).toBe('applied')
  })

  it('refuses a row that is too large and keeps none of it, not even as a lost edit', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ name: 'Real', edited_ms: 9000 })
    await push(ALICE, shop, [person])
    const before = (await historyCount(shop, 'lost')) + (await historyCount(shop, 'replaced'))

    const stuffed = { table: 'parties', row: { ...person.row, edited_ms: 8000, junk: 'x'.repeat(7000) } }
    const { results } = await push(ALICE, shop, [stuffed, party({ name: 'Next in the batch' })])
    expect(results[0]).toMatchObject({ status: 'rejected', error: expect.stringMatching(/too large/) })
    expect(results[1].status).toBe('applied')
    expect((await historyCount(shop, 'lost')) + (await historyCount(shop, 'replaced'))).toBe(before)
  })

  it('takes the longest row the app can write', async () => {
    const shop = await ensureShop(ALICE)
    // 80 and 500 characters of four bytes each: the most a name and a note can weigh.
    const { results } = await push(ALICE, shop, [party({ name: '😀'.repeat(80), note: '😀'.repeat(500), phone: '0'.repeat(20) })])
    expect(results[0].status).toBe('applied')
  })

  it('refuses an oversized history row written straight into the table', async () => {
    const shop = await ensureShop(ALICE)
    const insert = (size: number) =>
      as(ALICE, (tx) =>
        tx.query(`insert into public.row_history (shop_id, table_name, row_id, old_row, reason) values ($1, 'parties', $2, $3::text::jsonb, 'lost')`, [
          shop,
          uuid(),
          JSON.stringify({ junk: 'x'.repeat(size) }),
        ]),
      )
    await expect(insert(9000)).rejects.toThrow(/row_history_old_row_size/)
    await expect(insert(100)).resolves.toBeDefined()
  })

  it('lets the database itself refuse a second live shop for one account', async () => {
    await ensureShop(ALICE)
    const second = as(ALICE, (tx) => tx.query(`insert into public.shops (name, edited_ms) values ('Second shop', 1)`))
    await expect(second).rejects.toThrow(/shops_one_live_per_owner/)
  })

  const step = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8')

  it('can be run twice in a row on a database that has not had the later steps', async () => {
    const fresh = new PGlite()
    await fresh.exec(SUPABASE_STANDINS)
    await fresh.exec(step('0001_init.sql'))
    await fresh.exec(step('0002_limits.sql'))
    await expect(fresh.exec(step('0002_limits.sql'))).resolves.toBeDefined()
    await fresh.close()
  }, 60_000)

  it('refuses to run again after the favourites step, instead of quietly undoing it', async () => {
    await expect(pg.exec(step('0002_limits.sql'))).rejects.toThrow(/do not run 0002_limits\.sql again/)
    // The newest step can be run again, and stars are still saved afterwards.
    await expect(pg.exec(step('0003_favorite.sql'))).resolves.toBeDefined()
    const shop = await ensureShop(ALICE)
    const { results } = await push(ALICE, shop, [party({ favorite: true })])
    expect(results[0].row).toMatchObject({ favorite: true })
  })
})

describe('fetching changes', () => {
  it('returns every change exactly once, in order, page by page', async () => {
    // A user of their own, so earlier tests do not add rows here.
    const carol = '33333333-3333-4333-8333-333333333333'
    await pg.query('insert into auth.users (id) values ($1)', [carol])
    const shop = await ensureShop(carol)

    const person = party()
    const id = person.row.id as string
    const sent = [person, ledger(id), cash(), ledger(id), cash(), cash(), ledger(id)]
    await push(carol, shop, sent)

    const seen: string[] = []
    const numbers: number[] = []
    let cursor = 0
    for (let page = 0; page < 10; page += 1) {
      const result = await pull(carol, shop, cursor, 3)
      for (const item of result.rows) {
        seen.push(item.row.id as string)
        numbers.push(item.row.server_seq as number)
      }
      expect(result.rows.length).toBeLessThanOrEqual(3)
      cursor = result.next
      if (!result.has_more) break
    }

    expect(seen).toEqual(sent.map((item) => item.row.id))
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b))
    expect(new Set(numbers).size).toBe(sent.length)

    // Nothing new: an empty page, and the cursor stays where it was.
    expect(await pull(carol, shop, cursor, 3)).toMatchObject({ rows: [], next: cursor, has_more: false })

    // An edit shows up again under a higher number.
    await push(carol, shop, [{ table: 'parties', row: { ...person.row, name: 'Renamed', edited_ms: 2000 } }])
    const after = await pull(carol, shop, cursor, 3)
    expect(after.rows).toHaveLength(1)
    expect(after.rows[0].row).toMatchObject({ id, name: 'Renamed' })
    expect(after.next).toBeGreaterThan(cursor)
  })
})

describe('favourite', () => {
  it('keeps the mark with the person and gives it to every device', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ favorite: true })
    const { results } = await push(ALICE, shop, [person])
    expect(results[0]).toMatchObject({ status: 'applied', row: { favorite: true } })
    const fetched = (await pull(ALICE, shop)).rows.find((item) => item.row.id === person.row.id)
    expect(fetched?.row.favorite).toBe(true)
  })

  it('takes a new person from an app that does not know the mark as not a favourite', async () => {
    const shop = await ensureShop(ALICE)
    const { results } = await push(ALICE, shop, [party()])
    expect(results[0]).toMatchObject({ status: 'applied', row: { favorite: false } })
  })

  it('leaves the mark alone when an older app, which does not send it, edits the person', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ favorite: true, edited_ms: 1000 })
    await push(ALICE, shop, [person])
    const { favorite: _unknownToTheOldApp, ...old } = person.row
    void _unknownToTheOldApp
    const { results } = await push(ALICE, shop, [{ table: 'parties', row: { ...old, name: 'Renamed', edited_ms: 2000 } }])
    expect(results[0].row).toMatchObject({ name: 'Renamed', favorite: true })
  })

  it('takes the mark away when a newer edit says so, and not when an older one does', async () => {
    const shop = await ensureShop(ALICE)
    const person = party({ favorite: true, edited_ms: 5000 })
    await push(ALICE, shop, [person])
    const older = await push(ALICE, shop, [{ table: 'parties', row: { ...person.row, favorite: false, edited_ms: 4000 } }])
    expect(older.results[0]).toMatchObject({ status: 'lost', row: { favorite: true } })
    const newer = await push(ALICE, shop, [{ table: 'parties', row: { ...person.row, favorite: false, edited_ms: 6000 } }])
    expect(newer.results[0].row).toMatchObject({ favorite: false })
  })

  it('refuses a mark that is neither yes nor no, and only that row', async () => {
    const shop = await ensureShop(ALICE)
    const { results } = await push(ALICE, shop, [party({ favorite: 'perhaps' }), party({ name: 'Next in the batch' })])
    expect(results[0].status).toBe('rejected')
    expect(results[1].status).toBe('applied')
  })
})
