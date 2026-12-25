import { ChevronRight, Search, Star, UserPlus, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Logo, SyncChip } from '../../app/AppShell'
import { useKhata } from '../../app/session'
import { useBalances, useKhataFetched, useLedgerEntries, useParties } from '../../db/hooks'
import { dueTotals, matchesPartyFilter, PARTY_FILTERS, toPartyFilter, type PartyFilter } from '../../domain/ledger'
import { toLatinDigits } from '../../domain/money'
import type { Party, PartyType } from '../../domain/types'
import { useI18n } from '../../i18n'
import type { DictKey } from '../../i18n/en'
import { useSyncState } from '../../sync/scheduler'
import { Avatar, balanceTone, cx, Empty, Segmented, stagger, usePageTitle } from '../../ui/kit'

/** The word under a balance: due, advance, you owe or settled. */
function balanceLabel(type: PartyType, balance: number): DictKey {
  if (balance === 0) return 'settled'
  if (type === 'customer') return balance > 0 ? 'due' : 'advance'
  return balance < 0 ? 'youOwe' : 'advance'
}

const FILTER_LABEL: Record<PartyFilter, DictKey> = { all: 'filterAll', favorite: 'filterFavorite', open: 'filterOpen', settled: 'filterSettled' }

/** What an empty list says when a filter, not the khata, is the reason it is empty. */
const FILTER_EMPTY: Record<Exclude<PartyFilter, 'all'>, { title: DictKey; body: DictKey }> = {
  favorite: { title: 'noFavorites', body: 'noFavoritesBody' },
  open: { title: 'noOpen', body: 'noOpenBody' },
  settled: { title: 'noSettled', body: 'noSettledBody' },
}

