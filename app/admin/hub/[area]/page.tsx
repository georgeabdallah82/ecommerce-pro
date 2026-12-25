import { notFound } from 'next/navigation'
import { ArrowRight, Boxes, CircleCheck } from 'lucide-react'
import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { HUB_AREAS, visibleAreas } from '@/lib/admin-areas'
import { loadHub } from '@/lib/admin-hubs'
import { iconMap } from '@/lib/admin-icons'
import Link from '@/components/admin-link'
import s from '@/components/admin-hub.module.css'

export const dynamic = 'force-dynamic'

// An area's home page (docs/admin-redesign-2026-12.md): what needs doing, its key numbers, and every page in it. Only
// what this person may open; an area they have nothing in is "not found".
export default async function AreaHome({ params }: { params: Promise<{ area: string }> }) {
  const user = await requireStaff()
  const { area: id } = await params
  if (!(HUB_AREAS as readonly string[]).includes(id)) notFound()
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(user, p)
  const area = visibleAreas(can, user.role, !!user.staffRoleId).find(a => a.id === id)
  if (!area) notFound()
  const hub = await loadHub(id as (typeof HUB_AREAS)[number], can)
  const sections = area.sections.map(sec => ({ ...sec, items: sec.items.filter(i => !i.overview) })).filter(sec => sec.items.length)
  return (
    <div className={s.page} data-admin-title={area.label}>
      <header className={s.head}>
        <span className={s.eyebrow}>Overview</span>
        <h1 className={s.title}>{area.label}</h1>
        <p className={s.intro}>{hub.intro}</p>
      </header>

      <section className={s.todo} aria-labelledby="todo-title">
        <h2 id="todo-title" className={s.sectionTitle}>Needs your attention</h2>
        {hub.todos.length ? <ul className={s.todoList}>
          {hub.todos.map(t => <li key={t.text}><Link className={s.todoItem} href={t.href}><b className={s.todoCount}>{t.count.toLocaleString('en-US')}</b><span>{t.text}</span><ArrowRight size={16} aria-hidden="true" /></Link></li>)}
        </ul> : <p className={s.clear}><CircleCheck size={18} aria-hidden="true" /> Nothing waiting here. All caught up.</p>}
      </section>

      {hub.figures.length > 0 && <section aria-labelledby="figures-title">
        <h2 id="figures-title" className={s.sectionTitle}>At a glance</h2>
        <div className={s.figures}>
          {hub.figures.map(f => <Link key={f.label} href={f.href} className={`${s.figure}${f.tone ? ` ${s[f.tone]}` : ''}`}>
            <span className={s.figureLabel}>{f.label}</span>
            <strong className={s.figureValue}>{f.value}</strong>
            {f.hint && <span className={s.figureHint}>{f.hint}</span>}
          </Link>)}
        </div>
      </section>}

      <section aria-labelledby="pages-title">
        <h2 id="pages-title" className={s.sectionTitle}>Everything in {area.label}</h2>
        {sections.map((sec, i) => <div key={sec.label ?? i} className={s.group}>
          {sec.label && <h3 className={s.groupTitle}>{sec.label}</h3>}
          <ul className={s.pages}>
            {sec.items.map(item => { const Icon = iconMap[item.icon] ?? Boxes; return <li key={item.href}><Link className={s.pageCard} href={item.href}><span className={s.pageIcon}><Icon size={18} aria-hidden="true" /></span><span>{item.label}</span></Link></li> })}
          </ul>
        </div>)}
      </section>
    </div>
  )
}
