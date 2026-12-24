import { useSyncExternalStore } from 'react'
import { getMeta } from '../db/database'
import { onLocalWrite, setClockOffset } from '../db/repo'
import { runSync, type SyncContext, type SyncOutcome } from './engine'

export interface SyncState {
  running: boolean
  /** How the last finished sync ended, or null before the first one. */
  outcome: SyncOutcome | null
  lastSyncAt: number | null
}

const WRITE_DELAY_MS = 2500
const INTERVAL_MS = 60_000

let state: SyncState = { running: false, outcome: null, lastSyncAt: null }
const listeners = new Set<() => void>()

function setState(patch: Partial<SyncState>): void {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(subscribe, () => state)
}

let context: SyncContext | null = null
let inFlight: Promise<SyncOutcome> | null = null
let queued = false
let queuedRetry = false

async function runOnce(retryRejected: boolean): Promise<SyncOutcome> {
  const current = context
  if (!current) return 'error'
  const work = () => runSync(current, { retryRejected })
  // Two open tabs share one database; the lock keeps them from syncing at the same moment.
  if (typeof navigator !== 'undefined' && navigator.locks) {
    const result = await navigator.locks.request(`lk-sync-${current.userId}`, { ifAvailable: true }, (lock) =>
      lock ? work() : null,
    )
    return result ?? 'ok'
  }
  return work()
}

/** Starts a sync, or, if one is running, makes sure another follows it. */
export function requestSync(options: { retryRejected?: boolean } = {}): Promise<SyncOutcome> {
  if (!context) return Promise.resolve('error')
  if (inFlight) {
    queued = true
    queuedRetry = queuedRetry || Boolean(options.retryRejected)
    return inFlight
  }
  const started = context
  setState({ running: true })
  inFlight = runOnce(Boolean(options.retryRejected))
    .catch((): SyncOutcome => 'error')
    .then(async (outcome) => {
      inFlight = null
      // The account may have been switched or logged out while this ran.
      if (context !== started) return outcome
      const lastSyncAt = outcome === 'ok' ? Date.now() : state.lastSyncAt
      setState({ running: false, outcome, lastSyncAt })
      if (queued) {
        const retry = queuedRetry
        queued = false
        queuedRetry = false
        void requestSync({ retryRejected: retry })
      }
      return outcome
    })
  return inFlight
}

/**
 * Keeps the open khata in step with the cloud: on start, when the internet
 * comes back, when the app returns to the front, shortly after each change,
 * and once a minute while the app is visible. Returns a function that stops it.
 */
export function startSync(next: SyncContext): () => void {
  context = next
  queued = false
  queuedRetry = false
  setState({ running: false, outcome: null, lastSyncAt: null })

  void (async () => {
    const [lastSyncAt, offset] = await Promise.all([
      getMeta<number>(next.db, 'lastSyncAt'),
      getMeta<number>(next.db, 'clockOffset'),
    ])
    if (context !== next) return
    setClockOffset(offset ?? 0)
    setState({ lastSyncAt: lastSyncAt ?? null })
    void requestSync({ retryRejected: true })
  })()

  let writeTimer: ReturnType<typeof setTimeout> | undefined
  const offWrite = onLocalWrite(() => {
    clearTimeout(writeTimer)
    writeTimer = setTimeout(() => void requestSync(), WRITE_DELAY_MS)
  })

  const onOnline = () => void requestSync()
  const onVisible = () => {
    if (document.visibilityState === 'visible') void requestSync()
  }
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisible)
  const interval = setInterval(() => {
    if (document.visibilityState === 'visible') void requestSync()
  }, INTERVAL_MS)

  return () => {
    offWrite()
    clearTimeout(writeTimer)
    clearInterval(interval)
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', onVisible)
    if (context === next) context = null
    setClockOffset(0)
  }
}
