import { describe, expect, it } from 'vitest'
import { planPages, type RepeatHead } from './pages'

const PAGE = 1000
const MARGIN = 40

/** A sheet: a title block, a table heading, then rows of the same height, then the bottom margin. */
function sheet(rows: number, rowHeight = 30) {
  const titleBottom = MARGIN + 100
  const head: RepeatHead = { top: titleBottom, bottom: titleBottom + 30, end: titleBottom + 30 + rows * rowHeight }
  const breaks = [titleBottom, head.bottom]
  for (let row = 1; row <= rows; row += 1) breaks.push(head.bottom + row * rowHeight)
  return { height: head.end + MARGIN, head, breaks }
}

describe('cutting a long sheet into pages', () => {
  it('keeps a short sheet on one page', () => {
    const { height, head, breaks } = sheet(10)
    expect(planPages(height, PAGE, MARGIN, breaks, [head])).toEqual([{ top: 0, bottom: height, head: null }])
  })

  it('keeps a sheet on one page when only its empty bottom margin would not fit', () => {
    // The rows end exactly where the page's bottom margin starts.
    const rows = (PAGE - MARGIN - 170) / 30
    const { height, head, breaks } = sheet(Math.floor(rows))
    expect(planPages(height, PAGE, MARGIN, breaks, [head])).toHaveLength(1)
  })

  it('ends every page at the bottom edge of a row and loses nothing', () => {
    const { height, head, breaks } = sheet(900)
    const pages = planPages(height, PAGE, MARGIN, breaks, [head])
    expect(pages.length).toBeGreaterThan(20)
    expect(pages[0]?.top).toBe(0)
    expect(pages.at(-1)?.bottom).toBe(height)
    pages.forEach((page, index) => {
      // Each page starts where the one before it ended: no row is skipped or shown twice.
      if (index > 0) expect(page.top).toBe(pages[index - 1]?.bottom)
      if (index < pages.length - 1) expect(breaks).toContain(page.bottom)
    })
  })

  it('never makes a page taller than the paper, with the margins and the repeated heading', () => {
    const { height, head, breaks } = sheet(900)
    const pages = planPages(height, PAGE, MARGIN, breaks, [head])
    pages.forEach((page, index) => {
      const last = index === pages.length - 1
      const above = index === 0 ? 0 : MARGIN + (page.head ? page.head.bottom - page.head.top : 0)
      // The last page ends with the sheet's own margin; the others must leave one free.
      expect(above + (page.bottom - page.top) + (last ? 0 : MARGIN)).toBeLessThanOrEqual(PAGE)
    })
  })

  it('repeats the table heading on later pages of the table, and only there', () => {
    const { height, head, breaks } = sheet(100)
    const footerBottom = height - MARGIN + 60
    const pages = planPages(footerBottom + MARGIN, PAGE, MARGIN, [...breaks, footerBottom], [head])
    expect(pages[0]?.head).toBeNull()
    expect(pages[1]?.head).toBe(head)
    // A page that starts after the table has ended has no heading.
    const after = planPages(head.end + 3000, PAGE, MARGIN, [...breaks, head.end + 900, head.end + 1800, head.end + 2700], [head])
    expect(after.at(-1)?.head).toBeNull()
  })

  it('cuts through a block only when it is taller than a page', () => {
    const pages = planPages(5000, PAGE, MARGIN, [5000 - MARGIN], [])
    expect(pages.length).toBeGreaterThan(4)
    expect(pages.at(-1)?.bottom).toBe(5000)
    pages.forEach((page) => expect(page.bottom).toBeGreaterThan(page.top))
  })
})
