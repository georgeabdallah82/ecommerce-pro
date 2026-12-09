'use client'

import { Check, Monitor, Moon, RotateCcw, Sparkles, Sun } from 'lucide-react'
import { useAdminAppearance } from '@/components/admin-appearance'
import { DEFAULT_APPEARANCE, GLASS_PRESETS, nearestPreset, presetFor, sameAppearance, type AdminThemeMode } from '@/lib/admin-appearance'
import s from './admin-appearance-settings.module.css'

const THEMES: { id: AdminThemeMode; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
]

const EFFECTS = [
  { key: 'reflections', label: 'Glass reflections', hint: 'The soft light along the top edge of panels and buttons.' },
  { key: 'motion', label: 'Animated transitions', hint: 'Smooth hovers, menus and panels sliding in.' },
  { key: 'background', label: 'Background glow', hint: 'The soft colour behind the glass that gives it depth.' },
] as const

// Every control applies at once to the whole admin (components/admin-appearance.tsx) and is saved for this person.
export default function AdminAppearanceSettings() {
  const { appearance, resolved, update, reset, saving } = useAdminAppearance()
  const preset = presetFor(appearance.glass)
  const near = nearestPreset(appearance.glass)
  const level = preset ? preset.label : `Custom · ${appearance.glass}`
  const isDefault = sameAppearance(appearance, DEFAULT_APPEARANCE)

  return <div className={s.page}>
    <header className={s.head}>
      <div>
        <div className={s.eyebrow}>Your account</div>
        <h1 className={s.title}>Appearance</h1>
        <p className={s.summary}>How the admin looks for you. Other staff keep their own, and customers never see any of this.</p>
      </div>
      <div className={s.headActions}>
        <span className={s.saveState} role="status" aria-live="polite">{saving === 'saving' ? 'Saving…' : saving === 'saved' ? <><Check size={14} aria-hidden="true" /> Saved</> : saving === 'error' ? 'Not saved: check your connection' : ''}</span>
        <button type="button" className={s.reset} onClick={reset} disabled={isDefault}><RotateCcw size={15} aria-hidden="true" /> Reset to defaults</button>
      </div>
    </header>

    <div className={s.layout}>
      <div className={s.controls}>
        <section className={s.section} aria-labelledby="ap-theme">
          <h2 id="ap-theme" className={s.sectionTitle}>Theme</h2>
          <div className={s.segmented} role="radiogroup" aria-labelledby="ap-theme">
            {THEMES.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" role="radio" aria-checked={appearance.theme === id} className={s.segment} data-on={appearance.theme === id || undefined} onClick={() => update({ theme: id })}>
                <Icon size={17} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
          {appearance.theme === 'system' && <p className={s.note}>Following your device: {resolved === 'dark' ? 'dark' : 'light'} right now.</p>}
        </section>

        <section className={s.section} aria-labelledby="ap-glass">
          <div className={s.sectionRow}>
            <h2 id="ap-glass" className={s.sectionTitle}>Liquid Glass</h2>
            <span className={s.level}><Sparkles size={14} aria-hidden="true" /> {level}</span>
          </div>
          <p className={s.note}>{preset ? preset.hint : `Between the presets, closest to ${near.label}.`}</p>
          <div className={s.sliderWrap} style={{ '--ap-fill': `${appearance.glass}%` } as React.CSSProperties}>
            <input
              type="range" min={0} max={100} step={1} value={appearance.glass}
              className={s.slider} aria-labelledby="ap-glass" aria-valuetext={level} list="ap-glass-presets"
              onChange={e => update({ glass: Number(e.target.value) })}
            />
            <datalist id="ap-glass-presets">{GLASS_PRESETS.map(p => <option key={p.id} value={p.value} label={p.label} />)}</datalist>
            <div className={s.ticks} aria-hidden="true">{GLASS_PRESETS.map(p => <span key={p.id} style={{ left: `${p.value}%` }} />)}</div>
          </div>
          <div className={s.presets} role="group" aria-label="Presets">
            {GLASS_PRESETS.map(p => (
              <button key={p.id} type="button" className={s.preset} aria-pressed={appearance.glass === p.value} onClick={() => update({ glass: p.value })}>{p.label}</button>
            ))}
          </div>
        </section>

        <section className={s.section} aria-labelledby="ap-effects">
          <h2 id="ap-effects" className={s.sectionTitle}>Visual effects</h2>
          <ul className={s.effects}>
            {EFFECTS.map(e => {
              const on = appearance[e.key]
              return <li key={e.key}>
                <div><strong id={`ap-${e.key}`}>{e.label}</strong><span>{e.hint}</span></div>
                <button type="button" role="switch" aria-checked={on} aria-labelledby={`ap-${e.key}`} className={s.switch} data-on={on || undefined} onClick={() => update({ [e.key]: !on })}><span /></button>
              </li>
            })}
          </ul>
        </section>
      </div>

      <section className={s.previewCol} aria-labelledby="ap-preview">
        <h2 id="ap-preview" className={s.sectionTitle}>Live preview</h2>
        <div className={s.preview} aria-hidden="true">
          <div className={s.pvSidebar}>
            <div className={s.pvBrand}><span className={s.pvLogo} /> Yalla Haul</div>
            {['Dashboard', 'Orders', 'Products', 'Customers', 'Analytics'].map((label, i) => <div key={label} className={s.pvItem} data-on={i === 1 || undefined}><span className={s.pvIcon} />{label}</div>)}
          </div>
          <div className={s.pvMain}>
            <div className={s.pvTopbar}><span className={s.pvSearch}>Search admin…</span><span className={s.pvAvatar}>Y</span></div>
            <div className={s.pvCards}>
              <div className={s.pvCard}><span>Sales today</span><strong>$1,284</strong><em>+12%</em></div>
              <div className={s.pvCard}><span>Orders to ship</span><strong>18</strong><em>4 new</em></div>
            </div>
            <div className={s.pvPanel}>
              <div className={s.pvPanelHead}><strong>Recent orders</strong><span className={s.pvBtnGhost}>View all</span></div>
              {[['#1042', 'Paid', '$58.00'], ['#1041', 'Pending', '$23.50'], ['#1040', 'Paid', '$112.00']].map(([n, st, v]) => <div key={n} className={s.pvRow}><span>{n}</span><span className={s.pvPill} data-tone={st}>{st}</span><b>{v}</b></div>)}
              <div className={s.pvActions}><span className={s.pvBtn}>Create order</span><span className={s.pvBtnSecondary}>Export</span></div>
            </div>
            <div className={s.pvMenu}><span>Mark as paid</span><span>Print invoice</span><span>Archive</span></div>
          </div>
        </div>
        <p className={s.note}>The whole admin changes with it as you go.</p>
      </section>
    </div>
  </div>
}
