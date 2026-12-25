import { ArrowLeft, LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useI18n } from '../i18n'

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

/** Delay for the n-th row of a list, so rows settle onto the page one after another. */
export function stagger(index: number): CSSProperties {
  return { animationDelay: `${Math.min(index, 9) * 32}ms` }
}

// ---------- Button ----------

const VARIANTS = {
  gold: 'bg-gold text-ink shadow-lift hover:bg-[#f0b233]',
  cover: 'bg-cover text-white shadow-lift hover:bg-cover-deep',
  due: 'bg-due text-white shadow-lift hover:bg-[#9f2219]',
  paid: 'bg-paid text-white shadow-lift hover:bg-[#125a3e]',
  line: 'border-[1.5px] border-rule bg-sheet text-ink hover:border-ink-mute',
  quiet: 'text-ink-soft hover:bg-paper-deep',
  danger: 'border-[1.5px] border-due/40 bg-due-wash text-due hover:border-due',
} as const

const SIZES = {
  md: 'min-h-12 px-4 text-[0.95rem]',
  lg: 'min-h-14 px-5 text-[1.05rem]',
} as const

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof VARIANTS
  size?: keyof typeof SIZES
  busy?: boolean
  block?: boolean
  icon?: ReactNode
}

export function Button({ variant = 'gold', size = 'md', busy, block, icon, children, className, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        'press inline-flex items-center justify-center gap-2 rounded-xl font-display font-semibold leading-tight select-none [&>svg]:shrink-0',
        'disabled:cursor-not-allowed disabled:opacity-55 disabled:shadow-none',
        VARIANTS[variant],
        SIZES[size],
        block && 'w-full',
        className,
      )}
    >
      {busy ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  tone?: 'light' | 'dark'
}

/** A square button that shows only an icon. The label is read out by screen readers. */
export function IconButton({ label, tone = 'dark', className, children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      aria-label={label}
      title={label}
      className={cx(
        'press grid size-11 shrink-0 place-items-center rounded-full',
        tone === 'light' ? 'text-white hover:bg-white/12' : 'text-ink-soft hover:bg-paper-deep',
        className,
      )}
    >
      {children}
    </button>
  )
}

// ---------- Page frame ----------

/**
 * Returns to the screen the person came from. If this screen was opened
 * directly (a refresh or a shared link), it goes to `fallback` instead.
 */
export function useGoBack(fallback: string): () => void {
  const navigate = useNavigate()
  return useCallback(() => {
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (index > 0) navigate(-1)
    else navigate(fallback, { replace: true })
  }, [navigate, fallback])
}

interface TopBarProps {
  title: ReactNode
  subtitle?: ReactNode
  /** Where the back arrow goes when there is no earlier screen to return to. */
  fallback?: string
  actions?: ReactNode
  hideBack?: boolean
}

/** Names the screen in the browser tab, which is also what a screen reader announces for the page. */
export function usePageTitle(title: string | null | undefined): void {
  const { t } = useI18n()
  const app = t('appName')
  useEffect(() => {
    if (title) document.title = `${title} · ${app}`
  }, [title, app])
}

/** The strip of ledger cover at the top of an inner page. */
export function TopBar({ title, subtitle, fallback = '/', actions, hideBack }: TopBarProps) {
  const { t } = useI18n()
  const goBack = useGoBack(fallback)
  usePageTitle(typeof title === 'string' ? title : null)
  return (
    <header className="cloth safe-top sticky top-0 z-30 shadow-[0_2px_0_rgb(22_27_71/0.5)]">
      <div className="mx-auto flex h-16 w-full max-w-3xl items-center gap-1 px-2">
        {!hideBack && (
          <IconButton label={t('back')} tone="light" onClick={goBack}>
            <ArrowLeft className="size-6" aria-hidden />
          </IconButton>
        )}
        <div className={cx('min-w-0 flex-1', hideBack && 'pl-3')}>
          <h1 className="truncate font-display text-[1.2rem] font-semibold leading-tight">{title}</h1>
          {subtitle && <p className="truncate text-[0.8rem] leading-tight text-white/75">{subtitle}</p>}
        </div>
        {actions}
      </div>
    </header>
  )
}

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <main className={cx('mx-auto w-full max-w-3xl px-4 pt-4', className)}>{children}</main>
}

// ---------- Sheet and confirm ----------

interface SheetProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  /** While true the sheet cannot be closed: the work it started goes on whether or not it is on screen. */
  locked?: boolean
}

/** A panel that slides up from the bottom on a phone and sits in the middle on a wide screen. */
export function Sheet({ open, onClose, title, children, locked }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        if (locked) event.preventDefault()
      }}
      onClose={() => {
        // Some browsers close on a second Escape whatever the page says. Put a locked sheet back.
        if (locked && open) ref.current?.showModal()
        else onClose()
      }}
      onClick={(event) => {
        if (event.target === ref.current && !locked) onClose()
      }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 w-full sm:inset-0 sm:m-auto sm:h-fit sm:max-w-md"
    >
      {open && (
        <div className="animate-sheet max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-3xl bg-paper px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-lift sm:rounded-3xl sm:pt-5">
          <div className="mx-auto mb-3 h-1.5 w-11 rounded-full bg-rule sm:hidden" aria-hidden />
          <h2 className="mb-3 font-display text-xl font-semibold">{title}</h2>
          {children}
        </div>
      )}
    </dialog>
  )
}

interface ConfirmProps {
  open: boolean
  title: string
  body: ReactNode
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
}

