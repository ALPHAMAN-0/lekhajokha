import { saveFile } from './files'
import { planPages, type PagePlan, type RepeatHead } from './pages'

const A4_WIDTH_MM = 210
const A4_HEIGHT_MM = 297
/** Canvas pixels for each CSS pixel: sharp enough to print. */
const SCALE = 2
/** The empty space at the top and bottom of a page, in CSS pixels. The same as the padding of `.print-sheet`. */
const MARGIN = 40
/** Phones refuse a canvas much larger than this, so a long sheet is drawn a few pages at a time. */
const MAX_CANVAS_PIXELS = 12_000_000

const holdsTable = (node: Element | null) => node !== null && (node.tagName === 'TABLE' || node.querySelector('table') !== null)

/**
 * The bottom edges of the rows and blocks of the sheet: the places where a page may end.
 * A heading is not one of them, so it is never left alone at the foot of a page: neither
 * the heading row of a table, nor a title that stands right above a table.
 */
function breakPoints(root: Element, origin: number): number[] {
  const points: number[] = []
  const visit = (node: Element) => {
    for (const child of node.children) {
      if (child.tagName === 'THEAD') continue
      if (child.tagName !== 'TR' && child.querySelector('tr')) visit(child)
      else if (child.tagName === 'TR' || !holdsTable(child.nextElementSibling)) points.push(Math.round(child.getBoundingClientRect().bottom - origin))
    }
  }
  visit(root)
  return points
}

function tableHeads(root: Element, origin: number): RepeatHead[] {
  const heads: RepeatHead[] = []
  for (const table of root.querySelectorAll('table')) {
    const box = table.tHead?.getBoundingClientRect()
    if (!box || box.height === 0) continue
    heads.push({
      top: Math.round(box.top - origin),
      bottom: Math.round(box.bottom - origin),
      end: Math.round(table.getBoundingClientRect().bottom - origin),
    })
  }
  return heads
}

/** Copies a strip of a canvas into a canvas of its own. */
function cutStrip(source: HTMLCanvasElement, top: number, height: number): HTMLCanvasElement {
  const strip = document.createElement('canvas')
  strip.width = source.width
  strip.height = height
  strip.getContext('2d')?.drawImage(source, 0, top, source.width, height, 0, 0, source.width, height)
  return strip
}

/**
 * Turns an element into an A4 PDF. The browser draws the page first and the
 * drawing goes into the PDF, because PDF libraries cannot join Bangla letters
 * correctly on their own. The two libraries are loaded only when needed.
 *
 * A long sheet becomes many pages. Each page ends at the bottom edge of a row,
 * and a table that runs onto another page gets its heading again at the top.
 */
export async function elementToPdf(element: HTMLElement, fileName: string, shareTitle: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')])
  await document.fonts.ready

  const box = element.getBoundingClientRect()
  const height = Math.ceil(box.height)
  const pageHeight = Math.floor((box.width * A4_HEIGHT_MM) / A4_WIDTH_MM)
  const heads = tableHeads(element, box.top)
  const pages = planPages(height, pageHeight, MARGIN, breakPoints(element, box.top), heads)
  const mostAtOnce = Math.max(pageHeight, Math.floor(MAX_CANVAS_PIXELS / (box.width * SCALE * SCALE)))

  /** Draws the strip of the sheet between two distances from its top. */
  const draw = (top: number, bottom: number) =>
    html2canvas(element, {
      scale: SCALE,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
      windowWidth: element.scrollWidth,
      y: top,
      height: bottom - top,
      // The sheet sits outside the app, so the app itself need not be copied for each drawing.
      ignoreElements: (node) => node.id === 'root',
    })

  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const paper = document.createElement('canvas')
  const ink = paper.getContext('2d')
  if (!ink) throw new Error('canvas is not available')
  const headImages = new Map<RepeatHead, HTMLCanvasElement>()

  let index = 0
  while (index < pages.length) {
    // As many whole pages as one canvas can hold.
    const from = pages[index] as PagePlan
    let last = index
    while (last + 1 < pages.length && (pages[last + 1] as PagePlan).bottom - from.top <= mostAtOnce) last += 1
    const until = (pages[last] as PagePlan).bottom
    const drawn = await draw(from.top, until)
    if (drawn.width === 0 || drawn.height === 0) throw new Error('the sheet could not be drawn')

    if (index === 0) {
      paper.width = drawn.width
      paper.height = Math.round((drawn.width * A4_HEIGHT_MM) / A4_WIDTH_MM)
    }
    // Keep the table headings drawn here: later pages of the same table show them again.
    for (const head of heads) {
      if (!headImages.has(head) && head.top >= from.top && head.bottom <= until) {
        headImages.set(head, cutStrip(drawn, (head.top - from.top) * SCALE, (head.bottom - head.top) * SCALE))
      }
    }

    for (; index <= last; index += 1) {
      const page = pages[index] as PagePlan
      ink.fillStyle = '#ffffff'
      ink.fillRect(0, 0, paper.width, paper.height)
      let y = index === 0 ? 0 : MARGIN * SCALE
      const headImage = page.head ? headImages.get(page.head) : undefined
      if (headImage) {
        ink.drawImage(headImage, 0, y)
        y += headImage.height
      }
      const stripHeight = (page.bottom - page.top) * SCALE
      ink.drawImage(drawn, 0, (page.top - from.top) * SCALE, drawn.width, stripHeight, 0, y, drawn.width, stripHeight)
      if (index > 0) pdf.addPage()
      pdf.addImage(paper.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM)
    }
    // Give the memory back before the next strip is drawn.
    drawn.width = 0
  }

  await saveFile(fileName, pdf.output('blob'), shareTitle)
}
