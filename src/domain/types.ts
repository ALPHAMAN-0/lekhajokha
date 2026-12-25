export type Lang = 'bn' | 'en'

export type PartyType = 'customer' | 'supplier'

/**
 * From the shop owner's side.
 * Customer: "gave" = sold on credit, "got" = received a payment.
 * Supplier: "got" = bought on credit, "gave" = paid the supplier.
 */
export type LedgerDirection = 'gave' | 'got'

export type CashDirection = 'in' | 'out'

/** Fields every synced row carries. Names starting with "_" stay on the device. */
export interface SyncFields {
  shop_id: string
  id: string
  created_at: string
  /** Epoch milliseconds of the last edit. The newest edit wins a conflict. */
  edited_ms: number
  /** Set when the row is deleted. Deleted rows are kept so the delete can sync. */
  deleted_at: string | null
  /** Position in the shop's change sequence, given by the server. */
  server_seq?: number
  /** 1 while the row has changes the server has not accepted yet. */
  _dirty?: 1
  /** The server's reason for refusing the row, if it did. */
  _err?: string
}

export interface Shop {
  id: string
  name: string
  phone: string
  created_at: string
  edited_ms: number
  deleted_at: string | null
  _dirty?: 1
}

export interface Party extends SyncFields {
  type: PartyType
  name: string
  phone: string
  note: string
  /** Marked by the owner, to be found quickly. A row written before the mark existed has none: that means no. */
  favorite?: boolean
}

export interface LedgerEntry extends SyncFields {
  party_id: string
  direction: LedgerDirection
  /** Amount in poisha (1 taka = 100 poisha). Always a whole number above zero. */
  amount_poisha: number
  /** Calendar day in Bangladesh, as YYYY-MM-DD. */
  entry_date: string
  note: string
}

export interface CashEntry extends SyncFields {
  direction: CashDirection
  amount_poisha: number
  category: string
  note: string
  entry_date: string
}

export type SyncedTable = 'parties' | 'ledger_entries' | 'cash_entries'

export const CASH_IN_CATEGORIES = ['sale', 'other_in'] as const
export const CASH_OUT_CATEGORIES = ['expense', 'purchase', 'withdraw', 'other_out'] as const
export type CashCategory = (typeof CASH_IN_CATEGORIES)[number] | (typeof CASH_OUT_CATEGORIES)[number]
