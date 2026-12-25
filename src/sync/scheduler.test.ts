import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, type KhataDB } from '../db/database'
import { runSync, type SyncContext, type SyncOutcome } from './engine'
import { getSyncState, requestSync, startSync, syncNow } from './scheduler'

vi.mock('./engine', () => ({ runSync: vi.fn() }))
const run = vi.mocked(runSync)

const opened: KhataDB[] = []
const stops: (() => void)[] = []

function contextFor(userId: string): SyncContext {
  const db = openDb(userId)
  opened.push(db)
  return { db, userId, shopId: 'shop' } as unknown as SyncContext
}

function start(context: SyncContext): void {
  stops.push(startSync(context))
}

/** Gives the scheduler time to do something it should not do. Never used to wait for something it should. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 30))

/** Waits for something the scheduler should do, however busy the machine is. */
const eventually = (check: () => void) => vi.waitFor(check, { timeout: 10_000, interval: 5 })

/** Waits until the sync has been started this many times and none is under way. */
async function synced(times: number): Promise<void> {
  await eventually(() => expect(run).toHaveBeenCalledTimes(times))
  await eventually(() => expect(getSyncState().running).toBe(false))
}

/** A sync that ends only when the test says so. */
function held() {
  let finish: (outcome: SyncOutcome) => void = () => undefined
  const promise = new Promise<SyncOutcome>((resolve) => {
    finish = resolve
  })
  return { promise, finish }
}

/** Whether this tab gets the lock that keeps two tabs from syncing one khata at once. */
function lock(available: boolean): void {
  vi.stubGlobal('navigator', {
    locks: { request: async (_name: string, _options: unknown, work: (held: object | null) => unknown) => work(available ? {} : null) },
  })
}

beforeEach(() => {
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), visibilityState: 'visible' })
  lock(true)
  run.mockReset()
  run.mockResolvedValue('ok')
})

afterEach(async () => {
  for (const stop of stops.splice(0)) stop()
  await settle()
  vi.unstubAllGlobals()
  for (const db of opened.splice(0)) {
    db.close()
    await Dexie.delete(db.name)
  }
})

describe('sync scheduler', () => {
  it('syncs when a khata is opened, and says how it went', async () => {
    const context = contextFor('u1')
    start(context)
    await synced(1)
    expect(run).toHaveBeenCalledWith(context, { retryRejected: true })
    expect(getSyncState()).toMatchObject({ running: false, outcome: 'ok' })
    expect(getSyncState().lastSyncAt).toBeGreaterThan(0)
  })

  it('does not call a sync done when another tab was doing it', async () => {
    lock(false)
    start(contextFor('u1'))
    await settle()
    expect(await requestSync()).toBe('skipped')
    expect(run).not.toHaveBeenCalled()
    // Nothing was sent or fetched here, so the screen keeps what it knew: nothing yet.
    expect(getSyncState()).toMatchObject({ running: false, outcome: null, lastSyncAt: null })

    // The "send the refused rows again" that the skipped run owed is done by the next one.
    lock(true)
    expect(await requestSync()).toBe('ok')
    expect(run).toHaveBeenLastCalledWith(expect.anything(), { retryRejected: true })
  })

  it('runs once more after the run under way, when asked in the meantime', async () => {
    start(contextFor('u1'))
    await synced(1)
    run.mockClear()
    const first = held()
    run.mockReturnValueOnce(first.promise)

    const one = requestSync()
    const two = requestSync({ retryRejected: true })
    expect(run).toHaveBeenCalledTimes(1)
    first.finish('ok')
    expect(await one).toBe('ok')
    expect(await two).toBe('ok')
    await synced(2)
    expect(run).toHaveBeenLastCalledWith(expect.anything(), { retryRejected: true })
  })

  it('before a log out, waits for the run under way and then does one that starts now', async () => {
    start(contextFor('u1'))
    await synced(1)
    run.mockClear()
    const first = held()
    run.mockReturnValueOnce(first.promise)
    void requestSync()

    const fresh = syncNow()
    await eventually(() => expect(run).toHaveBeenCalledTimes(1))
    await settle()
    // The run under way read the khata before the last entry was typed: its result is not enough.
    expect(run).toHaveBeenCalledTimes(1)
    first.finish('offline')
    expect(await fresh).toBe('ok')
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('does not drop the first sync of a new account because the old account\'s run was still ending', async () => {
    const old = contextFor('u1')
    const first = held()
    run.mockReturnValueOnce(first.promise)
    start(old)
    await eventually(() => expect(run).toHaveBeenCalledTimes(1))

    // Log out and in as someone else while that run is still on its way.
    stops.splice(0).forEach((stop) => stop())
    const next = contextFor('u2')
    start(next)
    await settle()
    first.finish('ok')
    await synced(2)
    expect(run).toHaveBeenLastCalledWith(next, { retryRejected: true })
    // The old account's result is not shown as the new account's.
    expect(getSyncState()).toMatchObject({ running: false, outcome: 'ok' })
    expect(run).toHaveBeenCalledTimes(2)
  })
})
