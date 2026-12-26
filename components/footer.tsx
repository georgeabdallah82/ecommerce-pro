'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import NewsletterForm from '@/components/newsletter-form'
import { Mail, MessageCircle, Truck } from 'lucide-react'
import { config } from '@/lib/config'
import { whatsappDigits, whatsappUrl } from '@/lib/links'
import { markT } from '@/lib/i18n-shared'
import { useI18n } from '@/components/lang-provider'
import { CookieSettingsButton } from '@/components/cookie-consent'
import { loadStoreSettings } from '@/lib/store-settings-client'

// lucide-react 1.x dropped brand/logo icons entirely (kept to generic UI
// glyphs only), so these platform icons are small hand-drawn SVGs rather
// than an import -- simple monochrome line-art, not a pixel-accurate logo
// recreation, which is all a "link to our page" icon needs to be.
function InstagramIcon() { return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.3" cy="6.7" r="1.1" fill="currentColor" stroke="none" /></svg> }
function FacebookIcon() { return <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M13.5 21v-8h2.7l.4-3.1h-3.1V8c0-.9.25-1.5 1.55-1.5H16.7V3.7C16.4 3.66 15.4 3.57 14.24 3.57c-2.4 0-4.05 1.47-4.05 4.16v2.16H7.5v3.1h2.69V21h3.31z" /></svg> }
function TikTokIcon() { return <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M16.5 3c.3 2.2 1.8 3.9 4 4.2v2.8c-1.4 0-2.8-.4-4-1.2v6.4c0 3.2-2.6 5.8-5.8 5.8S5 18.4 5 15.2 7.6 9.4 10.8 9.4c.3 0 .6 0 .9.06v2.9a2.9 2.9 0 1 0 2 2.75V3h2.8z" /></svg> }
function XIcon() { return <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M18.24 2H21.5l-7.5 8.57L22.8 22h-6.9l-5.4-6.9L4.3 22H1L9 12.9.9 2H8l4.9 6.3L18.24 2Zm-1.2 18h1.9L7.1 4H5.1l11.94 16Z" /></svg> }
function YoutubeIcon() { return <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M22 12s0-3.2-.4-4.7c-.24-.9-.94-1.6-1.84-1.84C18.2 5 12 5 12 5s-6.2 0-7.76.46c-.9.24-1.6.94-1.84 1.84C2 8.8 2 12 2 12s0 3.2.4 4.7c.24.9.94 1.6 1.84 1.84C5.8 19 12 19 12 19s6.2 0 7.76-.46c.9-.24 1.6-.94 1.84-1.84C22 15.2 22 12 22 12Zm-12 3V9l5.2 3-5.2 3Z" /></svg> }

const SOCIAL_LINKS: Array<{ key: string; label: string; Icon: () => React.JSX.Element }> = [
  { key: 'instagram', label: 'Instagram', Icon: InstagramIcon },
  { key: 'facebook', label: 'Facebook', Icon: FacebookIcon },
  { key: 'tiktok', label: 'TikTok', Icon: TikTokIcon },
  { key: 'twitter', label: 'X', Icon: XIcon },
  { key: 'youtube', label: 'YouTube', Icon: YoutubeIcon },
]

const FOOTER_LINK_GROUPS = [
  { title: markT('Shop'), links: [{ href: '/shop', label: markT('All products') }, { href: '/collections', label: markT('Collections') }, { href: '/wishlist', label: markT('Wishlist') }, { href: '/wholesale', label: markT('Wholesale & bulk orders') }, { href: '/stores', label: markT('Our stores') }] },
  { title: markT('Help'), links: [{ href: '/orders/lookup', label: markT('Track your order') }, { href: '/refund-policy', label: markT('Delivery and returns') }, { href: '/account', label: markT('My account') }, { href: '/cart', label: markT('Cart') }] },
  { title: markT('Legal'), links: [{ href: '/privacy-policy', label: markT('Privacy Policy') }, { href: '/terms-of-service', label: markT('Terms of Service') }, { href: '/refund-policy', label: markT('Refund Policy') }] },
]

export function Footer({ theme }: { theme?: any }) {
  const { t } = useI18n()
  const social: Record<string, string> = theme?.social || {}
  const activeSocial = SOCIAL_LINKS.filter(item => social[item.key])
  const brand = theme?.brandName || config.brand
  // theme.footer is edited from the theme editor's Theme settings -> Footer panel (not a
  // per-section panel -- the footer never varies per template/page, so it lives here like
  // Social links does). columns counts the brand column plus however many of the link
  // groups below are shown, so 4 (the default) shows all three; dropping to 2 keeps only Shop.
  const footerSettings = theme?.footer || {}
  // Only the merchant's own tagline (Theme settings -> Footer); no stock marketing copy.
  const description = footerSettings.text || ''
  const showNewsletter = footerSettings.showNewsletter !== false
  const visibleGroups = FOOTER_LINK_GROUPS.slice(0, Math.max(1, Math.min(3, Number(footerSettings.columns ?? 4) - 1)))

  // Admin Settings' "Phone / WhatsApp" field (contact.phone) lets a merchant override the
  // build-time NEXT_PUBLIC_WHATSAPP_NUMBER without a redeploy -- fetched client-side (like the
  // free-shipping-threshold banner in aliexpress-cart.tsx) so this component, used across ~30
  // pages, doesn't need a new prop threaded through every call site.
  // The same response says which payment methods checkout really offers, so the badges
  // below never advertise one the customer can't pick.
  const [whatsapp, setWhatsapp] = useState(config.whatsapp)
  const [country, setCountry] = useState(config.country)
  const [payments, setPayments] = useState<string[]>([])
  const [email, setEmail] = useState('')
  useEffect(() => {
    let active = true
    loadStoreSettings()
      .then(data => {
        const settings = data?.settings
        if (!active || !settings) return
        if (settings.contact?.phone) setWhatsapp(settings.contact.phone)
        if (settings.store?.country) setCountry(settings.store.country)
        if (settings.contact?.email) setEmail(String(settings.contact.email))
        const p = settings.payment || {}
        setPayments([p.card && markT('Card'), p.cod && markT('Cash on delivery'), p.bank && markT('Bank transfer')].filter(Boolean) as string[])
      })
      .catch(() => {})
    return () => { active = false }
  }, [])
  const whatsappLink = whatsappUrl(whatsapp, country)
  // The number as people write it here: +961 79 137 663 (other countries: + and the digits).
  const digits = whatsappDigits(whatsapp, country)
  const shownNumber = digits.startsWith('961') && digits.length === 11 ? `+961 ${digits.slice(3, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}` : digits ? `+${digits}` : ''

  return <>
    <style dangerouslySetInnerHTML={{ __html: `
.focalFooter{overflow:hidden}
.focalFooter .footerGrid{min-width:0}
.focalFooter .footerGrid>div{min-width:0}
.focalFooter a,.focalFooter p{overflow-wrap:anywhere}
.focalFooter .footerLogo{max-height:36px;display:inline-block}
.focalFooter .footerLogoCard{max-height:36px;display:inline-block;background:#fff;padding:8px 14px;border-radius:10px}
.focalFooterWhatsapp{display:inline-flex;align-items:center;gap:7px;background:#fff;color:var(--store-primary,#d42a2a);padding:8px 16px;border-radius:999px;font-weight:800;font-size:12px}
.footerGrid.marketplace{grid-template-columns:1.4fr 1fr 1fr 1fr}
.focalFooterSocial{display:flex;gap:8px;margin-top:16px}
.focalFooterSocial a{width:34px;height:34px;border-radius:50%;background:var(--store-primary,#d42a2a);color:#fff;display:inline-flex;align-items:center;justify-content:center}
.focalFooterSocial a:hover{opacity:.85}
.focalFooterBottom{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:20px 0;margin-top:12px;border-top:1px solid rgba(255,255,255,.12);font-size:12px}
.focalFooterPayments{display:flex;gap:8px;flex-wrap:wrap}
.focalFooterPayments span{border:1px solid rgba(255,255,255,.22);border-radius:6px;padding:6px 10px;font-size:12px;font-weight:700;letter-spacing:.02em}
.focalFooterNewsletter p{margin:8px 0 12px}
.focalFooterNewsletterForm{display:flex;gap:8px;flex-wrap:wrap}
.focalFooterNewsletterForm input{flex:1 1 140px;min-width:min(160px,100%);height:42px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.06);border-radius:8px;padding:0 12px;color:#fff;font-size:13px}
.focalFooterNewsletterForm input[aria-hidden="true"]{min-width:0;flex:none}
.focalFooterNewsletterForm input::placeholder{color:rgba(255,255,255,.5)}
.focalFooterNewsletterForm button{border:0;border-radius:8px;padding:0 16px;background:var(--store-primary,#d42a2a);color:#fff;font-weight:700;font-size:13px;cursor:pointer}
@media(max-width:700px){
  .focalFooter{padding:40px 0}
  .footerGrid.marketplace,.focalFooter .footerGrid{grid-template-columns:1fr 1fr!important;gap:28px 20px}
  .focalFooter .footerGrid>div:first-child{grid-column:1/-1}
  .focalFooter .footerGrid strong{font-size:15px}
  .focalFooter .footerGrid p{margin:8px 0}
  .focalFooter .logo{font-size:20px}
  .focalFooter .footerLogo{max-height:28px}
  .focalFooter .footerLogoCard{max-height:28px}
  .focalFooterBottom{justify-content:center;text-align:center}
}
` }} />
    <footer className="footer focalFooter">
      <div className="focalContainer footerGrid marketplace" style={{ gridTemplateColumns: `1.5fr repeat(${visibleGroups.length}, 1fr)${showNewsletter ? ' 1.5fr' : ''}` }}>
        <div>
          {theme?.logoUrlDark ? (
            <img className="footerLogo" src={theme.logoUrlDark} alt={brand} loading="lazy" decoding="async" />
          ) : theme?.logoUrl ? (
            <img className="footerLogoCard" src={theme.logoUrl} alt={brand} loading="lazy" decoding="async" />
          ) : (
            <div className="logo">{brand}</div>
          )}
          {description && <p className="muted">{description}</p>}
          {/* How to reach the store, inside the footer landmark (it was a red band of its own above it): WhatsApp with
              the number as text too (many customers save it rather than tap), the email, and the delivery promise. */}
          <ul className="focalFooterContact">
            {whatsappLink && (
              <li>
                <a href={whatsappLink} target="_blank" rel="noopener noreferrer" className="focalFooterWhatsapp">
                  <MessageCircle size={16} aria-hidden="true" /> {t('WhatsApp us')}
                </a>
                <span className="focalFooterWhatsappNumber" dir="ltr">{shownNumber}</span>
              </li>
            )}
            {email && <li><Mail size={15} aria-hidden="true" /><a href={`mailto:${email}`}>{email}</a></li>}
            <li><Truck size={15} aria-hidden="true" /><span>{t('Beirut 2–3 days · other regions 3–5 days')}</span></li>
          </ul>
          {activeSocial.length > 0 && (
            <div className="focalFooterSocial">
              {activeSocial.map(({ key, label, Icon }) => (
                <a key={key} href={social[key]} target="_blank" rel="noopener noreferrer" aria-label={label}><Icon /></a>
              ))}
            </div>
          )}
        </div>
        {visibleGroups.map(group => (
          <div key={group.title}>
            <strong>{t(group.title)}</strong>
            {group.links.map(link => <p key={link.href}><Link href={link.href}>{t(link.label)}</Link></p>)}
          </div>
        ))}
        {showNewsletter && (
          <div className="focalFooterNewsletter">
            <strong>{t('Stay in the loop')}</strong>
            <p className="muted">{t('Get launches, drops and offers in your inbox.')}</p>
            <NewsletterForm className="focalFooterNewsletterForm" source="footer" />
          </div>
        )}
      </div>
      <div className="focalContainer focalFooterBottom">
        <span className="muted">{new Date().getFullYear()} &middot; {brand} &middot; {t('All rights reserved')}</span>
        <CookieSettingsButton />
        {payments.length > 0 && (
          <div className="focalFooterPayments">
            {payments.map(label => <span key={label}>{t(label)}</span>)}
          </div>
        )}
      </div>
    </footer>
  </>
}
