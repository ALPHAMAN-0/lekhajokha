import { Dexie } from 'dexie'
import { storable } from '../domain/text'
import type { CashDirection, CashEntry, LedgerDirection, LedgerEntry, Party, PartyType, Shop } from '../domain/types'
import type { KhataDB } from './database'

/**
 * Every change to the khata goes through this file. Each write stamps the row
 * with an edit time and marks it as waiting for the cloud, in the same step,
 * so a change can never be saved without also being queued for sync.
 */

/** Difference between the server's clock and this device's, in milliseconds. */
let clockOffset = 0

export function setClockOffset(offset: number): void {
  clockOffset = Number.isFinite(offset) ? offset : 0
}

/** An edit time that always beats the version being edited, even if the device clock is wrong. */
export function nextEditTime(previous = 0): number {
  return Math.max(Math.round(Date.now() + clockOffset), previous + 1)
}

type Listener = () => void
const writeListeners = new Set<Listener>()

/** The sync scheduler listens here to learn that there is something new to push. */
export function onLocalWrite(listener: Listener): () => void {
  writeListeners.add(listener)
  return () => writeListeners.delete(listener)
}

function announceWrite(): void {
  for (const listener of writeListeners) listener()
}

/** For changes made outside this file, such as restoring a backup. */
export function notifyLocalWrite(): void {
  announceWrite()
}

function newId(): string {
  return crypto.randomUUID()
}

/** Text as it is stored: nothing the cloud cannot keep, single spaces, and cut by whole characters. */
export function clean(text: string, max: number): string {
  const tidy = storable(text).trim().replace(/\s+/g, ' ')
  // Array.from splits by character, not by half of one: an emoji at the limit is kept whole or dropped.
  return Array.from(tidy).slice(0, max).join('').trim()
}

/** A person or a shop needs a name that is still there after cleaning. */
function requiredName(text: string): string {
  const name = clean(text, 80)
  if (name === '') throw new Error('A name is required')
  return name
}

function fresh(shopId: string): Pick<Party, 'shop_id' | 'id' | 'created_at' | 'edited_ms' | 'deleted_at' | '_dirty'> {
  return {
    shop_id: shopId,
    id: newId(),
    created_at: new Date().toISOString(),
    edited_ms: nextEditTime(),
    deleted_at: null,
    _dirty: 1,
  }
}

/** A changed copy of a row: newer edit time, queued for sync, any old server error cleared. */
function touched<T extends { edited_ms: number; _dirty?: 1; _err?: string }>(row: T, patch: Partial<T>): T {
  const next = { ...row, ...patch, edited_ms: nextEditTime(row.edited_ms), _dirty: 1 as const }
  delete next._err
  return next
}

// ---------- Shop ----------

export async function saveShopLocal(db: KhataDB, shop: Shop): Promise<void> {
  await db.shops.put(shop)
}

export async function updateShop(db: KhataDB, shop: Shop, patch: { name: string; phone: string }): Promise<Shop> {
  const next: Shop = {
    ...shop,
    name: requiredName(patch.name),
    phone: clean(patch.phone, 20),
    edited_ms: nextEditTime(shop.edited_ms),
    _dirty: 1,
  }
  await db.shops.put(next)
  announceWrite()
  return next
}

/** Used only when the app runs without a cloud: the shop exists on this device alone. */
export async function createLocalShop(db: KhataDB, name: string): Promise<Shop> {
  const shop: Shop = {
    id: newId(),
    name: requiredName(name),
    phone: '',
    created_at: new Date().toISOString(),
    edited_ms: nextEditTime(),
    deleted_at: null,
  }
  await db.shops.put(shop)
  return shop
}

// ---------- Parties ----------

export interface PartyInput {
  type: PartyType
  name: string
  phone: string
  note: string
}

export async function createParty(db: KhataDB, shopId: string, input: PartyInput): Promise<Party> {
  const party: Party = {
    ...fresh(shopId),
    type: input.type,
    name: requiredName(input.name),
    phone: clean(input.phone, 20),
    note: clean(input.note, 500),
  }
  await db.parties.add(party)
  announceWrite()
  return party
}

