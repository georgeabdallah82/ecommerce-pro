import { requireStaff, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { accountsList } from '@/lib/pos-accounts'
import { money } from '@/lib/config'
import Link from '@/components/admin-link'
import AdminPrintButton from '@/components/admin-print-button'
import ui from '@/components/admin-ui.module.css'
import s from '@/components/admin-pos-day.module.css'

export const metadata = { title: 'On-account customers' }
export const dynamic = 'force-dynamic'

// Admin › POS › On-account customers (docs/pos-on-account-2026-12.md): everyone the shop lets pay later, or who still
// owes something: what they owe, their limit, how old the debt is, and their last payment. customers.view or
// reports.view. Each name opens the customer, where the limit is set and payments are recorded.
export default async function Accounts() {
  const user = await requireStaff()
  if (!hasPermission(user, 'customers.view') && !hasPermission(user, 'reports.view')) await requirePermission('customers.view')
  const { rows, totals } = await accountsList()
  const date = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <p className={ui.muted} style={{ margin: 0 }}><Link className={ui.textLink} href="/admin/pos">POS</Link> › On-account customers</p>
          <h1 className={ui.title}>On-account customers</h1>
          <p className={ui.muted} style={{ margin: 0 }}>Customers who buy now and pay later: who owes what, and how old it is. Switch paying later on for a customer, or record a payment, on their page.</p>
        </div>
        <div className={s.controls}><AdminPrintButton/></div>
      </div>
      <div className={s.kpis}>
        <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Owed to the shop</span><strong>{money(totals.owed)}</strong><small className={ui.muted}>{totals.customers} customer{totals.customers === 1 ? '' : 's'}</small></div>
        <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Up to 30 days</span><strong>{money(totals.d30)}</strong><small className={ui.muted}>31–60 days {money(totals.d60)}</small></div>
        <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Over 60 days</span><strong className={totals.d90 + totals.over90 ? s.short : undefined}>{money(totals.d90 + totals.over90)}</strong><small className={ui.muted}>over 90 days {money(totals.over90)}</small></div>
      </div>
      <section className={`${ui.card} ${s.card}`}>
        <h2 className={s.h2}>Customers ({rows.length})</h2>
        {rows.length ? <div className={ui.tableWrap}><table className={`${ui.table} ${s.dense}`}><caption className={ui.srOnly}>On-account customers</caption>
          <thead><tr><th scope="col">Customer</th><th scope="col">Owes</th><th scope="col">Limit</th><th scope="col">Left</th><th scope="col">How old</th><th scope="col">Last payment</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.userId}>
            <td><Link className={ui.textLink} href={`/admin/customers/${r.userId}#account`}>{r.name}</Link><br/><small className={ui.muted}>{r.phone || r.email}</small></td>
            <td><strong className={r.overLimit ? s.short : undefined}>{money(r.balance)}</strong>{r.overLimit ? <><br/><small className={s.short}>over the limit</small></> : null}</td>
            <td>{r.limit ? money(r.limit) : <span className={ui.muted}>off</span>}</td>
            <td>{r.limit ? money(r.available) : '—'}</td>
            <td>{r.balance > 0 ? <>{r.aging.over90 ? <span className={s.short}>over 90 days {money(r.aging.over90)}<br/></span> : null}{r.aging.d90 ? <>61–90 {money(r.aging.d90)}<br/></> : null}{r.aging.d60 ? <>31–60 {money(r.aging.d60)}<br/></> : null}{r.aging.d30 ? <>up to 30 {money(r.aging.d30)}</> : null}<br/><small className={ui.muted}>oldest {date(r.aging.oldest)}</small></> : <span className={ui.muted}>nothing owed</span>}</td>
            <td>{date(r.lastPayment)}</td>
          </tr>)}</tbody>
        </table></div> : <p className={ui.muted}>No customer pays later yet. Switch it on from a customer&apos;s page: Customers › the customer › Pays later.</p>}
      </section>
    </div>
  )
}
