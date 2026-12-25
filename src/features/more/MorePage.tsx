import { Calculator, ChevronRight, Download, LogOut, Pencil, RefreshCw, Store, TriangleAlert, Upload } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useKhata, useSession } from '../../app/session'
import { buildBackup, parseBackup, restoreBackup, type Backup } from '../../db/backup'
import { usePending } from '../../db/hooks'
import { notifyLocalWrite } from '../../db/repo'
import { todayDhaka } from '../../domain/dates'
import type { Lang } from '../../domain/types'
import { useI18n } from '../../i18n'
import type { DictKey } from '../../i18n/en'
import { pickTextFile, safeFileName, saveFile } from '../../platform/files'
import { isPlausiblePhone } from '../../platform/share'
import { requestSync, useSyncState } from '../../sync/scheduler'
import { Button, Confirm, cx, errorProps, Field, Segmented, Sheet, usePageTitle } from '../../ui/kit'
import { useToast } from '../../ui/toast'

/** Re-renders now and then so "2 min ago" stays true. */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}

function Card({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cx('animate-rise mt-5', className)}>
      <h2 className="mb-2 px-1 font-display text-[0.95rem] font-semibold tracking-wide text-ink-mute">{title}</h2>
      <div className="ledger-page">{children}</div>
    </section>
  )
}