export async function updateParty(db: KhataDB, party: Party, input: Omit<PartyInput, 'type'>): Promise<void> {
  await db.parties.put(
    touched(party, { name: requiredName(input.name), phone: clean(input.phone, 20), note: clean(input.note, 500) }),
  )
  announceWrite()
}

/** Marks a person as a favourite, or takes the mark away. It syncs like any other edit. */
export async function setFavorite(db: KhataDB, party: Party, favorite: boolean): Promise<void> {
  await db.parties.put(touched(party, { favorite }))
  announceWrite()
}

/** Deletes the party and every entry written under it. */
export async function deleteParty(db: KhataDB, party: Party): Promise<void> {
  const deletedAt = new Date().toISOString()
  await db.transaction('rw', db.parties, db.ledger_entries, async () => {
    const entries = await db.ledger_entries
      .where('[shop_id+party_id+entry_date]')
      .between([party.shop_id, party.id, Dexie.minKey], [party.shop_id, party.id, Dexie.maxKey])
      .toArray()
    await db.ledger_entries.bulkPut(
      entries.filter((entry) => !entry.deleted_at).map((entry) => touched(entry, { deleted_at: deletedAt })),
    )
    await db.parties.put(touched(party, { deleted_at: deletedAt }))
  })
  announceWrite()
}

/**
 * A live entry whose person is deleted is counted on no screen. It happens when
 * one device writes an entry while another deletes the person. Money must never
 * vanish like that, so the person comes back, together with the entries that
 * were deleted in the same step as them. The owner can delete the person again,
 * this time knowing about the entry. Returns how many people came back.
 */
export async function restoreHiddenEntries(db: KhataDB, shopId: string): Promise<number> {
  let restored = 0
  await db.transaction('rw', db.parties, db.ledger_entries, async () => {
    const [low, high] = shopRange(shopId)
    const deleted = (await db.parties.where('[shop_id+id]').between(low, high).toArray()).filter((party) => party.deleted_at)
    for (const party of deleted) {
      const entries = await db.ledger_entries
        .where('[shop_id+party_id+entry_date]')
        .between([shopId, party.id, Dexie.minKey], [shopId, party.id, Dexie.maxKey])
        .toArray()
      if (!entries.some((entry) => !entry.deleted_at)) continue
      // The same moment, whether it was written by this device or came back from the server in another spelling.
      const when = Date.parse(party.deleted_at ?? '')
      const together = entries.filter((entry) => entry.deleted_at && Date.parse(entry.deleted_at) === when)
      await db.ledger_entries.bulkPut(together.map((entry) => touched(entry, { deleted_at: null })))
      await db.parties.put(touched(party, { deleted_at: null }))
      restored += 1
    }
  })
  if (restored > 0) announceWrite()
  return restored
}

// ---------- Ledger entries ----------

export interface LedgerInput {
  party_id: string
  direction: LedgerDirection
  amount_poisha: number
  entry_date: string
  note: string
}

export async function addLedgerEntry(db: KhataDB, shopId: string, input: LedgerInput): Promise<LedgerEntry> {
  const entry: LedgerEntry = { ...fresh(shopId), ...input, note: clean(input.note, 500) }
  await db.ledger_entries.add(entry)
  announceWrite()
  return entry
}

export async function updateLedgerEntry(
  db: KhataDB,
  entry: LedgerEntry,
  input: Omit<LedgerInput, 'party_id'>,
): Promise<void> {
  await db.ledger_entries.put(touched(entry, { ...input, note: clean(input.note, 500) }))
  announceWrite()
}

export async function deleteLedgerEntry(db: KhataDB, entry: LedgerEntry): Promise<void> {
  await db.ledger_entries.put(touched(entry, { deleted_at: new Date().toISOString() }))
  announceWrite()
}

// ---------- Cash entries ----------

