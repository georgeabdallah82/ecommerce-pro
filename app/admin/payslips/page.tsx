import { requireStaff } from '@/lib/auth'
import { myPayslips } from '@/lib/payslips'
import { getStoreCurrency } from '@/lib/store-currency'
import Link from '@/components/admin-link'
import ui from '@/components/admin-ui.module.css'
import v from '@/components/admin-dashboard-v2.module.css'

export const metadata = { title: 'My payslips' }
export const dynamic = 'force-dynamic'

// Admin > My profile > My payslips (docs/payslips-2026-12.md): the signed-in staff member's own payslips from paid
// payrolls, newest first.
export default async function MyPayslipsPage() {
  const user = await requireStaff()
  const [slips, currency] = await Promise.all([myPayslips(user.id), getStoreCurrency()])
  const fmt = (cents: number) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return <div className={v.page}>
    <header className={v.head}>
      <div>
        <div className={v.eyebrow}><Link className={ui.textLink} href="/admin/profile">My profile</Link></div>
        <h1 className={v.title}>My payslips</h1>
        <p className={v.summary}>Your pay for each month, once it is paid. Open one to print it or save it as a PDF.</p>
      </div>
    </header>
    {!slips.length ? <div className={ui.card}><p className={ui.muted}>No payslips yet.</p></div> : <div className={`${ui.card} ${ui.tableWrap}`} tabIndex={0} role="region" aria-label="My payslips">
      <table className={ui.table}>
        <caption className={ui.srOnly}>My payslips</caption>
        <thead><tr><th scope="col">Month</th><th scope="col">Paid on</th><th scope="col" style={{ textAlign: 'right' }}>Net pay</th></tr></thead>
        <tbody>{slips.map(p => <tr key={p.id}>
          <th scope="row"><Link className={ui.textLink} href={`/admin/payslips/${p.id}`}>{p.monthLabel}</Link></th>
          <td>{p.paidOn ?? '-'}</td>
          <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(p.net)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </div>
}
