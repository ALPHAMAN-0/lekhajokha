import { CircleAlert, CircleCheck } from 'lucide-react'
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

type Tone = 'ok' | 'error'

interface ToastApi {
  toast: (message: string, tone?: Tone) => void
}

const ToastContext = createContext<ToastApi | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ id: number; message: string; tone: Tone } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const counter = useRef(0)

  const toast = useCallback((message: string, tone: Tone = 'ok') => {
    counter.current += 1
    setCurrent({ id: counter.current, message, tone })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCurrent(null), tone === 'error' ? 4200 : 2600)
  }, [])

  const api = useMemo(() => ({ toast }), [toast])

  return (
    <ToastContext value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[calc(0.5rem+env(safe-area-inset-top))] z-50 flex justify-center px-4 lg:left-64">
        {current && (
          <div
            key={current.id}
            className={`animate-rise pointer-events-auto flex max-w-sm items-center gap-2 rounded-2xl px-4 py-3 font-medium text-white shadow-lift ${
              current.tone === 'error' ? 'bg-due' : 'bg-cover-deep'
            }`}
          >
            {current.tone === 'error' ? (
              <CircleAlert className="size-5 shrink-0" aria-hidden />
            ) : (
              <CircleCheck className="size-5 shrink-0 text-gold" aria-hidden />
            )}
            <span>{current.message}</span>
          </div>
        )}
      </div>
    </ToastContext>
  )
}

export function useToast(): ToastApi['toast'] {
  const value = useContext(ToastContext)
  if (!value) throw new Error('useToast must be used inside ToastProvider')
  return value.toast
}
