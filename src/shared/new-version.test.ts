import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_EVERY_MS, entryScript, firstReloadFor, IDLE_POLL_MS, loadOwnPage, newerEntry, pageBusy, RECHECK_AFTER_MS, RELOADED_FOR_KEY, reloadWhenIdle, watchVersion } from './new-version'

const page = (src: string) => `<!doctype html><html><head>
    <script type="module" crossorigin src="${src}"></script>
    <link rel="modulepreload" crossorigin href="/assets/theme-provider-BfRhsF33.js">
  </head><body><div id="root"></div></body></html>`

const OLD = '/assets/kassa-DNZ-JMWZ.js'
const NEW = '/assets/kassa-Ab_12xYz.js'

describe('entryScript / newerEntry: the page entry script', () => {
  it("finds the built page's module script under /assets/", () => {
    expect(entryScript(page(OLD))).toBe(OLD)
    expect(entryScript('<script src="/assets/a-12345678.js" type="module"></script>')).toBe('/assets/a-12345678.js')
  })
  it('none on the dev server, or without a module script', () => {
    expect(entryScript('<script type="module" src="/src/apps/kassa/main.tsx"></script>')).toBeNull()
    expect(entryScript('<script src="/assets/kassa-DNZ-JMWZ.js"></script>')).toBeNull()
    expect(entryScript('<p>nothing</p>')).toBeNull()
  })
  it('a newer one: same page, other hash', () => {
    expect(newerEntry(OLD, page(NEW))).toBe(NEW)
    expect(newerEntry(OLD, page(OLD))).toBeNull()
  })
  it("never another page's script (a sign-in prompt) or none", () => {
    expect(newerEntry(OLD, page('/assets/login-prompt-Xy12ab34.js'))).toBeNull()
    expect(newerEntry(OLD, '<html></html>')).toBeNull()
  })
})

describe('loadOwnPage', () => {
  const html = (body: string, status = 200, type = 'text/html; charset=utf-8') => new Response(body, { status, headers: { 'Content-Type': type } })
  it('fetches the address as it is now, uncached', async () => {
    const fetcher = vi.fn(async () => html(page(NEW)))
    let href = '/bestel/abc'
    const load = loadOwnPage(fetcher as unknown as typeof fetch, () => href)
    href = '/volg/tok'
    expect(await load()).toBe(page(NEW))
    expect(fetcher).toHaveBeenCalledWith('/volg/tok', expect.objectContaining({ cache: 'no-store' }))
  })
  it('null for an error status, a non-page, or a failed request', async () => {
    expect(await loadOwnPage((async () => html(page(NEW), 401)) as unknown as typeof fetch, () => '/')()).toBeNull()
    expect(await loadOwnPage((async () => html('{}', 200, 'application/json')) as unknown as typeof fetch, () => '/')()).toBeNull()
    expect(await loadOwnPage((async () => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch, () => '/')()).toBeNull()
  })
})

describe('watchVersion', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('checks every 10 minutes; tells once about a new version, then stops', async () => {
    const load = vi.fn(async () => page(OLD))
    const onNew = vi.fn()
    watchVersion({ current: OLD, load, onNew })
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS - 1)
    expect(load).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(load).toHaveBeenCalledTimes(1)
    expect(onNew).not.toHaveBeenCalled()

    load.mockResolvedValue(page(NEW))
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS)
    expect(onNew).toHaveBeenCalledExactlyOnceWith(NEW)
    await vi.advanceTimersByTimeAsync(5 * CHECK_EVERY_MS)
    expect(load).toHaveBeenCalledTimes(2)
    expect(onNew).toHaveBeenCalledTimes(1)
  })

  it('a failed check (offline, signed out) is ignored and tried again later', async () => {
    const load = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null).mockResolvedValue(page(NEW))
    const onNew = vi.fn()
    watchVersion({ current: OLD, load, onNew })
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS)
    expect(onNew).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS)
    expect(onNew).toHaveBeenCalledWith(NEW)
  })

  it('check() (shown again) checks now, at most once a minute', async () => {
    const load = vi.fn(async () => page(OLD))
    const watch = watchVersion({ current: OLD, load, onNew: vi.fn() })
    await watch.check()
    await watch.check()
    expect(load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(RECHECK_AFTER_MS)
    await watch.check()
    expect(load).toHaveBeenCalledTimes(2)
    watch.stop()
    await vi.advanceTimersByTimeAsync(5 * CHECK_EVERY_MS)
    expect(load).toHaveBeenCalledTimes(2)
  })
})

describe('reloadWhenIdle', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('never while busy; once idle and untouched long enough, reloads once', () => {
    let busy = true
    let last = Date.now()
    const reload = vi.fn()
    reloadWhenIdle({ idleMs: 120_000, isBusy: () => busy, lastActivity: () => last, reload })
    vi.advanceTimersByTime(10 * 60_000)
    expect(reload).not.toHaveBeenCalled()

    busy = false
    last = Date.now() // just touched
    vi.advanceTimersByTime(120_000 - IDLE_POLL_MS)
    expect(reload).not.toHaveBeenCalled()
    vi.advanceTimersByTime(IDLE_POLL_MS)
    expect(reload).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(10 * 60_000)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('stopped (the screen went away): no reload', () => {
    const reload = vi.fn()
    const stop = reloadWhenIdle({ idleMs: 0, isBusy: () => false, lastActivity: () => 0, reload })
    stop()
    vi.advanceTimersByTime(60_000)
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('firstReloadFor: never twice for the same version', () => {
  it('remembers the version reloaded for', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }
    expect(firstReloadFor(NEW, storage)).toBe(true)
    expect(kept.get(RELOADED_FOR_KEY)).toBe(NEW)
    expect(firstReloadFor(NEW, storage)).toBe(false)
    expect(firstReloadFor('/assets/kassa-Zz99Zz99.js', storage)).toBe(true)
  })
  it('without storage: reloads', () => {
    expect(firstReloadFor(NEW, null)).toBe(true)
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {},
    }
    expect(firstReloadFor(NEW, broken)).toBe(true)
  })
})

describe('pageBusy: busy on any screen', () => {
  const doc = (dialog: boolean, activeElement: unknown = null) => ({ querySelector: () => (dialog ? {} : null), activeElement })
  it('a dialog open', () => {
    expect(pageBusy(doc(true))).toBe(true)
    expect(pageBusy(doc(false))).toBe(false)
  })
  it('the install hint is not a dialog that counts', () => {
    const selectors: string[] = []
    pageBusy({ querySelector: (s: string) => (selectors.push(s), null), activeElement: null })
    expect(selectors[0]).toContain(':not([data-testid="install-prompt"])')
  })
  it('a field with something typed in it', () => {
    expect(pageBusy(doc(false, { tagName: 'INPUT', type: 'text', value: '12' }))).toBe(true)
    expect(pageBusy(doc(false, { tagName: 'TEXTAREA', value: 'hi' }))).toBe(true)
    expect(pageBusy(doc(false, { tagName: 'DIV', isContentEditable: true }))).toBe(true)
    expect(pageBusy(doc(false, { tagName: 'INPUT', type: 'text', value: '' }))).toBe(false)
    expect(pageBusy(doc(false, { tagName: 'INPUT', type: 'checkbox', value: 'on' }))).toBe(false)
    expect(pageBusy(doc(false, { tagName: 'BUTTON', value: 'x' }))).toBe(false)
  })
})
