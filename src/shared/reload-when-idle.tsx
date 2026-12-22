import { useEffect, useRef, useSyncExternalStore } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useMessages, type Messages } from './i18n'
import { firstReloadFor, loadOwnPage, pageBusy, reloadWhenIdle, watchVersion, type VersionWatch } from './new-version'

// A new version of the screens (new-version.ts): kiosk screens reload
// themselves once idle (<ReloadWhenIdle>), the console shows a banner
// (<NewVersionBanner>). One watch per page, however many components ask.

let newer: string | null = null
let watch: VersionWatch | null = null
const watchers = new Set<() => void>()

function startWatch() {
  if (watch || typeof document === 'undefined') return
  // This page's entry script; none on the dev server (/src/...): nothing to compare.
  const current = document.querySelector('script[type="module"][src^="/assets/"]')?.getAttribute('src')
  if (!current) return
  watch = watchVersion({
    current,
    load: loadOwnPage(),
    onNew: (src) => {
      newer = src
      watchers.forEach((w) => w())
    },
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void watch?.check()
  })
}

function subscribe(watcher: () => void) {
  startWatch()
  watchers.add(watcher)
  return () => void watchers.delete(watcher)
}

// The newer entry script, once the page has one; else null.
export function useNewVersion(): string | null {
  return useSyncExternalStore(subscribe, () => newer, () => null)
}

// When this page was last touched (pointer, keys, wheel, typing).
let lastActivity = Date.now()
if (typeof window !== 'undefined') {
  const touched = () => {
    lastActivity = Date.now()
  }
  for (const type of ['pointerdown', 'keydown', 'touchstart', 'wheel', 'input']) window.addEventListener(type, touched, { capture: true, passive: true })
}

function sessionStore(): Storage | null {
  try {
    return sessionStorage
  } catch {
    return null
  }
}

// A kiosk screen: reloads itself onto a new version once it's idle - not
// `busy` (the screen's own say: a cart, a payment), no dialog open, nothing
// half-typed, and untouched for `idleMs`.
export function useReloadWhenIdle(busy: boolean, idleMs = 2 * 60_000) {
  const version = useNewVersion()
  const busyRef = useRef(busy)
  useEffect(() => {
    busyRef.current = busy
  }, [busy])
  useEffect(() => {
    if (!version) return
    return reloadWhenIdle({
      idleMs,
      isBusy: () => busyRef.current || pageBusy(document),
      lastActivity: () => lastActivity,
      reload: () => {
        if (firstReloadFor(version, sessionStore())) window.location.reload()
      },
    })
  }, [version, idleMs])
}

// The same, as a component: for a screen that decides per view.
export function ReloadWhenIdle({ busy = false, idleMs }: { busy?: boolean; idleMs?: number }) {
  useReloadWhenIdle(busy, idleMs)
  return null
}

const TEXTS: Messages<{ text: string; reload: string }> = {
  nl: { text: 'Er is een nieuwe versie, herlaad de pagina.', reload: 'Herladen' },
  fr: { text: 'Une nouvelle version est disponible, rechargez la page.', reload: 'Recharger' },
  en: { text: 'There is a new version, reload the page.', reload: 'Reload' },
}

// The console: never reloaded under someone's hands; a word and a button.
export function NewVersionBanner() {
  const t = useMessages(TEXTS)
  const version = useNewVersion()
  if (!version) return null
  return (
    <div role="status" data-testid="new-version-banner" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-sky-500/40 bg-sky-500/10 p-3 text-sm">
      <p className="font-medium">{t.text}</p>
      <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
        <RefreshCw />
        {t.reload}
      </Button>
    </div>
  )
}
