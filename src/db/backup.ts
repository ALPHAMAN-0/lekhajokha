import { z } from 'zod'
import { isValidDay } from '../domain/dates'
import { MAX_POISHA } from '../domain/money'
import { storable } from '../domain/text'
import type { CashEntry, LedgerEntry, Party, Shop } from '../domain/types'
import type { KhataDB } from './database'
import { listCashEntries, listLedgerEntries, listParties, nextEditTime } from './repo'

/**
 * Backup files. A backup is a plain JSON file with every live person and entry
 * of one shop. Restoring never deletes anything: rows from the file are added
 * as ordinary edits, so they sync to the cloud like anything typed by hand.
 */

// The cloud writes ids in lower case. An id in capitals would come back as a second copy of the same row.
const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase())
const timestamp = z.string().max(40).refine((value) => !Number.isNaN(Date.parse(value)))
const day = z.string().refine(isValidDay)
const amount = z.number().int().min(1).max(MAX_POISHA)
// A file cannot claim an edit from the future: such a row would win against everything, for ever.
const editTime = z
  .number()
  .int()
  .min(1)
  .max(Number.MAX_SAFE_INTEGER)
  .transform((value) => Math.min(value, nextEditTime()))
// Text from a file is cleaned of characters the cloud database cannot store.
const text = (max: number) => z.string().max(max).transform(storable)
const personName = z.string().max(400).transform(storable).pipe(z.string().trim().min(1).max(80))

const partySchema = z.object({
  id: uuid,
  type: z.enum(['customer', 'supplier']),
  name: personName,
  phone: text(20),
  note: text(500),
  // Files written before favourites existed do not have this.
  favorite: z.boolean().optional(),
  created_at: timestamp,
  edited_ms: editTime,
})

const ledgerSchema = z.object({
  id: uuid,
  party_id: uuid,
  direction: z.enum(['gave', 'got']),
  amount_poisha: amount,
  entry_date: day,
  note: text(500),
  created_at: timestamp,
  edited_ms: editTime,
})

const cashSchema = z.object({
  id: uuid,
  direction: z.enum(['in', 'out']),
  amount_poisha: amount,
  category: text(40),
  note: text(500),
  entry_date: day,
  created_at: timestamp,
  edited_ms: editTime,
})

const backupSchema = z.object({
  app: z.literal('lekhajokha'),
  format: z.literal(1),
  exported_at: timestamp,
  shop: z.object({ name: z.string().max(80), phone: z.string().max(20) }),
  parties: z.array(partySchema).max(200_000),
  ledger_entries: z.array(ledgerSchema).max(2_000_000),
  cash_entries: z.array(cashSchema).max(2_000_000),
})

export type Backup = z.infer<typeof backupSchema>

export async function buildBackup(db: KhataDB, shop: Shop): Promise<Backup> {
  const [parties, ledger, cash] = await Promise.all([listParties(db, shop.id), listLedgerEntries(db, shop.id), listCashEntries(db, shop.id)])
  const liveParties = new Set(parties.map((party) => party.id))
  return {
    app: 'lekhajokha',
    format: 1,
    exported_at: new Date().toISOString(),
    shop: { name: shop.name, phone: shop.phone },
    parties: parties.map(({ id, type, name, phone, note, favorite, created_at, edited_ms }) => ({
      id, type, name, phone, note,
      // Written whenever the owner has chosen, yes or no: a star taken away must travel too.
      // A person never marked has nothing here, like a file from before favourites existed.
      ...(favorite !== undefined ? { favorite } : {}),
      created_at, edited_ms,
    })),
    ledger_entries: ledger
      .filter((entry) => liveParties.has(entry.party_id))
      .map(({ id, party_id, direction, amount_poisha, entry_date, note, created_at, edited_ms }) => ({
        id, party_id, direction, amount_poisha, entry_date, note, created_at, edited_ms,
      })),
    cash_entries: cash.map(({ id, direction, amount_poisha, category, note, entry_date, created_at, edited_ms }) => ({
      id, direction, amount_poisha, category, note, entry_date, created_at, edited_ms,
    })),
  }
}

