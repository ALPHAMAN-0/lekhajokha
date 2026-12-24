import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'

/** True inside the Android app, false in a browser. */
export const isNative = Capacitor.isNativePlatform()

/**
 * Android wiring: the hardware back button walks back through the screens and
 * leaves the app from the first one. The colours of the system bars are set in
 * capacitor.config.ts and android/app/src/main/res/values/styles.xml.
 */
export function initNative(): void {
  if (!isNative) return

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
