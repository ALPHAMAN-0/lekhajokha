import { Delete } from 'lucide-react'
import { useCallback, useRef, type KeyboardEvent } from 'react'
import { evaluate, hasOperation, pressKey, prettyExpression, type CalcKey } from '../domain/calc'
import { localDigits, MAX_POISHA, takaToPoisha } from '../domain/money'
import type { Lang } from '../domain/types'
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

/**
 * A number with a decimal point, as it is being typed: grouped like money, with
 * the point and the zeros typed so far. A formatted amount would show "12." and
 * "12.0" as "12", and the person could not tell their key press was taken.
 */
function typedNumber(expression: string, lang: Lang, amount: (poisha: number) => string): string | null {
  const match = /^(\d*)\.(\d*)$/.exec(expression)
  if (!match) return null
  const whole = Number(match[1] || '0')
  if (!Number.isSafeInteger(whole * 100)) return null
  return `${amount(whole * 100)}${localDigits(`.${match[2] ?? ''}`, lang)}`
}

/** Shows what has been typed and, while a sum is in progress, what it comes to. */
export function AmountDisplay({ expression, tone, label }: AmountDisplayProps) {
  const { lang, amount } = useI18n()
  const result = evaluate(expression)
  const poisha = result === null ? null : takaToPoisha(result)
  const working = hasOperation(expression)
  const toneClass = tone === 'due' ? 'text-due' : tone === 'paid' ? 'text-paid' : 'text-ink'
  const typed = working ? null : typedNumber(expression, lang, amount)
  const figure =
    typed ?? (poisha !== null ? amount(poisha) : localDigits(expression === '' || expression === '-' ? '0' : prettyExpression(expression), lang))

  return (
    <div className="ledger-page px-4 pt-3 pb-4 text-right" aria-live="polite">
      <p className="text-left font-display text-[0.85rem] font-semibold text-ink-mute">{label}</p>
      {/* Both lines keep their end in view: what was typed last is what the person is looking for. */}
      <p className="figure flex h-6 justify-end overflow-hidden text-base font-medium text-ink-mute" dir="ltr">
        <span className="whitespace-nowrap">{working ? localDigits(prettyExpression(expression), lang) : ' '}</span>
      </p>
      <p className={cx('figure flex justify-end overflow-hidden leading-none', figure.length > 11 ? 'text-[1.9rem]' : 'text-[2.6rem]', toneClass)} dir="ltr">
        <span className="whitespace-nowrap">
          <span className="mr-1 text-[0.62em] opacity-70">৳</span>
          {figure}
        </span>
      </p>
    </div>
  )
}

/** Which message fits an expression that is not a usable amount: nothing typed, or more than the app can hold. */
export function amountProblem(expression: string): 'errAmount' | 'errAmountTooLarge' {
  const result = evaluate(expression)
  return result !== null && result * 100 > MAX_POISHA ? 'errAmountTooLarge' : 'errAmount'
}

/** The amount an expression stands for, in poisha, or null if it is not a usable amount. */
export function expressionToPoisha(expression: string): number | null {
  const result = evaluate(expression)
  return result === null ? null : takaToPoisha(result)
}
