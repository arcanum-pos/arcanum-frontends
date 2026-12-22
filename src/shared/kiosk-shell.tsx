import type { ReactNode } from 'react'
import { AppBrand } from './app-brand'
import { LanguagePicker } from './i18n/language-picker'
import { ThemePicker } from './theme-picker'
import { SupportButton } from './support/support-button'
import { ReloadWhenIdle } from './reload-when-idle'

// Full-viewport centered shell shared by the pre-login/kiosk-facing screens
// (login-prompt, device, chooser) — none of these run inside the admin
// app's sidebar layout, so they get their own minimal chrome instead.
// `devicePickers`: the language and theme pickers (inside a LocaleProvider
// and ThemeProvider) — what's picked becomes this device's language/theme.
// `screen`: the ? (help, shared/support), last in the top right.
// A new version of the screens (reload-when-idle): reloaded after a minute
// untouched, not with a code half-typed (the sign-in prompt itself is served
// as a 401, never seen as one).
export function KioskShell({ children, maxWidth = 'max-w-sm', devicePickers = false, screen }: { children: ReactNode; maxWidth?: string; devicePickers?: boolean; screen?: string }) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-8 bg-background p-6 text-foreground">
      <ReloadWhenIdle idleMs={60_000} />
      {(devicePickers || screen) && (
        <div className="fixed top-4 right-4 flex items-center gap-3">
          {devicePickers && (
            <>
              <ThemePicker />
              <LanguagePicker persist />
            </>
          )}
          {screen && <SupportButton screen={screen} />}
        </div>
      )}
      <AppBrand className="text-2xl" />
      <div className={`w-full ${maxWidth}`}>{children}</div>
    </div>
  )
}
