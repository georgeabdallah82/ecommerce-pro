import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { getDiscountLimit } from '@/lib/pos'
import { currentRate, getLbpStep, rateHistory } from '@/lib/pos-fx'
import { getCloseTolerance } from '@/lib/pos-shift'
import { getLoyaltyRate } from '@/lib/pos-loyalty'
import { getReturnApproval } from '@/lib/pos-returns'
import { configuredPosHost } from '@/lib/pos-host'
import { RECEIPT_KEYS, getReceiptSettings } from '@/lib/pos-receipt'
import { getInvoiceStore } from '@/lib/invoice'
import { getShopLocationId } from '@/lib/shop-stock'
import Link from '@/components/admin-link'
import TillSettings from '@/components/admin-till-settings'
import ui from '@/components/admin-ui.module.css'
import pos from '@/components/admin-pos.module.css'


// Admin › POS › Setup and Sessions (app/admin/pos/setup, app/admin/pos/sessions). The shop's till (docs/till-2026-12.md, docs/pos-registers-2026-12.md): its address, registers, the LBP rate, managers'
// PINs, settings and recent shifts. Seeing it needs settings.view; each change needs its own permission.
export default async function PosSettingsPage({ view }: { view: 'setup' | 'sessions' }) {
  const user = await requirePermission('settings.view')
  const host = configuredPosHost() || 'pos.<your domain>'
  const [receiptRows, receiptNow, store] = await Promise.all([
    db.setting.findMany({ where: { key: { in: Object.values(RECEIPT_KEYS) } }, select: { key: true, value: true } }),
    getReceiptSettings(), getInvoiceStore(),
  ])
  const receiptRaw = Object.fromEntries(receiptRows.map(r => [r.key, r.value]))
  const [limit, step, tolerance, returnApproval, rate, history, registers, pin, shifts, loyaltyRate] = await Promise.all([
    getDiscountLimit(), getLbpStep(), getCloseTolerance(), getReturnApproval(), currentRate(), rateHistory(20),
    db.posRegister.findMany({ orderBy: [{ status: 'asc' }, { name: 'asc' }], select: { id: true, name: true, status: true, shifts: { where: { status: { not: 'CLOSED' } }, select: { status: true }, take: 1 } } }),
    db.posManagerPin.findUnique({ where: { userId: user.id }, select: { updatedAt: true } }),
    // Every shift still open, however old (a cashier may have left without ending it), and the latest closed ones.
    Promise.all([
      db.posShift.findMany({ where: { status: { not: 'CLOSED' } }, orderBy: { openedAt: 'asc' }, include: { register: { select: { name: true } } } }),
      db.posShift.findMany({ where: { status: 'CLOSED' }, orderBy: { openedAt: 'desc' }, take: 30, include: { register: { select: { name: true } } } }),
    ]).then(([open, closed]) => [...open, ...closed]),
    getLoyaltyRate(),
  ])
  // Shop stock (lib/shop-stock.ts): every location and the units on its shelves.
  const [shopLocationId, locations, unitsByLocation] = await Promise.all([
    getShopLocationId(db),
    db.storeLocation.findMany({ orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true, name: true, status: true } }),
    db.inventoryItem.findMany({ select: { locationId: true, quantity: true } }),
  ])
  const units = new Map<string | null, number>()
  for (const r of unitsByLocation) units.set(r.locationId ?? null, (units.get(r.locationId ?? null) ?? 0) + Math.max(0, r.quantity))
  const people = new Map((await db.user.findMany({ where: { id: { in: [...new Set([...history.map(h => h.setById), ...shifts.map(s => s.cashierId), ...shifts.map(s => s.closedById).filter((x): x is string => !!x)])] } }, select: { id: true, name: true, email: true } })).map(u => [u.id, u.name?.trim() || u.email]))
  return (
    <div className={pos.page}>
      <div className={pos.head}>
        <p className={ui.muted} style={{ margin: 0 }}><Link className={ui.textLink} href="/admin/pos">POS</Link> › {view === 'setup' ? 'Setup' : 'Sessions'}</p>
        <div><h1 className={ui.title}>{view === 'setup' ? 'POS setup' : 'POS sessions'}</h1><p className={ui.muted}>{view === 'setup' ? <>The shop&apos;s POS runs at <strong>https://{host}</strong>. Staff sign in there with their usual staff account; a cashier needs a role with “POS (point of sale)” (Users &amp; roles).</> : <>Every shift still open, and the latest ended ones with their drawer counts. A manager can end a shift a cashier left open.</>}</p></div>
        {view === 'sessions' && hasPermission(user, 'reports.view') ? <div><Link className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} href="/admin/pos/day">Day report</Link></div> : null}
      </div>
      <TillSettings
        view={view}
        can={{ settings: hasPermission(user, 'settings.manage'), rates: hasPermission(user, 'pos.rates'), approve: hasPermission(user, 'pos.approve'), reports: hasPermission(user, 'reports.view') || hasPermission(user, 'pos.approve') }}
        settings={{ discountLimit: limit, lbpStep: step, closeTolerance: tolerance, returnApproval, loyaltyRate }}
        rate={rate ? { lbpPerUsd: rate.lbpPerUsd, effectiveAt: rate.effectiveAt.toISOString() } : null}
        history={history.map(h => ({ id: h.id, lbpPerUsd: h.lbpPerUsd, effectiveAt: h.effectiveAt.toISOString(), by: people.get(h.setById) ?? 'Unknown', note: h.note }))}
        registers={registers.map(r => ({ id: r.id, name: r.name, status: r.status, open: r.shifts[0]?.status ?? null }))}
        pinSetAt={pin?.updatedAt.toISOString() ?? null}
        receipt={{ raw: receiptRaw, now: receiptNow, store: { name: store.name, address: store.address, phone: store.phone } }}
        shopStock={{ current: shopLocationId, unassigned: units.get(null) ?? 0, locations: locations.map(l => ({ id: l.id, name: l.name, units: units.get(l.id) ?? 0, active: l.status === 'ACTIVE' })) }}
        shifts={shifts.map(s => ({ id: s.id, register: s.register.name, cashier: people.get(s.cashierId) ?? 'Unknown', status: s.status, openedAt: s.openedAt.toISOString(), closedAt: s.closedAt?.toISOString() ?? null, lastActivityAt: s.lastActivityAt.toISOString(), closedBy: s.closedById && s.closedById !== s.cashierId ? people.get(s.closedById) ?? 'a manager' : null, diffUsd: s.status === 'CLOSED' ? (s.countedUsd ?? 0) - (s.expectedUsd ?? 0) : null, diffLbp: s.status === 'CLOSED' ? (s.countedLbp ?? 0) - (s.expectedLbp ?? 0) : null }))}
      />
    </div>
  )
}
