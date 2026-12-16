import { notFound } from 'next/navigation'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { accountStatement } from '@/lib/pos-accounts'
import { getInvoiceStore } from '@/lib/invoice'
import { money } from '@/lib/config'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import Link from '@/components/admin-link'
import AdminPrintButton from '@/components/admin-print-button'
import ui from '@/components/admin-ui.module.css'
import s from '@/components/admin-pos-day.module.css'

export const metadata = { title: 'Account statement' }
export const dynamic = 'force-dynamic'

// A customer's account statement (docs/pos-on-account-2026-12.md): every sale on account, payment, return and
// correction with the balance after it, oldest first, ready to print or save as PDF for the customer.
const TYPE: Record<string, string> = { CHARGE: 'Sale on account', PAYMENT: 'Payment', REFUND: 'Return', ADJUSTMENT: 'Correction' }

export default async function Statement({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('customers.view')
  const { id } = await params
  const customer = await db.user.findFirst({ where: { id, role: 'CUSTOMER' }, select: { id: true, name: true, email: true, phone: true } })
  if (!customer) notFound()
  const [st, store] = await Promise.all([accountStatement(id, 100_000), getInvoiceStore()])
  const rows = [...st.rows].reverse()
  const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <p className={ui.muted} style={{ margin: 0 }}><Link className={ui.textLink} href={`/admin/customers/${customer.id}`}>{customer.name || customer.email}</Link> › Statement</p>
          <h1 className={ui.title}>Account statement</h1>
          <p className={ui.muted} style={{ margin: 0 }}>{store.name}{store.address ? ` · ${store.address}` : ''}{store.phone ? ` · ${store.phone}` : ''}</p>
        </div>
        <div className={s.controls}><AdminPrintButton/></div>
      </div>
      <div className={s.kpis}>
        <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Customer</span><strong style={{ fontSize: 20 }}>{customer.name || customer.email}</strong><small className={ui.muted}>{[customer.phone, customer.email].filter(Boolean).join(' · ')}</small></div>
        <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Owed today</span><strong>{money(st.summary?.balance ?? 0)}</strong><small className={ui.muted}>{st.summary?.enabled ? `limit ${money(st.summary.limit)}` : 'paying later is off'}</small></div>
        <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>How old</span><strong style={{ fontSize: 16 }}>Up to 30 days {money(st.aging.d30)}</strong><small className={ui.muted}>31–60 {money(st.aging.d60)} · 61–90 {money(st.aging.d90)} · over 90 {money(st.aging.over90)}</small></div>
      </div>
      <section className={`${ui.card} ${s.card}`}>
        <h2 className={s.h2}>Every entry ({rows.length})</h2>
        {rows.length ? <div className={ui.tableWrap}><table className={`${ui.table} ${s.dense}`}><caption className={ui.srOnly}>Account statement</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">What</th><th scope="col">Sale</th><th scope="col">Charged</th><th scope="col">Paid or credited</th><th scope="col">Balance</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.id}>
            <td>{when(r.at)}</td>
            <td>{TYPE[r.type] ?? r.type}{r.method ? ` · ${MONEY_LABEL[r.method] ?? r.method}` : ''}{r.note && !/^(Sale|Return on sale) #|^Paid at the POS$/.test(r.note) ? <><br/><small className={ui.muted}>{r.note}</small></> : null}{r.approvedBy ? <><br/><small className={ui.muted}>above the limit, approved by {r.approvedBy}</small></> : null}</td>
            <td>{r.orderNumber ? (r.orderId ? <Link className={ui.textLink} href={`/admin/orders/${r.orderId}`}>#{r.orderNumber}</Link> : `#${r.orderNumber}`) : '—'}</td>
            <td>{r.amount > 0 ? money(r.amount) : ''}</td>
            <td>{r.amount < 0 ? money(-r.amount) : ''}</td>
            <td><strong>{money(r.balance)}</strong></td>
          </tr>)}</tbody>
        </table></div> : <p className={ui.muted}>Nothing on the account yet.</p>}
      </section>
    </div>
  )
}
