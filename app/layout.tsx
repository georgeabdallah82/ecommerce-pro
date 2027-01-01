import './globals.css'
import './storefront-legacy.css'
import './storefront-market.css'
import './storefront-selling.css'
import './storefront-sprint4.css'
import './storefront-home.css'
import './storefront-motion.css'
import './storefront-uplift.css'
import './storefront-polish.css'
import './storefront-account.css'
import './storefront-pages.css'
import './storefront-details.css'
import './storefront-content.css'
import './storefront-links.css'
import './storefront-real.css'
import './storefront-interactive.css'
import './storefront-cards.css'
import './storefront-whatsapp.css'
import './storefront-brand.css'
import './storefront-refresh.css'
import './storefront-print.css'
import { headers } from 'next/headers'
import { hasLangAlternates, langAlternates } from '@/lib/lang-path'
import { db } from '@/lib/prisma'
import { getSiteSeo } from '@/lib/seo'
import { getThemeState, defaultTheme, defaultNavigation } from '@/lib/theme'
import { getTrackingConfig } from '@/lib/tracking'
import { FONT_VARIABLE_CLASSES } from '@/lib/fonts'
import { fontCssStack, marketDisplayFace } from '@/lib/font-options'
import StoreNavRuntime from '@/components/store-nav-runtime'
import StoreNavScroll from '@/components/store-nav-scroll'
import VisitorTracker from '@/components/visitor-tracker'
import { CartProvider } from '@/components/cart-provider'
import { ConsentTracking, CookieBanner } from '@/components/cookie-consent'
import { isTrackedPath } from '@/lib/visitor-tracking'
import type { Metadata, Viewport } from 'next'
import Script from 'next/script'
import { NavProgress } from '@/components/nav-progress'
import { safeStyleText } from '@/lib/sanitize-html'
import { WhatsAppFloat } from '@/components/market-chrome'
import { AssistantWidget } from '@/components/assistant-widget'
import { parseAssistantConfig, withStoreName } from '@/lib/assistant/config'
import PushOptIn from '@/components/push-opt-in'
import { LangProvider } from '@/components/lang-provider'
import { AR } from '@/lib/i18n-ar'
import WelcomePopup from '@/components/welcome-popup'
import SkipLink from '@/components/skip-link'
import InviteLanding from '@/components/invite-landing'
import { getStorefrontSettings } from '@/lib/storefront-settings'
import { defaultFreeDeliveryLabel } from '@/lib/free-delivery-server'
import { APP_ICON_LARGE, APP_ICON_SMALL, appIconSource, appShortName, appleTouchIcon } from '@/lib/app-icon'
import { IMAGE_RESIZING_ENABLED, RESIZE_FALLBACK_SCRIPT } from '@/lib/image-url'
import { isPosHost } from '@/lib/pos-host'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' }

const brand = process.env.NEXT_PUBLIC_BRAND_NAME || 'Your Brand'
const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/$/, '')

