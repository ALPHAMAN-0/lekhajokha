import { describe, expect, it } from 'vitest'
import { amountProblem, expressionToPoisha } from '../ui/AmountPad'
import { evaluate, formatResult, hasOperation, pressKey, type CalcKey } from './calc'
import { addDays, isValidDay, monthEnd, monthStart, presetRange, todayDhaka } from './dates'
import {
  balancesByParty, buildCashRows, buildReport, cashTotals, dueTotals, ledgerCashDirection, matchesPartyFilter, toPartyFilter, withRunningBalance,
} from './ledger'
import { formatAmount, formatMoney, MAX_POISHA, parseAmount, poishaToInput, takaToPoisha, toBanglaDigits, toLatinDigits } from './money'
import type { CashEntry, LedgerEntry, Party } from './types'

function type(keys: string): string {
  let expr = ''
  for (const key of keys.split(' ')) expr = pressKey(expr, key as CalcKey)
  return expr
}

describe('money', () => {
  it('reads typed amounts as poisha without rounding errors', () => {
    expect(parseAmount('1250')).toBe(125000)
    expect(parseAmount('1,250.50')).toBe(125050)
    expect(parseAmount('0.1')).toBe(10)
    expect(parseAmount('19.99')).toBe(1999)
    expect(parseAmount('৳ ১২৫০.৫')).toBe(125050)
  })

  it('refuses text that is not a valid amount', () => {
    for (const bad of ['', '0', '0.00', '-5', '1.234', 'abc', '1e5', '99999999999999']) {
      expect(parseAmount(bad)).toBeNull()
    }
  })

  it('turns calculator results into poisha', () => {
    expect(takaToPoisha(0.1 + 0.2)).toBe(30)
    expect(takaToPoisha(1.005)).toBe(101)
    expect(takaToPoisha(0)).toBeNull()
    expect(takaToPoisha(-4)).toBeNull()
    expect(takaToPoisha(Number.POSITIVE_INFINITY)).toBeNull()
  })

  it('formats with lakh grouping in both languages', () => {
    expect(formatAmount(123456750, 'en')).toBe('12,34,567.5')
    expect(formatAmount(123456700, 'bn')).toBe('১২,৩৪,৫৬৭')
    expect(formatMoney(-50000, 'en')).toBe('৳500')
  })

  it('converts digits both ways', () => {
    expect(toBanglaDigits('2026')).toBe('২০২৬')
    expect(toLatinDigits('২০২৬')).toBe('2026')
  })
})

describe('calculator', () => {
  it('follows operator precedence', () => {
    expect(evaluate('2+3*4')).toBe(14)
    expect(evaluate('100-20/4')).toBe(95)
    expect(evaluate('-5+8')).toBe(3)
  })

  it('hides floating point noise', () => {
    expect(evaluate('0.1+0.2')).toBe(0.3)
    expect(evaluate('1.1*3')).toBe(3.3)
  })

  it('treats percent the way a shop calculator does', () => {
    expect(evaluate('200+10%')).toBe(220)
    expect(evaluate('200-10%')).toBe(180)
    expect(evaluate('200*10%')).toBe(20)
    expect(evaluate('50%')).toBe(0.5)
  })

  it('ignores a trailing operator and refuses broken input', () => {
    expect(evaluate('500+')).toBe(500)
    expect(evaluate('')).toBeNull()
    expect(evaluate('5/0')).toBeNull()
    expect(evaluate('5**2')).toBeNull()
    expect(evaluate('alert(1)')).toBeNull()
  })

  it('builds a sane expression from key presses', () => {
    expect(type('5 0 0 + 2 5 0')).toBe('500+250')
    expect(type('5 + * 2')).toBe('5*2')
    expect(type('0 0 7')).toBe('7')
    expect(type('. 5')).toBe('0.5')
    expect(type('1 . 2 . 3')).toBe('1.23')
    expect(type('+ 5')).toBe('5')
    expect(type('5 % 3')).toBe('5%')
    expect(type('5 00 back')).toBe('50')
    expect(type('5 0 0 + 2 5 0 =')).toBe('750')
    expect(type('9 clear')).toBe('')
  })

  it('limits one number to twelve digits', () => {
    expect(type('1 2 3 4 5 6 7 8 9 0 1 2 3 4')).toBe('123456789012')
  })

  it('knows when there is something to work out', () => {
    expect(hasOperation('500')).toBe(false)
    expect(hasOperation('-500')).toBe(false)
    expect(hasOperation('500-1')).toBe(true)
    expect(hasOperation('5%')).toBe(true)
  })
})

