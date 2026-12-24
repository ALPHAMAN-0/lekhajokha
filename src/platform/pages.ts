/** The heading row of a table, repeated at the top of each later page the table runs onto. */
export interface RepeatHead {
  top: number
  bottom: number
  /** Where its table ends. */
  end: number
}

/** One page of a long sheet: the strip of the sheet between `top` and `bottom`. */
export interface PagePlan {
  top: number
  bottom: number
  head: RepeatHead | null
}

/**
 * Cuts a long sheet into pages. All numbers are distances from the top of the sheet.
 *
 * A page ends at the last of `breaks` that still fits, so a row is never cut in
 * half. `breaks` are the bottom edges of the rows and blocks of the sheet. Only
 * something taller than a whole page is cut through.
 *
 * The sheet has `margin` of empty space at its own top and bottom. Every page
 * keeps that much free at the bottom, and every page after the first leaves it
 * free at the top too, above the repeated table heading if it has one.
 */
export function planPages(height: number, pageHeight: number, margin: number, breaks: readonly number[], heads: readonly RepeatHead[]): PagePlan[] {
  const sorted = [...breaks].sort((a, b) => a - b)
  const pages: PagePlan[] = []
  let top = 0

  while (top < height) {
    const first = pages.length === 0
    const start = top
    const head = first ? null : (heads.find((item) => item.bottom <= start && start < item.end - 1) ?? null)
    const used = (first ? margin : 2 * margin) + (head ? head.bottom - head.top : 0)
    const room = Math.max(pageHeight - used, Math.floor(pageHeight / 4))

    let bottom = height
    // The end of the sheet is its own empty margin, which may sit in the page's bottom margin.
    if (height - top > room + margin) {
      const limit = top + room
      bottom = limit
      for (let index = sorted.length - 1; index >= 0; index -= 1) {
        const edge = sorted[index] as number
        if (edge > limit) continue
        if (edge > top) bottom = edge
        break
      }
    }
    pages.push({ top, bottom, head })
    top = bottom
  }
  return pages
}
