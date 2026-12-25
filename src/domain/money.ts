import type { Lang } from './types'

/** Largest amount one entry may hold: 10,000,000,000 taka, in poisha. */
export const MAX_POISHA = 1_000_000_000_000

const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯'

export function toLatinDigits(text: string): string {
  return text.replace(/[০-৯]/g, (digit) => String(BANGLA_DIGITS.indexOf(digit)))
}

export function toBanglaDigits(text: string): string {
  return text.replace(/[0-9]/g, (digit) => BANGLA_DIGITS[Number(digit)] ?? digit)
}

export function localDigits(text: string, lang: Lang): string {
  return lang === 'bn' ? toBanglaDigits(text) : text
}

/**
 * Reads typed text such as "1,250.50" or "১২৫০" as poisha.
 * Works on the text itself, so no decimal rounding error can creep in.
 * Returns null when the text is not a valid amount above zero.
 */
export function parseAmount(input: string): number | null {
  const text = toLatinDigits(input).replace(/[,\s৳]/g, '')
  if (!/^\d{1,11}(\.\d{0,2})?$/.test(text)) return null
  const [whole = '0', fraction = ''] = text.split('.')
  const poisha = Number(whole) * 100 + Number((fraction + '00').slice(0, 2))
  return poisha >= 1 && poisha <= MAX_POISHA ? poisha : null
}

/** Turns a calculator result (in taka) into poisha, or null if it cannot be an entry amount. */
export function takaToPoisha(taka: number): number | null {
  if (!Number.isFinite(taka)) return null
  // 10.075 * 100 is 1007.4999999999999 in binary. Rounding to six decimals first puts it back on 1007.5.
  const poisha = Math.round(Number((taka * 100).toFixed(6)))
  return poisha >= 1 && poisha <= MAX_POISHA ? poisha : null
}

const formatters: Record<Lang, Intl.NumberFormat> = {
  bn: new Intl.NumberFormat('bn-BD', { minimumFractionDigits: 0, maximumFractionDigits: 2 }),
  en: new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }),
}

/** "12,34,567.5" or "১২,৩৪,৫৬৭.৫": lakh grouping, no sign, no currency mark. */
export function formatAmount(poisha: number, lang: Lang): string {
  return formatters[lang].format(Math.abs(poisha) / 100)
}

/** Amount with the taka sign in front. The caller shows whether it is owed or paid. */
export function formatMoney(poisha: number, lang: Lang): string {
  return `৳${formatAmount(poisha, lang)}`
}

/** A plain number (not money) in the language's digits. */
export function formatNumber(value: number, lang: Lang): string {
  return formatters[lang].format(value)
}

const calcFormatters: Record<Lang, Intl.NumberFormat> = {
  bn: new Intl.NumberFormat('bn-BD', { maximumFractionDigits: 6 }),
  en: new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 }),
}

/** A calculator result: may be negative and may have more than two decimals. */
export function formatCalc(value: number, lang: Lang): string {
  return calcFormatters[lang].format(value).replace('-', '−')
}

/** Poisha as the plain text a person would type, for filling an edit form: 125050 -> "1250.5". */
export function poishaToInput(poisha: number): string {
  return String(poisha / 100)
}
