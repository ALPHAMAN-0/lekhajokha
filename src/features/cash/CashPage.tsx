import { ArrowDownLeft, ArrowUpRight, BookOpen } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { SyncChip } from '../../app/AppShell'
import { useCashEntries, useLedgerEntries, useParties, usePartyMap } from '../../db/hooks'
import { todayDhaka } from '../../domain/dates'
import { buildCashRows, cashTotals, type CashRow } from '../../domain/ledger'
import { useI18n } from '../../i18n'
import { AmountCell, Button, cx, Empty, stagger, usePageTitle } from '../../ui/kit'
import { categoryLabel } from './category'

/** How many rows are drawn at first. A long cash book shows the rest on request, to stay quick on a slow phone. */
const FIRST_ROWS = 200

export function CashPage() {
  const { t, money, amount, day } = useI18n()
  const [limit, setLimit] = useState(FIRST_ROWS)
  usePageTitle(t('cashBook'))
  const cash = useCashEntries()
  const ledger = useLedgerEntries()
  const parties = useParties()
  const partyMap = usePartyMap(parties)
  const today = todayDhaka()

  const rows = useMemo(() => buildCashRows(cash ?? [], ledger ?? [], partyMap), [cash, ledger, partyMap])
  const all = useMemo(() => cashTotals(rows), [rows])
  const todayTotals = useMemo(() => cashTotals(rows, { from: today, to: today }), [rows, today])

  const groups = useMemo(() => {
    const byDay = new Map<string, CashRow[]>()
    for (const row of rows.slice(0, limit)) {
      const list = byDay.get(row.date) ?? []
      list.push(row)
      byDay.set(row.date, list)
    }
    return [...byDay.entries()]
  }, [rows, limit])

  const loading = cash === undefined || ledger === undefined || parties === undefined

  return (
    <>
      <header className="cloth stitch stitch-open safe-top pb-16">
        <div className="mx-auto flex w-full max-w-3xl items-start justify-between gap-3 px-5 pt-5">
          <div className="min-w-0">
            <h1 className="font-display text-[1.05rem] font-semibold text-white/80">{t('cashInHand')}</h1>
            <p className={cx('figure text-[clamp(1.8rem,10vw,2.6rem)] leading-tight break-all', all.net < 0 ? 'text-[#ffb4a8]' : 'foil')}>
              {all.net < 0 && '−'}
              {money(all.net)}
            </p>
          </div>
          <div className="lg:hidden">
            <SyncChip />
          </div>
        </div>
      </header>

      <div className="mx-auto -mt-11 w-full max-w-3xl px-4">
        <section className="ledger-page animate-rise grid grid-cols-2">
          <div className="px-4 py-4">
            <p className="flex items-center gap-1.5 font-display font-semibold text-ink-soft">
              <ArrowDownLeft className="size-4 text-paid" aria-hidden />
              {t('todayIn')}
            </p>
            <p className="figure mt-0.5 text-[clamp(1.25rem,6.6vw,1.7rem)] leading-tight break-all text-paid">{money(todayTotals.in)}</p>
          </div>
          <div className="border-l border-rule px-4 py-4">
            <p className="flex items-center gap-1.5 font-display font-semibold text-ink-soft">
              <ArrowUpRight className="size-4 text-due" aria-hidden />
              {t('todayOut')}
            </p>
            <p className="figure mt-0.5 text-[clamp(1.25rem,6.6vw,1.7rem)] leading-tight break-all text-due">{money(todayTotals.out)}</p>
          </div>
        </section>

        {!loading && rows.length === 0 && <Empty title={t('noCash')} body={t('noCashBody')} />}

        {rows.length > 0 && (
          <section className="ledger-page with-margin mt-4 mb-24" aria-label={t('cashBook')}>
            <div aria-hidden className="ledger-cols border-b-2 border-rule bg-paper-deep/60 py-2 pr-3 pl-8 font-display text-[0.85rem] font-semibold text-ink-soft">
              <span>{t('particulars')}</span>
              <span className="text-right text-paid">{t('cashIn')}</span>
              <span className="text-right text-due">{t('cashOut')}</span>
            </div>
            {groups.map(([date, list], groupIndex) => (
              <div key={date} className="animate-rise" style={stagger(groupIndex)}>
                <div className="border-b border-rule py-2 pl-8">
                  <span className="stamp">{date === today ? t('today') : day(date)}</span>
                </div>
                <ul className="ruled border-b border-rule">
                  {list.map((row) => (
                    <li key={row.key}>
                      <Link
                        to={row.source === 'cash' ? `/cash/${row.entryId}` : `/party/${row.partyId}`}
                        className="ledger-cols min-h-14 py-2 pr-3 pl-8 hover:bg-paper/70 active:bg-paper-deep"
                      >
                        <span className="min-w-0">
                          <span className="line-clamp-2 font-medium break-words">{row.partyName ?? (row.note || categoryLabel(t, row.category))}</span>
                          <span className="flex items-center gap-1 truncate text-[0.78rem] text-ink-mute">
                            {row.source === 'ledger' && <BookOpen className="size-3.5 shrink-0" role="img" aria-label={t('fromKhata')} />}
                            {row.source === 'ledger' ? categoryLabel(t, row.category) : row.note ? categoryLabel(t, row.category) : ' '}
                            {row.source === 'ledger' && row.note ? ` · ${row.note}` : ''}
                          </span>
                        </span>
                        <AmountCell show={row.direction === 'in'} name={t('cashIn')} tone="paid">
                          {amount(row.amount_poisha)}
                        </AmountCell>
                        <AmountCell show={row.direction === 'out'} name={t('cashOut')} tone="due">
                          {amount(row.amount_poisha)}
                        </AmountCell>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {rows.length > limit && (
              <div className="p-3">
                <Button variant="line" block onClick={() => setLimit((count) => count + FIRST_ROWS)}>
                  {t('showOlder')}
                </Button>
              </div>
            )}
          </section>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-[calc(4.6rem+env(safe-area-inset-bottom))] z-20 lg:bottom-0 lg:left-64">
        <div className="mx-auto flex w-full max-w-3xl gap-3 px-4 pb-3">
          <Link
            to="/cash/new?dir=in"
            className="press flex min-h-13 flex-1 items-center justify-center gap-2 rounded-xl bg-paid font-display text-[1.05rem] font-semibold text-white shadow-lift"
          >
            <ArrowDownLeft className="size-5" aria-hidden />
            {t('cashIn')}
          </Link>
          <Link
            to="/cash/new?dir=out"
            className="press flex min-h-13 flex-1 items-center justify-center gap-2 rounded-xl bg-due font-display text-[1.05rem] font-semibold text-white shadow-lift"
          >
            <ArrowUpRight className="size-5" aria-hidden />
            {t('cashOut')}
          </Link>
        </div>
      </div>
    </>
  )
}
