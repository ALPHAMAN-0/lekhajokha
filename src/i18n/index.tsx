import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { formatDay } from '../domain/dates'
import { formatAmount, formatMoney, formatNumber } from '../domain/money'
import type { Lang } from '../domain/types'
import { bn } from './bn'
import { en, type DictKey } from './en'

const DICTS = { bn, en }
const STORAGE_KEY = 'lk.lang'

export type Translate = (key: DictKey, values?: Record<string, string | number>) => string

interface I18n {
  lang: Lang
  setLang: (lang: Lang) => void
  t: Translate
  /** "৳1,250" in the current language's digits. */
  money: (poisha: number) => string
  /** "1,250" with no currency mark. */
  amount: (poisha: number) => string
  /** A count or other plain number. */
  num: (value: number) => string
  day: (day: string, style?: 'long' | 'short' | 'month') => string
}

const I18nContext = createContext<I18n | null>(null)

function readLang(): Lang {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'bn'
  } catch {
    return 'bn'
  }
}

export function translate(lang: Lang, key: DictKey, values?: Record<string, string | number>): string {
  let text: string = DICTS[lang][key]
  if (values) {
    for (const [name, value] of Object.entries(values)) {
      // A function, so that "$" in a name is not read as a replacement pattern.
      text = text.replaceAll(`{${name}}`, () => String(value))
    }
  }
  return text
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(readLang)

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Private browsing can refuse storage; the choice then lasts for this visit only.
    }
  }, [])

  const value = useMemo<I18n>(
    () => ({
      lang,
      setLang,
      t: (key, values) => translate(lang, key, values),
      money: (poisha) => formatMoney(poisha, lang),
      amount: (poisha) => formatAmount(poisha, lang),
      num: (count) => formatNumber(count, lang),
      day: (day, style) => formatDay(day, lang, style),
    }),
    [lang, setLang],
  )

  return <I18nContext value={value}>{children}</I18nContext>
}

export function useI18n(): I18n {
  const value = useContext(I18nContext)
  if (!value) throw new Error('useI18n must be used inside I18nProvider')
  return value
}