/** Why a file was refused: made by a newer version of the app, or not a backup at all. */
export function backupProblem(text: string): 'newer' | 'invalid' {
  try {
    const raw = JSON.parse(text) as { app?: unknown; format?: unknown } | null
    return raw && raw.app === 'lekhajokha' && typeof raw.format === 'number' && raw.format > 1 ? 'newer' : 'invalid'
  } catch {
    return 'invalid'
  }
}

/** Reads a backup file. Returns null if the text is not a valid Lekhajokha backup. */
export function parseBackup(text: string): Backup | null {
  try {
    const result = backupSchema.safeParse(JSON.parse(text))
    return result.success ? result.data : null
  } catch {
    return null
  }
}

type Stored = { edited_ms: number; deleted_at: string | null }

/**
 * Decides what to do with one row from the file.
 * - Not on this device: add it, keeping its original edit time.
 * - Deleted on this device: bring it back, as a new edit.
 * - On this device and older than the file's copy: take the file's copy.
 * - Otherwise: keep what is here.
 */
function merge<T extends Stored>(local: T | undefined, incoming: T): T | null {
  if (!local) return { ...incoming, _dirty: 1 }
  if (local.deleted_at) return { ...incoming, edited_ms: nextEditTime(Math.max(local.edited_ms, incoming.edited_ms)), _dirty: 1 }
  if (incoming.edited_ms > local.edited_ms) return { ...incoming, _dirty: 1 }
  return null
}

/** What a restore does: rows that are new here, and rows already here that the file's copy replaces. */
export interface RestoreCount {
  added: number
  replaced: number
}

async function applyBackup(db: KhataDB, shopId: string, backup: Backup, write: boolean): Promise<RestoreCount> {
  const count: RestoreCount = { added: 0, replaced: 0 }
  const tally = (local: Stored | undefined) => {
    // A row that is live here and changes is a replacement: the owner must be told before it happens.
    if (local && !local.deleted_at) count.replaced += 1
    else count.added += 1
  }
  await db.transaction(write ? 'rw' : 'r', db.parties, db.ledger_entries, db.cash_entries, async () => {
    const knownParties = new Set<string>()

    for (const row of backup.parties) {
      const local = await db.parties.get([shopId, row.id])
      // A file from an older app does not say who is a favourite. That is no reason to take a star away.
      const incoming: Party = { ...row, favorite: row.favorite ?? local?.favorite ?? false, shop_id: shopId, deleted_at: null }
      const next = merge(local, incoming)
      if (next) {
        if (write) await db.parties.put(next)
        tally(local)
      }
      knownParties.add(row.id)
    }

    for (const row of backup.ledger_entries) {
      // An entry needs its person. Skip any whose person is neither in the file nor live on this device.
      if (!knownParties.has(row.party_id)) {
        const party = await db.parties.get([shopId, row.party_id])
        if (!party || party.deleted_at) continue
      }
      const incoming: LedgerEntry = { ...row, shop_id: shopId, deleted_at: null }
      const local = await db.ledger_entries.get([shopId, row.id])
      const next = merge(local, incoming)
      if (next) {
        if (write) await db.ledger_entries.put(next)
        tally(local)
      }
    }

    for (const row of backup.cash_entries) {
      const incoming: CashEntry = { ...row, shop_id: shopId, deleted_at: null }
      const local = await db.cash_entries.get([shopId, row.id])
      const next = merge(local, incoming)
      if (next) {
        if (write) await db.cash_entries.put(next)
        tally(local)
      }
    }
  })
  return count
}

/** What restoring this file would do to the open shop, without changing anything. */
export function previewRestore(db: KhataDB, shopId: string, backup: Backup): Promise<RestoreCount> {
  return applyBackup(db, shopId, backup, false)
}

/** Adds the backup's rows to the open shop. Returns how many rows were added or updated. */
export async function restoreBackup(db: KhataDB, shopId: string, backup: Backup): Promise<number> {
  const count = await applyBackup(db, shopId, backup, true)
  return count.added + count.replaced
}
