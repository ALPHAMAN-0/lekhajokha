import { Delete } from 'lucide-react'
import { useCallback, useRef, type KeyboardEvent } from 'react'
import { evaluate, hasOperation, pressKey, prettyExpression, type CalcKey } from '../domain/calc'
import { localDigits, takaToPoisha } from '../domain/money'
import { useI18n } from '../i18n'
import { cx } from './kit'

const ROWS: { key: CalcKey; label: string; kind: 'digit' | 'op' | 'clear' | 'equals' }[][] = [
  [
    { key: 'clear', label: 'C', kind: 'clear' },
    { key: '/', label: '÷', kind: 'op' },
    { key: '*', label: '×', kind: 'op' },
    { key: 'back', label: '⌫', kind: 'op' },
  ],
  [
    { key: '7', label: '7', kind: 'digit' },
    { key: '8', label: '8', kind: 'digit' },
    { key: '9', label: '9', kind: 'digit' },
    { key: '-', label: '−', kind: 'op' },
  ],
  [
    { key: '4', label: '4', kind: 'digit' },
    { key: '5', label: '5', kind: 'digit' },
    { key: '6', label: '6', kind: 'digit' },
    { key: '+', label: '+', kind: 'op' },
  ],
  [
    { key: '1', label: '1', kind: 'digit' },
    { key: '2', label: '2', kind: 'digit' },
    { key: '3', label: '3', kind: 'digit' },
    { key: '%', label: '%', kind: 'op' },
  ],
  [
    { key: '00', label: '00', kind: 'digit' },
    { key: '0', label: '0', kind: 'digit' },
    { key: '.', label: '.', kind: 'digit' },
    { key: '=', label: '=', kind: 'equals' },
  ],
]

const KEYBOARD: Record<string, CalcKey> = {
  Enter: '=',
  '=': '=',
  Backspace: 'back',
  Delete: 'clear',
  Escape: 'clear',
  x: '*',
  X: '*',
  '×': '*',
  '÷': '/',
}

const SPOKEN: Partial<Record<CalcKey, { bn: string; en: string }>> = {
  clear: { bn: 'সব মুছুন', en: 'Clear' },
  back: { bn: 'একটি অঙ্ক মুছুন', en: 'Delete last' },
  '/': { bn: 'ভাগ', en: 'Divide' },
  '*': { bn: 'গুণ', en: 'Multiply' },
  '-': { bn: 'বিয়োগ', en: 'Minus' },
  '+': { bn: 'যোগ', en: 'Plus' },
  '%': { bn: 'শতাংশ', en: 'Percent' },
  '=': { bn: 'সমান', en: 'Equals' },
  '.': { bn: 'দশমিক', en: 'Decimal point' },
}

interface AmountPadProps {
  /** The expression being typed, for example "500+250". */
  value: string
  onChange: (expression: string) => void
  /** Called with a finished calculation when "=" is pressed, for the calculator's tape. */
  onEquals?: (expression: string, result: number) => void
  className?: string
}

/**
 * The number pad used for every amount. It is also a calculator, so a shop
 * owner can type "3 x 120 + 50" straight into an entry.
 */
export function AmountPad({ value, onChange, onEquals, className }: AmountPadProps) {
  const { lang } = useI18n()
  // After "=", the next digit starts a new number instead of joining the result.
  const justEvaluated = useRef(false)

  const press = useCallback(
    (key: CalcKey) => {
      if (key === '=') {
        const result = evaluate(value)
        if (result !== null && hasOperation(value)) {
          onEquals?.(value, result)
          justEvaluated.current = true
        }
        onChange(pressKey(value, '='))
        return
      }
      const startsNumber = /^[0-9.]/.test(key) || key === '00'
      const base = justEvaluated.current && startsNumber ? '' : value
      justEvaluated.current = false
      onChange(pressKey(base, key))
    },
    [value, onChange, onEquals],
  )

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    // Enter or Space on a key that has focus presses that key; it is not the "equals" shortcut.
    if (event.target !== event.currentTarget && (event.key === 'Enter' || event.key === ' ')) return
    const typed = event.key.replace(/[০-৯]/, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)))
    const key = KEYBOARD[typed] ?? (/^[0-9.+\-*/%]$/.test(typed) ? (typed as CalcKey) : null)
    if (!key) return
    event.preventDefault()
    press(key)
  }

  return (
    <div
      role="group"
      aria-label={lang === 'bn' ? 'সংখ্যার প্যাড' : 'Number pad'}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={cx('grid grid-cols-4 gap-2 rounded-2xl outline-offset-4', className)}
    >
      {ROWS.flat().map((item) => (
        <button
          key={item.key}
          type="button"
          aria-label={SPOKEN[item.key]?.[lang] ?? localDigits(item.label, lang)}
          onClick={(event) => {
            // After a tap or a mouse click the pad itself takes the focus back, so Enter on a keyboard
            // still means "equals". A key reached with Tab keeps the focus (detail is 0 there).
            if (event.detail > 0) event.currentTarget.parentElement?.focus({ preventScroll: true })
            press(item.key)
          }}
          className={cx(
            'press figure grid h-[3.25rem] place-items-center rounded-xl text-[1.4rem] select-none sm:h-14',
            item.kind === 'digit' && 'bg-sheet text-ink shadow-sheet active:bg-paper-deep',
            item.kind === 'op' && 'bg-paper-deep text-cover active:bg-rule',
            item.kind === 'clear' && 'bg-due-wash text-due active:bg-[#efcabf]',
            item.kind === 'equals' && 'bg-gold text-ink shadow-lift',
          )}
        >
          {item.key === 'back' ? <Delete className="size-6" aria-hidden /> : localDigits(item.label, lang)}
        </button>
      ))}
    </div>
  )
}

interface AmountDisplayProps {
  expression: string
  tone: 'due' | 'paid' | 'ink'
  label: string
}

/** Shows what has been typed and, while a sum is in progress, what it comes to. */
export function AmountDisplay({ expression, tone, label }: AmountDisplayProps) {
  const { lang, amount } = useI18n()
  const result = evaluate(expression)
  const poisha = result === null ? null : takaToPoisha(result)
  const working = hasOperation(expression)
  const toneClass = tone === 'due' ? 'text-due' : tone === 'paid' ? 'text-paid' : 'text-ink'

  return (
    <div className="ledger-page px-4 pt-3 pb-4 text-right" aria-live="polite">
      <p className="text-left font-display text-[0.85rem] font-semibold text-ink-mute">{label}</p>
      <p className="figure h-6 truncate text-base font-medium text-ink-mute" dir="ltr">
        {working ? localDigits(prettyExpression(expression), lang) : ' '}
      </p>
      <p className={cx('figure truncate text-[2.6rem] leading-none', toneClass)} dir="ltr">
        <span className="mr-1 text-[1.6rem] opacity-70">৳</span>
        {poisha !== null ? amount(poisha) : localDigits(expression === '' || expression === '-' ? '0' : prettyExpression(expression), lang)}
      </p>
    </div>
  )
}

/** The amount an expression stands for, in poisha, or null if it is not a usable amount. */
export function expressionToPoisha(expression: string): number | null {
  const result = evaluate(expression)
  return result === null ? null : takaToPoisha(result)
}
