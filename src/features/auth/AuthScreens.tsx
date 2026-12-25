import { BookOpen, CloudUpload, Eye, EyeOff, Languages, MailCheck, Wallet } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { Logo } from '../../app/AppShell'
import { useSession } from '../../app/session'
import { clean } from '../../db/repo'
import { useI18n } from '../../i18n'
import type { DictKey } from '../../i18n/en'
import { Button, Field, Page, TopBar, usePageTitle } from '../../ui/kit'

export function LanguageToggle({ tone = 'light' }: { tone?: 'light' | 'paper' }) {
  const { lang, setLang } = useI18n()
  return (
    <button
      type="button"
      onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')}
      // The button speaks the language it switches to, so it is marked as that language.
      lang={lang === 'bn' ? 'en' : 'bn'}
      aria-label={lang === 'bn' ? 'Switch to English' : 'বাংলায় দেখুন'}
      className={`press inline-flex min-h-11 items-center gap-2 rounded-full px-4 font-display font-semibold ${
        tone === 'light' ? 'bg-white/12 text-white hover:bg-white/20' : 'bg-paper-deep text-ink'
      }`}
    >
      <Languages className="size-4" aria-hidden />
      {lang === 'bn' ? 'English' : 'বাংলা'}
    </button>
  )
}

export function Welcome() {
  const { t } = useI18n()
  usePageTitle(t('welcomeTitle'))
  const navigate = useNavigate()
  const points = [
    { icon: BookOpen, text: t('welcomePoint1') },
    { icon: Wallet, text: t('welcomePoint2') },
    { icon: CloudUpload, text: t('welcomePoint3') },
  ]
  return (
    <div className="cloth stitch flex min-h-dvh flex-col">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-7 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-[calc(2rem+env(safe-area-inset-bottom))]">
        <div className="flex justify-end">
          <LanguageToggle />
        </div>

        <div className="mt-8 flex-1">
          <Logo className="animate-rise size-20 drop-shadow-xl" />
          <p className="foil animate-rise mt-5 font-display text-[3.2rem] leading-none font-extrabold [animation-delay:60ms]">
            {t('appName')}
          </p>
          <h1 className="animate-rise mt-4 font-display text-[1.7rem] font-semibold text-white [animation-delay:120ms]">{t('welcomeTitle')}</h1>
          <p className="animate-rise mt-3 text-[1.02rem] text-white/80 [animation-delay:180ms]">{t('welcomeBody')}</p>

          <ul className="mt-7 space-y-3">
            {points.map(({ icon: Icon, text }, index) => (
              <li key={text} className="animate-rise flex items-center gap-3 text-white" style={{ animationDelay: `${240 + index * 60}ms` }}>
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-gold">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="font-medium">{text}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="animate-rise mt-8 space-y-3 [animation-delay:420ms]">
          <Button size="lg" block onClick={() => navigate('/signup')}>
            {t('getStarted')}
          </Button>
          <Button size="lg" block variant="quiet" className="border-[1.5px] border-white/30 !text-white hover:!bg-white/10" onClick={() => navigate('/login')}>
            {t('haveAccount')}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { t } = useI18n()
  const { signIn, signUp } = useSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<DictKey | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const emailId = useId()
  const passwordId = useId()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const address = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) return setError('errEmail')
    if (password.length < 8) return setError('errPassword')
    setError(null)
    setBusy(true)
    const result = mode === 'login' ? await signIn(address, password) : await signUp(address, password)
    setBusy(false)
    if (result === 'confirm') setSentTo(address)
    else if (result) setError(result)
  }

  if (sentTo) {
    return (
      <>
        <TopBar title={t('checkEmailTitle')} />
        <Page>
          <div className="ledger-page animate-rise mt-4 p-6 text-center">
            <MailCheck className="animate-stamp mx-auto size-14 text-paid" aria-hidden />
            <h2 className="mt-3 font-display text-2xl font-semibold">{t('checkEmailTitle')}</h2>
            <p className="mt-2 text-ink-soft">{t('checkEmailBody', { email: sentTo })}</p>
            <Link to="/login" onClick={() => setSentTo(null)} className="press mt-5 inline-flex min-h-12 items-center rounded-xl bg-cover px-6 font-display font-semibold text-white shadow-lift">
              {t('logIn')}
            </Link>
          </div>
        </Page>
      </>
    )
  }

  return (
    <>
      <TopBar title={t(mode === 'login' ? 'loginTitle' : 'signupTitle')} actions={<LanguageToggle />} />
      <Page>
        <form onSubmit={submit} noValidate className="ledger-page animate-rise mt-4 space-y-4 p-5">
          <Field label={t('email')} htmlFor={emailId}>
            <input
              id={emailId}
              className="field"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="name@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </Field>
          <Field label={t('password')} hint={mode === 'signup' ? t('passwordHint') : undefined} htmlFor={passwordId}>
            <div className="relative">
              <input
                id={passwordId}
                className="field pr-14"
                type={show ? 'text' : 'password'}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={8}
                required
              />
              <button
                type="button"
                onClick={() => setShow((value) => !value)}
                aria-label={t(show ? 'hidePassword' : 'showPassword')}
                className="absolute inset-y-0 right-1 grid w-12 place-items-center rounded-lg text-ink-mute"
              >
                {show ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
              </button>
            </div>
          </Field>
          {error && (
            <p role="alert" className="rounded-xl bg-due-wash px-4 py-3 font-medium text-due">
              {t(error)}
            </p>
          )}
          <Button type="submit" size="lg" block busy={busy}>
            {t(mode === 'login' ? 'logIn' : 'signUp')}
          </Button>
        </form>
        <p className="mt-5 text-center">
          <Link to={mode === 'login' ? '/signup' : '/login'} replace className="inline-flex min-h-11 items-center font-display font-semibold text-cover underline decoration-gold decoration-2 underline-offset-4">
            {t(mode === 'login' ? 'noAccount' : 'alreadyAccount')}
          </Link>
        </p>
      </Page>
    </>
  )
}

export function SetupShop() {
  const { t } = useI18n()
  usePageTitle(t('setupTitle'))
  const { createShop, user, cloud, signOut } = useSession()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<DictKey | null>(null)
  const nameId = useId()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    // Judged as it will be stored: a name of nothing but characters that cannot be kept is no name.
    if (clean(name, 80) === '') return setError('errShopName')
    setError(null)
    setBusy(true)
    const problem = await createShop(name)
    if (problem) {
      setError(problem)
      setBusy(false)
    }
  }

  return (
    <div className="min-h-dvh">
      <div className="cloth stitch px-7 pt-[calc(2.5rem+env(safe-area-inset-top))] pb-14">
        <div className="mx-auto max-w-md">
          <div className="flex items-start justify-between">
            <Logo className="size-14" />
            <LanguageToggle />
          </div>
          <h1 className="foil mt-5 font-display text-4xl font-bold">{t('setupTitle')}</h1>
          <p className="mt-2 text-white/80">{t('setupBody')}</p>
          {user?.email && <p className="mt-2 text-[0.85rem] text-white/60">{user.email}</p>}
        </div>
      </div>
      <form onSubmit={submit} noValidate className="ledger-page animate-rise relative mx-auto -mt-8 w-[calc(100%-2rem)] max-w-md space-y-4 p-5">
        <Field label={t('shopName')} htmlFor={nameId} error={error ? t(error) : null}>
          <input
            id={nameId}
            className="field text-lg"
            autoFocus
            maxLength={80}
            placeholder={t('shopNamePlaceholder')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Button type="submit" size="lg" block busy={busy}>
          {t('startKhata')}
        </Button>
        {/* Someone who logged in with the wrong address must be able to leave without making a shop for it. */}
        {cloud && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              await signOut(true)
              // Back to the first screen, not to the form the address bar still names.
              navigate('/', { replace: true })
            }}
            className="press mx-auto block min-h-11 px-4 font-medium text-ink-soft underline underline-offset-4"
          >
            {t('logOut')}
          </button>
        )}
      </form>
    </div>
  )
}

