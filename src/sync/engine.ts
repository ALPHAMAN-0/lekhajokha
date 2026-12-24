import type { SupabaseClient } from '@supabase/supabase-js'
import type { Table } from 'dexie'
import { getMeta, setMeta, SYNCED_TABLES, type KhataDB } from '../db/database'
import { storable } from '../domain/text'
import { setClockOffset } from '../db/repo'
import type { Shop, SyncedTable, SyncFields } from '../domain/types'

/** Raised when the server needs a newer app than this one. */
export const SYNC_PROTOCOL = 1

const PUSH_BATCH = 200
const PULL_PAGE = 500
const MAX_ROUNDS = 100

export type SyncOutcome = 'ok' | 'offline' | 'auth' | 'error' | 'update'

type SyncRow = SyncFields & Record<string, unknown>

interface PushResult {
  table: string
  id: string
  status: 'applied' | 'lost' | 'rejected'
  row?: SyncRow | null
  error?: string
}

interface PushPayload {
  results: PushResult[]
  server_time: number
  min_client: number
}

interface PullPayload {
  rows: { table: string; row: SyncRow }[]
  next: number
  has_more: boolean
  server_time: number
  min_client: number
}

export interface SyncContext {
  db: KhataDB
  client: SupabaseClient
  userId: string
  shopId: string
}

function isSyncedTable(name: string): name is SyncedTable {
  return (SYNCED_TABLES as readonly string[]).includes(name)
}

function tableOf(db: KhataDB, name: SyncedTable): Table<SyncRow, [string, string]> {
  return db.table<SyncRow, [string, string]>(name)
}

/**
 * The row as the server should receive it: device-only fields removed, and text
 * cleaned of characters the database cannot store (one such character would
 * make the server refuse the whole batch, every time).
 */
function forServer(row: SyncRow): Record<string, unknown> {
  const { _dirty: _d, _err: _e, server_seq: _s, ...rest } = row
  void _d
  void _e
  void _s
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(rest)) out[key] = typeof value === 'string' ? storable(value) : value
  return out
}

function looksOffline(error: { message?: string; status?: number } | null): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  const message = error?.message ?? ''
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(message)
}

function looksLikeAuth(error: { code?: string; message?: string; status?: number } | null): boolean {
  if (!error) return false
  return (
    error.status === 401 || error.code === 'PGRST301' || error.code === '28000' || /jwt|not signed in/i.test(error.message ?? '')
  )
}

class SyncStop extends Error {
  outcome: SyncOutcome
  constructor(outcome: SyncOutcome) {
    super(outcome)
    this.outcome = outcome
  }
}

function stopFor(error: { code?: string; message?: string; status?: number } | null): SyncStop {
  if (looksOffline(error)) return new SyncStop('offline')
  if (looksLikeAuth(error)) return new SyncStop('auth')
  return new SyncStop('error')
}

/** Sends shop name changes and fetches the account's shops. */
async function syncShops({ db, client }: SyncContext): Promise<void> {
  const dirty = await db.shops.where('_dirty').equals(1).toArray()
  for (const shop of dirty) {
    const { error } = await client
      .from('shops')
      .update({ name: shop.name, phone: shop.phone, edited_ms: shop.edited_ms })
      .eq('id', shop.id)
      .lt('edited_ms', shop.edited_ms)
    if (error) throw stopFor(error)
    await db.transaction('rw', db.shops, async () => {
      const current = await db.shops.get(shop.id)
      if (current && current.edited_ms === shop.edited_ms) {
        const { _dirty: _d, ...saved } = current
        void _d
        await db.shops.put(saved)
      }
    })
  }

  const { data, error } = await client
    .from('shops')
    .select('id,name,phone,created_at,edited_ms,deleted_at')
    .is('deleted_at', null)
    .order('created_at')
  if (error) throw stopFor(error)
  await db.transaction('rw', db.shops, async () => {
    for (const remote of (data ?? []) as Shop[]) {
      const local = await db.shops.get(remote.id)
      if (!local?._dirty) await db.shops.put(remote)
    }
  })
}

/** Up to one batch of waiting rows. People come first, so an entry never arrives before its person. */
async function collectDirty(db: KhataDB, shopId: string): Promise<{ table: SyncedTable; row: SyncRow }[]> {
  const batch: { table: SyncedTable; row: SyncRow }[] = []
  for (const table of SYNCED_TABLES) {
    if (batch.length >= PUSH_BATCH) break
    const rows = await tableOf(db, table)
      .where('_dirty')
      .equals(1)
      .filter((row) => row.shop_id === shopId && !row._err)
      .limit(PUSH_BATCH - batch.length)
      .toArray()
    for (const row of rows) batch.push({ table, row })
  }
  return batch
}