export function KhataHome() {
  const { t, money, num, day } = useI18n()
  const { shop } = useKhata()
  usePageTitle(shop.name)
  const parties = useParties()
  const entries = useLedgerEntries()
  const balances = useBalances(entries)
  const [params, setParams] = useSearchParams()
  const type: PartyType = params.get('type') === 'supplier' ? 'supplier' : 'customer'
  // Kept in the address, like the list itself: coming back from a person's page finds the same view.
  const show = toPartyFilter(params.get('show'))
  const view = (nextType: PartyType, nextShow: PartyFilter) => {
    const next: Record<string, string> = {}
    if (nextType !== 'customer') next.type = nextType
    if (nextShow !== 'all') next.show = nextShow
    setParams(next, { replace: true })
  }
  const [query, setQuery] = useState('')
  const fetched = useKhataFetched()
  const sync = useSyncState()

  const totals = useMemo(() => dueTotals(parties ?? [], balances), [parties, balances])

  /** The day each party was last written to, so the busiest pages come first. */
  const lastDay = useMemo(() => {
    const latest = new Map<string, string>()
    for (const entry of entries ?? []) {
      const stamp = `${entry.entry_date}|${entry.created_at}`
      if (stamp > (latest.get(entry.party_id) ?? '')) latest.set(entry.party_id, stamp)
    }
    return latest
  }, [entries])

  const counts = useMemo(() => {
    let customers = 0
    let suppliers = 0
    for (const party of parties ?? []) {
      if (party.type === 'customer') customers += 1
      else suppliers += 1
    }
    return { customer: customers, supplier: suppliers }
  }, [parties])

  const visible = useMemo(() => {
    // Digits are compared in one script, so "রহিম ২" is found whether it is typed with Bangla or English digits.
    const needle = toLatinDigits(query.trim().toLowerCase())
    // Until the entries are read every balance looks like zero. A filter on balances would sort people wrongly.
    if (entries === undefined && (show === 'open' || show === 'settled')) return []
    return (parties ?? [])
      .filter((party) => party.type === type)
      .filter((party) => matchesPartyFilter(party, balances.get(party.id) ?? 0, show))
      .filter((party) => needle === '' || toLatinDigits(party.name.toLowerCase()).includes(needle) || toLatinDigits(party.phone).includes(needle))
      .sort((a, b) => {
        const left = lastDay.get(a.id) ?? `0|${a.created_at}`
        const right = lastDay.get(b.id) ?? `0|${b.created_at}`
        return right.localeCompare(left)
      })
  }, [parties, entries, type, query, lastDay, balances, show])

  // The filter, not the khata, is why nothing shows: there are people in this list, only none of this kind.
  const filteredOut = show !== 'all' && counts[type] > 0

  const loading = parties === undefined || entries === undefined || fetched === undefined
  // On a device that has not fetched the account's khata yet, an empty list is not "nothing written".
  const arriving = fetched === false
  const stuck = arriving && !sync.running && sync.outcome !== null && sync.outcome !== 'ok'
  const addLabel = t(type === 'customer' ? 'addCustomer' : 'addSupplier')
  const addHref = `/party/new?type=${type}`

  return (
    <>
      <header className="cloth stitch stitch-open safe-top pb-16">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-5 pt-5">
          <Logo className="size-11 shrink-0 lg:hidden" />
          <div className="min-w-0 flex-1">
            <p className="text-[0.8rem] text-white/70">{t('tagline')}</p>
            <h1 className="foil truncate font-display text-[1.7rem] leading-tight font-bold">{shop.name}</h1>
          </div>
          <div className="min-w-0 lg:hidden">
            <SyncChip />
          </div>
        </div>
      </header>

      <div className="mx-auto -mt-11 w-full max-w-3xl px-4">
        <section className="ledger-page animate-rise grid grid-cols-2" aria-label={`${t('willGet')} / ${t('willGive')}`}>
          <div className="px-4 py-4">
            <p className="font-display font-semibold text-ink-soft">{t('willGet')}</p>
            <p className="figure mt-0.5 text-[clamp(1.35rem,7.4vw,1.9rem)] leading-tight break-all text-due">{money(totals.receivable)}</p>
          </div>
          <div className="border-l border-rule px-4 py-4">
            <p className="font-display font-semibold text-ink-soft">{t('willGive')}</p>
            <p className="figure mt-0.5 text-[clamp(1.35rem,7.4vw,1.9rem)] leading-tight break-all text-paid">{money(totals.payable)}</p>
          </div>
        </section>

        <Segmented
          className="mt-4"
          label={`${t('customers')} / ${t('suppliers')}`}
          value={type}
          onChange={(next) => {
            // The search belongs to the list it was typed over.
            setQuery('')
            view(next, show)
          }}
          options={[
            { value: 'customer', label: `${t('customers')} · ${num(counts.customer)}` },
            { value: 'supplier', label: `${t('suppliers')} · ${num(counts.supplier)}` },
          ]}
        />

        {(counts[type] > 0 || show !== 'all') && (
          <div role="group" aria-label={t('filterList')} className="mt-3 flex flex-wrap gap-2">
            {PARTY_FILTERS.map((filter) => {
              const active = filter === show
              return (
                <button
                  key={filter}
                  type="button"
                  aria-pressed={active}
                  onClick={() => view(type, filter)}
                  className={cx(
                    'press inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 font-display text-[0.92rem] font-semibold transition-colors',
                    active ? 'border-cover bg-cover text-white' : 'border-rule bg-sheet text-ink-soft hover:text-ink',
                  )}
                >
                  {filter === 'favorite' && <Star className={cx('size-4', active ? 'fill-gold text-gold' : 'text-gold-deep')} aria-hidden />}
                  {t(FILTER_LABEL[filter])}
                </button>
              )
            })}
          </div>
        )}

        {(counts[type] > 3 || query !== '') && (
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-ink-mute" aria-hidden />
            <input
              className="field px-12"
              type="search"
              enterKeyHint="search"
              aria-label={t('searchParty')}
              placeholder={t('searchParty')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query !== '' && (
              <button
                type="button"
                aria-label={t('clearSearch')}
                onClick={() => setQuery('')}
                className="absolute top-1/2 right-1 grid size-11 -translate-y-1/2 place-items-center rounded-full text-ink-mute"
              >
                <X className="size-5" aria-hidden />
              </button>
            )}
          </div>
        )}

        {!loading && visible.length === 0 && query === '' && arriving && (
          <div role="status">
            <Empty title={t(stuck ? 'firstPullStuck' : 'firstPullTitle')} body={t(stuck ? 'firstPullStuckBody' : 'firstPullBody')} />
          </div>
        )}

        {!loading && visible.length === 0 && query === '' && !arriving && show !== 'all' && filteredOut && (
          <div role="status">
            <Empty
              title={t(FILTER_EMPTY[show].title)}
              body={t(FILTER_EMPTY[show].body)}
              action={
                <button
                  type="button"
                  onClick={() => view(type, 'all')}
                  className="press inline-flex min-h-12 items-center rounded-xl border border-rule bg-sheet px-5 font-display font-semibold text-ink"
                >
                  {t('filterShowAll')}
                </button>
              }
            />
          </div>
        )}

        {!loading && visible.length === 0 && query === '' && !arriving && !filteredOut && (
          <Empty
            title={t(type === 'customer' ? 'noCustomers' : 'noSuppliers')}
            body={t(type === 'customer' ? 'noCustomersBody' : 'noSuppliersBody')}
            action={
              <Link
                to={addHref}
                className="press inline-flex min-h-14 items-center gap-2 rounded-xl bg-gold px-5 font-display text-[1.05rem] font-semibold text-ink shadow-lift"
              >
                <UserPlus className="size-5" aria-hidden />
                {addLabel}
              </Link>
            }
          />
        )}

        {/* Always in the page, so a screen reader hears it when a search finds nothing. */}
        <p role="status" className={cx('text-center text-ink-soft', !loading && visible.length === 0 && query !== '' && 'py-10')}>
          {!loading && visible.length === 0 && query !== '' ? t('noMatch', { query }) : ''}
        </p>

        {visible.length > 0 && (
          <ul className="ledger-page ruled mt-3">
            {visible.map((party, index) => (
              <PartyRow
                key={party.id}
                party={party}
                balance={balances.get(party.id) ?? 0}
                last={lastDay.get(party.id)?.slice(0, 10)}
                index={index}
                moneyText={money}
                dayText={(value) => day(value, 'short')}
                label={t(balanceLabel(party.type, balances.get(party.id) ?? 0))}
                starLabel={t('favorite')}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Also while the khata is still on its way: a shop with no internet must still be able to write. */}
      {(visible.length > 0 || query !== '' || filteredOut || (!loading && arriving)) && (
        <Link
          to={addHref}
          className="press fixed right-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 inline-flex min-h-14 items-center gap-2 rounded-full bg-gold px-5 font-display text-[1.05rem] font-semibold text-ink shadow-lift lg:right-10 lg:bottom-10"
        >
          <UserPlus className="size-5" aria-hidden />
          {addLabel}
        </Link>
      )}
    </>
  )
}

interface PartyRowProps {
  party: Party
  balance: number
  last: string | undefined
  index: number
  label: string
  /** Read out for a favourite, whose star is only a picture. */
  starLabel: string
  moneyText: (poisha: number) => string
  dayText: (day: string) => string
}

function PartyRow({ party, balance, last, index, label, starLabel, moneyText, dayText }: PartyRowProps) {
  return (
    <li className="animate-rise" style={stagger(index)}>
      <Link to={`/party/${party.id}`} className="flex min-h-[4.5rem] items-center gap-3 px-4 py-3 hover:bg-paper/70 active:bg-paper-deep">
        <Avatar name={party.name} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate font-display text-[1.08rem] font-semibold">{party.name}</span>
            {party.favorite && (
              <>
                <Star className="size-4 shrink-0 fill-gold text-gold-deep" aria-hidden />
                <span className="sr-only">{starLabel}</span>
              </>
            )}
          </span>
          <span className="block truncate text-[0.85rem] text-ink-mute">{last ? dayText(last) : party.phone || ' '}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className={cx('figure block text-[1.25rem] leading-tight', balanceTone(balance, Boolean(last)))}>
            {moneyText(balance)}
          </span>
          <span className={cx('block text-[0.78rem] font-semibold', balanceTone(balance, Boolean(last)))}>{label}</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-rule" aria-hidden />
      </Link>
    </li>
  )
}