describe('dates', () => {
  it('uses the Bangladesh calendar day', () => {
    // 19:30 UTC on 24 Dec is 01:30 on 25 Dec in Dhaka.
    expect(todayDhaka(Date.UTC(2026, 11, 24, 19, 30))).toBe('2026-12-25')
    expect(todayDhaka(Date.UTC(2026, 11, 24, 17, 59))).toBe('2026-12-24')
  })

  it('does day and month arithmetic', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29')
    expect(monthStart('2026-12-25')).toBe('2026-12-01')
    expect(monthEnd('2026-02-10')).toBe('2026-02-28')
    expect(presetRange('lastMonth', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(presetRange('week', '2026-12-25')).toEqual({ from: '2026-12-19', to: '2026-12-25' })
  })

  it('checks that a day really exists', () => {
    expect(isValidDay('2026-02-28')).toBe(true)
    expect(isValidDay('2026-02-30')).toBe(false)
    expect(isValidDay('26-2-3')).toBe(false)
    // The cloud database accepts only this range, so the app refuses the rest too.
    expect(isValidDay('1999-12-31')).toBe(false)
    expect(isValidDay('2000-01-01')).toBe(true)
    expect(isValidDay('2100-12-31')).toBe(true)
    expect(isValidDay('2101-01-01')).toBe(false)
  })
})

const base = { shop_id: 's', created_at: '2026-12-01T00:00:00.000Z', edited_ms: 1, deleted_at: null }

function party(id: string, kind: Party['type']): Party {
  return { ...base, id, type: kind, name: id, phone: '', note: '' }
}

function entry(id: string, partyId: string, direction: LedgerEntry['direction'], taka: number, day: string, deleted = false): LedgerEntry {
  return { ...base, id, party_id: partyId, direction, amount_poisha: taka * 100, entry_date: day, note: '', deleted_at: deleted ? 'x' : null }
}

function cash(id: string, direction: CashEntry['direction'], category: string, taka: number, day: string): CashEntry {
  return { ...base, id, direction, category, amount_poisha: taka * 100, entry_date: day, note: '' }
}

describe('ledger', () => {
  const rahim = party('rahim', 'customer')
  const karim = party('karim', 'supplier')
  const parties = new Map([
    [rahim.id, rahim],
    [karim.id, karim],
  ])
  const entries = [
    entry('1', 'rahim', 'gave', 500, '2026-12-01'),
    entry('2', 'rahim', 'got', 200, '2026-12-03'),
    entry('3', 'karim', 'got', 1000, '2026-12-02'),
    entry('4', 'karim', 'gave', 400, '2026-12-04'),
    entry('5', 'rahim', 'gave', 999, '2026-12-05', true),
  ]

  it('works out who owes whom, skipping deleted entries', () => {
    const balances = balancesByParty(entries)
    expect(balances.get('rahim')).toBe(30000)
    expect(balances.get('karim')).toBe(-60000)
    expect(dueTotals([rahim, karim], balances)).toEqual({ receivable: 30000, payable: 60000 })
  })

  it('keeps a running balance in date order', () => {
    const rows = withRunningBalance(entries.filter((item) => item.party_id === 'rahim'))
    expect(rows.map((row) => row.balance)).toEqual([50000, 30000])
  })

  it('counts only real payments as cash', () => {
    expect(ledgerCashDirection('customer', 'got')).toBe('in')
    expect(ledgerCashDirection('customer', 'gave')).toBeNull()
    expect(ledgerCashDirection('supplier', 'gave')).toBe('out')
    expect(ledgerCashDirection('supplier', 'got')).toBeNull()
  })

  it('builds the cash book from cash entries and ledger payments', () => {
    const cashEntries = [cash('a', 'in', 'sale', 800, '2026-12-03'), cash('b', 'out', 'expense', 150, '2026-12-04')]
    const rows = buildCashRows(cashEntries, entries, parties)
    expect(rows.map((row) => row.key)).toEqual(['l:4', 'c:b', 'l:2', 'c:a'])
    expect(cashTotals(rows)).toEqual({ in: 100000, out: 55000, net: 45000 })
    expect(cashTotals(rows, { from: '2026-12-04', to: '2026-12-04' })).toEqual({ in: 0, out: 55000, net: -55000 })
  })

  it('summarises a date range', () => {
    const cashEntries = [cash('a', 'in', 'sale', 800, '2026-12-03'), cash('b', 'out', 'expense', 150, '2026-12-04')]
    const report = buildReport({ from: '2026-12-03', to: '2026-12-04' }, cashEntries, entries, parties)
    expect(report.creditSales).toBe(0)
    expect(report.collections).toBe(20000)
    expect(report.supplierPayments).toBe(40000)
    expect(report.cashSales).toBe(80000)
    expect(report.expenses).toBe(15000)
    expect(report.cash).toEqual({ in: 100000, out: 55000, net: 45000 })
    expect(report.closingCash).toBe(45000)
    expect(report.days).toEqual([
      { date: '2026-12-04', in: 0, out: 55000 },
      { date: '2026-12-03', in: 100000, out: 0 },
    ])
  })
})

describe('text the cloud can store', () => {
  it('drops the NUL character and broken halves of an emoji, and nothing else', async () => {
    const { storable } = await import('./text')
    expect(storable('ka\0rim')).toBe('karim')
    expect(storable('ka\ud800rim')).toBe('karim')
    expect(storable('\udc00')).toBe('')
    expect(storable('করিম মিয়া 😀 ৳৫০০')).toBe('করিম মিয়া 😀 ৳৫০০')
  })
})

describe('phone links', () => {
  it('understands numbers typed in Bangla digits', async () => {
    const { internationalPhone, isPlausiblePhone } = await import('../platform/share')
    expect(internationalPhone('০১৭১২৩৪৫৬৭৮')).toBe('8801712345678')
    expect(internationalPhone('+880 1712-345678')).toBe('8801712345678')
    expect(internationalPhone('12345')).toBe('')
    expect(isPlausiblePhone('০১৭১২-৩৪৫৬৭৮')).toBe(true)
    expect(isPlausiblePhone('abc')).toBe(false)
  })
})

// The amount an entry is saved with comes from the amount pad, not from parseAmount.
describe('amount pad', () => {
  it('accepts one poisha up to the largest amount, and nothing outside', () => {
    expect(expressionToPoisha('0.01')).toBe(1)
    expect(expressionToPoisha('10000000000')).toBe(MAX_POISHA)
    for (const bad of ['', '0', '0.004', '100-100', '50-80', '10000000000+0.01', '999999999999*999999999999']) {
      expect(expressionToPoisha(bad)).toBeNull()
    }
  })

  it('does sums the way a shop does them', () => {
    expect(expressionToPoisha('3*120+50')).toBe(41_000)
    expect(expressionToPoisha('100/3*3')).toBe(10_000)
    expect(expressionToPoisha('200+5%+5%')).toBe(22_050)
    for (const bad of ['5/0', '0/0', '100+5/0', '100-100%']) expect(expressionToPoisha(bad)).toBeNull()
  })

  it('rounds half a poisha up, also where binary numbers fall just short of the half', () => {
    expect(expressionToPoisha('10.075')).toBe(1008)
    expect(expressionToPoisha('29*7.5%')).toBe(218)
    expect(expressionToPoisha('1.005')).toBe(101)
    expect(expressionToPoisha('0.1+0.2')).toBe(30)
  })

  it('opens a saved amount for editing and reads back the same amount', () => {
    const changed: number[] = []
    const check = (poisha: number) => {
      if (expressionToPoisha(poishaToInput(poisha)) !== poisha) changed.push(poisha)
    }
    for (let poisha = 1; poisha <= 30_000; poisha += 1) check(poisha)
    for (let poisha = MAX_POISHA; poisha > MAX_POISHA - 20_000; poisha -= 1) check(poisha)
    for (let step = 1; step < 20_000; step += 1) check((step * 9_999_991) % MAX_POISHA || 1)
    expect(changed.slice(0, 5)).toEqual([])
  })

  it('tells "nothing typed" apart from "too much"', () => {
    expect(amountProblem('')).toBe('errAmount')
    expect(amountProblem('0')).toBe('errAmount')
    expect(amountProblem('5-9')).toBe('errAmount')
    expect(amountProblem('10000000000.01')).toBe('errAmountTooLarge')
    expect(amountProblem('99999999*99999999')).toBe('errAmountTooLarge')
  })
})

describe('calculator results', () => {
  it('never hands back a result in a form the calculator cannot read', () => {
    expect(formatResult(1234.5)).toBe('1234.5')
    expect(formatResult(0.00000012)).toBe('0.00000012')
    // Past this size JavaScript writes a number as "1e+22", which is not a sum the calculator can go on from.
    expect(formatResult(1e22)).toBe('0')
    expect(formatResult(1e300)).toBe('0')
    expect(evaluate(formatResult(1e22))).toBe(0)
    expect(formatResult(123456789012345680000)).toMatch(/^\d+$/)
  })
})

describe('day boundaries', () => {
  it('changes the day at midnight in Dhaka, not in London', () => {
    expect(todayDhaka(Date.UTC(2026, 11, 31, 17, 59, 59, 999))).toBe('2026-12-31')
    expect(todayDhaka(Date.UTC(2026, 11, 31, 18, 0))).toBe('2027-01-01')
  })

  it('knows leap years and month ends', () => {
    expect(presetRange('lastMonth', '2028-03-31')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(presetRange('lastMonth', '2027-03-31')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    expect(presetRange('week', '2028-03-03')).toEqual({ from: '2028-02-26', to: '2028-03-03' })
    expect(isValidDay('2028-02-29')).toBe(true)
    expect(isValidDay('2027-02-29')).toBe(false)
    expect(isValidDay('2100-02-29')).toBe(false)
  })
})

describe('report and due edges', () => {
  it('gives zeros for an empty khata', () => {
    const report = buildReport({ from: '2026-12-01', to: '2026-12-31' }, [], [], new Map())
    expect(report).toMatchObject({ creditSales: 0, collections: 0, closingCash: 0, days: [], cash: { in: 0, out: 0, net: 0 } })
    expect(dueTotals([], new Map())).toEqual({ receivable: 0, payable: 0 })
  })

  it('carries cash from before the range into the closing figure, which can be below zero', () => {
    const before = [{ ...base, id: 'a', direction: 'out' as const, amount_poisha: 1, category: 'expense', note: '', entry_date: '2026-11-30' }]
    const report = buildReport({ from: '2026-12-01', to: '2026-12-31' }, before, [], new Map())
    expect(report.cash.out).toBe(0)
    expect(report.closingCash).toBe(-1)
    expect(report.days).toEqual([])
  })

  it('counts nothing for a person whose entries are all deleted', () => {
    const entries = [entry('1', 'a', 'gave', 5, '2026-12-25', true)]
    expect(withRunningBalance(entries)).toEqual([])
    expect(dueTotals([party('a', 'customer')], balancesByParty(entries))).toEqual({ receivable: 0, payable: 0 })
  })

  it('counts an advance as money to give back', () => {
    const karim = party('a', 'customer')
    const entries = [entry('1', 'a', 'got', 1, '2026-12-25')]
    expect(dueTotals([karim], balancesByParty(entries))).toEqual({ receivable: 0, payable: 100 })
    expect(buildCashRows([], entries, new Map([[karim.id, karim]])).map((row) => row.entryId)).toEqual(['1'])
  })
})

describe('the filter of the customer and supplier lists', () => {
  const star = { favorite: true }
  const plain = {}

  it('shows everyone under "all"', () => {
    expect(matchesPartyFilter(plain, 0, 'all')).toBe(true)
    expect(matchesPartyFilter(star, 500, 'all')).toBe(true)
  })

  it('shows only marked people under "favorite", whatever their balance', () => {
    expect(matchesPartyFilter(star, 0, 'favorite')).toBe(true)
    expect(matchesPartyFilter(plain, 500, 'favorite')).toBe(false)
    // A row from before the mark existed has no field at all.
    expect(matchesPartyFilter({ favorite: undefined }, 500, 'favorite')).toBe(false)
  })

  it('splits people by whether any money is still open, in either direction', () => {
    expect(matchesPartyFilter(plain, 500, 'open')).toBe(true)
    expect(matchesPartyFilter(plain, -500, 'open')).toBe(true)
    expect(matchesPartyFilter(plain, 0, 'open')).toBe(false)
    expect(matchesPartyFilter(plain, 0, 'settled')).toBe(true)
    expect(matchesPartyFilter(plain, -1, 'settled')).toBe(false)
  })

  it('reads a filter from an address, and takes anything unknown as "all"', () => {
    expect(toPartyFilter('favorite')).toBe('favorite')
    expect(toPartyFilter('settled')).toBe('settled')
    expect(toPartyFilter('everything')).toBe('all')
    expect(toPartyFilter(null)).toBe('all')
  })
})
