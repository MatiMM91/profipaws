import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import BrandLogo from './BrandLogo'
import { setSession } from '../auth'
import { clearGoogleState, continueAfterLogin, readGoogleState } from '../signInFlow'
import { useTheme } from '../theme/ThemeProvider'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000'

export default function SignInComplete() {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const isDark = theme === 'dark'
  const [searchParams] = useSearchParams()
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const code = searchParams.get('code') || ''
      const state = searchParams.get('state') || ''
      const expected = readGoogleState()
      if (!code || !expected || state !== expected) {
        clearGoogleState()
        if (!cancelled) setError(t('landing.loginFailed'))
        return
      }
      try {
        const res = await fetch(`${API_URL}/api/auth/google/redirect/exchange`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ code }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data.access_token || !data.user) {
          throw new Error(typeof data.detail === 'string' ? data.detail : t('landing.loginFailed'))
        }
        clearGoogleState()
        setSession(data.access_token, data.user)
        await continueAfterLogin()
      } catch (e) {
        clearGoogleState()
        if (!cancelled) setError(e?.message || t('landing.loginFailed'))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [searchParams, t])

  return (
    <div
      className={`flex min-h-[100dvh] flex-col items-center justify-center px-4 ${
        isDark ? 'bg-cyan-950 text-white' : 'bg-cyan-50 text-cyan-950'
      }`}
    >
      <BrandLogo className="h-12 w-12" />
      {error ? (
        <>
          <p className="mt-6 max-w-md text-center text-sm" role="alert">{error}</p>
          <Link to="/acceso" className="mt-4 text-sm font-semibold underline">
            {t('nav.signIn')}
          </Link>
        </>
      ) : (
        <p className="mt-6 text-sm">{t('landing.signInFinishing')}</p>
      )}
    </div>
  )
}
