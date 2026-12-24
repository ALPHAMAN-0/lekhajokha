import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { StatusBar, Style } from '@capacitor/status-bar'

/** True inside the Android app, false in a browser. */
export const isNative = Capacitor.isNativePlatform()

/**
 * Android wiring: the hardware back button walks back through the screens and
 * leaves the app from the first one, and the status bar takes the cover colour.
 */
export function initNative(): void {
  if (!isNative) return

  void StatusBar.setStyle({ style: Style.Dark }).catch(() => undefined)
  void StatusBar.setBackgroundColor({ color: '#161b47' }).catch(() => undefined)

  void App.addListener('backButton', ({ canGoBack }) => {
    const open = document.querySelector('dialog[open]')
    if (open instanceof HTMLDialogElement) {
      open.dispatchEvent(new Event('cancel', { cancelable: true }))
      open.close()
      return
    }
    if (canGoBack && window.location.pathname !== '/') window.history.back()
    else void App.exitApp()
  })
}
