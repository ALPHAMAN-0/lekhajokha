import { Eraser } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { evaluate, hasOperation, prettyExpression } from '../../domain/calc'
import { formatCalc, localDigits } from '../../domain/money'
import { useI18n } from '../../i18n'
import { AmountPad } from '../../ui/AmountPad'
import { cx, IconButton, Page, TopBar } from '../../ui/kit'

interface TapeLine {
  id: number
  expression: string
  result: number
}

const TAPE_KEY = 'lk.tape'
const TAPE_LIMIT = 40

function readTape(): TapeLine[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(TAPE_KEY) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (line): line is TapeLine =>
        typeof line === 'object' && line !== null && typeof (line as TapeLine).expression === 'string' && typeof (line as TapeLine).result === 'number',
    )
  } catch {
    return []
  }
}

/** A calculator with a paper tape, like the one beside a shop's cash drawer. */
export function CalculatorPage() {
  const { t, lang } = useI18n()
  const [expression, setExpression] = useState('')
  const [tape, setTape] = useState<TapeLine[]>(readTape)
  const tapeEnd = useRef<HTMLLIElement>(null)

  useEffect(() => {
    try {
      localStorage.setItem(TAPE_KEY, JSON.stringify(tape))
    } catch {
      // The tape is a convenience; if it cannot be saved it simply does not survive a restart.
    }
    tapeEnd.current?.scrollIntoView({ block: 'end' })
  }, [tape])

  const onEquals = useCallback((typed: string, result: number) => {
    setTape((lines) => [...lines, { id: Date.now(), expression: typed, result }].slice(-TAPE_LIMIT))
  }, [])

  const live = evaluate(expression)
  const working = hasOperation(expression)
  // A number still being typed is shown as typed: "12." and "12.0" would otherwise both read "12".
  const typing = !working && /\.\d*0$|\.$/.test(expression)
  const shown = typing
    ? localDigits(expression, lang)
    : live !== null
      ? formatCalc(live, lang)
      : localDigits(expression === '' ? '0' : prettyExpression(expression), lang)

  return (
    <>
      <TopBar
        title={t('calculator')}
        fallback="/more"
        actions={
          tape.length > 0 && (
            <IconButton label={t('clearTape')} tone="light" onClick={() => setTape([])}>
              <Eraser className="size-5" aria-hidden />
            </IconButton>
          )
        }
      />
      <Page className="flex min-h-[calc(100dvh-4rem)] max-w-md flex-col pb-5">
        <div className="ledger-page flex min-h-32 flex-1 flex-col justify-end">
          <ul aria-label={t('tape')} className="no-scrollbar max-h-[34dvh] overflow-y-auto px-4 pt-3">
            {tape.map((line) => (
              <li key={line.id} className="figure animate-fade border-b border-dashed border-rule py-1.5 text-right text-ink-mute last:border-b-0" dir="ltr">
                <button type="button" className="w-full text-right" onClick={() => setExpression(String(line.result))}>
                  <span className="block truncate text-[0.95rem] font-medium">{localDigits(prettyExpression(line.expression), lang)}</span>
                  <span className="block truncate text-[1.15rem] text-ink-soft">= {formatCalc(line.result, lang)}</span>
                </button>
              </li>
            ))}
            <li ref={tapeEnd} aria-hidden />
          </ul>
          <div className="border-t-2 border-rule px-4 pt-2 pb-4 text-right" aria-live="polite">
            <p className="figure flex h-6 justify-end overflow-hidden text-base font-medium text-ink-mute" dir="ltr">
              <span className="whitespace-nowrap">{working ? localDigits(prettyExpression(expression), lang) : ' '}</span>
            </p>
            <p className={cx('figure flex justify-end overflow-hidden leading-none text-ink', shown.length > 11 ? 'text-[2rem]' : 'text-[2.8rem]')} dir="ltr">
              <span className="whitespace-nowrap">{shown}</span>
            </p>
          </div>
        </div>
        <AmountPad className="mt-4" value={expression} onChange={setExpression} onEquals={onEquals} />
      </Page>
    </>
  )
}
