import type { Lang } from './types'

/** Bangladesh is UTC+6 all year, with no daylight saving time. */
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000

/** Today's calendar day in Bangladesh, as YYYY-MM-DD, whatever the device's time zone is. */
export function todayDhaka(now: number = Date.now()): string {
  return new Date(now + DHAKA_OFFSET_MS).toISOString().slice(0, 10)
}

function toUtcDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`)
}

/** The earliest and latest day an entry may carry. The cloud database enforces the same range. */
export const FIRST_DAY = '2000-01-01'
export const LAST_DAY = '2100-12-31'

export function isValidDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < FIRST_DAY || day > LAST_DAY) return false
  const date = toUtcDate(day)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day
}

export function addDays(day: string, count: number): string {
  const date = toUtcDate(day)
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}

export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`
}

export function monthEnd(day: string): string {
  const date = toUtcDate(monthStart(day))
  date.setUTCMonth(date.getUTCMonth() + 1)
  date.setUTCDate(0)
  return date.toISOString().slice(0, 10)
}

export function previousMonthStart(day: string): string {
  const date = toUtcDate(monthStart(day))
  date.setUTCMonth(date.getUTCMonth() - 1)
  return date.toISOString().slice(0, 10)
}

const LOCALE: Record<Lang, string> = { bn: 'bn-BD', en: 'en-GB' }

const cache = new Map<string, Intl.DateTimeFormat>()

function formatter(lang: Lang, style: 'long' | 'short' | 'month'): Intl.DateTimeFormat {
  const key = `${lang}:${style}`
  let found = cache.get(key)
  if (!found) {
    const options: Intl.DateTimeFormatOptions =
      style === 'long'
        ? { day: 'numeric', month: 'long', year: 'numeric' }
        : style === 'short'
          ? { day: 'numeric', month: 'short' }
          : { month: 'long', year: 'numeric' }
    found = new Intl.DateTimeFormat(LOCALE[lang], { ...options, timeZone: 'UTC' })
    cache.set(key, found)
  }
  return found
}

/** "25 December 2026" or "২৫ ডিসেম্বর, ২০২৬". */
export function formatDay(day: string, lang: Lang, style: 'long' | 'short' | 'month' = 'long'): string {
  return formatter(lang, style).format(toUtcDate(day))
}

export type RangePreset = 'today' | 'week' | 'month' | 'lastMonth' | 'custom'

export interface DayRange {
  from: string
  to: string
}

export function presetRange(preset: Exclude<RangePreset, 'custom'>, today: string = todayDhaka()): DayRange {
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case 'week':
      return { from: addDays(today, -6), to: today }
    case 'month':
      return { from: monthStart(today), to: today }
    case 'lastMonth': {
      const start = previousMonthStart(today)
      return { from: start, to: monthEnd(start) }
    }
  }
}
