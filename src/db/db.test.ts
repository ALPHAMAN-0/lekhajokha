import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { balancesByParty } from '../domain/ledger'
import { adoptDeviceKhata } from './adopt'
import { buildBackup, parseBackup, restoreBackup } from './backup'
import { LOCAL_USER_ID, dbName, openDb, type KhataDB } from './database'
import {
  addCashEntry,
  addLedgerEntry,
  countPending,
  createLocalShop,
  createParty,
  deleteLedgerEntry,
  deleteParty,
  listCashEntries,
  listLedgerEntries,
  listParties,
  updateLedgerEntry,
} from './repo'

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
  for (const db of opened.splice(0)) {
    db.close()
    await Dexie.delete(db.name)
  }
})

describe('local khata', () => {
  it('marks every write as waiting for backup', async () => {
    const db = open('u1')
    await seed(db)
    // One person, two ledger entries and one cash entry. The shop is local, so it is not counted.
    expect((await countPending(db)).pending).toBe(4)
  })

  it('gives each account its own database', async () => {
    const first = open('u1')
    const second = open('u2')
    const { shop } = await seed(first)
    expect(await listParties(second, shop.id)).toEqual([])
  })

  it('hides deleted rows but keeps them for sync', async () => {
    const db = open('u1')
    const { shop, sale } = await seed(db)
    await deleteLedgerEntry(db, sale)
    expect((await listLedgerEntries(db, shop.id)).map((entry) => entry.id)).not.toContain(sale.id)
    const stored = await db.ledger_entries.get([shop.id, sale.id])
    expect(stored?.deleted_at).toBeTruthy()
    expect(stored?.edited_ms).toBeGreaterThan(sale.edited_ms)
  })

  it('deletes a person together with their entries', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    await deleteParty(db, karim)
    expect(await listParties(db, shop.id)).toEqual([])
    expect(await listLedgerEntries(db, shop.id)).toEqual([])
    // The cash book is separate and stays.
    expect(await listCashEntries(db, shop.id)).toHaveLength(1)
  })
})

describe('backup file', () => {
  it('survives being written to a file and read back', async () => {
    const db = open('u1')
    const { shop } = await seed(db)
    const backup = await buildBackup(db, shop)
    expect(parseBackup(JSON.stringify(backup))).toEqual(backup)
  })

  it('rejects files that are not backups', () => {
    expect(parseBackup('not json')).toBeNull()
    expect(parseBackup(JSON.stringify({ app: 'something-else', format: 1 }))).toBeNull()
    expect(
      parseBackup(
        JSON.stringify({
          app: 'lekhajokha',
          format: 1,
          exported_at: new Date().toISOString(),
          shop: { name: 'x', phone: '' },
          parties: [],
          ledger_entries: [{ id: 'nope', party_id: 'nope', direction: 'gave', amount_poisha: -5, entry_date: '2026-12-25', note: '', created_at: 'x', edited_ms: 1 }],
          cash_entries: [],
        }),
      ),
    ).toBeNull()
  })

  it('restores into an empty shop with the same balances', async () => {
    const source = open('u1')
    const { shop, karim } = await seed(source)
    const backup = await buildBackup(source, shop)

    const target = open('u2')
    const other = await createLocalShop(target, 'New phone')
    const changed = await restoreBackup(target, other.id, backup)

    expect(changed).toBe(4)
    expect(balancesByParty(await listLedgerEntries(target, other.id)).get(karim.id)).toBe(55_000)
    expect(await listCashEntries(target, other.id)).toHaveLength(1)
    // Restored rows must reach the cloud like anything typed by hand.
    expect((await countPending(target)).pending).toBe(4)
  })

  it('changes nothing when the same file is restored twice', async () => {
    const db = open('u1')
    const { shop } = await seed(db)
    const backup = await buildBackup(db, shop)
    expect(await restoreBackup(db, shop.id, backup)).toBe(0)
  })

  it('keeps a newer edit made after the backup', async () => {
    const db = open('u1')
    const { shop, sale } = await seed(db)
    const backup = await buildBackup(db, shop)
    await updateLedgerEntry(db, sale, { direction: 'gave', amount_poisha: 90_000, entry_date: sale.entry_date, note: 'Rice' })

    expect(await restoreBackup(db, shop.id, backup)).toBe(0)
    expect((await db.ledger_entries.get([shop.id, sale.id]))?.amount_poisha).toBe(90_000)
  })

  it('brings back what was deleted after the backup', async () => {
    const db = open('u1')
    const { shop, sale } = await seed(db)
    const backup = await buildBackup(db, shop)
    await deleteLedgerEntry(db, sale)

    expect(await restoreBackup(db, shop.id, backup)).toBe(1)
    const restored = await db.ledger_entries.get([shop.id, sale.id])
    expect(restored?.deleted_at).toBeNull()
    // It must win over the delete when the two meet in the cloud.
    expect(restored?.edited_ms).toBeGreaterThan(sale.edited_ms + 1)
  })
})

describe('khata from a copy of the app without accounts', () => {
  it('moves into the account that logs in, then the old database is removed', async () => {
    const old = open(LOCAL_USER_ID)
    const { karim } = await seed(old)
    old.close()

    const account = open('u1')
    const shop = await createLocalShop(account, 'Rahim Store')

    expect(await adoptDeviceKhata(account, shop.id)).toBe(4)
    expect(balancesByParty(await listLedgerEntries(account, shop.id)).get(karim.id)).toBe(55_000)
    expect(await Dexie.exists(dbName(LOCAL_USER_ID))).toBe(false)
    // Nothing more to move the next time the app opens.
    expect(await adoptDeviceKhata(account, shop.id)).toBe(0)
  })

  it('does nothing when the open database is that same device-only khata', async () => {
    const db = open(LOCAL_USER_ID)
    const { shop } = await seed(db)
    expect(await adoptDeviceKhata(db, shop.id)).toBe(0)
    expect(await listParties(db, shop.id)).toHaveLength(1)
  })
})