async function push(context: SyncContext): Promise<void> {
  const { db, client, shopId } = context
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const batch = await collectDirty(db, shopId)
    if (batch.length === 0) return

    const { data, error } = await client.rpc('push_changes', {
      p_shop: shopId,
      p_rows: batch.map(({ table, row }) => ({ table, row: forServer(row) })),
    })
    if (error) throw stopFor(error)
    const payload = data as PushPayload
    if (payload.min_client > SYNC_PROTOCOL) throw new SyncStop('update')

    const sent = new Map(batch.map(({ table, row }) => [`${table}:${row.id}`, row.edited_ms]))
    let settled = 0
    await db.transaction('rw', db.parties, db.ledger_entries, db.cash_entries, async () => {
      for (const result of payload.results) {
        if (!isSyncedTable(result.table)) continue
        const table = tableOf(db, result.table)
        const local = await table.get([shopId, result.id])
        // If the row was edited again while this push was on its way, leave it
        // waiting: the next push sends the newer version.
        if (!local || local.edited_ms !== sent.get(`${result.table}:${result.id}`)) continue
        settled += 1
        if (result.status === 'rejected') {
          await table.put({ ...local, _err: result.error ?? 'rejected' })
        } else if (result.row) {
          await table.put(result.row)
        }
      }
    })
    // Nothing settled means every row changed under us; the next sync picks them up.
    if (settled === 0) return
  }
}

async function pull(context: SyncContext): Promise<void> {
  const { db, client, shopId } = context
  const cursorKey = `cursor:${shopId}`
  let cursor = (await getMeta<number>(db, cursorKey)) ?? 0

  for (let page = 0; page < MAX_ROUNDS * 10; page += 1) {
    const { data, error } = await client.rpc('pull_changes', { p_shop: shopId, p_after: cursor, p_limit: PULL_PAGE })
    if (error) throw stopFor(error)
    const payload = data as PullPayload
    if (payload.min_client > SYNC_PROTOCOL) throw new SyncStop('update')

    await db.transaction('rw', [db.parties, db.ledger_entries, db.cash_entries, db.meta], async () => {
      for (const item of payload.rows) {
        if (!isSyncedTable(item.table)) continue
        const table = tableOf(db, item.table)
        const local = await table.get([shopId, item.row.id])
        // Never overwrite a row that has unsent changes. Its own push decides who wins.
        // The one exception: an edit the server refused can never be sent, so a newer
        // version from another device replaces it.
        if (local?._dirty && !(local._err && item.row.edited_ms > local.edited_ms)) continue
        await table.put(item.row)
      }
      await db.meta.put({ key: cursorKey, value: payload.next })
    })

    cursor = payload.next
    const offset = payload.server_time - Date.now()
    setClockOffset(offset)
    await setMeta(db, 'clockOffset', offset)
    if (!payload.has_more) return
  }
}

/**
 * One full sync: shop details, then push what this device changed, then pull
 * what other devices changed. Safe to call at any time and to repeat.
 */
export async function runSync(context: SyncContext, options: { retryRejected?: boolean } = {}): Promise<SyncOutcome> {
  const { db, client, userId, shopId } = context
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline'

  try {
    const { data, error } = await client.auth.getSession()
    if (error) throw stopFor(error)
    // The open database must belong to the logged-in account, or nothing is sent.
    if (!data.session || data.session.user.id !== userId) return 'auth'

    if (options.retryRejected) {
      await db.transaction('rw', db.parties, db.ledger_entries, db.cash_entries, async () => {
        for (const name of SYNCED_TABLES) {
          const table = tableOf(db, name)
          const refused = await table.where('_dirty').equals(1).filter((row) => Boolean(row._err)).toArray()
          for (const row of refused) {
            const { _err: _e, ...rest } = row
            void _e
            await table.put(rest as SyncRow)
          }
        }
      })
    }

    await syncShops(context)
    await push(context)
    await pull(context)
    await setMeta(db, `firstPullDone:${shopId}`, true)
    await setMeta(db, 'lastSyncAt', Date.now())
    return 'ok'
  } catch (error) {
    if (error instanceof SyncStop) return error.outcome
    return looksOffline(error as { message?: string }) ? 'offline' : 'error'
  }
}
