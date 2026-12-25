import type { DayRange } from './dates'
import type { CashDirection, CashEntry, LedgerEntry, Party, PartyType } from './types'

/** +amount when the party owes the shop more, -amount when they owe less. */
export function signedAmount(entry: Pick<LedgerEntry, 'direction' | 'amount_poisha'>): number {
  return entry.direction === 'gave' ? entry.amount_poisha : -entry.amount_poisha
}

/**
 * Balance per party id. Above zero: the party owes the shop.
 * Below zero: the shop owes the party. It is always worked out from the
 * entries and never stored, so it cannot drift.
 */
export function balancesByParty(entries: readonly LedgerEntry[]): Map<string, number> {
  const balances = new Map<string, number>()
  for (const entry of entries) {
    if (entry.deleted_at) continue
    balances.set(entry.party_id, (balances.get(entry.party_id) ?? 0) + signedAmount(entry))
  }
  return balances
}

export interface DueTotals {
  /** Money the shop will get. */
  receivable: number
  /** Money the shop has to give. */
  payable: number
}

/** What the list of customers or suppliers is narrowed to. */
export const PARTY_FILTERS = ['all', 'favorite', 'open', 'settled'] as const
export type PartyFilter = (typeof PARTY_FILTERS)[number]

/** Reads a filter from an address or a saved setting. Anything unknown means "all". */
export function toPartyFilter(value: string | null | undefined): PartyFilter {
  return (PARTY_FILTERS as readonly string[]).includes(value ?? '') ? (value as PartyFilter) : 'all'
}

/**
 * Does this person belong in the list under the chosen filter?
 * "open" is anyone whose balance is not zero, whichever way the money goes.
 */
export function matchesPartyFilter(party: Pick<Party, 'favorite'>, balance: number, filter: PartyFilter): boolean {
  if (filter === 'favorite') return party.favorite === true
  if (filter === 'open') return balance !== 0
  if (filter === 'settled') return balance === 0
  return true
}

export function dueTotals(parties: readonly Party[], balances: ReadonlyMap<string, number>): DueTotals {
  let receivable = 0
  let payable = 0
  for (const party of parties) {
    if (party.deleted_at) continue
    const balance = balances.get(party.id) ?? 0
    if (balance > 0) receivable += balance
    else payable -= balance
  }
  return { receivable, payable }
}

/** Oldest first, by entry day and then by when it was written. */
export function sortEntriesOldestFirst<T extends { entry_date: string; created_at: string; id: string }>(entries: readonly T[]): T[] {
  return [...entries].sort(
    (a, b) => a.entry_date.localeCompare(b.entry_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  )
}

export interface EntryWithBalance {
  entry: LedgerEntry
  /** The party's balance right after this entry. */
  balance: number
}

export function withRunningBalance(entries: readonly LedgerEntry[]): EntryWithBalance[] {
  let balance = 0
  return sortEntriesOldestFirst(entries.filter((entry) => !entry.deleted_at)).map((entry) => {
    balance += signedAmount(entry)
    return { entry, balance }
  })
}

/**
 * Does a ledger entry move cash? A payment from a customer is cash in and a
 * payment to a supplier is cash out. Selling or buying on credit moves no cash.
 */
export function ledgerCashDirection(partyType: PartyType, direction: LedgerEntry['direction']): CashDirection | null {
  if (partyType === 'customer' && direction === 'got') return 'in'
  if (partyType === 'supplier' && direction === 'gave') return 'out'
  return null
}

export interface CashRow {
  key: string
  entryId: string
  source: 'cash' | 'ledger'
  date: string
  created_at: string
  direction: CashDirection
  amount_poisha: number
  /** A cash category key, or "collection" / "supplier_payment" for ledger rows. */
  category: string
  note: string
  partyId?: string
  partyName?: string
}

/**
 * The cash book: cash entries plus the ledger payments that moved cash.
 * Ledger payments are shown here but stored only once, in the ledger.
 */
export function buildCashRows(
  cashEntries: readonly CashEntry[],
  ledgerEntries: readonly LedgerEntry[],
  parties: ReadonlyMap<string, Party>,
): CashRow[] {
  const rows: CashRow[] = []
  for (const entry of cashEntries) {
    if (entry.deleted_at) continue
    rows.push({
      key: `c:${entry.id}`,
      entryId: entry.id,
      source: 'cash',
      date: entry.entry_date,
      created_at: entry.created_at,
      direction: entry.direction,
      amount_poisha: entry.amount_poisha,
      category: entry.category,
      note: entry.note,
    })
  }
  for (const entry of ledgerEntries) {
    if (entry.deleted_at) continue
    const party = parties.get(entry.party_id)
    if (!party || party.deleted_at) continue
    const direction = ledgerCashDirection(party.type, entry.direction)
    if (!direction) continue
    rows.push({
      key: `l:${entry.id}`,
      entryId: entry.id,
      source: 'ledger',
      date: entry.entry_date,
      created_at: entry.created_at,
      direction,
      amount_poisha: entry.amount_poisha,
      category: direction === 'in' ? 'collection' : 'supplier_payment',
      note: entry.note,
      partyId: party.id,
      partyName: party.name,
    })
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at) || b.key.localeCompare(a.key))
}

