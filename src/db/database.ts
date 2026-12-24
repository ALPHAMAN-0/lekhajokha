import { Dexie, type Table } from 'dexie'
import type { CashEntry, LedgerEntry, Party, Shop } from '../domain/types'

export interface MetaRow {
  key: string
  value: unknown
}

export type KhataDB = Dexie & {
  shops: Table<Shop, string>
  parties: Table<Party, [string, string]>
  ledger_entries: Table<LedgerEntry, [string, string]>
  cash_entries: Table<CashEntry, [string, string]>
  meta: Table<MetaRow, string>
}

/** The account id used by a copy of the app that was built without the cloud. */
export const LOCAL_USER_ID = 'local'

export function dbName(userId: string): string {
  return `lk_${userId}`
}

/**
 * One database per account. Two people who share a phone each get their own,
 * so one account can never read the other's khata.
 */
export function openDb(userId: string): KhataDB {
  const db = new Dexie(dbName(userId)) as KhataDB
  db.version(1).stores({
    shops: 'id, _dirty',
    parties: '[shop_id+id], [shop_id+type], _dirty',
    ledger_entries: '[shop_id+id], [shop_id+party_id+entry_date], [shop_id+entry_date], _dirty',
    cash_entries: '[shop_id+id], [shop_id+entry_date], _dirty',
    meta: 'key',
  })
  return db
}

export async function getMeta<T>(db: KhataDB, key: string): Promise<T | undefined> {
  const row = await db.meta.get(key)
  return row?.value as T | undefined
}

export async function setMeta(db: KhataDB, key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value })
}

export const SYNCED_TABLES = ['parties', 'ledger_entries', 'cash_entries'] as const