export function MorePage() {
  const { t, lang, setLang, num, day } = useI18n()
  usePageTitle(t('more'))
  const { cloud, user, needsLogin, saveShop, signOut, signIn } = useSession()
  const { db, shop } = useKhata()
  const toast = useToast()
  const sync = useSyncState()
  const { pending, rejected, known } = usePending()
  const now = useNow(30_000)

  const [editingShop, setEditingShop] = useState(false)
  const [restoring, setRestoring] = useState<Backup | null>(null)
  const [busy, setBusy] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [unsynced, setUnsynced] = useState(0)
  const [relogin, setRelogin] = useState(false)

  const syncedText = (() => {
    if (!sync.lastSyncAt) return t('syncNever')
    const minutes = Math.floor((now - sync.lastSyncAt) / 60_000)
    if (minutes < 1) return t('syncedAt', { time: t('justNow') })
    if (minutes < 60) return t('syncedAt', { time: t('minutesAgo', { count: num(minutes) }) })
    if (minutes < 60 * 24) return t('syncedAt', { time: t('hoursAgo', { count: num(Math.floor(minutes / 60)) }) })
    return t('syncedAt', { time: day(todayDhaka(sync.lastSyncAt), 'short') })
  })()

  let statusKey: DictKey | null = null
  if (!cloud) statusKey = 'syncOff'
  else if (needsLogin) statusKey = 'syncNeedsLogin'
  else if (sync.outcome === 'update') statusKey = 'syncUpdateApp'
  else if (sync.outcome === 'offline') statusKey = 'syncOffline'
  else if (sync.outcome === 'error' || sync.outcome === 'auth') statusKey = 'syncFailed'

  const downloadBackup = async () => {
    setBusy(true)
    try {
      const backup = await buildBackup(db, shop)
      const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' })
      await saveFile(`lekhajokha-backup-${safeFileName(shop.name)}-${todayDhaka()}.json`, blob, t('backup'))
      toast(t('backupSaved'))
    } catch {
      toast(t('errGeneric'), 'error')
    }
    setBusy(false)
  }

  const chooseBackup = async () => {
    const text = await pickTextFile('application/json,.json')
    if (text === null) return
    const backup = parseBackup(text)
    if (!backup) toast(t('restoreBad'), 'error')
    else setRestoring(backup)
  }

  const confirmRestore = async () => {
    if (!restoring) return
    setBusy(true)
    try {
      const count = await restoreBackup(db, shop.id, restoring)
      notifyLocalWrite()
      toast(count > 0 ? t('restoreDone', { count: num(count) }) : t('restoreNothing'))
    } catch {
      toast(t('errGeneric'), 'error')
    }
    setBusy(false)
    setRestoring(null)
  }

  const startLogout = async () => {
    setBusy(true)
    const left = await signOut(false)
    setBusy(false)
    if (left > 0) setUnsynced(left)
    else setLoggingOut(false)
  }

  return (
    <>
      <header className="cloth safe-top">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center px-5">
          <h1 className="font-display text-[1.3rem] font-semibold">{t('more')}</h1>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4">
        <Card title={t('shop')}>
          <div className="flex items-center gap-3 p-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-cover text-gold">
              <Store className="size-6" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-xl font-semibold">{shop.name}</p>
              <p className="truncate text-[0.9rem] text-ink-mute">{shop.phone || user?.email || ' '}</p>
            </div>
            <Button variant="line" icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditingShop(true)}>
              {t('edit')}
            </Button>
          </div>
        </Card>

        <Card title={t('calculator')} className="[animation-delay:40ms]">
          <Link to="/calculator" className="flex min-h-16 items-center gap-3 px-4 hover:bg-paper/70 active:bg-paper-deep">
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-gold-soft text-gold-deep">
              <Calculator className="size-5" aria-hidden />
            </span>
            <span className="flex-1 font-display text-lg font-semibold">{t('calculator')}</span>
            <ChevronRight className="size-5 text-rule" aria-hidden />
          </Link>
        </Card>

        <Card title={t('language')} className="[animation-delay:80ms]">
          <div className="p-3">
            <Segmented<Lang>
              label={t('language')}
              value={lang}
              onChange={setLang}
              options={[
                { value: 'bn', label: <span lang="bn">বাংলা</span> },
                { value: 'en', label: <span lang="en">English</span> },
              ]}
            />
          </div>
        </Card>

        <Card title={t('sync')} className="[animation-delay:120ms]">
          <div className="p-4">
            {cloud && (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p role="status" className="font-display text-lg font-semibold">
                    {sync.running ? t('syncing') : !known ? '\u00a0' : pending > 0 ? t('syncPending', { count: num(pending) }) : t('syncAllSaved')}
                  </p>
                  <p className="text-[0.9rem] text-ink-mute">{syncedText}</p>
                </div>
                <Button
                  variant="cover"
                  busy={sync.running}
                  icon={<RefreshCw className="size-4" aria-hidden />}
                  onClick={() => void requestSync({ retryRejected: true })}
                  disabled={needsLogin}
                >
                  {t('syncNow')}
                </Button>
              </div>
            )}
            {statusKey && (
              <p className={cx('flex gap-2 rounded-xl bg-paper-deep px-3 py-2.5 text-[0.92rem] text-ink-soft', cloud && 'mt-3')}>
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-gold-deep" aria-hidden />
                {t(statusKey)}
              </p>
            )}
            {rejected > 0 && <p className="mt-3 rounded-xl bg-due-wash px-3 py-2.5 text-[0.92rem] font-medium text-due">{t('syncRejected', { count: num(rejected) })}</p>}
            {cloud && needsLogin && (
              <Button block className="mt-3" onClick={() => setRelogin(true)}>
                {t('logIn')}
              </Button>
            )}
          </div>
        </Card>

        <Card title={t('backup')} className="[animation-delay:160ms]">
          <div className="space-y-3 p-4">
            <p className="text-[0.92rem] text-ink-soft">{t(cloud ? 'backupBody' : 'backupBodyLocal')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Button variant="line" busy={busy} icon={<Download className="size-5" aria-hidden />} onClick={downloadBackup}>
                {t('downloadBackup')}
              </Button>
              <Button variant="line" icon={<Upload className="size-5" aria-hidden />} onClick={chooseBackup}>
                {t('restoreBackup')}
              </Button>
            </div>
            <p className="text-[0.82rem] text-ink-mute">{t('backupWarn')}</p>
          </div>
        </Card>

        {cloud && (
          <Card title={t('account')} className="[animation-delay:200ms]">
            <div className="flex items-center justify-between gap-3 p-4">
              <p className="min-w-0 truncate font-medium">{user?.email}</p>
              <Button variant="danger" className="shrink-0 whitespace-nowrap" icon={<LogOut className="size-4" aria-hidden />} onClick={() => setLoggingOut(true)}>
                {t('logOut')}
              </Button>
            </div>
          </Card>
        )}

        <p className="mt-8 text-center text-[0.85rem] text-ink-mute">
          {t('appName')} · {t('version', { version: __APP_VERSION__ })}
          <br />
          {t('aboutBody')}
        </p>
      </main>

      <ShopSheet open={editingShop} onClose={() => setEditingShop(false)} name={shop.name} phone={shop.phone} onSave={saveShop} />

      <Confirm
        open={restoring !== null}
        busy={busy}
        title={t('restoreTitle')}
        body={
          restoring &&
          t('restoreBody', {
            shop: restoring.shop.name,
            parties: num(restoring.parties.length),
            entries: num(restoring.ledger_entries.length + restoring.cash_entries.length),
          })
        }
        confirmLabel={t('restoreBackup')}
        onConfirm={confirmRestore}
        onClose={() => setRestoring(null)}
      />

      <Confirm
        open={loggingOut && unsynced === 0}
        danger
        busy={busy}
        title={t('logOutTitle')}
        body={t('logOutBody')}
        confirmLabel={t('logOut')}
        onConfirm={startLogout}
        onClose={() => setLoggingOut(false)}
      />

      <Confirm
        open={unsynced > 0}
        danger
        busy={busy}
        title={t('logOutTitle')}
        body={t('logOutUnsynced', { count: num(unsynced) })}
        confirmLabel={t('logOutAnyway')}
        cancelLabel={t('stay')}
        onConfirm={async () => {
          setBusy(true)
          await signOut(true)
        }}
        onClose={() => {
          setUnsynced(0)
          setLoggingOut(false)
        }}
      />

      <ReloginSheet open={relogin} onClose={() => setRelogin(false)} email={user?.email ?? ''} signIn={signIn} />
    </>
  )
}