export interface CashInput {
  direction: CashDirection
  amount_poisha: number
  category: string
  entry_date: string
  note: string
}

export async function addCashEntry(db: KhataDB, shopId: string, input: CashInput): Promise<CashEntry> {
  const entry: CashEntry = { ...fresh(shopId), ...input, category: clean(input.category, 40), note: clean(input.note, 500) }
  await db.cash_entries.add(entry)
  announceWrite()
  return entry
}

export async function updateCashEntry(db: KhataDB, entry: CashEntry, input: CashInput): Promise<void> {
  await db.cash_entries.put(touched(entry, { ...input, category: clean(input.category, 40), note: clean(input.note, 500) }))
  announceWrite()
}

export async function deleteCashEntry(db: KhataDB, entry: CashEntry): Promise<void> {
  await db.cash_entries.put(touched(entry, { deleted_at: new Date().toISOString() }))
  announceWrite()
}

// ---------- Reads ----------

function shopRange(shopId: string): [[string, unknown], [string, unknown]] {
  return [
    [shopId, Dexie.minKey],
    [shopId, Dexie.maxKey],
  ]
}

export async function listParties(db: KhataDB, shopId: string): Promise<Party[]> {
  const [low, high] = shopRange(shopId)
  const rows = await db.parties.where('[shop_id+id]').between(low, high).toArray()
  return rows.filter((row) => !row.deleted_at)
}

export async function listLedgerEntries(db: KhataDB, shopId: string): Promise<LedgerEntry[]> {
  const [low, high] = shopRange(shopId)
  const rows = await db.ledger_entries.where('[shop_id+entry_date]').between(low, high).toArray()
  return rows.filter((row) => !row.deleted_at)
}

export async function listPartyEntries(db: KhataDB, shopId: string, partyId: string): Promise<LedgerEntry[]> {
  const rows = await db.ledger_entries
    .where('[shop_id+party_id+entry_date]')
    .between([shopId, partyId, Dexie.minKey], [shopId, partyId, Dexie.maxKey])
    .toArray()
  return rows.filter((row) => !row.deleted_at)
}

export async function listCashEntries(db: KhataDB, shopId: string): Promise<CashEntry[]> {
  const [low, high] = shopRange(shopId)
  const rows = await db.cash_entries.where('[shop_id+entry_date]').between(low, high).toArray()
  return rows.filter((row) => !row.deleted_at)
}

export interface RefusedRows {
  parties: Party[]
  ledger: (LedgerEntry & { partyName: string })[]
  cash: CashEntry[]
}

/** The rows the server refused and that can still be opened, so the owner can find each one and save it again. */
export async function listRefused(db: KhataDB): Promise<RefusedRows> {
  const refused = <T extends { _err?: string; deleted_at: string | null }>(rows: T[]) => rows.filter((row) => row._err && !row.deleted_at)
  const [parties, ledger, cash] = await Promise.all([
    db.parties.where('_dirty').equals(1).toArray(),
    db.ledger_entries.where('_dirty').equals(1).toArray(),
    db.cash_entries.where('_dirty').equals(1).toArray(),
  ])
  const named = await Promise.all(
    refused(ledger).map(async (entry) => ({ ...entry, partyName: (await db.parties.get([entry.shop_id, entry.party_id]))?.name ?? '' })),
  )
  return { parties: refused(parties), ledger: named, cash: refused(cash) }
}

/** How many rows are still waiting for the cloud, and how many the server refused. */
export async function countPending(db: KhataDB): Promise<{ pending: number; rejected: number }> {
  const [parties, ledger, cash, shops] = await Promise.all([
    db.parties.where('_dirty').equals(1).toArray(),
    db.ledger_entries.where('_dirty').equals(1).toArray(),
    db.cash_entries.where('_dirty').equals(1).toArray(),
    db.shops.where('_dirty').equals(1).count(),
  ])
  const rows = [...parties, ...ledger, ...cash]
  return { pending: rows.length + shops, rejected: rows.filter((row) => row._err).length }
}
