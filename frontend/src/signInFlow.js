import { getStoredUser, isDemoUser, isLoggedIn } from './auth'
import { fetchSubscriptionTier, redirectToCheckout } from './billing'

const NEXT_KEY = 'profipaws_login_next'
const STATE_KEY = 'profipaws_google_state'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000'

/** Google posts the ID token here. Must match an authorized redirect URI exactly. */
export function googleLoginUri() {
  return `${API_URL.replace(/\/$/, '')}/api/auth/google/redirect`
}

export function safeLoginNext(raw) {
  if (!raw || typeof raw !== 'string') return ''
  if (raw === 'checkout') return raw
  if (raw.startsWith('/pets/') && !raw.startsWith('//') && !raw.includes('\\')) return raw
  return ''
}

export function rememberLoginNext(raw) {
  const next = safeLoginNext(raw)
  try {
    if (next) sessionStorage.setItem(NEXT_KEY, next)
    else sessionStorage.removeItem(NEXT_KEY)
  } catch {
    /* ignore */
  }
  return next
}

export function peekLoginNext() {
  try {
    return safeLoginNext(sessionStorage.getItem(NEXT_KEY) || '')
  } catch {
    return ''
  }
}

export function takeLoginNext() {
  const next = peekLoginNext()
  try {
    sessionStorage.removeItem(NEXT_KEY)
  } catch {
    /* ignore */
  }
  return next
}

export function newGoogleState() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  const state = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  try {
    sessionStorage.setItem(STATE_KEY, state)
  } catch {
    /* ignore */
  }
  return state
}

export function readGoogleState() {
  try {
    return sessionStorage.getItem(STATE_KEY) || ''
  } catch {
    return ''
  }
}

export function clearGoogleState() {
  try {
    sessionStorage.removeItem(STATE_KEY)
  } catch {
    /* ignore */
  }
}

export function signInPath(next) {
  const safe = safeLoginNext(next)
  return safe ? `/acceso?next=${encodeURIComponent(safe)}` : '/acceso'
}

/** Same destinations the old welcome dialog used after a successful login. */
export async function continueAfterLogin() {
  const next = takeLoginNext()

  if (next.startsWith('/pets/')) {
    window.location.href = next
    return
  }

  if (isDemoUser(getStoredUser())) {
    window.location.href = '/dashboard'
    return
  }

  if (next === 'checkout') {
    await redirectToCheckout({ cancelPath: '/planes' })
    return
  }

  const tier = await fetchSubscriptionTier()
  if (tier === 'pro') {
    window.location.replace('/dashboard')
    return
  }
  if (tier === 'guest' || !isLoggedIn()) {
    // Stay on the sign-in page when the stored session is gone or unconfirmed.
    const path = typeof window !== 'undefined' ? window.location.pathname : ''
    if (path === '/acceso') {
      return
    }
    window.location.replace('/acceso')
    return
  }
  window.location.replace('/planes')
}
