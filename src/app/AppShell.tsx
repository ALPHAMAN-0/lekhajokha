import { BookOpen, ChartColumn, Cloud, CloudOff, CloudUpload, LoaderCircle, Menu, TriangleAlert, Wallet, type LucideIcon } from 'lucide-react'
import { useEffect } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { usePending } from '../db/hooks'
import { useI18n } from '../i18n'
import type { DictKey } from '../i18n/en'
import { RESTORED_EVENT } from '../sync/engine'
import { useSyncState } from '../sync/scheduler'
import { cx } from '../ui/kit'
import { useToast } from '../ui/toast'
import { useSession } from './session'

const TABS: { to: string; icon: LucideIcon; label: DictKey; end?: boolean }[] = [
  { to: '/', icon: BookOpen, label: 'navKhata', end: true },
  { to: '/cash', icon: Wallet, label: 'navCash', end: true },
  { to: '/reports', icon: ChartColumn, label: 'navReports', end: true },
  { to: '/more', icon: Menu, label: 'navMore', end: true },
]

const TAB_PATHS = new Set(TABS.map((tab) => tab.to))

/** The app's mark: a ledger with a gold binding, one line in red ink, and a marigold seal. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="15" fill="#232b6b" />
      <rect x="13" y="12" width="38" height="40" rx="5" fill="#fdfaf2" />
      <path d="M13 17a5 5 0 0 1 5-5h4v40h-4a5 5 0 0 1-5-5z" fill="#e8a317" />
      <path d="M28 23h17M28 30h17" stroke="#232b6b" strokeOpacity=".4" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M28 37h10" stroke="#b4281e" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="46" cy="46" r="10" fill="#e8a317" stroke="#232b6b" strokeWidth="3" />
      <path d="M41.5 46.2l3.2 3.2 5.6-6.4" fill="none" stroke="#232b6b" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function Splash() {
  const { t } = useI18n()
  return (
    <div className="cloth grid min-h-dvh place-items-center px-6 text-center">
      <div className="animate-fade">
        <Logo className="mx-auto size-20 drop-shadow-lg" />
        <p className="foil mt-4 font-display text-4xl font-bold">{t('appName')}</p>
        <p className="mt-3 flex items-center justify-center gap-2 text-white/80">
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          {t('loading')}
        </p>
      </div>
    </div>
  )
}

/** A small badge that says, at a glance, whether the khata is backed up. */
export function SyncChip({ tone = 'light' }: { tone?: 'light' | 'paper' }) {
  const { t, num } = useI18n()
  const { cloud, needsLogin } = useSession()
  const sync = useSyncState()
  const { pending, rejected, known } = usePending()
  const navigate = useNavigate()

  let Icon: LucideIcon = Cloud
  // The chip sits next to the shop name, so it uses the short wording.
  let text = t('chipSaved')
  let warn = false
  if (!cloud) {
    Icon = CloudOff
    text = t('backup')
  } else if (needsLogin || sync.outcome === 'auth') {
    Icon = TriangleAlert
    text = t('logIn')
    warn = true
  } else if (sync.outcome === 'update') {
    // Nothing will sync until the app is updated: "backed up" would be untrue from the next entry on.
    Icon = TriangleAlert
    text = t('chipUpdate')
    warn = true
  } else if (sync.running) {
    Icon = LoaderCircle
    text = t('syncing')
  } else if (!known) {
    // The count of waiting changes is still being read: do not claim "all backed up" yet.
    text = t('sync')
  } else if (rejected > 0) {
    Icon = TriangleAlert
    text = t('chipRefused', { count: num(rejected) })
    warn = true
  } else if (pending > 0) {
    Icon = sync.outcome === 'offline' ? CloudOff : sync.outcome === 'error' ? TriangleAlert : CloudUpload
    text = t('chipPending', { count: num(pending) })
    warn = sync.outcome === 'error'
  } else if (sync.outcome === 'error') {
    // Everything written here is in the cloud, but the last sync did not finish: other devices' changes may be missing.
    Icon = TriangleAlert
    text = t('chipProblem')
    warn = true
  }

  return (
    <button
      type="button"
      onClick={() => navigate('/more')}
      className={cx(
        'press inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full px-3.5 text-[0.8rem] font-medium',
        tone === 'light' ? 'bg-white/12 text-white hover:bg-white/20' : 'bg-paper-deep text-ink-soft',
        warn && 'bg-gold text-ink hover:bg-gold',
      )}
    >
      <Icon className={cx('size-4 shrink-0', Icon === LoaderCircle && 'animate-spin')} aria-hidden />
      <span className="truncate">{text}</span>
    </button>
  )
}

export function AppShell() {
  const { t } = useI18n()
  const { shop } = useSession()
  const { pathname } = useLocation()
  const onTab = TAB_PATHS.has(pathname)
  const toast = useToast()

  // A sync may bring back a person someone deleted, because an entry was written for them
  // on another device at the same time. Say so: a name reappearing unexplained looks like a fault.
  useEffect(() => {
    const onRestored = () => toast(t('peopleRestored'))
    window.addEventListener(RESTORED_EVENT, onRestored)
    return () => window.removeEventListener(RESTORED_EVENT, onRestored)
  }, [t, toast])

  return (
    <div className="min-h-dvh lg:pl-64">
      {/* Wide screens: the spine of the ledger runs down the left. */}
      <aside className="cloth fixed inset-y-0 left-0 z-40 hidden w-64 flex-col px-4 py-6 lg:flex">
        <div className="flex items-center gap-3 px-2">
          <Logo className="size-11" />
          <div className="min-w-0">
            <p className="foil font-display text-2xl font-bold leading-tight">{t('appName')}</p>
            <p className="truncate text-[0.8rem] text-white/70">{shop?.name}</p>
          </div>
        </div>
        <nav className="mt-8 flex flex-col gap-1" aria-label={t('appName')}>
          {TABS.map(({ to, icon: Icon, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end && to === '/'}
              className={({ isActive }) =>
                cx(
                  'press flex min-h-12 items-center gap-3 rounded-xl px-3 font-display text-[1.05rem] font-semibold',
                  isActive ? 'bg-gold text-ink shadow-lift' : 'text-white/85 hover:bg-white/10',
                )
              }
            >
              <Icon className="size-5" aria-hidden />
              {t(label)}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto px-1">
          <SyncChip />
        </div>
      </aside>

      <div className={cx(onTab ? 'pb-24 lg:pb-10' : 'pb-10')}>
        <Outlet />
      </div>

      {/* Phones: four index tabs along the bottom, on the main screens only. */}
      {onTab && (
        <nav
          aria-label={t('appName')}
          className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-sheet/95 backdrop-blur-sm lg:hidden"
        >
          <div className="mx-auto grid max-w-3xl grid-cols-4 px-2 pt-1.5 pb-[max(0.4rem,env(safe-area-inset-bottom))]">
            {TABS.map(({ to, icon: Icon, label }) => (
              <NavLink
                key={to}
                to={to}
                end
                className="group flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl font-display text-[0.78rem] font-semibold text-ink-mute aria-[current=page]:text-cover"
              >
                <span className="press grid h-8 w-14 place-items-center rounded-full transition-colors group-aria-[current=page]:bg-cover group-aria-[current=page]:text-gold">
                  <Icon className="size-[1.35rem]" aria-hidden />
                </span>
                {t(label)}
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </div>
  )
}
