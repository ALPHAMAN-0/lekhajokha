import { Dexie } from 'dexie'
import { buildBackup, restoreBackup } from './backup'
import { LOCAL_USER_ID, dbName, openDb, type KhataDB } from './database'
import { notifyLocalWrite } from './repo'

/**
 * A copy of the app built without the cloud keeps its khata in a database of its
 * own, with no account. If the same device later runs a copy that has accounts,
 * that khata would be left behind. This adds its people and entries to the shop
 * of the account that is open, as ordinary edits that sync, then removes the old
 * database. The first account to log in on the device receives it.
 *
 * Returns how many rows were added. The old database is removed only after the
 * rows are safely in the account's database.
 */
export async function adoptDeviceKhata(db: KhataDB, shopId: string): Promise<number> {
  const oldName = dbName(LOCAL_USER_ID)
  if (db.name === oldName || !(await Dexie.exists(oldName))) return 0

  const old = openDb(LOCAL_USER_ID)
  let added = 0
  try {
    const shop = (await old.shops.toArray()).find((item) => !item.deleted_at)
    if (shop) added = await restoreBackup(db, shopId, await buildBackup(old, shop))
  } finally {
    old.close()
  }

  await Dexie.delete(oldName)
  if (added > 0) notifyLocalWrite()
  return added
}
