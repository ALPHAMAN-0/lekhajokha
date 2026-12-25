import { BellRing, Copy, FileText, MessageCircle, Pencil, Phone, Share2, Star } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { useKhata } from '../../app/session'
import { useParty, usePartyEntries } from '../../db/hooks'
import { setFavorite } from '../../db/repo'
import { todayDhaka } from '../../domain/dates'
import { withRunningBalance, type EntryWithBalance } from '../../domain/ledger'
import type { Party, Shop } from '../../domain/types'
import { useI18n } from '../../i18n'
import type { DictKey } from '../../i18n/en'
import { safeFileName } from '../../platform/files'
import { callPhone, canShare, copyText, internationalPhone, openSms, openWhatsApp, shareText } from '../../platform/share'
import { ActionBar, AmountCell, Avatar, balanceTone, Button, cx, Empty, IconButton, Page, Sheet, stagger, TopBar } from '../../ui/kit'
import { useToast } from '../../ui/toast'
import { SheetFooter, SheetHeader, usePdfExport } from '../reports/pdf'

function balanceCaption(party: Party, balance: number): DictKey {
  if (balance === 0) return 'noDue'
  if (party.type === 'customer') return balance > 0 ? 'customerWillGive' : 'customerAdvance'
  return balance < 0 ? 'supplierWillGet' : 'supplierAdvance'
}

/** One word for which way a balance points, so the meaning does not rest on colour alone. */
function balanceWord(party: Party, balance: number): DictKey {
  if (balance === 0) return 'settled'
  if (party.type === 'customer') return balance > 0 ? 'due' : 'advance'
  return balance < 0 ? 'youOwe' : 'advance'
}

/** How many entries are drawn at first. A long khata shows the rest on request, to stay quick on a slow phone. */
const FIRST_ROWS = 200