/** Shown when the khata cannot be put on screen. It says the data is not gone, and offers another try. */
export function TroubleScreen() {
  const { t } = useI18n()
  usePageTitle(t('troubleTitle'))
  const { trouble, retry, cloud, signOut } = useSession()
  const navigate = useNavigate()
  return (
    <div className="min-h-dvh">
      <div className="cloth stitch px-7 pt-[calc(2.5rem+env(safe-area-inset-top))] pb-14">
        <div className="mx-auto max-w-md">
          <div className="flex items-start justify-between">
            <Logo className="size-14" />
            <LanguageToggle />
          </div>
          <h1 className="foil mt-5 font-display text-3xl font-bold">{t('troubleTitle')}</h1>
        </div>
      </div>
      <div role="alert" className="ledger-page animate-rise relative mx-auto -mt-8 w-[calc(100%-2rem)] max-w-md space-y-4 p-5">
        <p className="text-ink-soft">{t(trouble === 'shop' ? 'troubleShop' : 'troubleDatabase')}</p>
        <Button size="lg" block onClick={retry}>
          {t('retry')}
        </Button>
        {cloud && trouble === 'shop' && (
          <button
            type="button"
            onClick={async () => {
              await signOut(true)
              navigate('/', { replace: true })
            }}
            className="press mx-auto block min-h-11 px-4 font-medium text-ink-soft underline underline-offset-4"
          >
            {t('logOut')}
          </button>
        )}
      </div>
    </div>
  )
}
