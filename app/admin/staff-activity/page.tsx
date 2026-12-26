import { requirePermission } from '@/lib/auth'
import Link from '@/components/admin-link'
import { getStoreTimezone } from '@/lib/store-timezone'
import { DEFAULT_STORE_TIMEZONE } from '@/lib/admin-datetime'
import { staffDay } from '@/lib/staff-activity'
import ui from '@/components/admin-ui.module.css'
import s from '@/components/admin-staff-activity.module.css'

export const dynamic = 'force-dynamic'

// Home > Staff activity (docs/admin-redesign-2026-12.md): what each person did today or yesterday, from the
// activity log. People who may read the activity log see it.
export default async function StaffActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('activity.view')
  const which = (await searchParams).day === 'yesterday' ? 'yesterday' : 'today'
  const timezone = await getStoreTimezone().catch(() => DEFAULT_STORE_TIMEZONE)
  const day = await staffDay(timezone, which)
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timezone })
  const diff = day.totals.delivered - day.deliveredSameDayLastWeek
  const cards = [
    { label: 'Orders confirmed', value: day.totals.confirmed },
    { label: 'Started preparing', value: day.totals.prepared },
    { label: 'Orders delivered', value: day.totals.delivered, note: day.deliveredSameDayLastWeek || day.totals.delivered ? `${diff >= 0 ? '+' : ''}${diff} vs the same day last week` : '' , good: diff >= 0 },
    { label: 'On shift now', value: `${day.onShift} of ${day.staffCount}` },
  ]
  return <div className={s.page}>
    <div className={s.head}>
      <div><h1 className={ui.title}>Staff activity</h1><p className={ui.muted}>What each person did {which}, from the activity log.</p></div>
      <nav className={s.switch} aria-label="Day">
        <Link href="/admin/staff-activity?day=yesterday" aria-current={which === 'yesterday' ? 'page' : undefined}>Yesterday</Link>
        <Link href="/admin/staff-activity" aria-current={which === 'today' ? 'page' : undefined}>Today</Link>
      </nav>
    </div>
    <div className={s.cards}>{cards.map(c => <div key={c.label} className={s.card}><span className={s.cardLabel}>{c.label}</span><span className={s.cardRow}><strong>{c.value}</strong>{c.note ? <span className={c.good ? s.good : s.muted}>{c.note}</span> : null}</span></div>)}</div>
    {day.people.length === 0
      ? <div className={ui.empty}><h2 className={s.emptyTitle}>Nothing recorded {which} yet</h2><p className={ui.muted}>Confirming, preparing and delivering orders, notes and clocking in show here as they happen.</p></div>
      : <div className={s.people}>{day.people.map(p => <section key={p.id} className={s.person} aria-label={p.name}>
          <div className={s.personHead}>
            <span className={s.avatar} aria-hidden="true">{p.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()}</span>
            <div><h2 className={s.name}>{p.name}</h2><p className={s.role}>{p.role}{p.clockedInAt ? ` · clocked in ${time.format(new Date(p.clockedInAt))}` : ' · not clocked in'}{p.onShift ? ' · on shift' : ''}</p></div>
            <Link className={s.all} href={`/admin/activity?actor=${p.id}`}>All activity</Link>
          </div>
          <dl className={s.counts}>
            {([['Confirmed', p.counts.confirmed], ['Preparing', p.counts.prepared], ['Delivered', p.counts.delivered], ['Notes', p.counts.notes]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {p.latest.length > 0 && <ol className={s.latest}>{p.latest.map((a, i) => <li key={i}><time dateTime={a.at}>{time.format(new Date(a.at))}</time>{a.href ? <Link href={a.href}>{a.text}</Link> : <span>{a.text}</span>}</li>)}</ol>}
        </section>)}</div>}
  </div>
}
