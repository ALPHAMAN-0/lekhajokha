import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { AppShell, Splash } from './app/AppShell'
import { ErrorBoundary } from './app/ErrorBoundary'
import { SessionProvider, useSession } from './app/session'
import { AuthPage, SetupShop, TroubleScreen, Welcome } from './features/auth/AuthScreens'
import { CalculatorPage } from './features/calculator/CalculatorPage'
import { CashForm } from './features/cash/CashForm'
import { CashPage } from './features/cash/CashPage'
import { KhataHome } from './features/khata/KhataHome'
import { EntryForm } from './features/khata/EntryForm'
import { PartyForm } from './features/khata/PartyForm'
import { PartyPage } from './features/khata/PartyPage'
import { MorePage } from './features/more/MorePage'
import { ReportsPage } from './features/reports/ReportsPage'
import { I18nProvider } from './i18n'
import { ToastProvider } from './ui/toast'

function Screens() {
  const { status } = useSession()

  if (status === 'loading') return <Splash />

  if (status === 'trouble') return <TroubleScreen />

  if (status === 'signedOut') {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage key="login" mode="login" />} />
        <Route path="/signup" element={<AuthPage key="signup" mode="signup" />} />
        <Route path="/" element={<Welcome />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    )
  }

  if (status === 'setup') return <SetupShop />

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<KhataHome />} />
        <Route path="party/new" element={<PartyForm />} />
        <Route path="party/:partyId" element={<PartyPage />} />
        <Route path="party/:partyId/edit" element={<PartyForm />} />
        <Route path="party/:partyId/entry/new" element={<EntryForm />} />
        <Route path="party/:partyId/entry/:entryId" element={<EntryForm />} />
        <Route path="cash" element={<CashPage />} />
        <Route path="cash/new" element={<CashForm />} />
        <Route path="cash/:entryId" element={<CashForm />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="calculator" element={<CalculatorPage />} />
        <Route path="more" element={<MorePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <I18nProvider>
      <ErrorBoundary>
        <ToastProvider>
          <SessionProvider>
            <BrowserRouter>
              <Screens />
            </BrowserRouter>
          </SessionProvider>
        </ToastProvider>
      </ErrorBoundary>
    </I18nProvider>
  )
}
