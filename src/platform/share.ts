import { Share } from '@capacitor/share'
import { isNative } from './native'

/** A Bangladesh mobile number as digits with the country code, or '' if it is not one. */
export function internationalPhone(phone: string): string {
  const digits = phone.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/\D/g, '')
  if (/^01\d{9}$/.test(digits)) return `88${digits}`
  if (/^8801\d{9}$/.test(digits)) return digits
  if (/^1\d{9}$/.test(digits)) return `880${digits}`
  return ''
}

/** Empty is fine; otherwise it must look like a phone number. */
export function isPlausiblePhone(phone: string): boolean {
  const text = phone.trim()
  if (text === '') return true
  const digits = text.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/[\s\-+()]/g, '')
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
  window.location.href = `sms:${phone.replace(/[^\d+]/g, '')}?body=${encodeURIComponent(text)}`
}

export function callPhone(phone: string): void {
  window.location.href = `tel:${phone.replace(/[^\d+]/g, '')}`
}

/** True when the device has a share sheet to offer. */
export function canShare(): boolean {
  return isNative || typeof navigator.share === 'function'
}

/** Opens the share sheet. Resolves false if the person closed it or it is not available. */
export async function shareText(text: string, title: string): Promise<boolean> {
  try {
    if (isNative) {
      await Share.share({ text, title, dialogTitle: title })
      return true
    }
    if (typeof navigator.share === 'function') {
      await navigator.share({ text, title })
      return true
    }
  } catch {
    return false
  }
  return false
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
