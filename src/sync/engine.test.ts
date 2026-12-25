import 'fake-indexeddb/auto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Dexie } from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { getMeta, openDb, type KhataDB } from '../db/database'
import {
  addCashEntry,
  addLedgerEntry,
  countPending,
  createLocalShop,
  createParty,
  deleteParty,
  listCashEntries,
  listLedgerEntries,
  listParties,
  nextEditTime,
  setFavorite,
  setClockOffset,
  updateLedgerEntry,
} from '../db/repo'
import { balancesByParty } from '../domain/ledger'
import { runSync } from './engine'

const opened: KhataDB[] = []

function open(userId: string): KhataDB {
  const db = openDb(userId)
  opened.push(db)
  return db
}

async function seed(db: KhataDB) {
  const shop = await createLocalShop(db, 'Rahim Store')
  const karim = await createParty(db, shop.id, { type: 'customer', name: 'Karim', phone: '01712345678', note: '' })
  const sale = await addLedgerEntry(db, shop.id, { party_id: karim.id, direction: 'gave', amount_poisha: 75_000, entry_date: '2026-12-25', note: 'Rice' })
  const payment = await addLedgerEntry(db, shop.id, { party_id: karim.id, direction: 'got', amount_poisha: 20_000, entry_date: '2026-12-25', note: '' })
  const cash = await addCashEntry(db, shop.id, { direction: 'out', amount_poisha: 35_000, category: 'expense', note: 'Rent', entry_date: '2026-12-25' })
  return { shop, karim, sale, payment, cash }
}

afterEach(async () => {
  setClockOffset(0)
  for (const db of opened.splice(0)) {
    db.close()
    await Dexie.delete(db.name)
  }
})

type CloudRow = Record<string, unknown> & { id: string; edited_ms: number; server_seq: number }
interface PushArgs {
  p_shop: string
  p_rows: { table: string; row: CloudRow }[]
}
interface PullArgs {
  p_after: number
  p_limit: number
}

/** A stand-in for the cloud: keeps rows in memory, numbers every change, and lets the newest edit win. */
function fakeCloud(userId = 'u1') {
  const rows = new Map<string, { table: string; row: CloudRow }>()
  let seq = 0
  let clock = () => Date.now()
  const hooks: { duringPush?: () => Promise<void>; afterPush?: () => void; reject?: (row: CloudRow) => string | null; pushes: number } = { pushes: 0 }

  const put = (table: string, row: Record<string, unknown> & { id: string; edited_ms: number }): CloudRow => {
    seq += 1
    const stored = { ...row, server_seq: seq }
    rows.set(`${table}:${row.id}`, { table, row: stored })
    return stored
  }

  // Enough of the query builder for the shop row: every call chains, and awaiting it gives "nothing to do".
  const query: Record<string, unknown> = {}
  for (const name of ['update', 'eq', 'select', 'is', 'limit']) query[name] = () => query
  query.lt = async () => ({ error: null })
  query.order = async () => ({ data: [], error: null })
  query.maybeSingle = async () => ({ data: null, error: null })

  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: userId } } }, error: null }) },
    from: () => query,
    rpc: async (name: string, args: PushArgs & PullArgs) => {
      if (name === 'push_changes') {
        hooks.pushes += 1
        const during = hooks.duringPush
        hooks.duringPush = undefined
        await during?.()
        const results = args.p_rows.map(({ table, row }) => {
          // Like the real server: an entry is refused when its person is not there yet.
          const orphan = table === 'ledger_entries' && !rows.has(`parties:${String(row.party_id)}`)
          const error = orphan ? 'the person of this entry is not on the server' : hooks.reject?.(row)
          if (error) return { table, id: row.id, status: 'rejected', error }
          const old = rows.get(`${table}:${row.id}`)
          if (!old || row.edited_ms > old.row.edited_ms) return { table, id: row.id, status: 'applied', row: put(table, { ...row, shop_id: args.p_shop }) }
          return { table, id: row.id, status: old.row.edited_ms === row.edited_ms ? 'applied' : 'lost', row: old.row }
        })
        hooks.afterPush?.()
        return { data: { results, server_time: clock(), min_client: 1 }, error: null }
      }
      const changed = [...rows.values()].filter((item) => item.row.server_seq > args.p_after).sort((a, b) => a.row.server_seq - b.row.server_seq)
      const page = changed.slice(0, args.p_limit)
      return {
        data: { rows: page, next: page.at(-1)?.row.server_seq ?? args.p_after, has_more: changed.length > page.length, server_time: clock(), min_client: 1 },
        error: null,
      }
    },
  } as unknown as SupabaseClient

  return {
    client,
    rows,
    hooks,
    put,
    setClock: (next: () => number) => {
      clock = next
    },
  }
}

