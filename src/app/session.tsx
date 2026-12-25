import { Dexie } from 'dexie'
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cloudEnabled, forgetSavedSession, supabase } from '../cloud/supabase'
import { adoptDeviceKhata } from '../db/adopt'
import { LOCAL_USER_ID, dbName, openDb, type KhataDB } from '../db/database'
import { countPending, createLocalShop, saveShopLocal, updateShop } from '../db/repo'
import type { Shop } from '../domain/types'
import { useI18n } from '../i18n'
import type { DictKey } from '../i18n/en'
import { isNative } from '../platform/native'
import { startSync, syncNow } from '../sync/scheduler'
import { useToast } from '../ui/toast'

export interface SessionUser {
  id: string
  email: string
}

type Status = 'loading' | 'signedOut' | 'setup' | 'ready' | 'trouble'

/**
 * Why the khata is not on screen: the database on this device would not open, or the
 * account's shop could not be fetched. Neither means the data is gone, and the
 * screen must say so instead of looking like a fresh start.
 */
export type Trouble = 'database' | 'shop'

/** null means it worked; 'confirm' means an email link must be opened first; otherwise the message to show. */
export type AuthResult = null | 'confirm' | DictKey

interface Session {
  status: Status
  /** False when this copy of the app has no cloud: no login, data on the device only. */
  cloud: boolean
  user: SessionUser | null
  db: KhataDB | null
  shop: Shop | null
  /** True when the saved login has expired. The khata still opens; only sync waits. */
  needsLogin: boolean
  /** Set while status is 'trouble'. */
  trouble: Trouble | null
  /** Tries again to open the khata after trouble. */
  retry: () => void
  signIn: (email: string, password: string) => Promise<AuthResult>
  signUp: (email: string, password: string) => Promise<AuthResult>
  createShop: (name: string) => Promise<DictKey | null>
  saveShop: (patch: { name: string; phone: string }) => Promise<void>
  /** Returns how many changes are still not backed up when it refuses to log out; 0 when it logged out. */
  signOut: (force?: boolean) => Promise<number>
}

const SessionContext = createContext<Session | null>(null)

const USER_KEY = 'lk.user'
const LOCAL_USER: SessionUser = { id: LOCAL_USER_ID, email: '' }

function readSavedUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SessionUser>
    return typeof parsed.id === 'string' && typeof parsed.email === 'string' ? { id: parsed.id, email: parsed.email } : null
  } catch {
    return null
  }
}

function writeSavedUser(user: SessionUser | null): void {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(USER_KEY)
  } catch {
    // Without storage the login simply does not survive a restart.
  }
}

function authMessage(error: { code?: string; message?: string; status?: number; name?: string }): DictKey {
  const code = error.code ?? ''
  if (code === 'invalid_credentials') return 'errLogin'
  if (code === 'email_not_confirmed') return 'errEmailNotConfirmed'
  if (code === 'user_already_exists' || code === 'email_exists') return 'errSignupExists'
  if (code === 'weak_password') return 'errPassword'
  if (code === 'validation_failed' || code === 'email_address_invalid') return 'errEmail'
  if (code.startsWith('over_') || error.status === 429) return 'errRateLimit'
  if (error.name === 'AuthRetryableFetchError' || error.status === 0 || /fetch|network|timed out|abort/i.test(error.message ?? '')) return 'errNetwork'
  return 'errGeneric'
}

