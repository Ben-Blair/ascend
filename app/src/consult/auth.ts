// Sign-in for the consultation: Google, phone (SMS code) or email (magic link), through Firebase Authentication.
// Configured with VITE_FIREBASE_* in app/.env.local (and in Vercel). Without them sign-in is skipped, so the
// app still works for demos and the user study. Firebase is loaded on demand to keep the first paint fast.
import type { Auth, ConfirmationResult, RecaptchaVerifier, User } from 'firebase/auth'

// Safari (and other browsers that partition storage) can't finish Google sign-in when the auth handler lives on
// another site (<project>.firebaseapp.com): it fails with "missing initial state". So on the deployed site the
// handler is served from our own domain (vercel.json proxies /__/auth and /__/firebase to firebaseapp.com) and
// that domain is the authDomain. Locally, Vite has no such proxy, so the firebaseapp.com domain is used.
const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined) && (local ? import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string : location.host),
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
}

export const authEnabled = !!(config.apiKey && config.authDomain && config.projectId)
if (!authEnabled) console.info('[Ascend] VITE_FIREBASE_* not set: sign-in is skipped.')
/** Phone sign-in sends real SMS only on Firebase's paid Blaze plan, so it's off unless VITE_FIREBASE_PHONE=true
 * (on the free Spark plan it only works with test numbers set in the Firebase console). */
export const phoneEnabled = authEnabled && import.meta.env.VITE_FIREBASE_PHONE === 'true'

export type { User }
const EMAIL_KEY = 'al-signin-email'

let ready: Promise<{ auth: Auth; fb: typeof import('firebase/auth') }> | null = null
function load() {
  return (ready ??= (async () => {
    const [{ initializeApp }, fb] = await Promise.all([import('firebase/app'), import('firebase/auth')])
    const auth = fb.getAuth(initializeApp(config))
    auth.useDeviceLanguage()
    return { auth, fb }
  })())
}

/** The signed-in user, once Firebase has restored any saved session (and finished an email link, if this
 * page was opened from one). */
export async function currentUser(): Promise<User | null> {
  if (!authEnabled) return null
  const { auth } = await load()
  await auth.authStateReady()
  return auth.currentUser
}

/** Resolves when a user signs in, including from another tab (e.g. the one an email link opened). */
export async function nextSignIn(): Promise<User> {
  const { auth, fb } = await load()
  return new Promise((resolve) => {
    const off = fb.onAuthStateChanged(auth, (u) => { if (u) { off(); resolve(u) } })
  })
}

export async function signInWithGoogle(): Promise<User> {
  const { auth, fb } = await load()
  return (await fb.signInWithPopup(auth, new fb.GoogleAuthProvider())).user
}

// ---- Phone: an invisible reCAPTCHA, then a 6-digit SMS code ------------------------------------------

let verifier: RecaptchaVerifier | null = null

/** Text a code to `phone` (E.164, e.g. +15551234567). `containerId` is an empty element for the reCAPTCHA. */
export async function sendPhoneCode(phone: string, containerId: string): Promise<ConfirmationResult> {
  const { auth, fb } = await load()
  verifier?.clear()
  verifier = new fb.RecaptchaVerifier(auth, containerId, { size: 'invisible' })
  try { return await fb.signInWithPhoneNumber(auth, phone, verifier) } catch (e) { verifier.clear(); verifier = null; throw e }
}

export async function confirmPhoneCode(c: ConfirmationResult, code: string): Promise<User> {
  return (await c.confirm(code)).user
}

/** "(555) 123-4567" -> "+15551234567". Numbers without a country code are taken as US/Canada. */
export function toE164(raw: string): string | null {
  const plus = raw.trim().startsWith('+')
  const d = raw.replace(/\D/g, '')
  if (plus) return d.length >= 8 && d.length <= 15 ? `+${d}` : null
  if (d.length === 10) return `+1${d}`
  if (d.length === 11 && d.startsWith('1')) return `+${d}`
  return null
}

// ---- Email: a passwordless sign-in link ------------------------------------------------------------

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())

export async function sendEmailLink(email: string): Promise<void> {
  const { auth, fb } = await load()
  await fb.sendSignInLinkToEmail(auth, email.trim(), { url: location.origin + location.pathname, handleCodeInApp: true })
  localStorage.setItem(EMAIL_KEY, email.trim())
}

/** If this page was opened from a sign-in email: 'done', or 'need-email' when it was opened on another
 * device (we then ask for the address and call finishEmailLink). Otherwise 'none'. */
export async function emailLinkState(): Promise<'none' | 'need-email' | 'done'> {
  if (!authEnabled) return 'none'
  const { auth, fb } = await load()
  if (!fb.isSignInWithEmailLink(auth, location.href)) return 'none'
  const email = localStorage.getItem(EMAIL_KEY)
  if (!email) return 'need-email'
  await finishEmailLink(email)
  return 'done'
}

export async function finishEmailLink(email: string): Promise<User> {
  const { auth, fb } = await load()
  const { user } = await fb.signInWithEmailLink(auth, email.trim(), location.href)
  localStorage.removeItem(EMAIL_KEY)
  history.replaceState(null, '', location.pathname)  // drop the one-time code from the address bar
  return user
}

export async function signOut(): Promise<void> {
  if (!authEnabled) return
  const { auth, fb } = await load()
  await fb.signOut(auth)
}

/** "Ben" for a greeting, from the name, else the email or phone number. */
export function displayName(u: User): string {
  return u.displayName?.split(' ')[0] || u.email?.split('@')[0] || u.phoneNumber || 'there'
}

/** Short, human explanation of a Firebase auth error. */
export function authError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? ''
  const why: Record<string, string> = {
    'auth/popup-closed-by-user': 'The Google window was closed before you finished.',
    'auth/cancelled-popup-request': 'The Google window was closed before you finished.',
    'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
    'auth/invalid-phone-number': "That phone number doesn't look right. Include your country code, like +1 555 123 4567.",
    'auth/invalid-verification-code': "That code didn't match. Check the text and try again.",
    'auth/code-expired': 'That code expired. Let me send a new one.',
    'auth/too-many-requests': 'Too many attempts from this device. Wait a few minutes, or use another sign-in method.',
    'auth/invalid-email': "That email address doesn't look right.",
    'auth/invalid-action-code': 'That sign-in link has expired or was already used. Let me send a new one.',
    'auth/operation-not-allowed': "That sign-in method isn't switched on yet. Try another one.",
    'auth/unauthorized-domain': "Sign-in isn't set up for this web address yet.",
    'auth/billing-not-enabled': "Text-message sign-in isn't available yet. Try Google or email.",
    'auth/network-request-failed': 'Network error. Check your connection and try again.',
  }
  return why[code] ?? 'Something went wrong signing you in. Please try again.'
}
