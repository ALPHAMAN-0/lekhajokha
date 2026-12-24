import { Dexie } from 'dexie'
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cloudEnabled, forgetSavedSession, supabase } from '../cloud/supabase'
import { adoptDeviceKhata } from '../db/adopt'
import { LOCAL_USER_ID, dbName, openDb, type KhataDB } from '../db/database'
import { countPending, createLocalShop, saveShopLocal, updateShop } from '../db/repo'
import type { Shop } from '../domain/types'
import type { DictKey } from '../i18n/en'
import { isNative } from '../platform/native'
import { requestSync, startSync } from '../sync/scheduler'

export interface SessionUser {
  id: string
  email: string
}

type Status = 'loading' | 'signedOut' | 'setup' | 'ready'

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
  if (error.name === 'AuthRetryableFetchError' || error.status === 0 || /fetch|network/i.test(error.message ?? '')) return 'errNetwork'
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
  const dbRef = useRef<KhataDB | null>(null)
  const leaving = useRef(false)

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
    setUser(next)
    setDb(opened)

    let found = (await opened.shops.toArray()).find((item) => !item.deleted_at) ?? null
    if (!found && supabase) {
      const { data } = await supabase
        .from('shops')
        .select('id,name,phone,created_at,edited_ms,deleted_at')
        .is('deleted_at', null)
        .order('created_at')
        .limit(1)
      const remote = (data?.[0] as Shop | undefined) ?? null
      if (remote) {
        await saveShopLocal(opened, remote)
        found = remote
      }
    }
    setShop(found)
    setStatus(found ? 'ready' : 'setup')
  }, [])

  useEffect(() => {
    let cancelled = false
    const open = async (next: SessionUser) => {
      try {
        await activate(next)
      } catch {
        if (!cancelled) setStatus('signedOut')
      }
    }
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
  }, [activate])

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
  useEffect(() => {
    if (!cloudEnabled || !db || !shopId || status !== 'ready') return
    void adoptDeviceKhata(db, shopId).catch(() => undefined)
  }, [db, shopId, status])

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
      await activate(next)
      return null
    },
    [activate],
  )

  const signUp = useCallback(
    async (email: string, password: string): Promise<AuthResult> => {
      if (!supabase) return 'errGeneric'
      const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: emailRedirect() } })
      if (error) return authMessage(error)
      // For an address that is already registered the server answers with an empty identity list and
      // sends no email. Saying "already registered" here would let anyone test who has an account,
      // so the answer is the same as for a new address; the message tells real owners to log in.
      if (data.user && data.user.identities && data.user.identities.length === 0) return 'confirm'
      if (!data.session || !data.user) return 'confirm'
      const next = { id: data.user.id, email: data.user.email ?? email }
      writeSavedUser(next)
      setNeedsLogin(false)
      await activate(next)
      return null
    },
    [activate],
  )

  const createShop = useCallback(
    async (name: string): Promise<DictKey | null> => {
      const opened = dbRef.current
      if (!opened) return 'errGeneric'
      if (!supabase) {
        setShop(await createLocalShop(opened, name))
        setStatus('ready')
        return null
      }
      const { data, error } = await supabase.rpc('ensure_shop', { p_name: name })
      if (error || !data) return error && /fetch|network/i.test(error.message) ? 'errNetwork' : 'errGeneric'
      const created = data as Shop
      await saveShopLocal(opened, created)
      setShop(created)
      setStatus('ready')
      return null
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
        await requestSync()
        const { pending } = await countPending(opened)
        if (pending > 0) return pending
      }
      leaving.current = true
      setStatus('loading')
      setShop(null)
      setDb(null)
      dbRef.current = null
      opened.close()
      await Dexie.delete(dbName(user.id)).catch(() => undefined)
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) forgetSavedSession()
      writeSavedUser(null)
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
      return 0
    },
    [user],
  )

  const value = useMemo<Session>(
    () => ({ status, cloud: cloudEnabled, user, db, shop, needsLogin, signIn, signUp, createShop, saveShop, signOut }),
    [status, user, db, shop, needsLogin, signIn, signUp, createShop, saveShop, signOut],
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
