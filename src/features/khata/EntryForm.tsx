import { useLiveQuery } from 'dexie-react-hooks'
import { Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router'
import { useKhata } from '../../app/session'
import { useParty } from '../../db/hooks'
import { addLedgerEntry, deleteLedgerEntry, updateLedgerEntry } from '../../db/repo'
import { FIRST_DAY, isValidDay, todayDhaka } from '../../domain/dates'
import { poishaToInput } from '../../domain/money'
import type { LedgerDirection, LedgerEntry, Party } from '../../domain/types'
import { useI18n } from '../../i18n'
import type { DictKey } from '../../i18n/en'
import { amountProblem, AmountDisplay, AmountPad, expressionToPoisha } from '../../ui/AmountPad'
import { ActionBar, Button, Confirm, errorProps, Field, IconButton, Page, Segmented, TopBar, useGoBack } from '../../ui/kit'
import { useToast } from '../../ui/toast'

export function EntryForm() {
  const { partyId, entryId } = useParams()
  const { db, shopId } = useKhata()
  const [params] = useSearchParams()
  const party = useParty(partyId)
  const entry = useLiveQuery(async () => {
    if (!entryId) return null
    const found = await db.ledger_entries.get([shopId, entryId])
    return found && !found.deleted_at ? found : null
  }, [db, shopId, entryId])

  if (party === undefined || entry === undefined) return null
  if (party === null || (entryId && entry === null)) return <Navigate to={partyId ? `/party/${partyId}` : '/'} replace />

  return (
    <EntryFormInner
      key={entry?.id ?? 'new'}
      party={party}
      entry={entry}
      initialDirection={entry?.direction ?? (params.get('dir') === 'got' ? 'got' : 'gave')}
    />
  )
}

interface InnerProps {
  party: Party
  entry: LedgerEntry | null
  initialDirection: LedgerDirection
}

function EntryFormInner({ party, entry, initialDirection }: InnerProps) {
  const { t } = useI18n()
  const { db, shopId } = useKhata()
  const leave = useGoBack(`/party/${party.id}`)
  const toast = useToast()
  const today = todayDhaka()
  const [direction, setDirection] = useState<LedgerDirection>(initialDirection)
  const [expression, setExpression] = useState(entry ? poishaToInput(entry.amount_poisha) : '')
  const [date, setDate] = useState(entry?.entry_date ?? today)
  const [note, setNote] = useState(entry?.note ?? '')
  const [error, setError] = useState<DictKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const dateId = useId()
  const noteId = useId()
  const isCustomer = party.type === 'customer'

  const help: DictKey =
    direction === 'gave' ? (isCustomer ? 'gaveCustomerHelp' : 'gaveSupplierHelp') : isCustomer ? 'gotCustomerHelp' : 'gotSupplierHelp'

  const save = async () => {
    const poisha = expressionToPoisha(expression)
    if (poisha === null) return setError(amountProblem(expression))
    if (!isValidDay(date) || date > today) return setError('errDate')
    setError(null)
    setBusy(true)
    try {
      const input = { direction, amount_poisha: poisha, entry_date: date, note }
      if (entry) await updateLedgerEntry(db, entry, input)
      else await addLedgerEntry(db, shopId, { ...input, party_id: party.id })
      toast(t('saved'))
      leave()
    } catch {
      toast(t('errGeneric'), 'error')
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!entry) return
    setBusy(true)
    try {
      await deleteLedgerEntry(db, entry)
      toast(t('deleted'))
      leave()
    } catch {
      toast(t('errGeneric'), 'error')
      setBusy(false)
    }
  }

  return (
    <>
      <TopBar
        title={entry ? t('editEntry') : t(direction === 'gave' ? 'newGave' : 'newGot')}
        subtitle={party.name}
        fallback={`/party/${party.id}`}
        actions={
          entry && (
            <IconButton label={t('delete')} tone="light" onClick={() => setConfirming(true)}>
              <Trash2 className="size-5" aria-hidden />
            </IconButton>
          )
        }
      />
      <Page className="space-y-3 pb-28">
        <Segmented
          label={`${t('gave')} / ${t('got')}`}
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'gave', label: t('gave') },
            { value: 'got', label: t('got') },
          ]}
        />
        <AmountDisplay expression={expression} tone={direction === 'gave' ? 'due' : 'paid'} label={t(help)} />
        {error && (
          <p id={`${dateId}-error`} role="alert" className="rounded-xl bg-due-wash px-4 py-2.5 font-medium text-due">
            {t(error)}
          </p>
        )}
        {/* Side by side when there is room; with large text or a narrow screen the note drops below the date. */}
        <div className="flex flex-wrap gap-3 [&>*:first-child]:w-[9.5rem] [&>*:first-child]:max-w-full [&>*:first-child]:shrink-0 [&>*:last-child]:min-w-[10rem] [&>*:last-child]:flex-1">
          <Field label={t('date')} htmlFor={dateId}>
            <input id={dateId} className="field px-2.5" type="date" min={FIRST_DAY} max={today} value={date} onChange={(event) => setDate(event.target.value)} {...errorProps(dateId, error === 'errDate')} />
          </Field>
          <Field label={t('noteForEntry')} htmlFor={noteId}>
            <input
              id={noteId}
              className="field"
              maxLength={500}
              autoComplete="off"
              enterKeyHint="done"
              placeholder={t('noteEntryPlaceholder')}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
        </div>
        <AmountPad value={expression} onChange={setExpression} />
      </Page>

      <ActionBar>
        <Button size="lg" block variant={direction === 'gave' ? 'due' : 'paid'} busy={busy} onClick={save}>
          {t('save')}
        </Button>
      </ActionBar>

      <Confirm
        open={confirming}
        danger
        busy={busy}
        title={t('deleteEntryTitle')}
        body={t('deleteEntryBody')}
        confirmLabel={t('delete')}
        onConfirm={remove}
        onClose={() => setConfirming(false)}
      />
    </>
  )
}