export function PartyPage() {
  const { partyId } = useParams()
  const { t, money, amount, day } = useI18n()
  const { db, shop } = useKhata()
  const navigate = useNavigate()
  const toast = useToast()
  const party = useParty(partyId)
  const entries = usePartyEntries(partyId)
  const [reminding, setReminding] = useState(false)
  const [notice, setNotice] = useState<'copied' | 'copyFailed' | 'shareFailed' | null>(null)
  const [limit, setLimit] = useState(FIRST_ROWS)
  const { exportPdf, busy: pdfBusy, portal } = usePdfExport()

  const rows = useMemo(() => withRunningBalance(entries ?? []), [entries])
  const balance = rows.at(-1)?.balance ?? 0

  /** Newest day first, and inside a day the newest entry first. */
  const groups = useMemo(() => {
    const byDay = new Map<string, EntryWithBalance[]>()
    for (const row of [...rows].reverse().slice(0, limit)) {
      const list = byDay.get(row.entry.entry_date) ?? []
      list.push(row)
      byDay.set(row.entry.entry_date, list)
    }
    return [...byDay.entries()]
  }, [rows, limit])

  if (party === undefined || entries === undefined) return null
  if (party === null) return <Navigate to="/" replace />

  const today = todayDhaka()
  const tone = balanceTone(balance, rows.length > 0)
  const isCustomer = party.type === 'customer'
  const message = t('reminderMessage', { name: party.name, shop: shop.name, amount: amount(balance) })

  const remind = () => {
    if (!isCustomer || balance <= 0) toast(t('reminderNoDue'), 'error')
    else setReminding(true)
  }

  const toggleFavorite = async () => {
    const next = !party.favorite
    try {
      await setFavorite(db, party, next)
      toast(t(next ? 'favoriteAdded' : 'favoriteRemoved'))
    } catch (error) {
      console.error('The favourite could not be saved', error)
      toast(t('favoriteFailed'), 'error')
    }
  }

  const statement = () =>
    exportPdf({
      title: t('statementTitle'),
      fileName: `${safeFileName(party.name)}-${today}.pdf`,
      sheet: <StatementSheet party={party} shop={shop} rows={rows} balance={balance} />,
    })

  return (
    <>
      <TopBar
        title={party.name}
        subtitle={party.phone || t(isCustomer ? 'customer' : 'supplier')}
        fallback={isCustomer ? '/' : '/?type=supplier'}
        actions={
          <>
            <IconButton
              label={t(party.favorite ? 'favoriteRemove' : 'favoriteAdd')}
              tone="light"
              onClick={() => void toggleFavorite()}
            >
              <Star className={cx('size-5', party.favorite && 'fill-gold text-gold')} aria-hidden />
            </IconButton>
            <IconButton label={t('editParty')} tone="light" onClick={() => navigate(`/party/${party.id}/edit`)}>
              <Pencil className="size-5" aria-hidden />
            </IconButton>
          </>
        }
      />
      <Page className="pb-32">
        <section className="ledger-page animate-rise p-5">
          <div className="flex items-center gap-4">
            <Avatar name={party.name} className="size-14 text-2xl" />
            <div className="min-w-0">
              <p className="font-display font-semibold text-ink-soft">{t(balanceCaption(party, balance))}</p>
              <p className={cx('figure text-[clamp(1.7rem,9.6vw,2.5rem)] leading-none break-all', tone)}>{money(balance)}</p>
            </div>
          </div>
          {party.note && <p className="mt-3 border-t border-rule pt-3 text-[0.92rem] text-ink-soft">{party.note}</p>}
          {/* Three across when they fit; with large text they drop under each other instead of running into each other. */}
          <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(5.4rem,1fr))] gap-2">
            <Button variant="line" icon={<BellRing className="size-[1.15rem]" aria-hidden />} onClick={remind}>
              {t('remind')}
            </Button>
            <Button variant="line" busy={pdfBusy} icon={<FileText className="size-[1.15rem]" aria-hidden />} onClick={statement} disabled={rows.length === 0}>
              {t('statement')}
            </Button>
            <Button variant="line" icon={<Phone className="size-[1.15rem]" aria-hidden />} onClick={() => callPhone(party.phone)} disabled={!party.phone}>
              {t('call')}
            </Button>
          </div>
        </section>

        {rows.length === 0 ? (
          <Empty title={t('noEntries')} body={t('noEntriesBody')} />
        ) : (
          <section className="ledger-page with-margin mt-4" aria-label={t('entries')}>
            <div aria-hidden className="ledger-cols border-b-2 border-rule bg-paper-deep/60 py-2 pr-3 pl-8 font-display text-[0.85rem] font-semibold text-ink-soft">
              <span>{t('particulars')}</span>
              <span className="text-right text-due">{t('gave')}</span>
              <span className="text-right text-paid">{t('got')}</span>
            </div>
            {groups.map(([date, list], groupIndex) => (
              <div key={date} className="animate-rise" style={stagger(groupIndex)}>
                <div className="border-b border-rule py-2 pl-8">
                  <span className="stamp">{date === today ? t('today') : day(date)}</span>
                </div>
                <ul className="ruled border-b border-rule">
                  {list.map(({ entry, balance: after }) => (
                    <li key={entry.id}>
                      <Link
                        to={`/party/${party.id}/entry/${entry.id}`}
                        className="ledger-cols min-h-14 py-2 pr-3 pl-8 hover:bg-paper/70 active:bg-paper-deep"
                      >
                        <span className="min-w-0">
                          <span className="line-clamp-2 font-medium break-words">
                            {entry.note ||
                              t(
                                entry.direction === 'gave'
                                  ? isCustomer ? 'gaveCustomerHelp' : 'gaveSupplierHelp'
                                  : isCustomer ? 'gotCustomerHelp' : 'gotSupplierHelp',
                              )}
                          </span>
                          <span className="block text-[0.78rem] text-ink-mute">
                            {t('balance')} {money(after)}
                            {' · '}
                            <span className={cx('font-semibold', balanceTone(after, true))}>{t(balanceWord(party, after))}</span>
                            {entry._err && <span className="ml-2 font-semibold text-due">!</span>}
                          </span>
                        </span>
                        <AmountCell show={entry.direction === 'gave'} name={t('gave')} tone="due">
                          {amount(entry.amount_poisha)}
                        </AmountCell>
                        <AmountCell show={entry.direction === 'got'} name={t('got')} tone="paid">
                          {amount(entry.amount_poisha)}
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
      </Page>

      <ActionBar>
        <Link
          to={`/party/${party.id}/entry/new?dir=gave`}
          className="press flex min-h-14 flex-1 flex-col items-center justify-center rounded-xl bg-due font-display leading-tight font-semibold text-white shadow-lift"
        >
          <span className="text-[1.1rem]">{t('gave')}</span>
          <span className="text-[0.74rem] font-normal opacity-85">{t(isCustomer ? 'gaveCustomerHelp' : 'gaveSupplierHelp')}</span>
        </Link>
        <Link
          to={`/party/${party.id}/entry/new?dir=got`}
          className="press flex min-h-14 flex-1 flex-col items-center justify-center rounded-xl bg-paid font-display leading-tight font-semibold text-white shadow-lift"
        >
          <span className="text-[1.1rem]">{t('got')}</span>
          <span className="text-[0.74rem] font-normal opacity-85">{t(isCustomer ? 'gotCustomerHelp' : 'gotSupplierHelp')}</span>
        </Link>
      </ActionBar>

      <Sheet
        open={reminding}
        onClose={() => {
          setReminding(false)
          setNotice(null)
        }}
        title={t('reminderTitle')}
      >
        <p className="ledger-page p-4 text-ink">{message}</p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          {internationalPhone(party.phone) && (
            <Button variant="paid" icon={<MessageCircle className="size-5" aria-hidden />} onClick={() => openWhatsApp(party.phone, message)}>
              {t('viaWhatsApp')}
            </Button>
          )}
          {party.phone && (
            <Button variant="cover" icon={<Phone className="size-5" aria-hidden />} onClick={() => openSms(party.phone, message)}>
              {t('viaSms')}
            </Button>
          )}
          {canShare() && (
            <Button variant="line" icon={<Share2 className="size-5" aria-hidden />} onClick={async () => setNotice((await shareText(message, t('reminderTitle'))) === 'failed' ? 'shareFailed' : null)}>
              {t('viaShare')}
            </Button>
          )}
          <Button
            variant="line"
            icon={<Copy className="size-5" aria-hidden />}
            onClick={async () => setNotice((await copyText(message)) ? 'copied' : 'copyFailed')}
          >
            {t('copyText')}
          </Button>
        </div>
        {/* Said here, inside the sheet: a message behind an open sheet cannot be seen or heard. */}
        <p role="status" className={cx('mt-3 min-h-6 text-center font-medium', notice === 'copied' ? 'text-paid' : 'text-due')}>
          {notice ? t(notice) : ''}
        </p>
      </Sheet>

      {portal}
    </>
  )
}

interface StatementSheetProps {
  party: Party
  shop: Shop
  rows: EntryWithBalance[]
  balance: number
}

/** The printed statement for one customer or supplier, oldest entry first. */
function StatementSheet({ party, shop, rows, balance }: StatementSheetProps) {
  const { t, money, amount, day } = useI18n()
  const gave = rows.reduce((sum, row) => sum + (row.entry.direction === 'gave' ? row.entry.amount_poisha : 0), 0)
  const got = rows.reduce((sum, row) => sum + (row.entry.direction === 'got' ? row.entry.amount_poisha : 0), 0)
  return (
    <div>
      <SheetHeader shopName={shop.name} shopPhone={shop.phone} title={t('statementTitle')} subtitle={`${party.name}${party.phone ? ` · ${party.phone}` : ''}`} />
      <table>
        <thead>
          <tr>
            <th>{t('date')}</th>
            <th>{t('particulars')}</th>
            <th className="num">{t('gave')}</th>
            <th className="num">{t('got')}</th>
            <th className="num">{t('balance')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ entry, balance: after }) => (
            <tr key={entry.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{day(entry.entry_date)}</td>
              <td>
                {entry.note ||
                  t(
                    entry.direction === 'gave'
                      ? party.type === 'customer' ? 'gaveCustomerHelp' : 'gaveSupplierHelp'
                      : party.type === 'customer' ? 'gotCustomerHelp' : 'gotSupplierHelp',
                  )}
              </td>
              <td className="num" style={{ color: '#b4281e' }}>{entry.direction === 'gave' ? amount(entry.amount_poisha) : ''}</td>
              <td className="num" style={{ color: '#17694a' }}>{entry.direction === 'got' ? amount(entry.amount_poisha) : ''}</td>
              {/* The amount has no sign, so the word says which way it points, in the app's colours. */}
              <td className="num" style={{ whiteSpace: 'nowrap' }}>
                {money(after)} <span style={{ fontSize: '0.78em', color: after > 0 ? '#b4281e' : '#17694a' }}>{t(balanceWord(party, after))}</span>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th colSpan={2}>{t(balanceCaption(party, balance))}</th>
            <th className="num">{amount(gave)}</th>
            <th className="num">{amount(got)}</th>
            <th className="num" style={{ color: balance > 0 ? '#b4281e' : '#17694a' }}>{money(balance)}</th>
          </tr>
        </tfoot>
      </table>
      <SheetFooter />
    </div>
  )
}
