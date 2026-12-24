import { saveFile } from './files'

const A4_WIDTH_MM = 210
const A4_HEIGHT_MM = 297

/**
 * Turns an element into an A4 PDF. The browser draws the page first and the
 * drawing goes into the PDF, because PDF libraries cannot join Bangla letters
 * correctly on their own. The two libraries are loaded only when needed.
 */
export async function elementToPdf(element: HTMLElement, fileName: string, shareTitle: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')])
  await document.fonts.ready

  const canvas = await html2canvas(element, {
    scale: 2,
    backgroundColor: '#ffffff',
    useCORS: true,
    logging: false,
    windowWidth: element.scrollWidth,
  })

  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const pagePixels = Math.floor((canvas.width * A4_HEIGHT_MM) / A4_WIDTH_MM)
  const pages = Math.max(1, Math.ceil(canvas.height / pagePixels))

  for (let page = 0; page < pages; page += 1) {
    const sliceHeight = Math.min(pagePixels, canvas.height - page * pagePixels)
    const slice = document.createElement('canvas')
    slice.width = canvas.width
    slice.height = sliceHeight
    const context = slice.getContext('2d')
    if (!context) throw new Error('canvas is not available')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, slice.width, slice.height)
    context.drawImage(canvas, 0, page * pagePixels, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight)
    if (page > 0) pdf.addPage()
    pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, A4_WIDTH_MM, (sliceHeight * A4_WIDTH_MM) / canvas.width)
  }

  await saveFile(fileName, pdf.output('blob'), shareTitle)
}