export interface CashTotals {
  in: number
  out: number
  net: number
}

export function cashTotals(rows: readonly CashRow[], range?: DayRange): CashTotals {
  let cashIn = 0
  let cashOut = 0
  for (const row of rows) {
    if (range && (row.date < range.from || row.date > range.to)) continue
    if (row.direction === 'in') cashIn += row.amount_poisha
    else cashOut += row.amount_poisha
  }
  return { in: cashIn, out: cashOut, net: cashIn - cashOut }
}

export interface ReportSummary {
  range: DayRange
  /** Sold to customers on credit. */
  creditSales: number
  /** Payments received from customers. */
  collections: number
  /** Bought from suppliers on credit. */
  creditPurchases: number
  /** Payments made to suppliers. */
  supplierPayments: number
  cashSales: number
  expenses: number
  cash: CashTotals
  /** Cash in hand at the end of the range, counting everything before it too. */
  closingCash: number
  days: { date: string; in: number; out: number }[]
}

export function buildReport(
  range: DayRange,
  cashEntries: readonly CashEntry[],
  ledgerEntries: readonly LedgerEntry[],
  parties: ReadonlyMap<string, Party>,
): ReportSummary {
  const inRange = (day: string) => day >= range.from && day <= range.to
  let creditSales = 0
  let collections = 0
  let creditPurchases = 0
  let supplierPayments = 0

  for (const entry of ledgerEntries) {
    if (entry.deleted_at || !inRange(entry.entry_date)) continue
    const party = parties.get(entry.party_id)
    if (!party || party.deleted_at) continue
    if (party.type === 'customer') {
      if (entry.direction === 'gave') creditSales += entry.amount_poisha
      else collections += entry.amount_poisha
    } else if (entry.direction === 'got') creditPurchases += entry.amount_poisha
    else supplierPayments += entry.amount_poisha
  }

  let cashSales = 0
  let expenses = 0
  for (const entry of cashEntries) {
    if (entry.deleted_at || !inRange(entry.entry_date)) continue
    if (entry.direction === 'in' && entry.category === 'sale') cashSales += entry.amount_poisha
    if (entry.direction === 'out' && entry.category === 'expense') expenses += entry.amount_poisha
  }

  const rows = buildCashRows(cashEntries, ledgerEntries, parties)
  const byDay = new Map<string, { in: number; out: number }>()
  let closingCash = 0
  for (const row of rows) {
    if (row.date > range.to) continue
    closingCash += row.direction === 'in' ? row.amount_poisha : -row.amount_poisha
    if (row.date < range.from) continue
    const day = byDay.get(row.date) ?? { in: 0, out: 0 }
    day[row.direction] += row.amount_poisha
    byDay.set(row.date, day)
  }

  return {
    range,
    creditSales,
    collections,
    creditPurchases,
    supplierPayments,
    cashSales,
    expenses,
    cash: cashTotals(rows, range),
    closingCash,
    days: [...byDay.entries()].map(([date, totals]) => ({ date, ...totals })).sort((a, b) => b.date.localeCompare(a.date)),
  }
}