export async function generateMetadata(): Promise<Metadata> {
  // Store-wide title, description and share image (lib/seo.ts); pages override what they know better.
  const [seo, settings, themeState, requestHeaders] = await Promise.all([
    getSiteSeo().catch(() => ({ brand, title: brand, description: `Shop ${brand} online.`, image: undefined })),
    getStorefrontSettings().catch(() => new Map<string, string>()),
    getThemeState().catch(() => ({ theme: defaultTheme, lang: 'en' as const })),
    headers(),
  ])
  // Canonical and hreflang links (lib/lang-path.ts); a page that knows its own address better sets its own.
  const path = requestHeaders.get('x-pathname') || '/'
  const alternates = (themeState.theme as any)?.languages?.arabic === true && hasLangAlternates(path) ? langAlternates(path, themeState.lang, true) : undefined
  const images = seo.image ? [{ url: seo.image, alt: seo.title }] : undefined
  // Home-screen app (app/manifest.ts): iPhones read these instead of the manifest's icons.
  const appleIcon = appleTouchIcon({ large: settings.get(APP_ICON_LARGE), small: settings.get(APP_ICON_SMALL) }, appIconSource(themeState.theme))
  return {
    title: { default: seo.title, template: `%s | ${seo.title}` },
    description: seo.description,
    metadataBase: new URL(siteUrl),
    alternates,
    robots: { index: true, follow: true },
    openGraph: { type: 'website', siteName: seo.brand, title: seo.title, description: seo.description, url: siteUrl, images },
    twitter: { card: seo.image ? 'summary_large_image' : 'summary', title: seo.title, description: seo.description, images: seo.image ? [seo.image] : undefined },
    appleWebApp: { capable: true, title: appShortName(seo.brand), statusBarStyle: 'default' },
    ...(appleIcon ? { icons: { apple: appleIcon } } : {}),
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers()
  // proxy.ts puts a fresh nonce in the Content-Security-Policy for every request; scripts we write
  // ourselves must carry it or the browser refuses to run them (Next.js adds it to its own).
  const nonce = requestHeaders.get('x-nonce') || undefined
  // Ad and analytics pixels (Meta, Google, TikTok) are for the store's pages only: on the admin
  // and the theme editor's preview they counted the owner's own work as page views and sent
  // admin addresses (orders, customers) to those services. proxy.ts passes the path.
  const pixelsAllowed = isTrackedPath(requestHeaders.get('x-pathname') || '/')
  // Every page on the site (storefront and admin alike) renders through this
  // root layout, so a transient database hiccup here -- momentary network
  // blip talking to Prisma Accelerate, a cold connection, anything short of
  // a real outage -- must not take down the entire site. A root layout has
  // no error boundary above it (only global-error.tsx, which replaces the
  // whole page), so an uncaught rejection here previously surfaced as a raw
  // Cloudflare "Worker threw exception" page instead of the storefront.
  // Falling back to sane defaults keeps the site rendering through it.
  const [{ theme, navigation, lang, switchable, languagePreview }, tracking, storefrontSettings] = await Promise.all([
    getThemeState().catch(error => {
      console.error('[layout] getThemeState failed, using defaults', error)
      return { theme: defaultTheme, navigation: defaultNavigation, lang: 'en' as const, switchable: false, languagePreview: false }
    }),
    getTrackingConfig().catch(error => {
      console.error('[layout] getTrackingConfig failed, tracking disabled', error)
      return { metaPixelId: '', gaMeasurementId: '', tiktokPixelId: '', googleAdsId: '', googleAdsPurchaseLabel: '', googleConsentMode: false }
    }),
    // Same cached read the theme already made: the notification popup's switch and the AI assistant's chat button.
    getStorefrontSettings().catch(() => new Map<string, string>()),
  ])
  // The top bar's free-delivery amount as checkout charges it, on the first paint (lib/free-delivery-server.ts).
  const freeDeliveryLabel = await defaultFreeDeliveryLabel(theme, storefrontSettings.get('store.country') || 'Lebanon')
  // An Arabic address (/ar/...) while the Arabic store is off is sent to the English page by proxy.ts, before this
  // renders. Redirecting here instead looped: the rewrite that serves Arabic addresses follows a redirect internally,
  // with the Arabic marker still set. If the two ever disagree (a copy a moment out of date), the page simply shows
  // in English (lang is 'en' here).
  const vars = {
    '--store-bg': theme.colors.background, '--store-surface': theme.colors.surface, '--store-text': theme.colors.text, '--store-muted': theme.colors.muted,
    '--store-primary': theme.colors.primary, '--store-secondary': theme.colors.secondary, '--store-accent': theme.colors.accent, '--store-sale': theme.colors.sale,
    '--store-button-text': theme.colors.buttonText, '--store-border': theme.colors.border, '--store-max': `${theme.layout.maxWidth}px`,
    '--store-announcement-bg': theme.colors.announcementBg, '--store-announcement-text': theme.colors.announcementText,
    '--store-section-space': `${theme.layout.sectionSpacing}px`, '--store-card-radius': `${theme.cards.radius}px`, '--store-button-radius': `${theme.buttons.radius}px`,
    '--store-button-height': `${theme.buttons?.height || 48}px`, '--store-btn-transform': theme.buttons?.uppercase ? 'uppercase' : 'none',
    '--store-font-heading': fontCssStack(theme.typography?.heading), '--store-display-face': marketDisplayFace(theme.typography?.heading), '--store-font-body': fontCssStack(theme.typography?.body),
    '--store-animation-duration': `${theme.animations?.duration || 420}ms`,
    '--store-animation-easing': theme.animations?.easing || 'cubic-bezier(.22,.8,.26,1)', '--store-btn-style': theme.buttons?.style || 'solid', '--store-btn-hover': theme.buttons?.hover || 'lift',
    '--store-header-logo-width': `${theme.header?.logoWidth || 160}px`,
  } as React.CSSProperties
  // The AI shopping assistant (Admin › AI assistant), in the corner the WhatsApp button leaves free.
  const assistant = parseAssistantConfig(storefrontSettings)
  const storeName = String(theme.brandName || storefrontSettings.get('store.name') || 'our store').trim()
  const whatsappRight = theme.whatsapp?.enabled === true && theme.whatsapp?.position !== 'left'
  const assistantWidget = assistant.enabled ? <AssistantWidget welcome={withStoreName(assistant.welcome, storeName)} welcomeAr={withStoreName(assistant.welcomeAr, storeName)} suggestions={assistant.suggestions} side={whatsappRight ? 'left' : 'right'} storeName={storeName}/> : null
  // The POS (its own address, or /pos) wears the admin's look too (docs/pos-retail-2026-12.md), so it gets the same
  // appearance before the first paint.
  const posPage = isPosHost(requestHeaders.get('host')) || (requestHeaders.get('x-pathname') || '').startsWith('/pos')
  // Admin pages only: the staff member's appearance (lib/admin-appearance.ts) before the first paint, from this
  // browser's copy: light/dark/system, the Liquid Glass level (--lg-i) and the three effects. The older
  // Light/Dark key is still read. Nothing on the storefront reads any of these.
  const adminThemeScript = `try{if(location.pathname.startsWith('/admin')${posPage ? '||true' : ''}){var d=document.documentElement,p={};try{p=JSON.parse(localStorage.getItem('admin.appearance')||'{}')||{}}catch(e){}var L=localStorage.getItem('admin.theme');var m=p.theme||(L==='light'||L==='dark'?L:(location.pathname.startsWith('/admin')?'dark':'light'));var t=m==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):(m==='dark'?'dark':'light');d.dataset.adminTheme=t;d.style.colorScheme=t;var g=Number(p.glass);d.style.setProperty('--lg-i',String((typeof p.glass==='number'&&isFinite(g)?Math.min(100,Math.max(0,g)):25)/100));if(p.reflections===false)d.dataset.adminReflections='off';if(p.motion===false)d.dataset.adminMotion='off';if(p.background===false)d.dataset.adminBg='off'}}catch(e){}`
  // These need to be visible at :root, not just <body>: several
  // storefront-legacy.css :root{} rules resolve their own tokens via
  // var(--store-x, fallback), and that lookup only sees custom properties
  // visible at the same-or-ancestor element as the rule itself -- :root
  // matches <html>, so anything only set on <body> (a descendant) would be
  // invisible to those lookups and silently fall back to hardcoded defaults.
  // A real :root{} stylesheet rule achieves that without touching <html>'s
  // style attribute, which the admin dark-mode script above (and its
  // equivalent effect in theme-preview-frame.tsx) also mutates directly --
  // putting these on html's own `style` prop instead made React's hydration
  // diff that script's plain DOM mutation against React's tracked style
  // object and warn on every /admin/* load.
  const rootVarsCss = `:root{${Object.entries(vars).map(([key, value]) => `${key}:${String(value).replace(/[{}<]/g, '')}`).join(';')}}`

  // suppressHydrationWarning is required here: adminThemeScript above deliberately sets
  // data-admin-theme and style.colorScheme on this exact element from localStorage before
  // hydration (to avoid a dark-mode flash), which SSR can never predict. Without this flag,
  // React treats that as an unreconcilable mismatch and discards + fully re-renders the whole
  // client tree from scratch on every /admin/* load -- which was silently breaking the theme
  // editor's live-preview iframe: the fresh re-render recreates the iframe mid-handshake,
  // permanently losing the postMessage exchange that populates the preview pane.
  // Arabic pages read right to left (lib/i18n.ts); admin pages are always English.
  return <html lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className={FONT_VARIABLE_CLASSES} suppressHydrationWarning><head><Script id="admin-theme" strategy="beforeInteractive" nonce={nonce} dangerouslySetInnerHTML={{__html:adminThemeScript}}/>{IMAGE_RESIZING_ENABLED ? <script nonce={nonce} dangerouslySetInnerHTML={{ __html: RESIZE_FALLBACK_SCRIPT }}/> : null}<style dangerouslySetInnerHTML={{__html:rootVarsCss}}/><link rel="stylesheet" href="/theme-fallback.css?v=13"/><link rel="icon" href={theme.faviconUrl || 'data:,'}/>{theme.customCss ? <style dangerouslySetInnerHTML={{ __html: safeStyleText(theme.customCss) }}/> : null}</head><body className={theme.animations?.enabled ? 'animations-enabled mk' : 'mk'}>{pixelsAllowed ? <ConsentTracking config={tracking} nonce={nonce} /> : null}<LangProvider lang={lang} dict={lang === 'ar' ? AR : undefined} switchable={switchable} preview={languagePreview}><CartProvider><SkipLink/><CookieBanner googleBeforeChoice={pixelsAllowed && !!tracking.googleConsentMode && !!(tracking.gaMeasurementId || tracking.googleAdsId)} /><NavProgress/><VisitorTracker/><StoreNavRuntime theme={theme} navigation={navigation} freeDeliveryLabel={freeDeliveryLabel}/><StoreNavScroll/><span id="main-content" tabIndex={-1} style={{ display: 'block', height: 0, overflow: 'hidden' }}/>{children}<WhatsAppFloat theme={theme}/>{assistantWidget}<WelcomePopup/><InviteLanding/><PushOptIn vapidPublicKey={process.env.VAPID_PUBLIC_KEY || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY} enabled={storefrontSettings.get('push.askVisitors') !== 'false'} storeName={String(theme.brandName || 'our store').trim()}/></CartProvider></LangProvider></body></html>
}