/** Where the confirmation email should send people. The Android app has no web address of its own. */
function emailRedirect(): string | undefined {
  if (!isNative) return window.location.origin
  return import.meta.env.VITE_PUBLIC_WEB_URL || undefined
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [user, setUser] = useState<SessionUser | null>(null)
  const [db, setDb] = useState<KhataDB | null>(null)
  const [shop, setShop] = useState<Shop | null>(null)
  const [needsLogin, setNeedsLogin] = useState(false)
  const [trouble, setTrouble] = useState<Trouble | null>(null)
  const dbRef = useRef<KhataDB | null>(null)
  const leaving = useRef(false)
  const userRef = useRef<SessionUser | null>(null)
  const { t } = useI18n()
  const toast = useToast()

  /** Opens the account's database and finds its shop, asking the cloud if this device has none yet. */
  const activate = useCallback(async (next: SessionUser) => {
    if (dbRef.current && dbRef.current.name !== dbName(next.id)) {
      dbRef.current.close()
      // Another account: its database must never be used together with the shop of the one before.
      setShop(null)
      setStatus('loading')
    }
    const opened = dbRef.current && dbRef.current.name === dbName(next.id) ? dbRef.current : openDb(next.id)
    dbRef.current = opened
    userRef.current = next
    setUser(next)
    setDb(opened)
    setTrouble(null)

    let found = (await opened.shops.toArray()).find((item) => !item.deleted_at) ?? null
    if (!found && supabase) {
      const { data, error } = await supabase
        .from('shops')
        .select('id,name,phone,created_at,edited_ms,deleted_at')
        .is('deleted_at', null)
        .order('created_at')
        .limit(1)
      if (error) {
        // Not knowing is not the same as "this account has no shop yet". Asking an owner
        // to name their shop again would look as if their khata were gone.
        setTrouble('shop')
        setStatus('trouble')
        return
      }
      const remote = (data?.[0] as Shop | undefined) ?? null
      if (remote) {
        await saveShopLocal(opened, remote)
        found = remote
      }
    }
    setShop(found)
    setStatus(found ? 'ready' : 'setup')
  }, [])

  /** Opens the account's khata. A database that will not open is shown as trouble, never as "logged out". */
  const open = useCallback(
    async (next: SessionUser) => {
      try {
        await activate(next)
      } catch (error) {
        console.error('The khata on this device could not be opened', error)
        setTrouble('database')
        setStatus('trouble')
      }
    },
    [activate],
  )

  const retry = useCallback(() => {
    const current = userRef.current ?? (cloudEnabled ? readSavedUser() : LOCAL_USER)
    if (!current) {
      window.location.reload()
      return
    }
    setStatus('loading')
    void open(current)
  }, [open])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const saved = cloudEnabled ? readSavedUser() : LOCAL_USER
      if (saved) {
        // The khata on this device opens at once. Checking the login can wait for the
        // network for a long time when the phone is offline, so it never holds this up.
        await open(saved)
        if (!supabase || cancelled) return
        void supabase.auth.getSession().then(({ data, error }) => {
          if (cancelled) return
          const sessionUser = data.session?.user
          if (sessionUser && sessionUser.id !== saved.id) {
            // Another account logged in on this device, through the link in its confirmation email.
            const next = { id: sessionUser.id, email: sessionUser.email ?? '' }
            writeSavedUser(next)
            void open(next)
          } else if (!sessionUser && !isAuthRetryableFetchError(error)) {
            // No network is not an expired login: the login is kept and tried again later.
            setNeedsLogin(true)
          }
        }, () => undefined)
        return
      }
      // Nobody is saved on this device. Opening the link in a confirmation email lands here already logged in.
      const sessionUser = supabase ? (await supabase.auth.getSession()).data.session?.user : undefined
      if (cancelled) return
      if (!sessionUser) {
        setStatus('signedOut')
        return
      }
      const next = { id: sessionUser.id, email: sessionUser.email ?? '' }
      writeSavedUser(next)
      await open(next)
    })()
    return () => {
      cancelled = true
    }
  }, [open])

  // Another tab logged out, or logged in as someone else. This tab must not go on showing
  // (and saving into) the khata of an account that has left: start again from the saved login.
  useEffect(() => {
    if (!cloudEnabled) return
    const onStorage = (event: StorageEvent) => {
      // This tab is the one logging out: it is already on its way to the first screen.
      if (event.key !== USER_KEY || leaving.current) return
      const saved = readSavedUser()
      if ((saved?.id ?? null) !== (userRef.current?.id ?? null)) window.location.reload()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        // An expired login must never throw away entries. Only an explicit log out clears the device.
        if (!leaving.current) setNeedsLogin(true)
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        setNeedsLogin(false)
      }
    })
    return () => data.subscription.unsubscribe()
  }, [])

  // Keep the open shop in step with the cloud for as long as it is open.
  const shopId = shop?.id
  useEffect(() => {
    if (!supabase || !db || !user || !shopId || status !== 'ready') return
    return startSync({ db, client: supabase, userId: user.id, shopId })
  }, [db, user, shopId, status])

  // A khata kept on this device by an earlier copy of the app that had no accounts joins this account.
  // If it fails, the old khata is left alone and this runs again the next time the app opens.
  // The owner is told: otherwise an empty khata would look like lost entries.
  useEffect(() => {
    if (!cloudEnabled || !db || !shopId || status !== 'ready') return
    void adoptDeviceKhata(db, shopId).catch((error) => {
      console.error('The earlier khata on this device could not be added', error)
      toast(t('adoptFailed'), 'error')
    })
  }, [db, shopId, status, t, toast])

  // A shop renamed on another device arrives through sync; show it here too.
  useEffect(() => {
    if (!db || !shopId) return
    const subscription = Dexie.liveQuery(() => db.shops.get(shopId)).subscribe((fresh) => {
      if (fresh && !fresh.deleted_at) setShop(fresh)
    })
    return () => subscription.unsubscribe()
  }, [db, shopId])

  const signIn = useCallback(
    async (email: string, password: string): Promise<AuthResult> => {
      if (!supabase) return 'errGeneric'
      const { data, error } = await supabase.auth.signInWithPassword({ email, password })
      if (error || !data.user) return authMessage(error ?? {})
      const next = { id: data.user.id, email: data.user.email ?? email }
      writeSavedUser(next)
      setNeedsLogin(false)
      await open(next)
      return null
    },
    [open],
  )

  const signUp = useCallback(
    async (email: string, password: string): Promise<AuthResult> => {
      if (!supabase) return 'errGeneric'
      const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: emailRedirect() } })
      if (error) return authMessage(error)
      // When the project asks people to confirm their email, an address that is already
      // registered gets an empty identity list and no email, and the answer here is the same
      // as for a new address. With confirmation switched off (as it is on the public copy) the
      // server itself says "already registered" (handled above), so who has an account can be
      // tested from outside; only confirmation or a CAPTCHA in the project settings stops that.
      if (data.user && data.user.identities && data.user.identities.length === 0) return 'confirm'
      if (!data.session || !data.user) return 'confirm'
      const next = { id: data.user.id, email: data.user.email ?? email }
      writeSavedUser(next)
      setNeedsLogin(false)
      await open(next)
      return null
    },
    [open],
  )

  const createShop = useCallback(
    async (name: string): Promise<DictKey | null> => {
      const opened = dbRef.current
      if (!opened) return 'errGeneric'
      try {
        if (!supabase) {
          setShop(await createLocalShop(opened, name))
          setStatus('ready')
          return null
        }
        const { data, error } = await supabase.rpc('ensure_shop', { p_name: name })
        if (error || !data) return error && /fetch|network|timed out|abort/i.test(error.message) ? 'errNetwork' : 'errGeneric'
        const created = data as Shop
        await saveShopLocal(opened, created)
        setShop(created)
        setStatus('ready')
        return null
      } catch (error) {
        console.error('The shop could not be saved on this device', error)
        return 'errGeneric'
      }
    },
    [],
  )

  const saveShop = useCallback(
    async (patch: { name: string; phone: string }) => {
      const opened = dbRef.current
      if (!opened || !shop) return
      setShop(await updateShop(opened, shop, patch))
    },
    [shop],
  )

  const signOut = useCallback(
    async (force = false): Promise<number> => {
      const opened = dbRef.current
      if (!supabase || !opened || !user) return 0
      if (!force) {
        // A sync that starts now and runs to the end: one already under way may have read
        // the khata before the last entry was typed. If another tab is syncing, wait for it.
        for (let turn = 0; turn < 4; turn += 1) {
          if ((await syncNow()) !== 'skipped') break
          await new Promise((resolve) => setTimeout(resolve, 1500))
        }
        const { pending } = await countPending(opened)
        if (pending > 0) return pending
      }
      leaving.current = true
      setStatus('loading')
      setShop(null)
      setDb(null)
      setTrouble(null)
      dbRef.current = null
      userRef.current = null
      try {
        // The login leaves this device first. A tab that starts again must find nobody logged
        // in, or it would save the account straight back. The library removes the saved login
        // before it tells the server, so a slow server is not waited for.
        const told = supabase.auth.signOut({ scope: 'local' }).then(
          () => undefined,
          () => undefined,
        )
        await Promise.race([told, new Promise((resolve) => setTimeout(resolve, 4000))])
        forgetSavedSession()
        // Next, so that other open tabs leave this khata before its database goes.
        writeSavedUser(null)
        opened.close()
        // Deleting waits for every tab to let go of the database. Do not wait for ever.
        const cleared = await Promise.race([
          Dexie.delete(dbName(user.id)).then(
            () => true,
            () => false,
          ),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 8000)),
        ])
        // The log out dialog promised the khata would leave this device. If it did not, say so.
        if (!cleared) toast(t('logoutKeptData'), 'error')
      } catch (error) {
        console.error('Log out met a problem', error)
        forgetSavedSession()
      } finally {
        try {
          // The calculator's paper tape belongs to the person who just left.
          localStorage.removeItem('lk.tape')
        } catch {
          // Storage is not available; there is nothing saved to remove.
        }
        setUser(null)
        setNeedsLogin(false)
        setStatus('signedOut')
        leaving.current = false
      }
      return 0
    },
    [user, t, toast],
  )

  const value = useMemo<Session>(
    () => ({ status, cloud: cloudEnabled, user, db, shop, needsLogin, trouble, retry, signIn, signUp, createShop, saveShop, signOut }),
    [status, user, db, shop, needsLogin, trouble, retry, signIn, signUp, createShop, saveShop, signOut],
  )

  return <SessionContext value={value}>{children}</SessionContext>
}

export function useSession(): Session {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useSession must be used inside SessionProvider')
  return value
}

/** For screens that only exist once a khata is open. */
export function useKhata(): { db: KhataDB; shop: Shop; shopId: string } {
  const { db, shop } = useSession()
  if (!db || !shop) throw new Error('No khata is open')
  return { db, shop, shopId: shop.id }
}
