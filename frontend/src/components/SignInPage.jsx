import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import PreferenceControls from './PreferenceControls'
import BrandLogo from './BrandLogo'
import SiteFooter from './SiteFooter'
import { useTheme } from '../theme/ThemeProvider'
import { MAINTENANCE_MODE } from '../config'
import { exchangeGoogleToken, isLoggedIn, setSession } from '../auth'
import { fetchSubscriptionTier } from '../billing'
import {
  continueAfterLogin,
  googleLoginUri,
  newGoogleState,
  rememberLoginNext,
} from '../signInFlow'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000'
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || ''

async function startDemoSession() {
  const res = await fetch(`${API_URL}/api/auth/demo`, { method: 'POST' })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    const detail = typeof err.detail === 'string' ? err.detail : ''
    if (res.status === 404 || detail === 'Not Found' || detail === 'Demo unavailable') {
      throw new Error('Demo unavailable')
    }
    throw new Error(detail || 'Demo error')
  }
  const data = await res.json()
  if (!data.access_token) throw new Error('Demo login failed: no access token')
  setSession(data.access_token, data.user)
  return data
}

export default function SignInPage() {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const isDark = theme === 'dark'
  const [searchParams] = useSearchParams()
  const googleBtnRef = useRef(null)
  const [googleReady, setGoogleReady] = useState(false)
  const [loginLoading, setLoginLoading] = useState(false)
  const [demoLoading, setDemoLoading] = useState(false)
  const [sessionGate, setSessionGate] = useState(() => (isLoggedIn() ? 'checking' : 'open'))
  const checkout = searchParams.get('next') === 'checkout'
  const failed = searchParams.get('error') === 'signin'

  useEffect(() => {
    rememberLoginNext(searchParams.get('next'))
  }, [searchParams])

  useEffect(() => {
    if (sessionGate !== 'checking') return undefined
    let cancelled = false
    ;(async () => {
      try {
        const tier = await fetchSubscriptionTier()
        if (cancelled) return
        if (tier === 'guest' || !isLoggedIn()) {
          // 401 already dropped the stored session. Keep a still-stored session if the API was unreachable.
          setSessionGate('open')
          return
        }
        await continueAfterLogin()
      } catch (e) {
        if (!cancelled) alert(e?.message || t('landing.loginFailed'))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [sessionGate, t])

  useEffect(() => {
    if (sessionGate !== 'open' || !GOOGLE_CLIENT_ID) return undefined
    let cancelled = false
    const state = newGoogleState()
    const loginUri = googleLoginUri()

    const initGoogle = () => {
      if (cancelled || !window.google?.accounts?.id) return
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        ux_mode: 'redirect',
        login_uri: loginUri,
        state,
        auto_select: false,
        cancel_on_tap_outside: true,
        color_scheme: isDark ? 'dark' : 'light',
        context: 'signin',
      })
      setGoogleReady(true)
    }

    if (window.google?.accounts?.id) {
      initGoogle()
      return () => {
        cancelled = true
      }
    }

    let script = document.querySelector('script[data-profipaws-gsi]')
    if (!script) {
      script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.dataset.profipawsGsi = '1'
      script.addEventListener('load', initGoogle)
      document.head.appendChild(script)
    } else {
      script.addEventListener('load', initGoogle)
    }
    return () => {
      cancelled = true
      script.removeEventListener('load', initGoogle)
    }
  }, [isDark, sessionGate])

  useEffect(() => {
    if (sessionGate !== 'open' || !googleReady || !googleBtnRef.current || !window.google?.accounts?.id) return undefined
    const frame = window.requestAnimationFrame(() => {
      if (!googleBtnRef.current || !window.google?.accounts?.id) return
      googleBtnRef.current.innerHTML = ''
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: isDark ? 'filled_black' : 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'pill',
        width: 320,
        logo_alignment: 'left',
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [googleReady, isDark, sessionGate])

  async function continueWithDevLogin() {
    const email = window.prompt('Dev login — email:') || 'demo@profipaws.com'
    setLoginLoading(true)
    try {
      await exchangeGoogleToken(`dev:${email}`)
      await continueAfterLogin()
    } catch (e) {
      alert(e.message || t('landing.loginFailed'))
    } finally {
      setLoginLoading(false)
    }
  }

  async function enterDemo() {
    if (MAINTENANCE_MODE) {
      alert(t('landing.maintenanceLoginDenied'))
      return
    }
    setDemoLoading(true)
    try {
      await startDemoSession()
      await continueAfterLogin()
    } catch (e) {
      const msg =
        e?.message === 'Demo unavailable' || e?.message === 'Not Found'
          ? t('landing.demoFailed')
          : e.message || t('landing.demoFailed')
      alert(msg)
    } finally {
      setDemoLoading(false)
    }
  }

  const heading = isDark ? 'text-white' : 'text-cyan-950'
  const soft = isDark ? 'text-cyan-100/75' : 'text-cyan-800/80'

  return (
    <div
      className={`flex min-h-[100dvh] flex-col ${
        isDark
          ? 'bg-hero-glow bg-cyan-950 text-white'
          : 'bg-gradient-to-br from-cyan-50 via-white to-teal-100 text-cyan-950'
      }`}
    >
      <nav className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-5">
        <Link to="/" className={`flex items-center gap-2.5 font-display text-xl font-bold tracking-tight ${isDark ? 'text-white' : 'text-cyan-900'}`}>
          <BrandLogo className="h-10 w-10" />
          Profipaws
        </Link>
        <PreferenceControls variant={isDark ? 'landing' : 'app'} />
      </nav>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pb-16 pt-6">
        <p className={`font-display text-sm font-semibold uppercase tracking-[0.2em] ${isDark ? 'text-cyan-300' : 'text-cyan-600'}`}>
          {t('landing.signInEyebrow')}
        </p>
        <h1 className={`mt-3 font-display text-4xl font-bold tracking-tight ${heading}`}>
          {checkout ? t('pricing.checkoutLoginTitle') : t('nav.signIn')}
        </h1>
        <p className={`mt-3 text-base leading-relaxed ${soft}`}>
          {checkout ? t('pricing.checkoutLoginSubtitle') : t('landing.loginSubtitle')}
        </p>

        {failed && (
          <p className={`mt-5 rounded-2xl border px-4 py-3 text-sm ${isDark ? 'border-amber-400/30 bg-amber-500/10 text-amber-100' : 'border-amber-200 bg-amber-50 text-amber-950'}`} role="alert">
            {t('landing.loginFailed')}
          </p>
        )}

        <div className={`mt-8 rounded-3xl border px-5 py-6 ${isDark ? 'border-white/10 bg-white/5' : 'border-cyan-100 bg-white/80'}`}>
          {GOOGLE_CLIENT_ID && sessionGate === 'open' ? (
            <div className="flex min-h-[44px] justify-center" ref={googleBtnRef} />
          ) : GOOGLE_CLIENT_ID ? (
            <p className={`text-center text-sm ${soft}`}>{t('landing.signInFinishing')}</p>
          ) : (
            <button
              type="button"
              onClick={continueWithDevLogin}
              disabled={loginLoading}
              className="btn-primary w-full"
            >
              {loginLoading ? t('landing.loginWorking') : t('landing.continueGoogle')}
            </button>
          )}
          {GOOGLE_CLIENT_ID && sessionGate === 'open' && !googleReady && (
            <p className={`mt-3 text-center text-sm ${soft}`}>{t('landing.loginWorking')}</p>
          )}
          <p className={`mt-4 text-center text-xs leading-relaxed ${soft}`}>{t('landing.loginSecure')}</p>
          {checkout && (
            <p className={`mt-3 text-center text-xs leading-relaxed ${soft}`}>{t('pricing.checkoutLoginHint')}</p>
          )}
        </div>

        {!MAINTENANCE_MODE && !checkout && (
          <button
            type="button"
            onClick={enterDemo}
            disabled={demoLoading}
            className={`mt-5 text-sm font-semibold underline-offset-4 hover:underline ${isDark ? 'text-cyan-100' : 'text-cyan-800'}`}
          >
            {demoLoading ? t('landing.demoWorking') : t('landing.ctaDemo')}
          </button>
        )}

        <Link to="/" className={`mt-6 text-sm ${soft} hover:underline`}>
          {t('landing.signInBack')}
        </Link>
      </main>

      <SiteFooter />
    </div>
  )
}