const base = { created_at: '2026-12-01T00:00:00.000Z', edited_ms: 1, deleted_at: null }

async function setUp() {
  const db = open('u1')
  const seeded = await seed(db)
  const cloud = fakeCloud()
  return { db, ...seeded, cloud, context: { db, client: cloud.client, userId: 'u1', shopId: seeded.shop.id } }
}

describe('sync', () => {
  it('sends everything and clears the waiting mark', async () => {
    const { db, context, cloud, shop } = await setUp()
    expect(await runSync(context)).toBe('ok')
    expect(cloud.rows.size).toBe(4)
    expect((await countPending(db)).pending).toBe(0)
    expect(await getMeta(db, `firstPullDone:${shop.id}`)).toBe(true)
  })

  it('never sends one account\'s khata under another login', async () => {
    const { db, context, cloud } = await setUp()
    expect(await runSync({ ...context, userId: 'other' })).toBe('auth')
    expect(cloud.rows.size).toBe(0)
    expect((await countPending(db)).pending).toBe(4)
  })

  it('sends a row again when it was changed while its push was on the way', async () => {
    const { db, context, cloud, sale, shop } = await setUp()
    cloud.hooks.duringPush = () => updateLedgerEntry(db, sale, { direction: 'gave', amount_poisha: 1, entry_date: '2026-12-25', note: '' })
    await runSync(context)
    expect(cloud.rows.get(`ledger_entries:${sale.id}`)?.row.amount_poisha).toBe(1)
    expect((await db.ledger_entries.get([shop.id, sale.id]))?.amount_poisha).toBe(1)
    expect((await countPending(db)).pending).toBe(0)
  })

  it('keeps refused rows, counts them, and sends them again only when asked', async () => {
    const { db, context, cloud, cash } = await setUp()
    cloud.hooks.reject = (row) => (row.id === cash.id ? 'nope' : null)
    await runSync(context)
    expect(await countPending(db)).toEqual({ pending: 1, rejected: 1 })
    cloud.hooks.reject = undefined
    await runSync(context)
    expect((await countPending(db)).pending).toBe(1)
    await runSync(context, { retryRejected: true })
    expect(await countPending(db)).toEqual({ pending: 0, rejected: 0 })
  })

  it('fetches more than one page and remembers how far it got', async () => {
    const { db, context, cloud, shop } = await setUp()
    for (let index = 0; index < 501; index += 1) {
      cloud.put('cash_entries', { ...base, shop_id: shop.id, id: `c${index}`, direction: 'in', amount_poisha: 1, category: 'sale', note: '', entry_date: '2026-12-25' })
    }
    await runSync(context)
    expect(await listCashEntries(db, shop.id)).toHaveLength(502)
    expect(await getMeta(db, `cursor:${shop.id}`)).toBe(505)
  })

  it('keeps changes waiting when the network fails, and does not call the khata fetched', async () => {
    const { db, context, shop } = await setUp()
    for (const message of ['TypeError: Failed to fetch', 'The request timed out']) {
      const client = { auth: context.client.auth, from: context.client.from, rpc: async () => ({ data: null, error: { message } }) } as unknown as SupabaseClient
      expect(await runSync({ ...context, client })).toBe('offline')
    }
    expect((await countPending(db)).pending).toBe(4)
    expect(await getMeta(db, `firstPullDone:${shop.id}`)).toBeUndefined()
  })

  it('lets a newer edit from another device win over an older one waiting here', async () => {
    const { db, context, cloud, sale, shop } = await setUp()
    await runSync(context)
    await updateLedgerEntry(db, sale, { direction: 'gave', amount_poisha: 1, entry_date: '2026-12-25', note: '' })
    cloud.put('ledger_entries', { ...cloud.rows.get(`ledger_entries:${sale.id}`)!.row, amount_poisha: 2, edited_ms: Date.now() + 60_000 })
    await runSync(context)
    expect((await db.ledger_entries.get([shop.id, sale.id]))?.amount_poisha).toBe(2)
    expect((await countPending(db)).pending).toBe(0)
  })

  it('brings a deleted person back when another device wrote an entry in their khata', async () => {
    const { db, context, cloud, shop, karim } = await setUp()
    await runSync(context)
    await deleteParty(db, (await db.parties.get([shop.id, karim.id]))!)
    // Another device, which has not heard of the delete, sells Karim something more.
    const extra = '99999999-9999-4999-8999-999999999999'
    cloud.put('ledger_entries', { ...base, shop_id: shop.id, id: extra, party_id: karim.id, direction: 'gave', amount_poisha: 9_000, entry_date: '2026-12-25', note: '', edited_ms: Date.now() + 5 })

    expect(await runSync(context)).toBe('ok')
    // The money is on screen again: the person, the old entries and the new one.
    expect((await listParties(db, shop.id)).map((person) => person.id)).toEqual([karim.id])
    expect(balancesByParty(await listLedgerEntries(db, shop.id)).get(karim.id)).toBe(55_000 + 9_000)
    // And the cloud has been told, so every other device sees the same.
    expect(cloud.rows.get(`parties:${karim.id}`)?.row.deleted_at).toBeNull()
    expect([...cloud.rows.values()].filter((item) => item.table === 'ledger_entries').every((item) => item.row.deleted_at === null)).toBe(true)
    expect((await countPending(db)).pending).toBe(0)
  })

  it('never lets the server hold a deleted person whose entries are still live, however long the khata', async () => {
    const { db, context, cloud, shop, karim } = await setUp()
    // A long khata: more entries than one push can carry.
    for (let i = 0; i < 230; i += 1) {
      await addLedgerEntry(db, shop.id, { party_id: karim.id, direction: 'gave', amount_poisha: 100, entry_date: '2026-12-25', note: '' })
    }
    await runSync(context)
    await deleteParty(db, (await db.parties.get([shop.id, karim.id]))!)

    // What another device would find if it fetched between two pushes. A deleted person with
    // live entries looks to it like an entry written behind the delete's back, and it would
    // bring the person back with only part of their khata.
    const halfDeleted: boolean[] = []
    cloud.hooks.afterPush = () => {
      const person = cloud.rows.get(`parties:${karim.id}`)?.row
      const live = [...cloud.rows.values()].some((item) => item.table === 'ledger_entries' && item.row.party_id === karim.id && item.row.deleted_at === null)
      halfDeleted.push(Boolean(person?.deleted_at) && live)
    }
    expect(await runSync(context)).toBe('ok')
    expect(halfDeleted.length).toBeGreaterThan(1)
    expect(halfDeleted).not.toContain(true)
    // In the end the whole delete is there.
    expect(cloud.rows.get(`parties:${karim.id}`)?.row.deleted_at).not.toBeNull()
    expect([...cloud.rows.values()].filter((item) => item.table === 'ledger_entries').every((item) => item.row.deleted_at !== null)).toBe(true)
    expect(await countPending(db)).toMatchObject({ pending: 0, rejected: 0 })
  })

  it('still sends a person before their entries when the person was deleted before the server had them', async () => {
    const { db, context, cloud, shop, karim } = await setUp()
    await deleteParty(db, (await db.parties.get([shop.id, karim.id]))!)
    expect(await runSync(context)).toBe('ok')
    // Nothing was refused for want of its person.
    expect(await countPending(db)).toMatchObject({ pending: 0, rejected: 0 })
    expect(cloud.rows.get(`parties:${karim.id}`)?.row.deleted_at).not.toBeNull()
    expect([...cloud.rows.values()].filter((item) => item.table === 'ledger_entries')).toHaveLength(2)
  })

  it('sends a favourite to the cloud and takes one set on another device', async () => {
    const { db, context, cloud, shop, karim } = await setUp()
    await runSync(context)
    await setFavorite(db, (await db.parties.get([shop.id, karim.id]))!, true)
    expect(await runSync(context)).toBe('ok')
    expect(cloud.rows.get(`parties:${karim.id}`)?.row.favorite).toBe(true)
    // Sent and settled: the star is still on this device.
    expect(await db.parties.get([shop.id, karim.id])).toMatchObject({ favorite: true })
    expect((await countPending(db)).pending).toBe(0)

    // Another device takes the star away, later.
    const server = cloud.rows.get(`parties:${karim.id}`)!.row
    cloud.put('parties', { ...server, favorite: false, edited_ms: server.edited_ms + 10 })
    expect(await runSync(context)).toBe('ok')
    expect((await db.parties.get([shop.id, karim.id]))!.favorite).toBe(false)
  })

  it('learns the server\'s clock from a push too, so the next edit here is not older than the server thinks', async () => {
    const { context, cloud } = await setUp()
    // The device clock is five minutes slow.
    cloud.setClock(() => Date.now() + 300_000)
    await runSync(context)
    expect(nextEditTime()).toBeGreaterThan(Date.now() + 290_000)
  })
})
