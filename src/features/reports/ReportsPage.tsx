import { FileDown } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useKhata } from '../../app/session'
import { useBalances, useCashEntries, useLedgerEntries, useParties, usePartyMap } from '../../db/hooks'
import { FIRST_DAY, isValidDay, presetRange, todayDhaka, type DayRange, type RangePreset } from '../../domain/dates'
import { buildReport, type ReportSummary } from '../../domain/ledger'
import type { Party, Shop } from '../../domain/types'
import { useI18n } from '../../i18n'
import type { DictKey } from '../../i18n/en'
import { AmountCell, Avatar, Button, cx, Field, usePageTitle } from '../../ui/kit'
import { SheetFooter, SheetHeader, usePdfExport } from './pdf'

const PRESETS: { value: RangePreset; label: DictKey }[] = [
  { value: 'today', label: 'rangeToday' },
  { value: 'week', label: 'rangeWeek' },
  { value: 'month', label: 'rangeMonth' },
  { value: 'lastMonth', label: 'rangeLastMonth' },
  { value: 'custom', label: 'rangeCustom' },
]

interface Owed {
  party: Party
  balance: number
}

export function ReportsPage() {
  const { t, money, amount, day } = useI18n()
  usePageTitle(t('reports'))
  const { shop } = useKhata()
  const cash = useCashEntries()
  const ledger = useLedgerEntries()
  const parties = useParties()
  const partyMap = usePartyMap(parties)
  const balances = useBalances(ledger)
  const today = todayDhaka()
  const [preset, setPreset] = useState<RangePreset>('month')
  const [custom, setCustom] = useState<DayRange>({ from: today, to: today })
  const { exportPdf, busy, portal } = usePdfExport()
  const fromId = useId()
  const toId = useId()

  const range = useMemo<DayRange>(() => {
    if (preset !== 'custom') return presetRange(preset, today)
    const valid = isValidDay(custom.from) && isValidDay(custom.to)
    if (!valid) return { from: today, to: today }
    return custom.from <= custom.to ? custom : { from: custom.to, to: custom.from }
  }, [preset, custom, today])

  const report = useMemo(() => buildReport(range, cash ?? [], ledger ?? [], partyMap), [range, cash, ledger, partyMap])

  const { receivables, payables } = useMemo(() => {
    const get: Owed[] = []
    const give: Owed[] = []
    for (const party of parties ?? []) {
      const balance = balances.get(party.id) ?? 0
      if (balance > 0) get.push({ party, balance })
      else if (balance < 0) give.push({ party, balance })
    }
    get.sort((a, b) => b.balance - a.balance)
    give.sort((a, b) => a.balance - b.balance)
    return { receivables: get, payables: give }
  }, [parties, balances])

  // Until the khata is read, every total would be zero: a report (or its PDF) must not show that as fact.
  if (cash === undefined || ledger === undefined || parties === undefined) return null

  const rangeText = range.from === range.to ? day(range.from) : `${day(range.from)} – ${day(range.to)}`
  const quiet = report.days.length === 0 && report.creditSales === 0 && report.creditPurchases === 0

  const download = () =>
    exportPdf({
      title: t('reportTitle'),
      fileName: `report-${range.from}-${range.to}.pdf`,
      sheet: <ReportSheet shop={shop} report={report} rangeText={rangeText} receivables={receivables} payables={payables} />,
    })

  return (
    <>
      <header className="cloth safe-top">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between gap-3 px-5">
          <div className="min-w-0">
            <h1 className="font-display text-[1.3rem] leading-tight font-semibold">{t('reports')}</h1>
            <p className="truncate text-[0.8rem] text-white/75">{rangeText}</p>
          </div>
          <Button busy={busy} icon={<FileDown className="size-5" aria-hidden />} onClick={download}>
            {t('downloadPdf')}
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 pt-4">
        <div role="group" aria-label={t('reports')} className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {PRESETS.map((item) => {
            const active = item.value === preset
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => setPreset(item.value)}
                className={cx(
                  'press min-h-11 shrink-0 rounded-full border-[1.5px] px-4 font-display font-semibold',
                  active ? 'border-cover bg-cover text-white' : 'border-rule bg-sheet text-ink-soft',
                )}
              >
                {t(item.label)}
              </button>
            )
          })}
        </div>

        {preset === 'custom' && (
          <div className="animate-rise mt-3 grid grid-cols-2 gap-3">
            <Field label={t('from')} htmlFor={fromId}>
              <input id={fromId} className="field px-2.5" type="date" min={FIRST_DAY} max={today} value={custom.from} onChange={(event) => setCustom((value) => ({ ...value, from: event.target.value }))} />
            </Field>
            <Field label={t('to')} htmlFor={toId}>
              <input id={toId} className="field px-2.5" type="date" min={FIRST_DAY} max={today} value={custom.to} onChange={(event) => setCustom((value) => ({ ...value, to: event.target.value }))} />
            </Field>
          </div>
        )}

        <section className="ledger-page animate-rise mt-4 grid grid-cols-2">
          <div className="px-4 py-4">
            <p className="font-display font-semibold text-ink-soft">{t('totalIn')}</p>
            <p className="figure text-[clamp(1.25rem,6.8vw,1.8rem)] leading-tight break-all text-paid">{money(report.cash.in)}</p>
          </div>
          <div className="border-l border-rule px-4 py-4">
            <p className="font-display font-semibold text-ink-soft">{t('totalOut')}</p>
            <p className="figure text-[clamp(1.25rem,6.8vw,1.8rem)] leading-tight break-all text-due">{money(report.cash.out)}</p>
          </div>
          <div className="col-span-2 flex items-baseline justify-between gap-3 border-t border-rule bg-paper-deep/50 px-4 py-3">
            <p className="font-display font-semibold text-ink-soft">{t('closingCash')}</p>
            <p className={cx('figure text-[1.4rem]', report.closingCash < 0 ? 'text-due' : 'text-ink')}>
              {report.closingCash < 0 && '−'}
              {money(report.closingCash)}
            </p>
          </div>
        </section>

        <section className="ledger-page ruled animate-rise mt-4 [animation-delay:60ms]">
          <Line label={t('cashSales')} value={money(report.cashSales)} />
          <Line label={t('creditSales')} value={money(report.creditSales)} tone="due" />
          <Line label={t('collections')} value={money(report.collections)} tone="paid" />
          <Line label={t('expenses')} value={money(report.expenses)} />
          <Line label={t('creditPurchases')} value={money(report.creditPurchases)} />
          <Line label={t('supplierPayments')} value={money(report.supplierPayments)} />
        </section>

        <h2 className="mt-6 mb-2 px-1 font-display text-lg font-semibold">{t('dayByDay')}</h2>
        {quiet || report.days.length === 0 ? (
          <p className="ledger-page px-4 py-6 text-center text-ink-soft">{t('noActivity')}</p>
        ) : (
          <section className="ledger-page with-margin">
            <div aria-hidden className="ledger-cols border-b-2 border-rule bg-paper-deep/60 py-2 pr-3 pl-8 font-display text-[0.85rem] font-semibold text-ink-soft">
              <span>{t('date')}</span>
              <span className="text-right text-paid">{t('cashIn')}</span>
              <span className="text-right text-due">{t('cashOut')}</span>
            </div>
            <ul className="ruled">
              {report.days.map((row) => (
                <li key={row.date} className="ledger-cols min-h-12 py-2 pr-3 pl-8">
                  <span className="font-medium">{row.date === today ? t('today') : day(row.date)}</span>
                  <AmountCell show={row.in > 0} name={t('cashIn')} tone="paid">
                    {amount(row.in)}
                  </AmountCell>
                  <AmountCell show={row.out > 0} name={t('cashOut')} tone="due">
                    {amount(row.out)}
                  </AmountCell>
                </li>
              ))}
            </ul>
          </section>
        )}

        <OwedList title={t('dueList')} empty={t('noDues')} items={receivables} tone="due" moneyText={money} />
        <OwedList title={t('payList')} empty={t('noPayables')} items={payables} tone="paid" moneyText={money} />
      </main>
      {portal}
    </>
  )
}

