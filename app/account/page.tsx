import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Bell, ChevronRight, Coins, FileText, Heart, MapPin, Package, Wallet } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { money } from '@/lib/config'
import { getStoreCurrency } from '@/lib/store-currency'
import { StoreFooter } from '@/components/store-footer'
import AddressBook from '@/components/address-book'
import ChangePassword from '@/components/change-password'
import DeleteAccount from '@/components/delete-account'
import BuyAgain from '@/components/buy-again'
import { buyAgainItems } from '@/lib/order-again'
import { getLang, getT } from '@/lib/i18n-server'
import { dateLocale, statusLabel } from '@/lib/i18n'

export default async function Account(){
  const u=await getCurrentUser()
  const t=await getT()
  // Signed out: straight to the sign-in page (it also offers "Create an account" and brings the shopper back here).
  if(!u)redirect('/account/login')

  const buyAgain=await buyAgainItems(u.id).catch(()=>[])
  const [orders, orderCount, addresses, walletAggregate, walletCurrencyRow, coinAggregate, unreadNotifications, storeCurrency, invoiceCount, openQuotes]=await Promise.all([
    db.order.findMany({where:{userId:u.id},orderBy:{createdAt:'desc'},take:3,include:{items:true}}),
    db.order.count({where:{userId:u.id}}),
    db.address.findMany({where:{userId:u.id},orderBy:{isDefault:'desc'}}),
    db.walletTransaction.aggregate({where:{userId:u.id},_sum:{amount:true}}),
    db.walletTransaction.findFirst({where:{userId:u.id},orderBy:{createdAt:'desc'},select:{currency:true}}),
    db.coinTransaction.aggregate({where:{userId:u.id},_sum:{amount:true}}),
    db.notification.count({where:{userId:u.id,readAt:null}}),
    getStoreCurrency(),
    // Invoices and quotes from the shop (docs/customer-account-invoices-2026-12.md): the menu shows them only when there are some.
    db.customerInvoice.count({where:{userId:u.id}}),
    db.customerQuote.count({where:{userId:u.id,status:'OPEN'}}),
  ])
  const walletBalance=Number(walletAggregate._sum.amount||0)
  const walletCurrency=walletCurrencyRow?.currency||storeCurrency
  const coinBalance=Math.max(0,Number(coinAggregate._sum.amount||0))

  const locale=dateLocale(await getLang())
  const firstName=(u.name||'').trim().split(/\s+/)[0]||''
  // An account hub (December 2026): a greeting, three quick tiles, the account's pages as a list, the latest orders and
  // the addresses; the settings shoppers rarely open (password, their data, deleting the account) fold away at the end.
  // Before, it was one 8,000 px column on phones with the wallet and coins shown twice and every form open.
  const menu:[string,string,React.ReactNode,string|number|null][]=[
    ['/account/orders',t('Your orders'),<Package size={18} key="o"/>,orderCount||null],
    ...(invoiceCount||openQuotes?[['/account/invoices',t('Invoices and quotes'),<FileText size={18} key="i"/>,openQuotes||null] as [string,string,React.ReactNode,string|number|null]]:[]),
    ['/account/wallet',t('Wallet & coins'),<Wallet size={18} key="w"/>,null],
    ['/account/notifications',t('Notifications'),<Bell size={18} key="n"/>,unreadNotifications||null],
    ['/wishlist',t('Wishlist'),<Heart size={18} key="h"/>,null],
    ['#addresses',t('Addresses'),<MapPin size={18} key="a"/>,addresses.length||null],
  ]
  return <><main className="section accountHome"><div className="container">
    <header className="accountHello"><span className="accountAvatar" aria-hidden="true">{(firstName[0]||'?').toUpperCase()}</span><div><h1 className="h2">{firstName?t('Hi, {name}',{name:firstName}):t('Your account')}</h1>{u.email&&<p className="muted" dir="ltr">{u.email}</p>}</div></header>
    <div className="accountQuick">
      <Link href="/account/orders" className="card accountTile"><Package size={18} aria-hidden="true"/><span className="muted">{t('Orders')}</span><strong>{orderCount}</strong></Link>
      <Link href="/account/wallet" className="card accountTile"><Wallet size={18} aria-hidden="true"/><span className="muted">{t('Wallet')}</span><strong>{money(walletBalance,walletCurrency)}</strong></Link>
      <Link href="/account/wallet" className="card accountTile"><Coins size={18} aria-hidden="true"/><span className="muted">{t('Coins')}</span><strong>{coinBalance.toLocaleString(locale)}</strong></Link>
    </div>
    <BuyAgain items={buyAgain} currency={storeCurrency}/>
    <div className="accountColumns">
      <section className="accountRecent"><div className="sectionHead small"><h2 className="accountTitle">{t('Recent orders')}</h2>{orderCount>orders.length&&<Link className="textLink" href="/account/orders">{t('View all ({count})',{count:orderCount})}</Link>}</div>{!orders.length?<div className="card empty"><p className="muted">{t('No orders yet.')}</p><Link href="/shop" className="btn">{t('Start shopping')}</Link></div>:<div className="grid" style={{gap:10}}>{orders.map(o=><Link href={`/account/orders/${o.orderNumber}`} className="card orderCard" key={o.id}><div><strong dir="ltr">#{o.orderNumber}</strong><span className="muted">{o.createdAt.toLocaleDateString(locale,{dateStyle:'medium'})}</span></div><div><span className="pill" data-status={o.status}>{statusLabel(t,o.status)}</span><strong>{money(o.grandTotal,o.currency)}</strong></div></Link>)}</div>}</section>
      <nav className="card accountMenu" aria-label={t('Your account')}><ul>{menu.map(([href,label,icon,badge])=><li key={href}>{href.startsWith('#')?<a href={href}>{icon}<span>{label}</span>{badge!==null&&<em>{badge}</em>}<ChevronRight size={16} className="flipRtl" aria-hidden="true"/></a>:<Link href={href}>{icon}<span>{label}</span>{badge!==null&&<em>{badge}</em>}<ChevronRight size={16} className="flipRtl" aria-hidden="true"/></Link>}</li>)}</ul></nav>
    </div>
    <div id="addresses" className="accountAddresses"><AddressBook addresses={addresses}/></div>
    <section className="accountSettings" aria-labelledby="account-settings"><h2 className="accountTitle" id="account-settings">{t('Account settings')}</h2>
      <details className="card accountFold"><summary>{t('Change password')}</summary><ChangePassword/></details>
      <details className="card accountFold"><summary>{t('Your data')}</summary><div className="accountFoldBody"><p className="muted">{t('Download a copy of your account, addresses, orders, reviews and wishlist as a file.')}</p><a className="btn secondary" href="/api/account/data-export" download>{t('Download my data')}</a></div></details>
      <details className="card accountFold accountDanger"><summary>{t('Delete my account')}</summary><DeleteAccount/></details>
      <form action="/api/auth/logout" method="post" className="accountSignOut"><button className="btn secondary">{t('Sign out')}</button></form>
    </section>
  </div></main><StoreFooter /></>
}