interface ShopSheetProps {
  open: boolean
  onClose: () => void
  name: string
  phone: string
  onSave: (patch: { name: string; phone: string }) => Promise<void>
}

function ShopSheet({ open, onClose, name, phone, onSave }: ShopSheetProps) {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={onClose} title={t('editShop')}>
      {open && <ShopForm name={name} phone={phone} onSave={onSave} onClose={onClose} />}
    </Sheet>
  )
}

function ShopForm({ name, phone, onSave, onClose }: Omit<ShopSheetProps, 'open'>) {
  const { t } = useI18n()
  const toast = useToast()
  const [nextName, setNextName] = useState(name)
  const [nextPhone, setNextPhone] = useState(phone)
  const [nameError, setNameError] = useState<DictKey | null>(null)
  const [phoneError, setPhoneError] = useState<DictKey | null>(null)
  const nameId = useId()
  const phoneId = useId()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    // Each message sits under the field it is about.
    const badName = nextName.trim() === ''
    const badPhone = !isPlausiblePhone(nextPhone)
    setNameError(badName ? 'errShopName' : null)
    setPhoneError(badPhone ? 'errPhone' : null)
    if (badName || badPhone) return
    await onSave({ name: nextName, phone: nextPhone })
    toast(t('saved'))
    onClose()
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field label={t('shopName')} htmlFor={nameId} error={nameError ? t(nameError) : null}>
        <input id={nameId} className="field" maxLength={80} autoComplete="organization" value={nextName} onChange={(event) => setNextName(event.target.value)} {...errorProps(nameId, nameError)} />
      </Field>
      <Field label={t('shopPhone')} hint={t('optional')} htmlFor={phoneId} error={phoneError ? t(phoneError) : null}>
        <input id={phoneId} className="field" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} value={nextPhone} onChange={(event) => setNextPhone(event.target.value)} {...errorProps(phoneId, phoneError)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Button variant="line" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button type="submit">{t('save')}</Button>
      </div>
    </form>
  )
}

interface ReloginProps {
  open: boolean
  onClose: () => void
  email: string
  signIn: (email: string, password: string) => Promise<null | 'confirm' | DictKey>
}

/** Asks for the password again when the saved login has run out. The khata stays open meanwhile. */
function ReloginSheet({ open, onClose, email, signIn }: ReloginProps) {
  const { t } = useI18n()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<DictKey | null>(null)
  const passwordId = useId()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const result = await signIn(email, password)
    setBusy(false)
    if (result === null) {
      setPassword('')
      onClose()
      void requestSync({ retryRejected: true })
    } else {
      setError(result === 'confirm' ? 'errEmailNotConfirmed' : result)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('loginTitle')}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <p className="text-ink-soft">{email}</p>
        <Field label={t('password')} htmlFor={passwordId} error={error ? t(error) : null}>
          <input
            id={passwordId}
            className="field"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Button type="submit" block size="lg" busy={busy}>
          {t('logIn')}
        </Button>
      </form>
    </Sheet>
  )
}