export function Confirm({ open, title, body, confirmLabel, cancelLabel, danger, busy, onConfirm, onClose }: ConfirmProps) {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={onClose} title={title} locked={busy}>
      <div className="text-ink-soft">{body}</div>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <Button variant="line" onClick={onClose} disabled={busy}>
          {cancelLabel ?? t('cancel')}
        </Button>
        <Button variant={danger ? 'due' : 'gold'} busy={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Sheet>
  )
}

// ---------- Small pieces ----------

interface SegmentedProps<T extends string> {
  label: string
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (value: T) => void
  className?: string
}

/**
 * A row of choices where exactly one is picked, like tabs cut into the edge of a ledger.
 * Each choice is a plain toggle button, so Tab and Enter or Space work as people expect.
 */
export function Segmented<T extends string>({ label, value, options, onChange, className }: SegmentedProps<T>) {
  return (
    <div role="group" aria-label={label} className={cx('flex gap-1 rounded-2xl bg-paper-deep p-1', className)}>
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cx(
              'press min-h-11 flex-1 rounded-xl px-3 font-display text-[0.95rem] font-semibold transition-colors',
              active ? 'bg-cover text-white shadow-lift' : 'text-ink-soft hover:text-ink',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * The colour of a balance. Red is money still to come to the shop. Green is
 * everything else that has entries: paid off, paid in advance, or (for a
 * supplier) money the shop will give, the same green as the "will give" total
 * on the home screen. Grey is a page nobody has written on yet.
 */
export function balanceTone(balance: number, hasEntries: boolean): string {
  if (balance > 0) return 'text-due'
  return balance < 0 || hasEntries ? 'text-paid' : 'text-ink-mute'
}

const AVATAR_TONES = ['bg-[#dfe3f7] text-cover', 'bg-due-wash text-due', 'bg-paid-wash text-paid', 'bg-gold-soft text-gold-deep', 'bg-[#e9def0] text-[#5b2a7a]']

export function Avatar({ name, className }: { name: string; className?: string }) {
  const first = [...name.trim()][0] ?? '?'
  let hash = 0
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 9973
  return (
    <span
      aria-hidden
      className={cx(
        'grid size-11 shrink-0 place-items-center rounded-full font-display text-lg font-semibold uppercase',
        AVATAR_TONES[hash % AVATAR_TONES.length],
        className,
      )}
    >
      {first}
    </span>
  )
}

interface EmptyProps {
  title: string
  body: string
  action?: ReactNode
}

/** Shown where a list would be, before anything has been written. */
export function Empty({ title, body, action }: EmptyProps) {
  return (
    <div className="animate-rise flex flex-col items-center px-6 py-10 text-center">
      <svg viewBox="0 0 120 84" className="mb-4 w-32" aria-hidden>
        <path d="M6 14c18-8 36-8 54 0v62c-18-8-36-8-54 0z" fill="#fdfaf2" stroke="#232b6b" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M114 14c-18-8-36-8-54 0v62c18-8 36-8 54 0z" fill="#fdfaf2" stroke="#232b6b" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M16 28c12-4 24-4 34 0M16 40c12-4 24-4 34 0M16 52c12-4 24-4 34 0M70 28c10-4 22-4 34 0M70 40c10-4 22-4 34 0" stroke="#dccfb1" strokeWidth="2" strokeLinecap="round" fill="none" />
        <path d="M70 53c8-3 14-3 20-1" stroke="#b4281e" strokeWidth="2.5" strokeLinecap="round" fill="none" />
        <circle cx="98" cy="62" r="9" fill="#e8a317" />
        <path d="M98 57v10M93 62h10" stroke="#1b2147" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      <p className="mt-1 max-w-xs text-ink-soft">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

interface FieldProps {
  label: string
  hint?: string
  error?: string | null
  children: ReactNode
  htmlFor: string
}

export function Field({ label, hint, error, children, htmlFor }: FieldProps) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 flex items-baseline justify-between gap-2 font-display font-semibold text-ink">
        <span>{label}</span>
        {hint && <span className="text-[0.8rem] font-normal text-ink-mute">{hint}</span>}
      </label>
      {children}
      {error && (
        <p id={`${htmlFor}-error`} role="alert" className="mt-1.5 text-[0.9rem] font-medium text-due">
          {error}
        </p>
      )}
    </div>
  )
}

/** Tells a screen reader that an input is wrong and where its message is. Spread it onto the input inside a Field. */
export function errorProps(id: string, error: unknown): { 'aria-invalid'?: true; 'aria-describedby'?: string } {
  return error ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {}
}

interface AmountCellProps {
  /** False leaves the cell empty: the amount belongs in the other column. */
  show: boolean
  /** The column's name. It is read out with the amount, because the heading above the rows is only visual. */
  name: string
  tone: 'due' | 'paid'
  children: ReactNode
}

/** One amount column of a ledger row. */
export function AmountCell({ show, name, tone, children }: AmountCellProps) {
  return (
    <span className={cx('figure text-right text-[1.1rem] break-all', tone === 'due' ? 'text-due' : 'text-paid')}>
      {show && (
        <>
          <span className="sr-only">{name} </span>
          {children}
        </>
      )}
    </span>
  )
}

/** The bar pinned to the bottom of a page that holds its main buttons. */
export function ActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-rule bg-paper/95 backdrop-blur-sm lg:left-64">
      <div className="mx-auto flex w-full max-w-3xl gap-3 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{children}</div>
    </div>
  )
}
