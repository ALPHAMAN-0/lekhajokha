import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { useKhata, useSession } from '../app/session'
import { balancesByParty } from '../domain/ledger'
import type { CashEntry, LedgerEntry, Party } from '../domain/types'
import { getMeta } from './database'
import { countPending, listCashEntries, listLedgerEntries, listParties, listPartyEntries, listRefused, type RefusedRows } from './repo'

/**
 * Live views of the open khata. Each one re-reads by itself when the data
 * changes, whether the change came from this screen or from a sync.
 * `undefined` means "still loading".
 */

export function useParties(): Party[] | undefined {
  const { db, shopId } = useKhata()
  return useLiveQuery(() => listParties(db, shopId), [db, shopId])
}

export function useLedgerEntries(): LedgerEntry[] | undefined {
  const { db, shopId } = useKhata()
  return useLiveQuery(() => listLedgerEntries(db, shopId), [db, shopId])
}

export function useCashEntries(): CashEntry[] | undefined {
  const { db, shopId } = useKhata()
  return useLiveQuery(() => listCashEntries(db, shopId), [db, shopId])
}

/** One party: `undefined` while loading, `null` if it does not exist or was deleted. */
export function useParty(partyId: string | undefined): Party | null | undefined {
  const { db, shopId } = useKhata()
  return useLiveQuery(async () => {
    if (!partyId) return null
    const party = await db.parties.get([shopId, partyId])
    return party && !party.deleted_at ? party : null
  }, [db, shopId, partyId])
}

export function usePartyEntries(partyId: string | undefined): LedgerEntry[] | undefined {
  const { db, shopId } = useKhata()
  return useLiveQuery(() => (partyId ? listPartyEntries(db, shopId, partyId) : Promise.resolve([])), [db, shopId, partyId])
}

export function usePartyMap(parties: Party[] | undefined): Map<string, Party> {
  return useMemo(() => new Map((parties ?? []).map((party) => [party.id, party])), [parties])
}

export function useBalances(entries: LedgerEntry[] | undefined): Map<string, number> {
  return useMemo(() => balancesByParty(entries ?? []), [entries])
}

/**
 * Has this device fetched the account's khata from the cloud at least once?
 * Until it has, an empty list means "not here yet", not "nothing written".
 * `undefined` while that is being read. Always true in a copy without accounts.
 */
export function useKhataFetched(): boolean | undefined {
  const { db, shopId } = useKhata()
  const { cloud } = useSession()
  const done = useLiveQuery(async () => (cloud ? Boolean(await getMeta<boolean>(db, `firstPullDone:${shopId}`)) : true), [db, shopId, cloud])
  return cloud ? done : true
}

/** The rows the server refused. Empty until read. */
export function useRefused(): RefusedRows {
  const { db } = useKhata()
  return useLiveQuery(() => listRefused(db), [db]) ?? { parties: [], ledger: [], cash: [] }
}

/**
 * Changes not yet accepted by the cloud. Safe to call before a khata is open.
 * `known` is false until the first count is in: a screen must not say
 * "everything is backed up" before it knows that.
 */
export function usePending(): { pending: number; rejected: number; known: boolean } {
  const { db } = useSession()
  const counted = useLiveQuery(() => (db ? countPending(db) : Promise.resolve({ pending: 0, rejected: 0 })), [db])
  return counted ? { ...counted, known: true } : { pending: 0, rejected: 0, known: false }
}
