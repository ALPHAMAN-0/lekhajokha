import { useLiveQuery } from 'dexie-react-hooks'
import { Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router'
import { useKhata } from '../../app/session'
import { addCashEntry, deleteCashEntry, updateCashEntry } from '../../db/repo'
import { FIRST_DAY, isValidDay, todayDhaka } from '../../domain/dates'
import { poishaToInput } from '../../domain/money'
import { CASH_IN_CATEGORIES, CASH_OUT_CATEGORIES, type CashDirection, type CashEntry } from '../../domain/types'
import { useI18n } from '../../i18n'
import type { DictKey } from '../../i18n/en'
import { amountProblem, AmountDisplay, AmountPad, expressionToPoisha } from '../../ui/AmountPad'
import { ActionBar, Button, Confirm, cx, errorProps, Field, IconButton, Page, Segmented, TopBar, useGoBack } from '../../ui/kit'
import { useToast } from '../../ui/toast'
import { categoryLabel } from './category'

export function CashForm() {
  const { entryId } = useParams()
  const { db, shopId } = useKhata()
  const [params] = useSearchParams()
  const entry = useLiveQuery(async () => {
    if (!entryId) return null
    const found = await db.cash_entries.get([shopId, entryId])
    return found && !found.deleted_at ? found : null
  }, [db, shopId, entryId])

  if (entry === undefined) return null
  if (entryId && entry === null) return <Navigate to="/cash" replace />

  return <CashFormInner key={entry?.id ?? 'new'} entry={entry} initialDirection={entry?.direction ?? (params.get('dir') === 'out' ? 'out' : 'in')} />
}

function CashFormInner({ entry, initialDirection }: { entry: CashEntry | null; initialDirection: CashDirection }) {
  const { t } = useI18n()
  const { db, shopId } = useKhata()
  const leave = useGoBack('/cash')
  const toast = useToast()
  const today = todayDhaka()
  const [direction, setDirection] = useState<CashDirection>(initialDirection)
  const [category, setCategory] = useState<string>(entry?.category ?? (initialDirection === 'in' ? 'sale' : 'expense'))
  const [expression, setExpression] = useState(entry ? poishaToInput(entry.amount_poisha) : '')
  const [date, setDate] = useState(entry?.entry_date ?? today)
  const [note, setNote] = useState(entry?.note ?? '')
  const [error, setError] = useState<DictKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const dateId = useId()
  const noteId = useId()

  const categories: readonly string[] = direction === 'in' ? CASH_IN_CATEGORIES : CASH_OUT_CATEGORIES

  const changeDirection = (next: CashDirection) => {
    // Tapping the side already chosen changes nothing, least of all the category picked a moment ago.
    if (next === direction) return
    setDirection(next)
    setCategory(next === 'in' ? 'sale' : 'expense')
  }

  const save = async () => {
    const poisha = expressionToPoisha(expression)
    if (poisha === null) return setError(amountProblem(expression))
    if (!isValidDay(date) || date > today) return setError('errDate')
    setError(null)
    setBusy(true)
    try {
      const input = { direction, category, amount_poisha: poisha, entry_date: date, note }
      if (entry) await updateCashEntry(db, entry, input)
      else await addCashEntry(db, shopId, input)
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
      await deleteCashEntry(db, entry)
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
        title={entry ? t('editCash') : t(direction === 'in' ? 'newCashIn' : 'newCashOut')}
        fallback="/cash"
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
          label={`${t('cashIn')} / ${t('cashOut')}`}
          value={direction}
          onChange={changeDirection}
          options={[
            { value: 'in', label: t('cashIn') },
            { value: 'out', label: t('cashOut') },
          ]}
        />
        <AmountDisplay expression={expression} tone={direction === 'in' ? 'paid' : 'due'} label={categoryLabel(t, category)} />
        {error && (
          <p id={`${dateId}-error`} role="alert" className="rounded-xl bg-due-wash px-4 py-2.5 font-medium text-due">
            {t(error)}
          </p>
        )}
        <div role="group" aria-label={t('category')} className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1">
          {categories.map((item) => {
            const active = item === category
            return (
              <button
                key={item}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(item)}
                className={cx(
                  'press min-h-11 shrink-0 rounded-full border-[1.5px] px-4 font-display font-semibold',
                  active ? 'border-cover bg-cover text-white' : 'border-rule bg-sheet text-ink-soft',
                )}
              >
                {categoryLabel(t, item)}
              </button>
            )
          })}
        </div>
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
        <Button size="lg" block variant={direction === 'in' ? 'paid' : 'due'} busy={busy} onClick={save}>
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