function Line({ label, value, tone }: { label: string; value: string; tone?: 'due' | 'paid' }) {
  return (
    <div className="flex min-h-12 items-baseline justify-between gap-3 px-4 py-2.5">
      <span className="text-ink-soft">{label}</span>
      <span className={cx('figure text-[1.15rem]', tone === 'due' ? 'text-due' : tone === 'paid' ? 'text-paid' : 'text-ink')}>{value}</span>
    </div>
  )
}

interface OwedListProps {
  title: string
  empty: string
  items: Owed[]
  tone: 'due' | 'paid'
  moneyText: (poisha: number) => string
}

function OwedList({ title, empty, items, tone, moneyText }: OwedListProps) {
  return (
    <>
      <h2 className="mt-6 mb-2 px-1 font-display text-lg font-semibold">{title}</h2>
      {items.length === 0 ? (
        <p className="ledger-page px-4 py-6 text-center text-ink-soft">{empty}</p>
      ) : (
        <ul className="ledger-page ruled">
          {items.map(({ party, balance }) => (
            <li key={party.id}>
              <Link to={`/party/${party.id}`} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-paper/70 active:bg-paper-deep">
                <Avatar name={party.name} className="size-9 text-base" />
                <span className="min-w-0 flex-1 truncate font-display font-semibold">{party.name}</span>
                <span className={cx('figure text-[1.15rem]', tone === 'due' ? 'text-due' : 'text-paid')}>{moneyText(balance)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

interface ReportSheetProps {
  shop: Shop
  report: ReportSummary
  rangeText: string
  receivables: Owed[]
  payables: Owed[]
}

/** The printed report. */
function ReportSheet({ shop, report, rangeText, receivables, payables }: ReportSheetProps) {
  const { t, money, amount, day } = useI18n()
  const lines: [string, number][] = [
    [t('totalIn'), report.cash.in],
    [t('totalOut'), report.cash.out],
    [t('cashSales'), report.cashSales],
    [t('creditSales'), report.creditSales],
    [t('collections'), report.collections],
    [t('expenses'), report.expenses],
    [t('creditPurchases'), report.creditPurchases],
    [t('supplierPayments'), report.supplierPayments],
  ]
  const heading = { fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, margin: '20px 0 8px' } as const
  return (
    <div>
      <SheetHeader shopName={shop.name} shopPhone={shop.phone} title={t('reportTitle')} subtitle={rangeText} />
      <table>
        <tbody>
          {lines.map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              <td className="num">{money(value)}</td>
            </tr>
          ))}
          <tr>
            <th>{t('closingCash')}</th>
            <th className="num">
              {report.closingCash < 0 ? '−' : ''}
              {money(report.closingCash)}
            </th>
          </tr>
        </tbody>
      </table>

      {report.days.length > 0 && (
        <>
          <div style={heading}>{t('dayByDay')}</div>
          <table>
            <thead>
              <tr>
                <th>{t('date')}</th>
                <th className="num">{t('cashIn')}</th>
                <th className="num">{t('cashOut')}</th>
              </tr>
            </thead>
            <tbody>
              {[...report.days].reverse().map((row) => (
                <tr key={row.date}>
                  <td>{day(row.date)}</td>
                  <td className="num">{row.in ? amount(row.in) : ''}</td>
                  <td className="num">{row.out ? amount(row.out) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {[
        // The same colours as on screen: red for money to come in, green for money to give.
        { title: t('dueList'), items: receivables, color: '#b4281e' },
        { title: t('payList'), items: payables, color: '#17694a' },
      ].map(
        ({ title, items, color }) =>
          items.length > 0 && (
            <div key={title}>
              <div style={heading}>{title}</div>
              <table>
                <tbody>
                  {items.map(({ party, balance }) => (
                    <tr key={party.id}>
                      <td>{party.name}</td>
                      <td>{party.phone}</td>
                      <td className="num" style={{ color }}>{money(balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
      )}
      <SheetFooter />
    </div>
  )
}
