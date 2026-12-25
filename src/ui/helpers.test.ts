import { describe, expect, it } from 'vitest'
import { translate } from '../i18n'
import { bn } from '../i18n/bn'
import { en } from '../i18n/en'
import { isShareCancel, safeFileName } from '../platform/files'
import { internationalPhone } from '../platform/share'
import { balanceTone } from './kit'

describe('balance colour', () => {
  it('is red while money is due, green once it is paid, grey on an empty page', () => {
    expect(balanceTone(1, true)).toBe('text-due')
    expect(balanceTone(0, true)).toBe('text-paid')
    expect(balanceTone(-1, true)).toBe('text-paid')
    expect(balanceTone(0, false)).toBe('text-ink-mute')
  })

  it('shows money the shop will give a supplier in green, like the "will give" total on the home screen', () => {
    // A supplier's balance is below zero when the shop owes them.
    expect(balanceTone(-60_000, true)).toBe('text-paid')
  })
})

describe('file names', () => {
  it('keep a Bangla name, so two people do not get the same file name', () => {
    expect(safeFileName('করিম মিয়া')).toBe('করিম-মিয়া')
    expect(safeFileName('রহিম স্টোর')).not.toBe(safeFileName('করিম স্টোর'))
    expect(safeFileName('Rahim Store 2')).toBe('Rahim-Store-2')
  })

  it('can never point outside the folder they are saved in', () => {
    expect(safeFileName('../../etc')).toBe('etc')
    expect(safeFileName('a/b\\c:d')).toBe('abcd')
    expect(safeFileName('  ')).toBe('khata')
    expect(safeFileName('😀😀')).toBe('khata')
  })

  it('are cut by whole characters', () => {
    expect(Array.from(safeFileName('ক'.repeat(100)))).toHaveLength(40)
    expect(safeFileName('x'.repeat(100))).toHaveLength(40)
  })
})

describe('the share sheet', () => {
  it('reads a closed share sheet as a choice, not as a failure', () => {
    expect(isShareCancel(new Error('Share canceled'))).toBe(true)
    expect(isShareCancel(new DOMException('The user aborted a request', 'AbortError'))).toBe(true)
    expect(isShareCancel(new Error('File not found'))).toBe(false)
    expect(isShareCancel(undefined)).toBe(false)
  })
})

describe('messages and phone numbers', () => {
  it('fills every placeholder of the reminder in both languages', () => {
    for (const lang of ['bn', 'en'] as const) {
      const message = translate(lang, 'reminderMessage', { name: 'Karim', shop: 'Rahim Store', amount: '550' })
      expect(message).toContain('Karim')
      expect(message).toContain('Rahim Store')
      expect(message).toContain('৳550')
      expect(message).not.toMatch(/\{\w+\}/)
    }
  })

  it('keeps a name with a dollar sign as it was typed', () => {
    expect(translate('en', 'deletePartyTitle', { name: 'A$$ets & $1 Shop $&' })).toBe('Delete A$$ets & $1 Shop $&?')
  })

  it('has the same messages, with the same placeholders, in Bangla and English', () => {
    const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join()
    const english: Record<string, string> = en
    const bangla: Record<string, string> = bn
    expect(Object.keys(bangla).sort()).toEqual(Object.keys(english).sort())
    expect(Object.keys(english).filter((key) => holes(english[key] ?? '') !== holes(bangla[key] ?? ''))).toEqual([])
  })

  it('reads a Bangladesh mobile number however it is written', () => {
    for (const written of ['01712345678', '+8801712345678', '8801712345678', '008801712345678', '1712345678', '০১৭১২-৩৪৫৬৭৮']) {
      expect(internationalPhone(written)).toBe('8801712345678')
    }
    expect(internationalPhone('12345')).toBe('')
  })
})
