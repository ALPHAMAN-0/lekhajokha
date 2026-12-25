import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { balancesByParty } from '../domain/ledger'
import { MAX_POISHA } from '../domain/money'
import { adoptDeviceKhata } from './adopt'
import { backupProblem, buildBackup, parseBackup, previewRestore, restoreBackup } from './backup'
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
  listRefused,
  nextEditTime,
  restoreHiddenEntries,
  setFavorite,
  setClockOffset,
  updateLedgerEntry,
  updateParty,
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

/** Lets the clock move on, so that two steps do not share one millisecond. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

afterEach(async () => {
  setClockOffset(0)
  vi.useRealTimers()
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

describe('edit times and stored text', () => {
  it('gives an edit a time later than the version it replaces, whatever the clock says', () => {
    vi.useFakeTimers({ now: 1000 })
    expect(nextEditTime(5000)).toBe(5001)
    setClockOffset(10_000.4)
    expect(nextEditTime()).toBe(11_000)
    setClockOffset(Number.NaN)
    expect(nextEditTime()).toBe(1000)
  })

  it('cuts a long name by whole characters, never through the middle of one', async () => {
    const db = open('u1')
    const shop = await createLocalShop(db, 'S')
    const person = await createParty(db, shop.id, { type: 'customer', name: 'a'.repeat(79) + '😀', phone: '', note: '' })
    expect(person.name).not.toMatch(/\p{Surrogate}/u)
    expect(Array.from(person.name)).toHaveLength(80)
    const long = await createParty(db, shop.id, { type: 'customer', name: '😀'.repeat(200), phone: '', note: '' })
    expect(Array.from(long.name)).toHaveLength(80)
  })

  it('refuses a name with nothing in it that can be kept, so one bad row cannot spoil a backup', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    for (const name of ['', '   ', '\0', '\0 \0']) {
      await expect(createParty(db, shop.id, { type: 'customer', name, phone: '', note: '' })).rejects.toThrow()
      await expect(updateParty(db, karim, { name, phone: '', note: '' })).rejects.toThrow()
    }
    await expect(createLocalShop(open('u2'), '\0')).rejects.toThrow()
    expect(await listParties(db, shop.id)).toHaveLength(1)
    expect(parseBackup(JSON.stringify(await buildBackup(db, shop)))).not.toBeNull()
  })

  it('deletes a person together with their entries, and leaves everyone else alone', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    const other = await createParty(db, shop.id, { type: 'customer', name: 'B', phone: '', note: '' })
    await addLedgerEntry(db, shop.id, { party_id: other.id, direction: 'gave', amount_poisha: 1, entry_date: '2026-12-25', note: '' })
    await deleteParty(db, karim)
    expect((await listLedgerEntries(db, shop.id)).map((entry) => entry.party_id)).toEqual([other.id])
    const stored = await db.ledger_entries.toArray()
    expect(stored.filter((entry) => entry.party_id === karim.id).every((entry) => entry.deleted_at && entry._dirty === 1)).toBe(true)
  })
})

describe('an entry whose person is deleted', () => {
  it('brings the person back, with the entries that were deleted along with them', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    await deleteParty(db, karim)
    // What another device does when it has not yet heard of the delete.
    await addLedgerEntry(db, shop.id, { party_id: karim.id, direction: 'gave', amount_poisha: 9_000, entry_date: '2026-12-25', note: '' })
    expect(balancesByParty(await listLedgerEntries(db, shop.id)).get(karim.id)).toBe(9_000)
    expect(await listParties(db, shop.id)).toEqual([])

    expect(await restoreHiddenEntries(db, shop.id)).toBe(1)
    expect((await listParties(db, shop.id)).map((person) => person.id)).toEqual([karim.id])
    expect(balancesByParty(await listLedgerEntries(db, shop.id)).get(karim.id)).toBe(55_000 + 9_000)
    // Every row that came back is queued for the cloud, as an edit newer than the delete.
    const rows = [...(await db.parties.toArray()), ...(await db.ledger_entries.toArray())]
    expect(rows.every((row) => row._dirty === 1 && !row.deleted_at)).toBe(true)
    expect(await restoreHiddenEntries(db, shop.id)).toBe(0)
  })

  it('does not bring back an entry that was deleted on its own, before the person', async () => {
    const db = open('u1')
    const { shop, karim, payment } = await seed(db)
    await deleteLedgerEntry(db, payment)
    await tick()
    await deleteParty(db, karim)
    await addLedgerEntry(db, shop.id, { party_id: karim.id, direction: 'gave', amount_poisha: 9_000, entry_date: '2026-12-25', note: '' })
    expect(await restoreHiddenEntries(db, shop.id)).toBe(1)
    // The sale of 750 and the new 90 are back; the payment of 200 stays deleted.
    expect(balancesByParty(await listLedgerEntries(db, shop.id)).get(karim.id)).toBe(75_000 + 9_000)
  })

  it('leaves a deleted person alone when nothing live is left in their khata', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    await deleteParty(db, karim)
    expect(await restoreHiddenEntries(db, shop.id)).toBe(0)
    expect(await listParties(db, shop.id)).toEqual([])
  })

  it('matches a delete time whichever way the server spells it', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    await deleteParty(db, karim)
    const stored = (await db.parties.get([shop.id, karim.id]))!
    // The same moment, as Postgres writes it back.
    await db.parties.put({ ...stored, deleted_at: stored.deleted_at!.replace('Z', '+00:00') })
    await addLedgerEntry(db, shop.id, { party_id: karim.id, direction: 'gave', amount_poisha: 9_000, entry_date: '2026-12-25', note: '' })
    expect(await restoreHiddenEntries(db, shop.id)).toBe(1)
    expect(balancesByParty(await listLedgerEntries(db, shop.id)).get(karim.id)).toBe(55_000 + 9_000)
  })
})

describe('restore edges', () => {
  it('keeps the khata on the phone when the file has the same edit time', async () => {
    const db = open('u1')
    const { shop, sale } = await seed(db)
    const backup = await buildBackup(db, shop)
    await db.ledger_entries.put({ ...sale, amount_poisha: 1 })
    expect(await restoreBackup(db, shop.id, backup)).toBe(0)
    expect((await db.ledger_entries.get([shop.id, sale.id]))?.amount_poisha).toBe(1)
  })

  it('brings a deleted person back from a file, once', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    const backup = await buildBackup(db, shop)
    await deleteParty(db, karim)
    expect(await previewRestore(db, shop.id, backup)).toEqual({ added: 3, replaced: 0 })
    expect(await restoreBackup(db, shop.id, backup)).toBe(3)
    expect(await restoreBackup(db, shop.id, backup)).toBe(0)
    expect(balancesByParty(await listLedgerEntries(db, shop.id)).get(karim.id)).toBe(55_000)
  })

  it('changes nothing when an older file is restored over newer entries', async () => {
    const db = open('u1')
    const { shop, karim, sale } = await seed(db)
    const old = await buildBackup(db, shop)
    await updateParty(db, karim, { name: 'Karim Mia', phone: '', note: '' })
    await updateLedgerEntry(db, sale, { direction: 'gave', amount_poisha: 1, entry_date: '2026-12-25', note: '' })
    expect(await previewRestore(db, shop.id, old)).toEqual({ added: 0, replaced: 0 })
    expect(await restoreBackup(db, shop.id, old)).toBe(0)
    expect((await listParties(db, shop.id))[0]?.name).toBe('Karim Mia')
  })

  it('says beforehand how many entries a file would replace, and changes nothing until asked', async () => {
    const db = open('u1')
    const { shop, sale } = await seed(db)
    const backup = await buildBackup(db, shop)
    await tick()
    const edited = {
      ...backup,
      ledger_entries: backup.ledger_entries.map((entry) => (entry.id === sale.id ? { ...entry, amount_poisha: 1, edited_ms: entry.edited_ms + 1 } : entry)),
    }
    const file = parseBackup(JSON.stringify(edited))!
    expect(await previewRestore(db, shop.id, file)).toEqual({ added: 0, replaced: 1 })
    expect((await db.ledger_entries.get([shop.id, sale.id]))?.amount_poisha).toBe(75_000)
    expect(await restoreBackup(db, shop.id, file)).toBe(1)
    expect((await db.ledger_entries.get([shop.id, sale.id]))?.amount_poisha).toBe(1)
  })

  it('does not let a file claim an edit from the future', async () => {
    const db = open('u1')
    const { shop } = await seed(db)
    const backup = await buildBackup(db, shop)
    const far = Date.now() + 10 * 365 * 24 * 60 * 60 * 1000
    const file = parseBackup(JSON.stringify({ ...backup, ledger_entries: backup.ledger_entries.map((entry) => ({ ...entry, edited_ms: far })) }))!
    expect(file.ledger_entries.every((entry) => entry.edited_ms <= Date.now() + 1)).toBe(true)
  })

  it('reads ids written in capitals as the same rows, not as copies', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    const backup = await buildBackup(db, shop)
    const shouted = {
      ...backup,
      parties: backup.parties.map((person) => ({ ...person, id: person.id.toUpperCase() })),
      ledger_entries: backup.ledger_entries.map((entry) => ({ ...entry, id: entry.id.toUpperCase(), party_id: entry.party_id.toUpperCase() })),
    }
    const file = parseBackup(JSON.stringify(shouted))!
    expect(file.parties[0]?.id).toBe(karim.id)
    expect(await restoreBackup(db, shop.id, file)).toBe(0)
    expect(await db.parties.count()).toBe(1)
    expect(await db.ledger_entries.count()).toBe(2)
  })

  it('skips an entry whose person is in neither the file nor the khata', async () => {
    const db = open('u1')
    const { shop } = await seed(db)
    const backup = await buildBackup(db, shop)
    const target = open('u2')
    const empty = await createLocalShop(target, 'n')
    expect(await restoreBackup(target, empty.id, { ...backup, parties: [] })).toBe(1)
    expect(await listLedgerEntries(target, empty.id)).toEqual([])
  })

  it('refuses a damaged file, and tells a file from a newer app apart from one that is no backup', async () => {
    const db = open('u1')
    const { shop } = await seed(db)
    const good = await buildBackup(db, shop)
    const first = good.ledger_entries[0]!
    const withEntry = (patch: object) => parseBackup(JSON.stringify({ ...good, ledger_entries: [{ ...first, ...patch }] }))
    for (const patch of [{ amount_poisha: 0 }, { amount_poisha: 1.5 }, { amount_poisha: '100' }, { amount_poisha: MAX_POISHA + 1 }, { entry_date: '2027-02-29' }, { edited_ms: 0 }]) {
      expect(withEntry(patch)).toBeNull()
    }
    expect(withEntry({ amount_poisha: MAX_POISHA })).not.toBeNull()
    expect(parseBackup(JSON.stringify(good).slice(0, -20))).toBeNull()

    const newer = JSON.stringify({ ...good, format: 2 })
    expect(parseBackup(newer)).toBeNull()
    expect(backupProblem(newer)).toBe('newer')
    expect(backupProblem('not a file of ours')).toBe('invalid')
    expect(backupProblem(JSON.stringify({ app: 'another', format: 9 }))).toBe('invalid')
    expect(backupProblem('null')).toBe('invalid')
  })
})

describe('rows the server refused', () => {
  it('lists the ones that can still be opened, with the name of the person', async () => {
    const db = open('u1')
    const { karim, sale, payment, cash } = await seed(db)
    await db.ledger_entries.put({ ...sale, _err: 'refused' })
    await db.cash_entries.put({ ...cash, _err: 'refused' })
    // A refused delete cannot be opened; it is counted but not listed.
    await db.ledger_entries.put({ ...payment, deleted_at: new Date().toISOString(), _err: 'refused' })
    const refused = await listRefused(db)
    expect(refused.parties).toEqual([])
    expect(refused.ledger.map((entry) => [entry.id, entry.partyName])).toEqual([[sale.id, karim.name]])
    expect(refused.cash.map((entry) => entry.id)).toEqual([cash.id])
    // One person, two entries and one cash entry are waiting; three of them were refused.
    expect(await countPending(db)).toEqual({ pending: 4, rejected: 3 })
  })
})

describe('a move that fails', () => {
  it('keeps the old khata on the device', async () => {
    const old = open(LOCAL_USER_ID)
    await seed(old)
    old.close()
    const account = open('u1')
    const shop = await createLocalShop(account, 'R')
    account.close({ disableAutoOpen: true })
    await expect(adoptDeviceKhata(account, shop.id)).rejects.toThrow()
    expect(await Dexie.exists(dbName(LOCAL_USER_ID))).toBe(true)
    await account.open()
  })
})

describe('favourites', () => {
  it('marks a person, and the mark waits to be sent like any other edit', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    await db.parties.put({ ...karim, _dirty: undefined, server_seq: 7 })
    const before = (await db.parties.get([shop.id, karim.id]))!

    await setFavorite(db, before, true)
    const marked = (await db.parties.get([shop.id, karim.id]))!
    expect(marked).toMatchObject({ favorite: true, _dirty: 1, name: 'Karim' })
    expect(marked.edited_ms).toBeGreaterThan(before.edited_ms)

    await setFavorite(db, marked, false)
    expect((await db.parties.get([shop.id, karim.id]))!.favorite).toBe(false)
  })

  it('goes into a backup file and comes back out on another device', async () => {
    const source = open('u1')
    const { shop, karim } = await seed(source)
    await setFavorite(source, karim, true)
    const file = JSON.stringify(await buildBackup(source, shop))
    expect(parseBackup(file)!.parties[0].favorite).toBe(true)

    const target = open('u2')
    const other = await createLocalShop(target, 'Other')
    await restoreBackup(target, other.id, parseBackup(file)!)
    expect((await listParties(target, other.id))[0].favorite).toBe(true)
  })

  it('takes a star away when a newer copy in the file says the owner removed it', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    await setFavorite(db, karim, true)
    const starred = (await db.parties.get([shop.id, karim.id]))!
    // The same khata on another device, where the star was taken away later.
    const file = parseBackup(JSON.stringify(await buildBackup(db, shop)))!
    file.parties[0] = { ...file.parties[0], favorite: false, edited_ms: starred.edited_ms + 1 }
    await restoreBackup(db, shop.id, file)
    expect((await db.parties.get([shop.id, karim.id]))!.favorite).toBe(false)

    // And the app itself writes that "no" into its files.
    await setFavorite(db, (await db.parties.get([shop.id, karim.id]))!, false)
    expect(parseBackup(JSON.stringify(await buildBackup(db, shop)))!.parties[0].favorite).toBe(false)
  })

  it('writes nothing about favourites into a file when there are none, so old files and new read alike', async () => {
    const db = open('u1')
    const { shop } = await seed(db)
    expect(JSON.stringify(await buildBackup(db, shop))).not.toContain('favorite')
  })

  it('keeps a star when a file from an older app, which does not know favourites, is restored over it', async () => {
    const db = open('u1')
    const { shop, karim } = await seed(db)
    const old = parseBackup(JSON.stringify(await buildBackup(db, shop)))!
    await setFavorite(db, karim, true)
    // The file's copy of Karim is made newer than the khata's, so the file wins the row.
    old.parties[0] = { ...old.parties[0], name: 'Karim Mia', edited_ms: (await db.parties.get([shop.id, karim.id]))!.edited_ms + 1 }
    await restoreBackup(db, shop.id, old)
    expect(await db.parties.get([shop.id, karim.id])).toMatchObject({ name: 'Karim Mia', favorite: true })
  })
})
