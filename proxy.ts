import { NextResponse } from 'next/server'
import { isPrivatePage } from '@/lib/private-paths'
import type { NextFetchEvent, NextRequest } from 'next/server'
import { jwtVerify } from 'jose'
import { countRedirectHit, findRedirect, getSettingValue, getStaffAccess, readArabicStoreSwitch } from '@/lib/edge-db'
import { MAINTENANCE_GATE_HEADER, readEdgeConfig, redirectFor } from '@/lib/edge-config'
import { isFileProbe } from '@/lib/probe-paths'
import { isSessionRevoked } from '@/lib/session-revocation'
import { staffSessionEnded } from '@/lib/session-limits'
import { contentSecurityPolicy } from '@/lib/csp'
import { INVOICE_PAGE_HEADERS, QUOTE_PAGE_HEADERS, isInvoiceCopyPath, isQuoteCopyPath } from '@/lib/invoice-page-headers'
import { httpsRedirectTarget, wwwRedirectTarget } from '@/lib/www-redirect'
import { CAMERA_PATHS, applySecurityHeaders } from '@/lib/security-headers'
import { isBlockedDuringMaintenance, skipsMaintenanceCheck } from '@/lib/maintenance-paths'
import { LANG_PATH_HEADER, arabicAddressGoesToEnglish, arabicInnerPath } from '@/lib/lang-path'
import { LANG_COOKIE, PREVIEW_COOKIE } from '@/lib/i18n'
import { STAFF_VIEW_COOKIE, configuredAdminHost, hiddenOnStoreHost, isAdminHost, servedOnAdminHost } from '@/lib/admin-host'
import { configuredPosHost, isPosHost, isTillPath, servedOnPosHost, storeHostOfPos } from '@/lib/pos-host'

// /theme-editor-preview is a staff-only technical surface (the theme editor's iframe target,
// see app/theme-editor-preview/page.tsx), reloaded on every draft edit -- exempting it here
// avoids a redirect-table lookup on every one of those renders, the same way /admin already is.
const REDIRECT_BYPASS_PREFIXES = ['/admin', '/api', '/_next', '/theme-editor-preview']

const ADMIN_PASS_HEADER = 'x-admin-pass'
const ADMIN_MARK_HEADER = 'x-admin-mark'
// The same marker for the till's own address (lib/pos-host.ts): its sign-in is rewritten too.
const POS_PASS_HEADER = 'x-pos-pass'
const POS_MARK_HEADER = 'x-pos-mark'

async function signAdminMark(nonce: string, kind: 'admin-host' | 'pos-host' = 'admin-host'): Promise<string | null> {
  const secret = process.env.AUTH_SECRET
  if (!secret) return null
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${kind}:${nonce}`)))
  return btoa(String.fromCharCode(...mac))
}

async function validAdminMark(nonce: string | null, mark: string | null, kind: 'admin-host' | 'pos-host' = 'admin-host') {
  if (!nonce || !mark) return false
  const expected = await signAdminMark(nonce, kind)
  if (!expected || expected.length !== mark.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ mark.charCodeAt(i)
  return diff === 0
}

function isStaticAsset(pathname: string) {
  return /\.[a-zA-Z0-9]+$/.test(pathname)
}

async function isStaffSession(sessionToken: string | undefined) {
  if (!sessionToken || !process.env.AUTH_SECRET) return false
  try {
    const { payload } = await jwtVerify(sessionToken, new TextEncoder().encode(process.env.AUTH_SECRET), { algorithms: ['HS256'] })
    if (!payload.sub || typeof payload.sub !== 'string' || payload.type !== 'session') return false
    const user = await getStaffAccess(payload.sub)
    // Same rule as getCurrentUser: a staff session revoked (password/role change, disabled)
    // must not keep seeing the store behind the maintenance page.
    if (typeof payload.iat !== 'number' || isSessionRevoked(payload.iat, user?.sessionsRevokedAt)) return false
    // Staff sign in again after a shift (lib/session-limits.ts), the same rule as getCurrentUser.
    if (staffSessionEnded(user?.role ?? 'CUSTOMER', payload.iat, Math.floor(Date.now() / 1000))) return false
    // Staff need 2-step login on, the same rule as getCurrentUser.
    return !!user?.isActive && user.role !== 'CUSTOMER' && !!user.totpEnabled
  } catch {
    return false
  }
}

function getRequestOrigin(request: NextRequest) {
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const host = forwardedHost || request.headers.get('host') || request.nextUrl.host
  const proto = forwardedProto || request.nextUrl.protocol.replace(':', '')
  return `${proto}://${host}`
}

