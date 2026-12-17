import { requirePermission, requireStaff } from '@/lib/auth'
import { hasPermission, type Permission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { configuredPosHost } from '@/lib/pos-host'
import { currentRate } from '@/lib/pos-fx'
import { POS_CHANNEL } from '@/lib/pos-math'
import { getStoreTimezone } from '@/lib/store-timezone'
import { zonedDayKey, zonedMidnight } from '@/lib/admin-datetime'
import { money } from '@/lib/config'
import Link from '@/components/admin-link'
import ui from '@/components/admin-ui.module.css'
import hub from '@/components/admin-pos-hub.module.css'

export const metadata = { title: 'POS' }
export const dynamic = 'force-dynamic'

// Admin › POS (docs/pos-hub-2026-12.md): one page with every POS module, in three columns like an ERP's POS menu:
// Definitions, Transactions and Reports. Each item opens the real page; items the signed-in person may not open are
// left out, and modules not built yet are shown greyed, so the menu says plainly what exists.
type Item = { label: string; href?: string; external?: boolean; note: string; need?: Permission | Permission[]; planned?: boolean }

export default async function PosHub() {
  const user = await requireStaff()
  const can = (need?: Permission | Permission[]) => !need || (Array.isArray(need) ? need : [need]).some(p => hasPermission(user, p))
  // Anyone who can see one part of the POS sees the menu; anyone else gets the admin's usual refusal.
  if (!can(['settings.view', 'reports.view', 'pos.approve'])) await requirePermission('settings.view')
  const host = configuredPosHost()
  const timezone = await getStoreTimezone()
  const since = zonedMidnight(zonedDayKey(new Date(), timezone), timezone)
  const [open, today, rate] = await Promise.all([
    db.posShift.count({ where: { status: { not: 'CLOSED' } } }),
    can('reports.view') ? db.order.aggregate({ where: { channel: POS_CHANNEL, createdAt: { gte: since } }, _count: { _all: true }, _sum: { grandTotal: true } }) : null,
    currentRate(),
  ])

  const columns: { title: string; items: Item[] }[] = [
    { title: 'Definitions', items: [
      { label: 'Sessions', href: '/admin/pos/sessions', note: 'Open and recent shifts; end one a cashier left open', need: ['settings.view'] },
      { label: 'Registers', href: '/admin/pos/setup#registers', note: 'The tills in the shop', need: 'settings.view' },
      { label: 'Exchange rate', href: '/admin/pos/setup#rate', note: 'LBP per dollar, with its history', need: 'settings.view' },
      { label: 'Manager PIN', href: '/admin/pos/setup#pin', note: 'Your PIN for approvals', need: 'pos.approve' },
      { label: 'POS settings', href: '/admin/pos/setup#settings', note: 'Discount limit, drawer tolerance, returns approval', need: 'settings.view' },
      { label: 'Receipt', href: '/admin/pos/setup#receipt', note: 'What the receipt shows', need: 'settings.view' },
      { label: 'Employees', href: '/admin/pos/staff', note: 'Who sells; their discount limit and registers', need: 'settings.view' },
      { label: 'Barcodes and labels', href: '/admin/inventory/labels', note: 'Shop barcodes and shelf labels', need: 'inventory.view' },
      { label: 'Gift cards', href: '/admin/gift-cards', note: 'Cards sold, balances', need: 'giftCards.view' },
    ] },
    { title: 'Transactions', items: [
      { label: 'New sale or return', href: host ? `https://${host}/pos` : undefined, external: true, note: host ? `On the POS: ${host}` : 'On the POS (its address is not set)' },
      { label: 'Closed invoices', href: '/admin/pos/invoices', note: 'Every sale, any dates', need: 'reports.view' },
      { label: 'Closed returns', href: '/admin/pos/returns', note: 'Every return and refund', need: 'reports.view' },
      { label: 'Payments', href: '/admin/pos/payments', note: 'Each payment and refund, totals by method', need: 'reports.view' },
      { label: 'Held sales', note: 'Kept on each POS (Hold / Held)' },
      { label: 'On-account customers', href: '/admin/pos/accounts', note: 'Who pays later, what they owe, how old', need: ['customers.view', 'reports.view'] },
      { label: 'Held returns', href: host ? `https://${host}/pos` : undefined, external: true, note: 'On the POS: Return › Hold; kept on that POS for a day' },
      { label: 'Loyalty program', href: '/admin/pos/setup#settings', note: 'Coins earned per $1; spent at the POS or online', need: 'settings.view' },
      { label: 'Discount codes', href: '/admin/coupons', note: 'The same codes work online and at the POS', need: 'coupons.view' },
    ] },
    { title: 'Reports', items: [
      { label: 'Day report', href: '/admin/pos/day', note: 'One day in full: shifts, drawers, every sale', need: 'reports.view' },
      { label: 'POS sales report', href: '/admin/reports', note: 'Reports › POS: totals, profit, cashiers, hours, products', need: 'reports.view' },
      { label: 'Manager activity', href: '/admin/pos/activity', note: 'Approvals and changes, any dates', need: 'reports.view' },
      { label: 'Staff activity log', href: '/admin/activity', note: 'Everything staff did in the admin', need: 'activity.view' },
      { label: 'Void history', href: '/admin/pos/voids', note: 'Items taken out of a sale before payment', need: 'reports.view' },
    ] },
  ]

  return (
    <div className={hub.page}>
      <div>
        <h1 className={ui.title}>POS</h1>
        <p className={ui.muted} style={{ margin: 0 }}>Everything for the shop&apos;s counter{host ? <> · the POS runs at <a className={ui.textLink} href={`https://${host}/pos`} target="_blank" rel="noreferrer">{host}</a></> : null}</p>
      </div>
      <div className={hub.status}>
        <Link className={`${ui.card} ${hub.stat}`} href="/admin/pos/sessions"><span className={ui.muted}>Open now</span><strong>{open}</strong><small className={ui.muted}>{open === 1 ? 'shift' : 'shifts'}</small></Link>
        {today ? <Link className={`${ui.card} ${hub.stat}`} href="/admin/pos/day"><span className={ui.muted}>Sold today</span><strong>{money(today._sum.grandTotal ?? 0)}</strong><small className={ui.muted}>{today._count._all} sale{today._count._all === 1 ? '' : 's'}</small></Link> : null}
        <div className={`${ui.card} ${hub.stat}`}><span className={ui.muted}>Exchange rate</span><strong>{rate ? rate.lbpPerUsd.toLocaleString('en-US') : '—'}</strong><small className={ui.muted}>{rate ? 'LBP per $1' : 'Not set: dollars only'}</small></div>
      </div>
      <nav className={`${ui.card} ${hub.menu}`} aria-label="POS">
        {columns.map(col => (
          <section key={col.title} className={hub.column} aria-labelledby={`pos-col-${col.title}`}>
            <h2 id={`pos-col-${col.title}`} className={hub.colTitle}>{col.title}</h2>
            <ul>{col.items.filter(i => i.planned || can(i.need)).map(i => (
              <li key={i.label}>
                {i.href && !i.planned
                  ? (i.external ? <a className={hub.item} href={i.href} target="_blank" rel="noreferrer"><span>{i.label}</span><small>{i.note}</small></a>
                    : <Link className={hub.item} href={i.href}><span>{i.label}</span><small>{i.note}</small></Link>)
                  : <span className={`${hub.item} ${i.planned ? hub.planned : hub.info}`} aria-disabled={i.planned ? 'true' : undefined}><span>{i.label}</span><small>{i.note}</small></span>}
              </li>
            ))}</ul>
          </section>
        ))}
      </nav>
    </div>
  )
}
