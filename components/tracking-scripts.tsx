'use client'

import Script from 'next/script'
import { useSearchParams } from 'next/navigation'
import { useStorePathname } from '@/components/use-store-pathname'
import { Suspense, useEffect, useRef } from 'react'
import type { TrackingConfig } from '@/lib/tracking'

function RouteChangePageViews({ config }: { config: TrackingConfig }) {
  const pathname = useStorePathname()
  const searchParams = useSearchParams()
  // The pixel snippets already count the page they load on, so only a change of address is
  // reported -- comparing addresses (not "first render") keeps this right even when React runs
  // the effect twice.
  const lastPage = useRef<string | null>(null)

  useEffect(() => {
    const page = `${pathname}?${searchParams.toString()}`
    if (lastPage.current === null || lastPage.current === page) { lastPage.current = page; return }
    lastPage.current = page
    // Only TikTok needs telling about in-site page changes: the Meta pixel and GA4 (enhanced
    // measurement) already count them on their own, so reporting them here too counted every
    // page change twice on those two.
    try { window.ttq?.page?.() } catch {}
  }, [pathname, searchParams, config])

  return null
}

export function TrackingScripts({ config, nonce }: { config: TrackingConfig; nonce?: string }) {
  // Meta and TikTok; Google's tag is GoogleTag below (components/cookie-consent.tsx renders both).
  const { metaPixelId, tiktokPixelId } = config
  const anyConfigured = !!(metaPixelId || tiktokPixelId)
  return <>
    {anyConfigured && <Suspense fallback={null}><RouteChangePageViews config={config} /></Suspense>}
    {metaPixelId && <Script id="meta-pixel" strategy="afterInteractive" nonce={nonce} dangerouslySetInnerHTML={{ __html: `
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
window.__metaPixelId='${metaPixelId}';
fbq('init','${metaPixelId}');
fbq('track','PageView');
` }} />}


    {tiktokPixelId && <Script id="tiktok-pixel" strategy="afterInteractive" nonce={nonce} dangerouslySetInnerHTML={{ __html: `
!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js",o=n&&n.partner;ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=i,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};var a=d.createElement("script");a.type="text/javascript",a.async=!0,a.src=i+"?sdkid="+e+"&lib="+t;var s=d.getElementsByTagName("script")[0];s.parentNode.insertBefore(a,s)};
ttq.load('${tiktokPixelId}');
ttq.page();
}(window,document,'ttq');
` }} />}
  </>
}

const ALL_GRANTED = { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' }

// Google's tag (GA4 and Google Ads) with Consent Mode v2. Every consent starts as the shopper's saved choice,
// or "denied" when there is none: Google then sets no cookies and receives only anonymous, cookie-free signals
// (IP addresses redacted from ad signals, ad click IDs carried in the page address instead of a cookie), which
// it uses to estimate the visits and sales of shoppers who never accept. Accepting updates consent to "granted"
// without loading the tag again. Rendered before the choice only when Settings › Tracking › Consent Mode is on.
export function GoogleTag({ config, nonce, granted }: { config: TrackingConfig; nonce?: string; granted: boolean }) {
  const { gaMeasurementId, googleAdsId, googleAdsPurchaseLabel } = config
  // The purchase conversion target (AW-id/label), read by trackPurchase in lib/tracking-events.ts.
  const adsSendTo = googleAdsId && googleAdsPurchaseLabel ? `${googleAdsId}/${googleAdsPurchaseLabel}` : ''
  const announced = useRef(false)
  useEffect(() => {
    if (!granted || announced.current) return
    announced.current = true
    try { window.gtag?.('consent', 'update', ALL_GRANTED) } catch {}
  }, [granted])
  if (!gaMeasurementId && !googleAdsId) return null
  return <>
    <Script id="ga4" strategy="afterInteractive" nonce={nonce} dangerouslySetInnerHTML={{ __html: `
window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}window.gtag=gtag;
var c=null;try{c=localStorage.getItem('cookieConsent')}catch(e){}
var g=c==='granted'?'granted':'denied';
gtag('consent','default',{ad_storage:g,analytics_storage:g,ad_user_data:g,ad_personalization:g,wait_for_update:500});
gtag('set','ads_data_redaction',true);
gtag('set','url_passthrough',true);
gtag('js',new Date());
${gaMeasurementId ? `gtag('config','${gaMeasurementId}');` : ''}
${googleAdsId ? `gtag('config','${googleAdsId}',{allow_enhanced_conversions:true});` : ''}
${adsSendTo ? `window.__googleAdsSendTo='${adsSendTo}';` : ''}
` }} />
    <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaMeasurementId || googleAdsId}`} strategy="afterInteractive" nonce={nonce} />
  </>
}
