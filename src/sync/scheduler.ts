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

/** The state as it is now, for code that is not a screen. */
export function getSyncState(): SyncState {
  return state
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(subscribe, () => state)
}

/** 'skipped' means another tab was syncing this khata, so this tab did nothing and learned nothing. */
export type SyncResult = SyncOutcome | 'skipped'

let context: SyncContext | null = null
let inFlight: Promise<SyncResult> | null = null
let queued = false
let queuedRetry = false
/** A "try the refused rows again" that a skipped run could not do; the next run does it. */
let owedRetry = false

async function runOnce(retryRejected: boolean): Promise<SyncResult> {
  const current = context
  if (!current) return 'error'
  const work = () => runSync(current, { retryRejected })
  // Two open tabs share one database; the lock keeps them from syncing at the same moment.
  if (typeof navigator !== 'undefined' && navigator.locks) {
    const result = await navigator.locks.request(`lk-sync-${current.userId}`, { ifAvailable: true }, (lock) =>
      lock ? work() : null,
    )
    return result ?? 'skipped'
  }
  return work()
}

function startQueued(): void {
  if (!queued) return
  const retry = queuedRetry
  queued = false
  queuedRetry = false
  void requestSync({ retryRejected: retry })
}

/** Starts a sync, or, if one is running, makes sure another follows it. */
export function requestSync(options: { retryRejected?: boolean } = {}): Promise<SyncResult> {
  if (!context) return Promise.resolve('error')
  if (inFlight) {
    queued = true
    queuedRetry = queuedRetry || Boolean(options.retryRejected)
    return inFlight
  }
  const started = context
  const retry = Boolean(options.retryRejected) || owedRetry
  owedRetry = false
  setState({ running: true })
  inFlight = runOnce(retry)
    .catch((): SyncResult => 'error')
    .then((outcome) => {
      inFlight = null
      if (context !== started) {
        // The account was switched or logged out while this ran. Its result belongs to
        // nobody now, but a sync asked for by the new account must still start.
        if (context) startQueued()
        return outcome
      }
      if (outcome === 'skipped') {
        // Nothing was sent or fetched here: keep whatever the screen last knew to be true.
        owedRetry = retry
        setState({ running: false })
      } else {
        const lastSyncAt = outcome === 'ok' ? Date.now() : state.lastSyncAt
        setState({ running: false, outcome, lastSyncAt })
      }
      startQueued()
      return outcome
    })
  return inFlight
}

/**
 * A sync that starts after this call and is waited for to the end. Used before
 * logging out: a run already under way may have read the khata before the last
 * entry was written, so its result says nothing about that entry.
 */
export async function syncNow(): Promise<SyncResult> {
  for (let turn = 0; turn < 5 && inFlight; turn += 1) await inFlight
  return requestSync()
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
  owedRetry = false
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
