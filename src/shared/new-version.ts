// A new version of the screens, picked up by screens that stay open for
// days (kiosks: kassa, customer display, station, waiter, self-order).
// Installations update themselves at night (INSTALLER_PLAN.md, "Automatic
// updates"); a screen opened before keeps running its old JavaScript.
//
// How a screen knows: every built page loads one entry script,
// /assets/<page>-<hash>.js, whose hash changes with its code. Now and then
// the screen fetches its own page again (no cache) and compares that
// script with the one it runs. No /version needed: it says nothing about
// the screens (the bff's deployment id and the release, null between
// releases), and the page itself is what a reload would load.
//
// What a screen does with it (reload-when-idle.tsx): kiosks reload once
// nobody is busy on them; the console only shows a banner.

export const CHECK_EVERY_MS = 10 * 60_000
// A screen shown again (visibilitychange): checked, at most this often.
export const RECHECK_AFTER_MS = 60_000
// How often an idle screen with a new version checks it may reload now.
export const IDLE_POLL_MS = 15_000

const ENTRY = /^\/assets\/[^"'\s]+\.js$/

// The page's entry script in its HTML: the module script under /assets/.
// Null when there's none (the dev server's /src/... pages: nothing watched).
export function entryScript(html: string): string | null {
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
    if (!/\btype=["']?module\b/i.test(tag)) continue
    const src = tag.match(/\bsrc=["']([^"']+)["']/i)?.[1]
    if (src && ENTRY.test(src)) return src
  }
  return null
}

// The page an entry script belongs to: its name without Vite's 8-character hash.
function pageOf(src: string): string {
  return src.replace(/-[A-Za-z0-9_-]{8}\.js$/, '')
}

// The newer entry script `html` holds for the page running `current`, or
// null: the same script, none, or another page's (a sign-in prompt).
export function newerEntry(current: string, html: string): string | null {
  const next = entryScript(html)
  if (!next || next === current || pageOf(next) !== pageOf(current)) return null
  return next
}

// Fetches the page as served now: its HTML, or null (offline, signed out,
// anything but a page). Never throws.
export type LoadPage = () => Promise<string | null>

// The address as it is now (a screen may have changed it, history.replaceState).
export function loadOwnPage(fetcher: typeof fetch = fetch, href = () => `${location.pathname}${location.search}`): LoadPage {
  return async () => {
    try {
      const res = await fetcher(href(), { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(10_000) })
      if (!res.ok || !(res.headers.get('Content-Type') ?? '').includes('text/html')) return null
      return await res.text()
    } catch {
      return null
    }
  }
}

export interface VersionWatch {
  // Checks now (when shown again), unless checked less than RECHECK_AFTER_MS ago.
  check(): Promise<void>
  stop(): void
}

// Checks every `every` ms whether the page has a newer entry script than
// `current`; on the first one found, calls onNew once and stops.
export function watchVersion(o: { current: string; load: LoadPage; onNew: (src: string) => void; every?: number; now?: () => number }): VersionWatch {
  const now = o.now ?? Date.now
  let last = -Infinity
  let done = false
  let running = false
  const run = async () => {
    if (done || running) return
    running = true
    last = now()
    try {
      const html = await o.load()
      const next = html === null ? null : newerEntry(o.current, html)
      if (next && !done) {
        stop()
        o.onNew(next)
      }
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => void run(), o.every ?? CHECK_EVERY_MS)
  const stop = () => {
    done = true
    clearInterval(timer)
  }
  return {
    check: () => (now() - last < RECHECK_AFTER_MS ? Promise.resolve() : run()),
    stop,
  }
}

// Once a new version is known: reloads as soon as the screen is idle -
// not busy, and nobody touched it for `idleMs`. Checked every IDLE_POLL_MS.
export function reloadWhenIdle(o: { idleMs: number; isBusy: () => boolean; lastActivity: () => number; reload: () => void; every?: number; now?: () => number }): () => void {
  const now = o.now ?? Date.now
  const timer = setInterval(() => {
    if (o.isBusy() || now() - o.lastActivity() < o.idleMs) return
    clearInterval(timer)
    o.reload()
  }, o.every ?? IDLE_POLL_MS)
  return () => clearInterval(timer)
}

// Not twice for the same version: a reload that still got the old page
// (a cache on the way) would otherwise reload again and again.
export const RELOADED_FOR_KEY = 'arcanum-reloaded-for'

export function firstReloadFor(src: string, storage: Pick<Storage, 'getItem' | 'setItem'> | null): boolean {
  try {
    if (!storage) return true
    if (storage.getItem(RELOADED_FOR_KEY) === src) return false
    storage.setItem(RELOADED_FOR_KEY, src)
  } catch {
    // no storage: reload anyway
  }
  return true
}

const NOT_TYPED = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'hidden', 'image'])

interface PageLike {
  querySelector(selector: string): unknown
  activeElement: unknown
}

// Busy on any screen: a dialog open (the install hint aside), or a field
// being typed in.
export function pageBusy(doc: PageLike): boolean {
  if (doc.querySelector('[role="dialog"]:not([data-testid="install-prompt"]), [role="alertdialog"]')) return true
  const el = doc.activeElement as { tagName?: string; type?: string; value?: unknown; isContentEditable?: boolean } | null
  if (!el) return false
  if (el.isContentEditable) return true
  const tag = el.tagName?.toUpperCase()
  if (tag === 'INPUT' && NOT_TYPED.has((el.type ?? 'text').toLowerCase())) return false
  return (tag === 'INPUT' || tag === 'TEXTAREA') && typeof el.value === 'string' && el.value !== ''
}
