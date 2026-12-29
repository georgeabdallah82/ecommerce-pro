import { SignJWT, jwtVerify } from 'jose'
import { cookies, headers } from 'next/headers'

// A recent confirmation by the signed-in person: their password, or a code from their 2-step app.
// Refunds, role changes and removing a staff member need one from the last few minutes (see
// assertRecentSignIn in lib/auth.ts). It lives in its own short cookie and is tied to the account.
export const REAUTH_SECONDS = 10 * 60
export const REAUTH_COOKIE = 'admin_reauth'
const cookieOptions = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/' }

function secret() {
  const raw = process.env.AUTH_SECRET
  if (!raw) throw new Error('AUTH_SECRET is required')
  return new TextEncoder().encode(raw)
}

// The Android admin app has no cookies: it gets the same short token in the answer and sends it back in this header
// with the request it confirms (app/api/admin/reauth, android-admin AuthInterceptor).
export const REAUTH_HEADER = 'x-reauth'

export async function reauthToken(userId: string) {
  return new SignJWT({ sub: userId, type: 'reauth' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(`${REAUTH_SECONDS}s`).sign(secret())
}

export async function setReauth(userId: string) {
  ;(await cookies()).set(REAUTH_COOKIE, await reauthToken(userId), { ...cookieOptions, maxAge: REAUTH_SECONDS })
}

// True when the token was issued for this account and has not expired. Kept apart from the cookie
// read, so it can be tested on its own.
export function isFreshReauth(payload: { sub?: unknown; type?: unknown; exp?: unknown }, userId: string, nowSeconds: number) {
  return payload.type === 'reauth' && payload.sub === userId && typeof payload.exp === 'number' && payload.exp > nowSeconds
}

// The browser's cookie, or, for the app (no session cookie), the header. A header is never read next to a browser
// session, so the web keeps working exactly as before.
export async function hasRecentReauth(userId: string) {
  const jar = await cookies()
  const token = jar.get(REAUTH_COOKIE)?.value || (!jar.get('session')?.value ? (await headers()).get(REAUTH_HEADER)?.trim() : '')
  if (!token) return false
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ['HS256'] })
    return isFreshReauth(payload, userId, Math.floor(Date.now() / 1000))
  } catch {
    return false
  }
}
