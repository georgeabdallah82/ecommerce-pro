import { notFound } from 'next/navigation'
import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { payslipFor, payslipRows } from '@/lib/payslips'
import { getInvoiceStore } from '@/lib/invoice'
import { PAY_METHOD_LABELS } from '@/lib/payroll-math'
import Link from '@/components/admin-link'
import AdminPrintButton from '@/components/admin-print-button'
import ui from '@/components/admin-ui.module.css'
import s from '@/components/admin-pos-day.module.css'
import ps from '@/components/admin-payslip.module.css'

export const metadata = { title: 'Payslip' }
export const dynamic = 'force-dynamic'

const fmt = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// One payslip (docs/payslips-2026-12.md), ready to print or save as PDF. Payroll staff see any; everyone else only
// their own, once the payroll is paid (lib/payslips.ts).
export default async function PayslipPage({ params }: { params: Promise<{ lineId: string }> }) {
  const viewer = await requireStaff()
  const { lineId } = await params
  const p = await payslipFor(viewer, lineId).catch(() => null)
  if (!p) notFound()
  const store = await getInvoiceStore()
  const back = hasPermission(viewer, 'payroll.view') ? { href: `/admin/payroll/${p.runId}`, label: `Payroll for ${p.monthLabel}` } : { href: '/admin/payslips', label: 'My payslips' }
  return (
    <div className={`${s.page} ${ps.slip}`}>
      <div className={s.head}>
        <div>
          <p className={ui.muted} style={{ margin: 0 }}><Link className={ui.textLink} href={back.href}>{back.label}</Link> › Payslip</p>
          <h1 className={ui.title}>Payslip, {p.monthLabel}</h1>
          <p className={ui.muted} style={{ margin: 0 }}>{store.name || p.shop}{store.address ? ` · ${store.address}` : ''}{store.phone ? ` · ${store.phone}` : ''}</p>
        </div>
        <div className={s.controls}><AdminPrintButton label="Print or save as PDF" /></div>
      </div>
      {!p.paid && <div className={`${ui.alert} ${ui.alertWarning}`} role="status">Draft, not paid yet: the amounts can still change.</div>}
      <div className={s.kpis}>
        <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Staff member</span><strong style={{ fontSize: 20 }}>{p.name}</strong><small className={ui.muted}>{p.kind === 'MONTHLY' ? 'Monthly salary' : 'Paid by the hour'}</small></div>
        <div className={`${ui.card} ${s.kpi}`}><span className={ui.muted}>Net pay</span><strong>{fmt(p.net, p.currency)}</strong><small className={ui.muted}>{p.paidOn ? `Paid on ${p.paidOn}${p.method ? ` · ${PAY_METHOD_LABELS[p.method as 'CASH'] ?? p.method}` : ''}` : 'Not paid yet'}</small></div>
      </div>
      <section className={`${ui.card} ${s.card}`} aria-labelledby="payslip-lines">
        <h2 className={s.h2} id="payslip-lines">{p.monthLabel}</h2>
        <div className={ui.tableWrap}><table data-keep-table className={`${ui.table} ${s.dense} ${ps.table}`}>
          <caption className={ui.srOnly}>Payslip for {p.name}, {p.monthLabel}</caption>
          <thead><tr><th scope="col">What</th><th scope="col" className={ps.amount}>Amount</th></tr></thead>
          <tbody>{payslipRows(p).map(r => <tr key={r.label} className={r.label === 'Net pay' ? ps.total : undefined}>
            <th scope="row" className={`${ps.label} ${r.strong ? ps.strong : ''}`}>{r.label}</th>
            <td className={`${ps.amount} ${r.strong ? ps.strong : ''}`}>{r.minus ? '-' : ''}{fmt(r.amount, p.currency)}</td>
          </tr>)}</tbody>
        </table></div>
        {p.note && <p className={ui.muted}>Note: {p.note}</p>}
      </section>
    </div>
  )
}
