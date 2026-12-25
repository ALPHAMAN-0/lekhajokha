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

/** 'cancelled' means the person closed the share sheet: the file went nowhere. */
export type SaveResult = 'saved' | 'cancelled'

/** The share sheet answers a cancel with an error; that is a choice, not a failure. */
export function isShareCancel(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const name = error instanceof Error ? error.name : ''
  return name === 'AbortError' || /cancel/i.test(message)
}

/**
 * Hands a file to the person. In a browser it downloads. In the Android app it
 * is written to the app's cache and the share sheet opens, so it can be saved
 * to the phone, sent on WhatsApp or put in Drive. The cache is not a safe place
 * to keep a file, so the result says whether the person really sent it somewhere.
 * A real failure is thrown.
 */
export async function saveFile(name: string, blob: Blob, shareTitle: string): Promise<SaveResult> {
  if (isNative) {
    const written = await Filesystem.writeFile({ path: name, data: await blobToBase64(blob), directory: Directory.Cache })
    try {
      await Share.share({ title: shareTitle, files: [written.uri], dialogTitle: shareTitle })
    } catch (error) {
      if (isShareCancel(error)) return 'cancelled'
      throw error
    }
    return 'saved'
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return 'saved'
}

/** A backup of a very busy shop is tens of megabytes. Anything far beyond that is not a backup. */
const MAX_FILE_BYTES = 300 * 1024 * 1024

export type PickedFile = { status: 'ok'; text: string } | { status: 'cancelled' | 'tooLarge' | 'unreadable' }

/** Lets the person choose one file and returns its text. */
export function pickTextFile(accept: string): Promise<PickedFile> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.style.display = 'none'
    let settled = false
    const finish = (value: PickedFile) => {
      if (settled) return
      settled = true
      input.remove()
      resolve(value)
    }
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) return finish({ status: 'cancelled' })
      // Refuse anything huge before reading it into memory.
      if (file.size > MAX_FILE_BYTES) return finish({ status: 'tooLarge' })
      file.text().then(
        (text) => finish({ status: 'ok', text }),
        () => finish({ status: 'unreadable' }),
      )
    })
    input.addEventListener('cancel', () => finish({ status: 'cancelled' }))
    document.body.appendChild(input)
    input.click()
  })
}

/**
 * A file name safe on every system: letters and digits of any script, dash and
 * underscore. Bangla names are kept, so two customers' statements do not end up
 * with the same name.
 */
export function safeFileName(text: string): string {
  const cleaned = text
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
  // Cut by whole characters, so a letter is never split in half.
  return Array.from(cleaned).slice(0, 40).join('') || 'khata'
}
