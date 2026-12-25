import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useI18n } from '../i18n'
import { Button } from '../ui/kit'

function Crashed() {
  const { t } = useI18n()
  return (
    <div className="grid min-h-dvh place-items-center bg-paper p-6">
      <div role="alert" className="ledger-page max-w-md p-6 text-center">
        <h1 className="font-display text-2xl font-semibold">{t('crashTitle')}</h1>
        <p className="mt-2 text-ink-soft">{t('crashBody')}</p>
        <Button className="mt-5" block onClick={() => window.location.assign('/')}>
          {t('reloadApp')}
        </Button>
      </div>
    </div>
  )
}

/**
 * Catches a screen that throws while drawing. Without it the whole app turns
 * into a blank page, and a shop owner looking at a blank page thinks the khata
 * is gone. The entries are untouched on the device; opening the app again shows them.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false }

  static getDerivedStateFromError(): { crashed: boolean } {
    return { crashed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('A screen stopped working', error, info.componentStack)
  }

  render(): ReactNode {
    return this.state.crashed ? <Crashed /> : this.props.children
  }
}
