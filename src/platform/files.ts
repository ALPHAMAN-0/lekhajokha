import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { isNative } from './native'

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.readAsDataURL(blob)
  })
}

/**
 * Hands a file to the person. In a browser it downloads. In the Android app it
 * is written to the app's cache and the share sheet opens, so it can be saved
 * to the phone, sent on WhatsApp or put in Drive.
 */
export async function saveFile(name: string, blob: Blob, shareTitle: string): Promise<void> {
  if (isNative) {
    const written = await Filesystem.writeFile({ path: name, data: await blobToBase64(blob), directory: Directory.Cache })
    await Share.share({ title: shareTitle, files: [written.uri], dialogTitle: shareTitle }).catch(() => undefined)
    return
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Lets the person choose one file and returns its text, or null if they cancelled. */
export function pickTextFile(accept: string): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.style.display = 'none'
    let settled = false
    const finish = (value: string | null) => {
      if (settled) return
      settled = true
      input.remove()
      resolve(value)
    }
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) return finish(null)
      // A khata backup is small. Refuse anything huge before reading it into memory.
      if (file.size > 50 * 1024 * 1024) return finish('')
      file.text().then(finish, () => finish(''))
    })
    input.addEventListener('cancel', () => finish(null))
    document.body.appendChild(input)
    input.click()
  })
}

/** A file name safe on every system: letters, digits, dash and underscore only. */
export function safeFileName(text: string): string {
  const ascii = text
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
  return ascii.slice(0, 40) || 'khata'
}
