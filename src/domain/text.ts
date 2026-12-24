/**
 * Removes the two kinds of character a database text column cannot hold: the
 * NUL character and half of a broken emoji (a lone surrogate). Just one of
 * them in a name or note would make the cloud refuse the whole batch it
 * travels in, and sync would stop.
 */
export function storable(text: string): string {
  return text.replaceAll('\0', '').replace(/\p{Surrogate}/gu, '')
}