function isSameOrigin(request: NextRequest) {
  const origin = request.headers.get('origin')
  if (!origin) return true
  try {
    return new URL(origin).origin === getRequestOrigin(request)
  } catch {
    return false
  }
}

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  if (request.headers.get('Render-Health-Check') === '1') {
    return new Response('ok', {
      status: 200,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
      },
    })
  }

  const httpsTarget = httpsRedirectTarget(request.url, { host: request.headers.get('host'), cfVisitor: request.headers.get('cf-visitor'), forwardedProto: request.headers.get('x-forwarded-proto') })
  if (httpsTarget) return NextResponse.redirect(httpsTarget, 308)
  const wwwTarget = wwwRedirectTarget(request.url, request.headers.get('host'))
  if (wwwTarget) return NextResponse.redirect(wwwTarget, 308)

  const requestPath = request.nextUrl.pathname
  // An Arabic address (/ar/shop) is the same page as /shop, shown in Arabic (lib/lang-path.ts). Everything below works
  // on the page's own path; the request is passed on to that page with x-lang-path, and the Arabic choice is remembered
  // in the language cookie so links from there (which point to /shop, /product/...) stay in Arabic.
  const arabicPath = arabicInnerPath(requestPath)
  const pathname = arabicPath ?? requestPath
  // A path with broken percent-encoding (for example /product/%E0%A4%A) matches no page, and Next answers it with a
  // bare 500 while it matches the route. Show the normal not-found page instead, before any route is matched.
  try { decodeURIComponent(pathname) } catch { return NextResponse.rewrite(new URL('/not-found-page', request.url)) }
  // /wp-login.php, /.env, /favicon.ico and other files the store does not have: a plain 404 here, without the store's
  // 404 page and the database reads that come with it (lib/probe-paths.ts).
  if (isFileProbe(pathname)) return applySecurityHeaders(new NextResponse('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } }))
  // The admin's own address (lib/admin-host.ts). There, the admin, the API and Next's files are served; the address
  // itself opens the admin; store pages go to the store's address (a "View store" link asks for the store with
  // ?view=store); robots are told to stay out. On the store's address, once ADMIN_HOST is set, the admin is
  // "page not found".
  // Next runs this proxy again on a rewritten request (/admin/login -> /admin-login), and that second pass may arrive
  // with another host. The first pass leaves a marker for it, signed with AUTH_SECRET, so it cannot be faked.
  const host = request.headers.get('host') || request.nextUrl.host
  const onAdminHost = isAdminHost(host) || (request.headers.get(ADMIN_PASS_HEADER) === '1' && await validAdminMark(request.headers.get('x-nonce'), request.headers.get(ADMIN_MARK_HEADER)))
  if (onAdminHost) {
    const toStore = () => {
      const url = new URL(request.url)
      url.searchParams.delete('view')
      return `${url.protocol}//${host.replace(/^admin\./i, '')}${url.pathname}${url.search}`
    }
    if (requestPath === '/robots.txt') return applySecurityHeaders(new NextResponse('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' } }))
    if (requestPath === '/') return NextResponse.redirect(request.nextUrl.searchParams.get('view') === 'store' ? toStore() : `${new URL(request.url).protocol}//${host}/admin`, 307)
    if (!servedOnAdminHost(requestPath)) return NextResponse.redirect(toStore(), 307)
  }
  // The till's own address (lib/pos-host.ts): the till and its sign-in. The address itself, and /admin (where the
  // sign-in form goes once signed in), open the till; anything else goes to the store's address. Elsewhere, once
  // POS_HOST is set, the till is "page not found".
  const onPosHost = !onAdminHost && (isPosHost(host) || (request.headers.get(POS_PASS_HEADER) === '1' && await validAdminMark(request.headers.get('x-nonce'), request.headers.get(POS_MARK_HEADER), 'pos-host')))
  if (onPosHost) {
    const protocol = new URL(request.url).protocol
    if (requestPath === '/robots.txt') return applySecurityHeaders(new NextResponse('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' } }))
    // The admin's sign-in is not here: the POS has its own (/pos/login). Old links to /admin/login land on it.
    if (requestPath === '/admin/login' || requestPath === '/admin-login') return NextResponse.redirect(`${protocol}//${host}/pos/login`, 307)
    if (requestPath === '/' || /^\/admin(\/|$)/.test(requestPath)) return NextResponse.redirect(`${protocol}//${host}/pos`, 307)
    if (!servedOnPosHost(requestPath)) { const url = new URL(request.url); return NextResponse.redirect(`${protocol}//${storeHostOfPos(host)}${url.pathname}${url.search}`, 307) }
  } else if ((configuredAdminHost() && !onAdminHost && hiddenOnStoreHost(requestPath)) || (configuredPosHost() && isTillPath(requestPath))) {
    return applySecurityHeaders(NextResponse.rewrite(new URL('/not-found-page', request.url)))
  }
  // The admin and till addresses, and every private page on the store's address (lib/private-paths.ts), are never indexed.
  const noIndexOnAdminHost = <R extends Response>(response: R) => { if (onAdminHost || onPosHost || isPrivatePage(pathname)) response.headers.set('X-Robots-Tag', 'noindex, nofollow'); return response }
  const nonce = btoa(crypto.randomUUID())
  const adminMark = onAdminHost ? await signAdminMark(nonce) : null
  const posMark = onPosHost ? await signAdminMark(nonce, 'pos-host') : null
  const isThemePreview = pathname === '/theme-editor-preview'
  // The theme editor's live preview (components/theme-preview-frame.tsx) embeds this one route
  // in a same-origin <iframe>; every other route refuses to be framed.
  const csp = contentSecurityPolicy(nonce, isThemePreview ? "'self'" : "'none'")
  // x-pathname: the storefront's language is decided per page (admin pages stay English, lib/i18n-server.ts).
  const withNonce = (headers: Headers) => {
    headers.set('x-nonce', nonce); headers.set('Content-Security-Policy', csp); headers.set('x-pathname', pathname)
    headers.delete(ADMIN_PASS_HEADER); headers.delete(ADMIN_MARK_HEADER); headers.delete(POS_PASS_HEADER); headers.delete(POS_MARK_HEADER)
    if (adminMark) { headers.set(ADMIN_PASS_HEADER, '1'); headers.set(ADMIN_MARK_HEADER, adminMark) }
    if (posMark) { headers.set(POS_PASS_HEADER, '1'); headers.set(POS_MARK_HEADER, posMark) }
    // Next runs this proxy again on the rewritten request (/shop), which then already carries the header: keep it.
    // Anything but "ar" is dropped; a visitor who sends "ar" themselves only gets the Arabic page, as with the cookie.
    if (arabicPath || headers.get(LANG_PATH_HEADER) === 'ar') headers.set(LANG_PATH_HEADER, 'ar')
    else headers.delete(LANG_PATH_HEADER)
    return headers
  }
  const pageUrl = () => { const url = request.nextUrl.clone(); url.pathname = pathname; return url }
  const rememberArabic = <R extends NextResponse>(response: R) => {
    if (arabicPath && request.cookies.get(LANG_COOKIE)?.value !== 'ar') response.cookies.set(LANG_COOKIE, 'ar', { path: '/', maxAge: 31536000, sameSite: 'lax' })
    return response
  }
  if (pathname === '/admin/login') {
    const rewriteUrl = request.nextUrl.clone()
    rewriteUrl.pathname = '/admin-login'
    const rewrite = NextResponse.rewrite(rewriteUrl, { request: { headers: withNonce(new Headers(request.headers)) } })
    rewrite.headers.set('Content-Security-Policy', csp)
    return noIndexOnAdminHost(applySecurityHeaders(rewrite))
  }

  const needsRedirectCheck = !REDIRECT_BYPASS_PREFIXES.some(p => pathname.startsWith(p)) && !isStaticAsset(pathname)
  const needsMaintenanceCheck = !skipsMaintenanceCheck(pathname) && !isStaticAsset(pathname)
  // Both answers come from the copy kept in the media bucket (lib/edge-config.ts), so a request -- a shopper's or a
  // robot's -- does not wake the database. Without the copy, both lookups run at the same time: a storefront page view
  // used to wait for one database round trip, then a second, before rendering even started.
  // A failed lookup (a brief database/Accelerate hiccup) must not fail the request itself:
  // unhandled, it turned every page and API call into a bare 500 -- checkout showed "Unable
  // to load checkout settings". Treat it as "no redirect" / "not in maintenance" instead.
  const edge = needsRedirectCheck || needsMaintenanceCheck ? await readEdgeConfig().catch(() => null) : null
  // An Arabic address while the Arabic store is off: the English page, decided here, before the page renders. The page
  // itself cannot send the visitor away: an Arabic address is served by rewriting to the English one, and a redirect
  // from inside that rewrite is followed internally with the Arabic marker still set, which looped until it failed
  // with a 500 (docs/arabic-off-redirect-2026-12.md). Without the media-bucket copy this one setting is read from the
  // database, for Arabic addresses only; when that cannot tell either, the page renders (in English if Arabic is off).
  if (arabicPath) {
    const preview = request.cookies.get(PREVIEW_COOKIE)?.value === '1'
    const arabicOn = preview ? true : edge ? edge.arabic : await readArabicStoreSwitch().catch(() => null)
    if (arabicAddressGoesToEnglish({ arabicOn, preview })) return applySecurityHeaders(NextResponse.redirect(pageUrl(), 307))
  }
  const edgeRedirect = edge && needsRedirectCheck ? redirectFor(edge, pathname) : null
  const [redirect, maintenanceSetting] = edge
    ? [edgeRedirect === undefined ? await findRedirect(pathname).catch(() => null) : edgeRedirect, needsMaintenanceCheck ? (edge.maintenance ? 'true' : 'false') : null]
    : await Promise.all([
      needsRedirectCheck ? findRedirect(pathname).catch(() => null) : null,
      needsMaintenanceCheck ? getSettingValue('maintenance.enabled').catch(() => null) : null,
    ])
  if (needsRedirectCheck) {
    if (redirect) {
      // waitUntil keeps the Worker alive for the counter write after the redirect is sent.
      event.waitUntil(countRedirectHit(redirect.id).then(() => undefined, () => undefined))
      const destination = /^https?:\/\//i.test(redirect.toPath) ? redirect.toPath : new URL(arabicPath && redirect.toPath.startsWith('/') ? `/ar${redirect.toPath === '/' ? '' : redirect.toPath}` : redirect.toPath, request.url)
      return NextResponse.redirect(destination, 308)
    }
  }

  if (needsMaintenanceCheck) {
    // Staff who signed in on the admin address carry the staff_view cookie here (lib/auth.ts setSession).
    if (maintenanceSetting === 'true' && !(await isStaffSession(request.cookies.get('session')?.value)) && !(await isStaffSession(request.cookies.get(STAFF_VIEW_COOKIE)?.value))) {
      // Rewriting to /maintenance is meaningless to an API client, and simply exempting the
      // whole '/api' prefix (as this used to) left checkout/orders/wishlist/reviews fully
      // reachable for non-staff visitors while every storefront page claimed the site wasn't
      // launched yet -- a real order could still be placed, with inventory reserved and a
      // confirmation email sent, during the exact window maintenance mode exists to prevent.
      // Reads stay open (nothing to block there); only state-changing requests to endpoints
      // outside admin/auth/internal-cron/payment-webhook traffic are blocked outright.
      if (pathname.startsWith('/api/')) {
        if (isBlockedDuringMaintenance(pathname, request.method)) {
          return applySecurityHeaders(NextResponse.json({ error: 'The store is temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } }))
        }
      } else {
        // The maintenance page (app/maintenance/route.ts) answers 503 + Retry-After itself. The header tells it the
        // store is closed for this request: it must not send the visitor back home (its own copy of the switch can be a
        // minute newer than this one, just after the store reopens, and the two would send the visitor round in circles).
        const gateHeaders = withNonce(new Headers(request.headers))
        gateHeaders.set(MAINTENANCE_GATE_HEADER, '1')
        const rewrite = NextResponse.rewrite(new URL('/maintenance', request.url), { request: { headers: gateHeaders } })
        rewrite.headers.set('Content-Security-Policy', csp)
        return applySecurityHeaders(rewrite)
      }
    }
  }

  const hasSession = request.cookies.has('session')
  const isApi = pathname.startsWith('/api/')
  const isApiMutation = isApi && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)
  if (isApiMutation && hasSession && !isSameOrigin(request)) {
    return applySecurityHeaders(NextResponse.json({ error: 'Cross-site request blocked' }, { status: 403, headers: { 'Cache-Control': 'no-store' } }))
  }

  const forward = { request: { headers: withNonce(new Headers(request.headers)) } }
  const response = applySecurityHeaders(rememberArabic(arabicPath ? NextResponse.rewrite(pageUrl(), forward) : NextResponse.next(forward)), { framedBySameSite: isThemePreview, camera: CAMERA_PATHS.has(pathname) })
  response.headers.set('Content-Security-Policy', csp)
  noIndexOnAdminHost(response)
  // A customer's private invoice or quote page runs nothing and must not pass its link (the code is in it) on as a referrer.
  if (isInvoiceCopyPath(pathname)) {
    response.headers.set('Content-Security-Policy', INVOICE_PAGE_HEADERS['Content-Security-Policy'])
    response.headers.set('Referrer-Policy', INVOICE_PAGE_HEADERS['Referrer-Policy'])
  }
  if (isQuoteCopyPath(pathname)) {
    response.headers.set('Content-Security-Policy', QUOTE_PAGE_HEADERS['Content-Security-Policy'])
    response.headers.set('Referrer-Policy', QUOTE_PAGE_HEADERS['Referrer-Policy'])
  }

  // The Android admin app signs its requests with a bearer token instead of the cookie (lib/mobile-auth.ts):
  // its answers are private too. No browser sends that header by itself, so it needs no same-origin check.
  if (isApi && (hasSession || request.headers.has('authorization'))) {
    response.headers.set('Cache-Control', 'private, no-store')
  }

  return response
}

export const config = {
  matcher: '/:path*',
}
