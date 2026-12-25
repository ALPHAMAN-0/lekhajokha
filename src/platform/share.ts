import { Share } from '@capacitor/share'
import { toLatinDigits } from '../domain/money'
import { isShareCancel } from './files'
import { isNative } from './native'

/** Digits and + only, with Bangla digits turned into the ones a dialer understands. */
function dialable(phone: string): string {
  return toLatinDigits(phone).replace(/[^\d+]/g, '')
}

/** A Bangladesh mobile number as digits with the country code, or '' if it is not one. */
export function internationalPhone(phone: string): string {
  // 00880... is the same number as +880...
  const digits = toLatinDigits(phone).replace(/\D/g, '').replace(/^00/, '')
  if (/^01\d{9}$/.test(digits)) return `88${digits}`
  if (/^8801\d{9}$/.test(digits)) return digits
  if (/^1\d{9}$/.test(digits)) return `880${digits}`
  return ''
}

/** Empty is fine; otherwise it must look like a phone number. */
export function isPlausiblePhone(phone: string): boolean {
  const text = phone.trim()
  if (text === '') return true
  const digits = toLatinDigits(text).replace(/[\s\-+()]/g, '')
  return /^\d{6,15}$/.test(digits)
}

function openExternal(url: string): void {
  window.open(url, isNative ? '_system' : '_blank', 'noopener')
}

export function openWhatsApp(phone: string, text: string): void {
  const number = internationalPhone(phone)
  openExternal(`https://wa.me/${number}?text=${encodeURIComponent(text)}`)
}

export function openSms(phone: string, text: string): void {
  window.location.href = `sms:${dialable(phone)}?body=${encodeURIComponent(text)}`
}

export function callPhone(phone: string): void {
  window.location.href = `tel:${dialable(phone)}`
}

/** True when the device has a share sheet to offer. */
export function canShare(): boolean {
  return isNative || typeof navigator.share === 'function'
}

/** Opens the share sheet. 'cancelled' means the person closed it; 'failed' means it could not open. */
export async function shareText(text: string, title: string): Promise<'shared' | 'cancelled' | 'failed'> {
  try {
    if (isNative) {
      await Share.share({ text, title, dialogTitle: title })
      return 'shared'
    }
    if (typeof navigator.share === 'function') {
      await navigator.share({ text, title })
      return 'shared'
    }
  } catch (error) {
    return isShareCancel(error) ? 'cancelled' : 'failed'
  }
  return 'failed'
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
