import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { todayDhaka } from '../../domain/dates'
import { useI18n } from '../../i18n'
import { elementToPdf } from '../../platform/pdf'
import { useToast } from '../../ui/toast'

interface PdfJob {
  sheet: ReactNode
  fileName: string
  title: string
}

/**
 * Makes a PDF from a React element. The element is drawn off-screen at paper
 * width, turned into a PDF, then removed. Put `portal` somewhere in the page.
 */
export function usePdfExport(): { exportPdf: (job: PdfJob) => void; busy: boolean; portal: ReactNode } {
  const { t } = useI18n()
  const toast = useToast()
  const [job, setJob] = useState<PdfJob | null>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const working = useRef(false)

  useEffect(() => {
    if (!job || working.current) return
    working.current = true
    void (async () => {
      try {
        // Two frames: one for React to put the sheet in the page, one for the browser to lay it out.
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        if (!sheetRef.current) throw new Error('sheet missing')
        await elementToPdf(sheetRef.current, job.fileName, job.title)
      } catch (error) {
        console.error('The PDF could not be made', error)
        // After an update the open page still asks for files of the old version, which are gone.
        const stale = error instanceof Error && /dynamically imported module|module script/i.test(error.message)
        toast(t(stale ? 'pdfReload' : 'pdfFailed'), 'error')
      } finally {
        working.current = false
        setJob(null)
      }
    })()
  }, [job, t, toast])

  const exportPdf = useCallback((next: PdfJob) => setJob((current) => current ?? next), [])

  const portal = job
    ? createPortal(
        <div ref={sheetRef} className="print-sheet" aria-hidden>
          {job.sheet}
        </div>,
        document.body,
      )
    : null

  return { exportPdf, busy: job !== null, portal }
}

interface SheetHeaderProps {
  shopName: string
  shopPhone: string
  title: string
  subtitle: string
}

/** The top of every printed sheet: shop on the left, what the sheet is on the right. */
export function SheetHeader({ shopName, shopPhone, title, subtitle }: SheetHeaderProps) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 24, borderBottom: '3px solid #232b6b', paddingBottom: 12, marginBottom: 18 }}>
      <div>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 700, lineHeight: 1.2 }}>{shopName}</div>
        {shopPhone && <div style={{ color: '#4a4f73' }}>{shopPhone}</div>}
      </div>
      <div style={{ textAlign: 'right' }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 600 }}>{title}</div>
        <div style={{ color: '#4a4f73' }}>{subtitle}</div>
      </div>
    </div>
  )
}

export function SheetFooter() {
  const { t, day } = useI18n()
  return (
    <div style={{ marginTop: 22, paddingTop: 10, borderTop: '1px solid #d9d4c4', color: '#666988', fontSize: 12 }}>
      {t('generatedOn', { date: day(todayDhaka()) })}
    </div>
  )
}
