'use client'

import { CONTRAST_PAIRS, MIN_CONTRAST, contrastRatio as wcagRatio } from '@/lib/theme-review'
import { useEffect, useState } from 'react'
import { parseDeliveryAreas } from '@/lib/storefront-market'
import { GripVertical, ImagePlus, Plus, Trash2, X } from 'lucide-react'
import MediaPicker from './media-picker'
import { isTranslatableKey } from '@/lib/i18n'
import { NO_SECTION_COLORS, contrastRatio, isHexColor, readableTextOn } from '@/lib/section-colors'

type Section = { id: string; type: string; enabled?: boolean; settings?: Record<string, any>; blocks?: any[] }

type Props = {
  section: Section
  products: any[]
  collections: any[]
  loadError?: string
  onUpdate: (patch: Record<string, any>) => void
  onUpdateBlocks: (blocks: any[]) => void
  // 'ar': text boxes edit the Arabic version of each text (saved as "<name>Ar"), see lib/i18n.ts.
  lang?: 'en' | 'ar'
}

export function Field({ label, value, onChange, placeholder }: { label: string; value: any; onChange: (value: string) => void; placeholder?: string }) {
  return <label className="themeInspectorField"><span>{label}</span><input value={value ?? ''} placeholder={placeholder} onChange={event => onChange(event.target.value)} /></label>
}
// Natural size of an already-uploaded image, so the merchant can see what they actually
// uploaded and be warned before a small file looks blurry on a large screen.
function useImageSize(url: string) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    setSize(null)
    if (!url) return
    let cancelled = false
    const image = new window.Image()
    image.onload = () => { if (!cancelled && image.naturalWidth) setSize({ w: image.naturalWidth, h: image.naturalHeight }) }
    image.src = url
    return () => { cancelled = true }
  }, [url])
  return size
}

export type ImageRecommendation = { w: number; h: number; note?: string }

export function ImageField({ label, value, onChange, recommended }: { label: string; value: any; onChange: (value: string) => void; recommended?: ImageRecommendation }) {
  const [open, setOpen] = useState(false)
  const url = value ? String(value) : ''
  const size = useImageSize(url)
  const lowRes = !!(size && recommended && size.w < recommended.w * 0.7)
  const wrongShape = !!(size && recommended && Math.abs(size.w / size.h - recommended.w / recommended.h) / (recommended.w / recommended.h) > 0.3)
  return (
    // A plain div, not a <label> -- there's no native form control here for a
    // <label> to legitimately point to, only a custom button-driven widget and
    // a full-screen MediaPicker modal. Wrapping those in <label> triggered the
    // browser's implicit label click-forwarding: any click on non-button
    // content inside it (the modal's own backdrop included, since the modal
    // renders as a descendant) synthesized an extra click on the field's
    // first button ("Change"/"Upload image"), reopening the picker in the
    // same tick it was told to close -- so the modal never visibly closed.
    <div className="themeInspectorField themeImageField">
      <span>{label}</span>
      {url ? (
        <div className="themeImagePreview">
          <img className="themeImageThumb" src={url} alt="" />
          <div className="themeImageActions">
            <button type="button" onClick={() => setOpen(true)}>Change</button>
            <button type="button" className="themeImageRemove" onClick={() => onChange('')} aria-label={`Remove ${label.toLowerCase()}`}><X size={13} /></button>
          </div>
        </div>
      ) : (
        <button type="button" className="themeImageEmpty" onClick={() => setOpen(true)}><ImagePlus size={16} /> Upload image</button>
      )}
      {recommended && (
        <small className="themeImageHint">
          {size ? <b>Your image: {size.w} × {size.h} px. </b> : null}
          Recommended {recommended.w} × {recommended.h} px{recommended.note ? ` — ${recommended.note}` : ''}.
          {lowRes && <span className="themeImageWarn"> Low resolution: this may look blurry on large screens.</span>}
          {!lowRes && wrongShape && <span className="themeImageWarn"> Different shape than recommended: the edges may be cropped.</span>}
        </small>
      )}
      <MediaPicker open={open} onClose={() => setOpen(false)} onAdd={images => { if (images[0]) onChange(images[0].url); setOpen(false) }} />
    </div>
  )
}
// Delivery bar areas as a table (area name + delivery time per row) instead of a text box
// with "Area | time" lines. Stored in the same text format, so nothing else changes. The first
// row is the area shoppers see until they pick their own.
const ETA_SUGGESTIONS = ['Today', 'Tomorrow', 'Within 24 hours', 'Within 24–48 hours', 'Within 48 hours', '2–3 days', '3–5 days']
export function DeliveryAreasField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const rows = parseDeliveryAreas(value)
  const write = (next: { name: string; eta: string }[]) => onChange(next.map(r => `${r.name.replace(/\|/g, '/')} | ${r.eta.replace(/\|/g, '/')}`).join('\n'))
  const [draft, setDraft] = useState<{ name: string; eta: string }[] | null>(null)
  // Keep half-typed rows (an empty name) while editing; they are dropped when saved.
  const list = draft ?? rows
  const update = (next: { name: string; eta: string }[]) => { setDraft(next); write(next.filter(r => r.name.trim())) }
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= list.length) return; const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; update(next) }
  return <div className="themeInspectorField deliveryAreas">
    <span>{label}</span>
    <datalist id="delivery-eta-suggestions">{ETA_SUGGESTIONS.map(x => <option key={x} value={x} />)}</datalist>
    <div className="deliveryAreasHead"><em>Area</em><em>Delivery time</em></div>
    {list.map((row, i) => <div className="deliveryAreasRow" key={i}>
      <input value={row.name} placeholder="e.g. Beirut" aria-label={`Area ${i + 1}`} maxLength={60} onChange={e => update(list.map((r, n) => n === i ? { ...r, name: e.target.value } : r))} />
      <input value={row.eta} placeholder="e.g. Tomorrow" aria-label={`Delivery time for ${row.name || `area ${i + 1}`}`} list="delivery-eta-suggestions" maxLength={80} onChange={e => update(list.map((r, n) => n === i ? { ...r, eta: e.target.value } : r))} />
      <div className="deliveryAreasTools">
        <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
        <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="Move down">↓</button>
        <button type="button" onClick={() => update(list.filter((_, n) => n !== i))} aria-label={`Remove ${row.name || 'area'}`}>×</button>
      </div>
      {i === 0 && <small className="deliveryAreasDefault">Shown first, until a shopper picks their area</small>}
    </div>)}
    {!list.length && <small className="deliveryAreasEmpty">No areas yet: the delivery bar is hidden until you add one.</small>}
    <button type="button" className="deliveryAreasAdd" onClick={() => update([...list, { name: '', eta: '' }])} disabled={list.length >= 40}>+ Add area</button>
  </div>
}

export function TextArea({ label, value, onChange, placeholder }: { label: string; value: any; onChange: (value: string) => void; placeholder?: string }) {
  return <label className="themeInspectorField"><span>{label}</span><textarea value={value ?? ''} placeholder={placeholder} onChange={event => onChange(event.target.value)} /></label>
}
export function Select({ label, value, options, onChange }: { label: string; value: any; options: Array<{value:string;label:string}> | string[]; onChange: (value: string) => void }) {
  const normalized = options.map(option => typeof option === 'string' ? { value: option, label: option } : option)
  return <label className="themeInspectorField"><span>{label}</span><select value={String(value ?? '')} onChange={event => onChange(event.target.value)}>{normalized.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label>
}
export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return <label className="themeInspectorToggle"><span>{label}</span><button type="button" className={value ? 'on' : ''} aria-pressed={value} onClick={() => onChange(!value)}><i /></button></label>
}
export function Range({ label, value, min, max, step = 1, unit = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (value: number) => void }) {
  return <label className="themeInspectorRange"><div><span>{label}</span><b>{value}{unit}</b></div><input type="range" value={Number.isFinite(value) ? value : min} min={min} max={max} step={step} onChange={event => onChange(Number(event.target.value))} /></label>
}
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
// Swatches: one tap picks a colour (easier than the colour wheel on a phone). allowDefault adds
// "Default", which clears the colour so the theme's normal look comes back.
export function ColorField({ label, value, onChange, swatches, allowDefault }: { label: string; value: string; onChange: (value: string) => void; swatches?: string[]; allowDefault?: boolean }) {
  const [text, setText] = useState(value ?? '')
  useEffect(() => { setText(value ?? '') }, [value])
  const current = (value || '').toLowerCase()
  return (
    <div className="themeInspectorField themeColorField">
      <span>{label}</span>
      {(swatches?.length || allowDefault) && (
        <div className="themeSwatches" role="group" aria-label={`${label} quick colours`}>
          {allowDefault && <button type="button" className={`themeSwatchDefault${current ? '' : ' isOn'}`} aria-pressed={!current} onClick={() => { setText(''); onChange('') }}>Default</button>}
          {swatches?.map(color => <button key={color} type="button" className={`themeSwatch${current === color.toLowerCase() ? ' isOn' : ''}`} style={{ background: color }} aria-label={color} aria-pressed={current === color.toLowerCase()} title={color} onClick={() => { setText(color); onChange(color) }} />)}
        </div>
      )}
      <div className="themeColorRow">
        <input type="color" value={HEX_RE.test(value) && value.length === 7 ? value : '#000000'} onChange={event => { setText(event.target.value); onChange(event.target.value) }} aria-label={`${label} swatch`} />
        <input type="text" value={text} onChange={event => { setText(event.target.value); if (HEX_RE.test(event.target.value)) onChange(event.target.value); else if (allowDefault && !event.target.value.trim()) onChange('') }} placeholder={allowDefault ? 'Default' : '#000000'} aria-label={`${label} code`} />
      </div>
    </div>
  )
}
// Colour pairs that customers read: each shows its ratio, and whether it meets 4.5:1.
export function ContrastReadout({ colors }: { colors: SettingsMap }) {
  return (
    <div className="themeContrast">
      <small>Text needs at least {MIN_CONTRAST}:1 against its background to be easy to read.</small>
      <ul>
        {CONTRAST_PAIRS.map(pair => {
          const ratio = wcagRatio(colors[pair.text], colors[pair.background])
          if (ratio === null) return null
          const ok = ratio >= MIN_CONTRAST
          return <li key={pair.key} className={ok ? 'ok' : 'low'}><span>{pair.name}</span><b>{ratio.toFixed(1)}:1 · {ok ? 'Readable' : 'Too low'}</b></li>
        })}
      </ul>
    </div>
  )
}
export function SectionPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return <details className="themeInspectorPanel" open><summary>{title}</summary><div>{children}</div></details>
}

function BlocksEditor({ section, type, onUpdateBlocks, lang = 'en' }: { section: Section; type: string; onUpdateBlocks: (blocks: any[]) => void; lang?: 'en' | 'ar' }) {
  const blocks = Array.isArray(section.blocks) ? section.blocks : []
  const labels: Record<string,string> = { promo: 'Promo card', quote: 'Testimonial', column: 'Column', item: 'Item', question: 'FAQ item', slide: 'Slide', logo: 'Logo', badge: 'Trust badge', trust_item: 'Trust item', step: 'Step', stat: 'Stat', photo: 'Photo', message: 'Message', hero_slide: 'Slide', offer: 'Banner', price_band: 'Price range' }
  const label = labels[type] || 'Block'
  const add = () => onUpdateBlocks([...blocks, { id: `${type}-${Date.now()}-${Math.random().toString(36).slice(2,7)}`, type, settings: {} }])
  const update = (index: number, patch: Record<string,any>) => onUpdateBlocks(blocks.map((block,index2) => index===index2 ? {...block,settings:{...(block.settings||{}),...patch}} : block))
  const remove = (index: number) => onUpdateBlocks(blocks.filter((_,index2)=>index!==index2))
  // A text box of a block: in Arabic editing, the Arabic version ("headingAr"), with the English as the hint.
  const bf = (index: number, block: any, label: string, key: string, area = false, placeholder?: string) => {
    const arabic = lang === 'ar' && isTranslatableKey(key)
    const Box = area ? TextArea : Field
    return arabic
      ? <Box key={`${key}Ar`} label={`${label} (Arabic)`} placeholder={String(block.settings?.[key] || placeholder || '')} value={block.settings?.[`${key}Ar`]} onChange={value => update(index, { [`${key}Ar`]: value })} />
      : <Box key={key} label={label} placeholder={placeholder} value={block.settings?.[key]} onChange={value => update(index, { [key]: value })} />
  }
  return <div className="themeBlockList">{blocks.map((block,index)=><div className="themeBlock" key={block.id || index}><div className="themeBlockHeader"><GripVertical size={14}/><strong>{labels[block.type] || label} {index+1}</strong><button type="button" className="themeBlockDelete" onClick={()=>remove(index)} aria-label={`Delete ${label}`}><Trash2 size={14}/></button></div><div className="themeBlockFields">{type==='promo'&&<>{bf(index,block,'Heading','heading',false)}{bf(index,block,'Text','text',true)}<ImageField label="Image" value={block.settings?.imageUrl} onChange={value=>update(index,{imageUrl:value})}/>{bf(index,block,'Link URL','url',false)}</>}{type==='quote'&&<>{bf(index,block,'Quote','quote',true)}{bf(index,block,'Author','author',false)}{bf(index,block,'Role','role',false)}<Select label="Rating" value={block.settings?.rating??5} options={['1','2','3','4','5']} onChange={value=>update(index,{rating:Number(value)})}/></>}{type==='column'&&<>{bf(index,block,'Heading','heading',false)}{bf(index,block,'Text','text',true)}<ImageField label="Icon / image" value={block.settings?.imageUrl} onChange={value=>update(index,{imageUrl:value})}/></>}{type==='question'&&<>{lang==='ar'?<Field label="Question (Arabic)" placeholder={block.settings?.question||block.settings?.heading||''} value={block.settings?.questionAr} onChange={value=>update(index,{questionAr:value,headingAr:value})}/>:<Field label="Question" value={block.settings?.question||block.settings?.heading} onChange={value=>update(index,{question:value,heading:value})}/>}{lang==='ar'?<TextArea label="Answer (Arabic)" placeholder={block.settings?.answer||block.settings?.text||''} value={block.settings?.answerAr} onChange={value=>update(index,{answerAr:value,textAr:value})}/>:<TextArea label="Answer" value={block.settings?.answer||block.settings?.text} onChange={value=>update(index,{answer:value,text:value})}/>}</>}{type==='slide'&&<>{bf(index,block,'Eyebrow','eyebrow',false)}{bf(index,block,'Heading','heading',false)}{bf(index,block,'Text','text',true)}<ImageField label="Image" value={block.settings?.imageUrl} onChange={value=>update(index,{imageUrl:value})}/>{bf(index,block,'Button URL','buttonUrl',false)}</>}{type==='logo'&&<><ImageField label="Logo" value={block.settings?.imageUrl} onChange={value=>update(index,{imageUrl:value})}/>{bf(index,block,'Text (shown if no logo image)','text',false)}{bf(index,block,'Alt text','alt',false)}{bf(index,block,'Link URL','url',false)}</>}{type==='badge'&&<><Select label="Icon" value={block.settings?.icon||'shield'} options={[{value:'truck',label:'Shipping'},{value:'shield',label:'Secure'},{value:'return',label:'Returns'},{value:'lock',label:'Payment'},{value:'support',label:'Support'},{value:'award',label:'Quality'}]} onChange={value=>update(index,{icon:value})}/>{bf(index,block,'Heading','heading',false)}{bf(index,block,'Text','text',false)}</>}{type==='trust_item'&&<>{bf(index,block,'Heading','heading',false)}{bf(index,block,'Text','text',false)}{bf(index,block,'Link (a page like /shop, a web link, or "whatsapp" for your WhatsApp)','url',false)}</>}{type==='step'&&<>{bf(index,block,'Heading','heading',false)}{bf(index,block,'Text','text',true)}</>}{type==='stat'&&<>{bf(index,block,'Value','value',false)}{bf(index,block,'Label','label',false)}</>}{type==='photo'&&<><ImageField label="Image" value={block.settings?.imageUrl} onChange={value=>update(index,{imageUrl:value})}/>{bf(index,block,'Link URL','url',false)}</>}{type==='hero_slide'&&<><ImageField label="Image" value={block.settings?.imageUrl} recommended={{w:1920,h:800,note:'wide photo; the text sits on the left'}} onChange={value=>update(index,{imageUrl:value})}/><ImageField label="Phone image (optional)" value={block.settings?.mobileImageUrl} recommended={{w:800,h:1000,note:'portrait; if empty the image above is cropped to fit'}} onChange={value=>update(index,{mobileImageUrl:value})}/>{bf(index,block,'Image description (for screen readers)','imageAlt',false)}{bf(index,block,'Tag (small yellow label)','tag',false)}{bf(index,block,'Heading','heading',false)}{bf(index,block,'Highlighted words (yellow, after the heading)','highlight',false)}{bf(index,block,'Text','text',true)}<div className="themeInspectorGrid">{bf(index,block,'Button label','buttonLabel',false)}{bf(index,block,'Button link','buttonUrl',false, '/shop')}{bf(index,block,'Second button label','secondaryLabel',false)}{bf(index,block,'Second button link','secondaryUrl',false)}</div>{bf(index,block,'Corner badge (e.g. Valid until Sunday)','badge',false)}</>}{type==='offer'&&<><ImageField label="Image" value={block.settings?.imageUrl} recommended={{w:1200,h:460,note:'wide; text sits at the bottom'}} onChange={value=>update(index,{imageUrl:value})}/>{bf(index,block,'Small label','kicker',false)}{bf(index,block,'Heading','heading',false)}<div className="themeInspectorGrid">{bf(index,block,'Link text','linkLabel',false)}{bf(index,block,'Link','url',false, '/shop')}</div></>}{type==='price_band'&&<>{bf(index,block,'Label','label',false, 'Under $10')}<div className="themeInspectorGrid">{bf(index,block,'From ($)','min',false)}<Field label="Up to ($, empty = no limit)" value={block.settings?.max||''} onChange={value=>update(index,{max:value})}/></div></>}{type==='message'&&<>{bf(index,block,'Text','text',false)}{bf(index,block,'Link URL','link',false)}</>}</div></div>)}<button type="button" className="themeAddBlock" onClick={add}><Plus size={14}/> Add {label}</button></div>
}

// ---- Declarative field schema ----
// Every section type below maps to a list of panels; each panel is a list of
// fields (or arrays of fields, rendered together in one themeInspectorGrid
// row). Each field's get/set pair is a literal transcription of that field's
// old inline value/onChange closure -- this is a structural refactor, not a
// behavior change. Exported so theme-studio.tsx can reuse the exact same
// schema/render pipeline for the Theme-settings drawer (a "virtual section"
// whose settings live on theme[group] instead of section.settings), instead
// of maintaining a second, differently-styled field system for it.
export type SettingsMap = Record<string, any>
// swatches: the theme's own colours, offered as one-tap choices on colour fields.
export type FieldCtx = { s: SettingsMap; products: any[]; collections: any[]; loadError?: string; lang?: 'en' | 'ar'; swatches?: string[] }
export type OptionList = Array<{ value: string; label: string }> | string[]
export type OptionsSource = OptionList | ((ctx: FieldCtx) => OptionList)

export type FieldSchema =
  | { kind: 'text'; label: string; placeholder?: string; name?: string; get: (s: SettingsMap) => any; set: (value: string) => Record<string, any> }
  | { kind: 'image'; label: string; name?: string; recommended?: ImageRecommendation; get: (s: SettingsMap) => any; set: (value: string) => Record<string, any> }
  | { kind: 'textarea'; label: string; placeholder?: string; name?: string; get: (s: SettingsMap) => any; set: (value: string) => Record<string, any> }
  | { kind: 'select'; label: string; name?: string; options: OptionsSource; get: (s: SettingsMap) => any; set: (value: string) => Record<string, any> }
  | { kind: 'toggle'; label: string; name?: string; get: (s: SettingsMap) => boolean; set: (value: boolean) => Record<string, any> }
  | { kind: 'range'; label: string; name?: string; min: number; max: number; step?: number; unit?: string; get: (s: SettingsMap) => number; set: (value: number) => Record<string, any> }
  | { kind: 'color'; label: string; name?: string; allowDefault?: boolean; get: (s: SettingsMap) => string; set: (value: string) => Record<string, any> }
  | { kind: 'picker'; label: string; source: 'products' | 'collections'; hint?: string; get: (s: SettingsMap) => string[]; set: (ids: string[]) => Record<string, any> }
  | { kind: 'blocks'; label: string; blockType: string }
  | { kind: 'contrast'; label: string }
  | { kind: 'deliveryAreas'; label: string; name?: string; get: (s: SettingsMap) => string; set: (value: string) => Record<string, any> }

export type PanelSchema = { title: string; fields: Array<FieldSchema | FieldSchema[]> }

export const text = (label: string, name: string, placeholder?: string): FieldSchema =>
  ({ kind: 'text', label, placeholder, name, get: s => s[name], set: value => ({ [name]: value }) })
export const image = (label: string, name: string, recommended?: ImageRecommendation): FieldSchema =>
  ({ kind: 'image', label, name, recommended, get: s => s[name], set: value => ({ [name]: value }) })
export const textarea = (label: string, name: string, placeholder?: string): FieldSchema =>
  ({ kind: 'textarea', label, placeholder, name, get: s => s[name], set: value => ({ [name]: value }) })
export const select = (label: string, name: string, options: OptionsSource, fallback = ''): FieldSchema =>
  ({ kind: 'select', label, name, options, get: s => s[name] || fallback, set: value => ({ [name]: value }) })
export const toggle = (label: string, name: string, defaultTrue: boolean): FieldSchema =>
  ({ kind: 'toggle', label, name, get: s => defaultTrue ? s[name] !== false : Boolean(s[name]), set: value => ({ [name]: value }) })
export const range = (label: string, name: string, min: number, max: number, fallback: number, step?: number, unit?: string): FieldSchema =>
  ({ kind: 'range', label, name, min, max, step, unit, get: s => Number(s[name] ?? fallback), set: value => ({ [name]: value }) })
export const color = (label: string, name: string, fallback: string): FieldSchema =>
  ({ kind: 'color', label, name, get: s => s[name] || fallback, set: value => ({ [name]: value }) })
export const blocks = (label: string, blockType: string): FieldSchema => ({ kind: 'blocks', label, blockType })
// Read-only: how readable the text colours are on their backgrounds (lib/theme-review.ts).
export const contrastReadout = (label: string): FieldSchema => ({ kind: 'contrast', label })
export const deliveryAreas = (label: string, name: string): FieldSchema =>
  ({ kind: 'deliveryAreas', label, name, get: s => String(s[name] ?? ''), set: value => ({ [name]: value }) })

// Where a section's cards sit when the row isn't full, and an optional narrower section box
// placed left / center / right on the page. All default to the old look (cards left, full width).
export const boxFields: Array<FieldSchema | FieldSchema[]> = [[
  select('Card position', 'blockAlign', ['left', 'center', 'right'], 'left'),
  select('Section width', 'sectionWidth', [{ value: '', label: 'Full width' }, { value: '1100', label: 'Wide' }, { value: '900', label: 'Medium' }, { value: '700', label: 'Narrow' }, { value: '520', label: 'Compact' }], ''),
  select('Section position', 'sectionPosition', ['center', 'left', 'right'], 'center'),
]]
export const boxPanel: PanelSchema = { title: 'Section layout', fields: boxFields }

export const commonLayoutPanel: PanelSchema = {
  title: 'Layout & appearance',
  fields: [[
    { kind: 'select', label: 'Background', options: ['default','surface','secondary','dark','primary','gradient'], get: s => s.background || 'default', set: value => ({ background: value === 'default' ? '' : value }) },
    select('Text alignment', 'textAlign', ['left','center','right'], 'left'),
    range('Spacing', 'spacing', 0, 160, 72),
  ], ...boxFields],
}

// Every product-list section (grid, carousel, featured, recommendations) renders the
// same grid of products from an optional collection. An earlier version of this panel
// offered a "Product" picker for featured_product and Card style / Image ratio
// selects, none of which the renderer ever read.
function productTypePanels(): PanelSchema[] {
  return [
    { title: 'Content', fields: [
      text('Eyebrow', 'eyebrow', 'SHOP / CURATED'),
      text('Heading', 'heading'),
      textarea('Subheading', 'subheading'),
      [range('Products shown (automatic)', 'limit', 1, 48, 8), range('Columns', 'columns', 2, 6, 4)],
      toggle('Show View all', 'showViewAll', true),
    ] },
    { title: 'Products', fields: [
      { kind: 'select', label: 'Show products from', options: ({ collections }) => [{ value: '', label: 'All products' }, ...collections.map(c => ({ value: c.slug || c.id, label: c.name }))], get: s => s.collection || '', set: value => ({ collection: value }) },
      { kind: 'picker', label: 'Or hand-pick products', source: 'products', hint: 'Hand-picked products show in this order and replace the choice above. The product limit applies to the automatic choice only.', get: s => (Array.isArray(s.productIds) ? s.productIds : []), set: ids => ({ productIds: ids }) },
    ] },
    commonLayoutPanel,
  ]
}

function collectionTypePanels(): PanelSchema[] {
  return [
    { title: 'Content', fields: [
      text('Eyebrow', 'eyebrow', 'COLLECTIONS'),
      text('Heading', 'heading'),
      textarea('Subheading', 'subheading'),
      range('Collections shown (automatic)', 'limit', 1, 24, 4),
      range('Columns', 'columns', 2, 5, 4),
    ] },
    { title: 'Collections', fields: [
      { kind: 'picker', label: 'Choose collections', source: 'collections', hint: 'Pick which collections to show and their order. Leave empty to show them automatically. A collection\'s picture is set on the collection itself (Collections in the admin).', get: s => (Array.isArray(s.collectionIds) ? s.collectionIds : []), set: ids => ({ collectionIds: ids, sourceCollection: '' }) },
    ] },
    commonLayoutPanel,
  ]
}

// New arrivals / best sellers: heading, item count and the View all link are the
// settings those blocks read (their layout is fixed AliExpress-style markup).
function homeGridPanel(defaultHeading: string): PanelSchema[] {
  return [{ title: 'Content', fields: [text('Heading', 'heading', defaultHeading), range('Products shown', 'limit', 4, 20, 12), toggle('Show View all', 'showViewAll', true), select('Text alignment', 'textAlign', ['left','center','right'], 'left')] }, boxPanel]
}

function richTextPanels(): PanelSchema[] {
  return [
    { title: 'Content', fields: [
      text('Eyebrow', 'eyebrow'),
      text('Heading', 'heading'),
      textarea('Text', 'text'),
      text('Button label', 'buttonLabel'),
      text('Button URL', 'buttonUrl'),
    ] },
    commonLayoutPanel,
  ]
}

// Video has no real player -- the storefront only ever shows a static background
// image behind a decorative play icon -- and slideshow only ever displays its
// first Slide block's own image, never a top-level one. Video therefore offers
// exactly what it renders (eyebrow, heading, text, background image); an earlier
// version also showed Autoplay and Height controls that its renderer never read.
// Slideshow's real, working image editing lives in its Slides blocks.
function mediaPanels(type: 'video' | 'slideshow'): PanelSchema[] {
  if (type === 'video') {
    return [
      { title: 'Video', fields: [text('Eyebrow', 'eyebrow', 'VIDEO'), text('Heading', 'heading'), textarea('Text', 'text'), image('Background image', 'imageUrl', { w: 1600, h: 900, note: '16:9' })] },
      commonLayoutPanel,
    ]
  }
  return [
    { title: 'Slideshow', fields: [blocks('Slides', 'slide'), toggle('Autoplay', 'autoplay', true), range('Height', 'minHeight', 320, 860, 560)] },
    commonLayoutPanel,
  ]
}

// main_product and main_collection_grid used to share this panel, but they
// render completely different settings: MainProductSection (storefront-
// sections.tsx) only ever reads settings.shippingText, while the
// main_collection_grid branch there reads heading/columns/limit/showFilters
// -- neither reads showShipping, which is what this panel used to expose.
function mainProductPanel(): PanelSchema[] {
  return [{ title: 'Product page', fields: [
    textarea('Shipping & returns text', 'shippingText', 'Leave empty to show your free-delivery amount and a link to your Refund Policy.'),
  ] }]
}
function mainCollectionGridPanel(): PanelSchema[] {
  return [{ title: 'Template section', fields: [
    text('Heading', 'heading'),
    range('Columns', 'columns', 2, 6, 4),
    range('Product limit', 'limit', 1, 48, 24),
    toggle('Show filters', 'showFilters', true),
  ] }]
}

const collectionOptions = (empty: string) => ({ collections }: FieldCtx) => [{ value: '', label: empty }, ...collections.map((c: any) => ({ value: c.id, label: c.name }))]
const hideWhen = (label = 'Hide until the store has at least') => range(`${label} (products)`, 'minProducts', 1, 12, 4)

// Sections of the "market" storefront (components/market-sections.tsx).
const MARKET_PANELS: Record<string, () => PanelSchema[]> = {
  hero_slider: () => [
    { title: 'Slides', fields: [blocks('Slides', 'hero_slide')] },
    { title: 'Style', fields: [
      select('Layout', 'layout', [{ value: 'full', label: 'Full photo (text on the photo)' }, { value: 'split', label: 'Split (red text panel beside the photo)' }], 'full'),
      [range('Height on computers', 'height', 360, 760, 560, 10, 'px'), range('Height on phones', 'mobileHeight', 300, 640, 460, 10, 'px')],
      toggle('Change slides automatically', 'autoplay', true),
      range('Seconds per slide', 'speed', 3, 12, 5),
    ] },
  ],
  offer_banners: () => [{ title: 'Banners', fields: [blocks('Banners', 'offer')] }],
  product_tabs: () => [
    { title: 'Content', fields: [
      text('Heading', 'heading', "Today's deals"),
      text('Subheading', 'subheading'),
      [toggle('Deals tab (products with a compare-at price)', 'showDeals', true), text('Deals tab name', 'dealsLabel', 'Deals')],
      [toggle('Best sellers tab (shows "Popular" until the first sale)', 'showBest', true), text('Best sellers tab name', 'bestLabel', 'Best sellers')],
      [toggle('New tab', 'showNew', true), text('New tab name', 'newLabel', 'New')],
      range('Products shown', 'limit', 4, 20, 10),
      hideWhen(),
    ] },
  ],
  product_rail: () => [
    { title: 'Content', fields: [
      text('Heading', 'heading', 'Best sellers'),
      text('Subheading', 'subheading'),
      select('Products', 'source', [{ value: 'best', label: 'Best sellers (by real sales)' }, { value: 'new', label: 'Newest' }, { value: 'sale', label: 'On sale' }, { value: 'collection', label: 'From a collection' }], 'best'),
      { kind: 'select', label: 'Collection (when "From a collection")', options: collectionOptions('Choose a collection'), get: s => s.collection || '', set: value => ({ collection: value }) },
      toggle('Show #1, #2… on best sellers', 'showRank', true),
      text('Heading before the first sale', 'emptyHeading', 'Popular right now'),
      range('Products shown', 'limit', 4, 24, 12),
      hideWhen(),
    ] },
  ],
  category_spotlight: () => [
    { title: 'Collection', fields: [
      { kind: 'select', label: 'Collection', options: collectionOptions('Automatic (first with enough products)'), get: s => s.collection || '', set: value => ({ collection: value }) },
      text('Heading (empty = collection name)', 'heading'),
      range('Products shown', 'limit', 2, 8, 4),
      range('Hide until the collection has at least (products)', 'minProducts', 1, 8, 2),
    ] },
    { title: 'Banner', fields: [
      image('Banner image', 'imageUrl', { w: 700, h: 820, note: 'tall; if empty the collection image is used' }),
      text('Small label', 'kicker', 'Featured'),
      text('Banner heading', 'bannerHeading'),
      text('Button label', 'buttonLabel', 'Shop now'),
      select('Banner side', 'bannerPosition', [{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }], 'left'),
    ] },
  ],
  shop_by_price: () => [
    { title: 'Content', fields: [text('Heading', 'heading', 'Shop by price'), range('Products shown', 'limit', 4, 20, 10), range('Hide until the store has at least (products)', 'minProducts', 1, 12, 2)] },
    { title: 'Price ranges', fields: [blocks('Price ranges', 'price_band')] },
  ],
  recently_viewed: () => [
    { title: 'Content', fields: [text('Heading', 'heading', 'Recently viewed'), range('Products shown', 'limit', 2, 10, 6)] },
  ],
  bundles: () => [
    { title: 'Content', fields: [text('Heading', 'heading', 'Bundle & save'), text('Subheading', 'subheading'), range('Bundles shown', 'limit', 1, 9, 6)] },
  ],
}

const SECTION_PANELS: Record<string, () => PanelSchema[]> = {
  ...MARKET_PANELS,
  hero: () => [
    { title: 'Content', fields: [
      toggle('Show text overlay', 'showContent', true),
      text('Eyebrow', 'eyebrow'),
      text('Heading', 'heading'),
      textarea('Text', 'text'),
      [text('Button label', 'buttonLabel'), text('Button URL', 'buttonUrl'), text('Secondary label', 'secondaryLabel'), text('Secondary URL', 'secondaryUrl')],
    ] },
    { title: 'Media', fields: [
      { kind: 'image', label: 'Desktop image', recommended: { w: 1920, h: 840, note: 'wide banner, shown on screens wider than 750 px' }, get: s => s.desktopImageUrl || s.imageUrl, set: value => ({ desktopImageUrl: value }) },
      image('Mobile image', 'mobileImageUrl', { w: 800, h: 1000, note: 'portrait, shown on phones. If empty, the desktop image is used and may be cropped' }),
      text('Alt text', 'imageAlt'),
      [
        select('Image fit', 'imageFit', ['cover','contain','fill'], 'cover'),
        select('Overlay style', 'overlayStyle', ['none','solid','bottom-gradient','full-gradient'], 'bottom-gradient'),
        { kind: 'range', label: 'Overlay', min: 0, max: 100, get: s => Math.round(Number(s.overlay ?? .24) * 100), set: value => ({ overlay: value / 100 }) },
        text('Overlay color', 'overlayColor'),
      ],
      [range('Focal X', 'focalX', 0, 100, 50), range('Focal Y', 'focalY', 0, 100, 50)],
    ] },
    { title: 'Position & size', fields: [
      [
        select('Content position', 'contentPosition', ['top-left','top-center','top-right','center-left','center','center-right','bottom-left','bottom-center','bottom-right'], 'center-left'),
        select('Text alignment', 'textAlign', ['left','center','right'], 'left'),
        range('Content width', 'contentWidth', 320, 900, 620),
        range('Height (with "Fixed height" on)', 'minHeight', 360, 900, 640),
      ],
      // heightMode and imageHeightMode both default to "adapt" (the section sizes
      // itself to the image's own proportions) -- the Height field above only has
      // an effect once both are switched to "fixed", so expose that as one toggle
      // instead of two separate, easy-to-mismatch raw fields.
      { kind: 'toggle', label: 'Fixed height', get: s => s.heightMode === 'fixed', set: value => ({ heightMode: value ? 'fixed' : 'adapt', imageHeightMode: value ? 'fixed' : 'adapt' }) },
      toggle('Full bleed', 'fullBleed', true),
      toggle('Content box', 'contentBox', false),
      range('Corner radius', 'borderRadius', 0, 60, 0),
    ] },
  ],
  product_grid: () => productTypePanels(),
  product_carousel: () => productTypePanels(),
  featured_product: () => productTypePanels(),
  product_recommendations: () => productTypePanels(),
  collection_grid: () => collectionTypePanels(),
  collection_carousel: () => collectionTypePanels(),
  category_strip: () => [{ title: 'Content', fields: [text('Heading (new storefront)', 'heading', 'Shop by category'), range('Collections shown', 'limit', 4, 16, 12)] }, { title: 'Collections', fields: [
    { kind: 'picker', label: 'Choose collections', source: 'collections', hint: 'Leave empty to show collections automatically.', get: s => (Array.isArray(s.collectionIds) ? s.collectionIds : []), set: ids => ({ collectionIds: ids }) },
  ] }, boxPanel],
  flash_deals: () => [
    { title: 'Content', fields: [text('Heading', 'heading', 'Flash Deals'), range('Products shown (automatic)', 'limit', 4, 20, 12), toggle('Show View all', 'showViewAll', true), select('Text alignment', 'textAlign', ['left','center','right'], 'left')] },
    { title: 'Products', fields: [
      { kind: 'picker', label: 'Choose the products', source: 'products', hint: 'Pick the products for this flash sale, in the order you want. Leave empty to show every product on sale (compare-at price above price) automatically.', get: s => (Array.isArray(s.productIds) ? s.productIds : []), set: ids => ({ productIds: ids }) },
    ] },
    { title: 'Countdown', fields: [
      toggle('Show countdown', 'showCountdown', true),
      text('Timer label', 'countdownLabel', 'Ends in'),
      select('Timer runs until', 'countdownMode', [{ value: 'daily', label: 'Midnight, every day' }, { value: 'date', label: 'A specific date & time' }], 'daily'),
      text('End date & time', 'endDate', 'YYYY-MM-DDTHH:mm, e.g. 2026-12-31T23:59'),
    ] },
    boxPanel,
  ],
  new_arrivals: () => homeGridPanel('New Arrivals'),
  best_sellers: () => {
    const [content, ...rest] = homeGridPanel('Best Sellers')
    return [{ ...content, fields: [...content.fields, select('If nothing has sold yet', 'whenEmpty', [{ value: 'newest', label: 'Show newest products' }, { value: 'hide', label: 'Hide the section' }], 'newest')] }, ...rest]
  },
  image_with_text: () => [
    { title: 'Content', fields: [
      text('Eyebrow', 'eyebrow'),
      text('Heading', 'heading'),
      textarea('Text', 'text'),
      [text('Button label', 'buttonLabel'), text('Button URL', 'buttonUrl')],
    ] },
    { title: 'Media & layout', fields: [
      image('Image', 'imageUrl', { w: 1200, h: 1000, note: 'shown beside the text' }),
      text('Image alt text', 'imageAlt'),
      select('Image position', 'layout', ['image-left','image-right'], 'image-right'),
    ] },
    commonLayoutPanel,
  ],
  promo_grid: () => [
    { title: 'Content', fields: [text('Eyebrow', 'eyebrow', 'FEATURED'), text('Heading', 'heading'), range('Columns', 'columns', 2, 4, 3)] },
    { title: 'Promo cards', fields: [blocks('Promo cards', 'promo')] },
    commonLayoutPanel,
  ],
  testimonials: () => [
    { title: 'Content', fields: [text('Eyebrow', 'eyebrow', 'REVIEWS'), text('Heading', 'heading'), textarea('Subheading', 'subheading'), range('Columns', 'columns', 1, 3, 3)] },
    { title: 'Testimonials', fields: [blocks('Testimonials', 'quote')] },
    commonLayoutPanel,
  ],
  newsletter: () => [
    { title: 'Content', fields: [text('Eyebrow', 'eyebrow', 'NEWSLETTER'), text('Heading', 'heading'), textarea('Text', 'text'), text('Button label', 'buttonLabel'), text('Email placeholder', 'placeholder', 'Email address'), text('Success message', 'successMessage', 'Thanks for subscribing!')] },
    { title: 'Appearance', fields: [select('Background', 'background', ['primary','secondary','surface','dark'], 'primary'), select('Text alignment', 'textAlign', ['left','center','right'], 'left'), range('Spacing', 'spacing', 0, 160, 72)] },
    boxPanel,
  ],
  rich_text: () => richTextPanels(),
  // Not richTextPanels() -- that panel's Button label/URL fields are dead here:
  // storefront-sections.tsx's main_collection_banner branch never renders a
  // button, only heading/text/image.
  main_collection_banner: () => [
    { title: 'Content', fields: [text('Eyebrow', 'eyebrow'), text('Heading', 'heading'), textarea('Text', 'text')] },
    { title: 'Media', fields: [image('Image', 'imageUrl', { w: 1920, h: 600, note: 'wide banner' })] },
  ],
  announcement_strip: () => [
    { title: 'Messages', fields: [blocks('Messages', 'message')] },
    { title: 'Colors', fields: [[color('Background', 'backgroundColor', '#191512'), color('Text', 'textColor', '#ffffff')]] },
    { title: 'Layout', fields: [select('Text alignment', 'textAlign', ['center','left','right'], 'center')] },
  ],
  order_steps: () => [
    { title: 'Content', fields: [text('Heading', 'heading'), text('Subheading', 'subheading')] },
    { title: 'Steps', fields: [blocks('Steps', 'step')] },
    { title: 'WhatsApp button', fields: [
      text('Button label (empty hides the button)', 'whatsappLabel'),
      textarea('Message it starts with', 'whatsappMessage'),
    ] },
  ],
  trust_strip: () => [
    { title: 'Items', fields: [blocks('Items', 'trust_item')] },
    { title: 'Layout', fields: [select('Text alignment', 'textAlign', ['center','left','right'], 'center')] },
    boxPanel,
  ],
  trust_badges: () => [
    { title: 'Badges', fields: [blocks('Badges', 'badge')] },
    commonLayoutPanel,
  ],
  countdown: () => [
    { title: 'Content', fields: [
      text('Eyebrow', 'eyebrow'),
      text('Heading', 'heading'),
      textarea('Text', 'text'),
      [text('Button label', 'buttonLabel'), text('Button URL', 'buttonUrl')],
    ] },
    { title: 'Countdown', fields: [
      text('End date & time', 'endDate', 'YYYY-MM-DDTHH:mm, e.g. 2026-12-31T23:59'),
    ] },
    { title: 'Deal products (optional)', fields: [
      { kind: 'select', label: 'Collection', options: ({ collections }) => [{ value: '', label: 'All products' }, ...collections.map(c => ({ value: c.slug || c.id, label: c.name }))], get: s => s.collection || '', set: value => ({ collection: value }) },
      range('Number of products', 'limit', 0, 12, 0),
    ] },
    commonLayoutPanel,
  ],
  stats: () => [
    { title: 'Content', fields: [text('Eyebrow', 'eyebrow', 'BY THE NUMBERS'), text('Heading', 'heading'), range('Columns', 'columns', 2, 6, 4)] },
    { title: 'Stats', fields: [blocks('Stats', 'stat')] },
    commonLayoutPanel,
  ],
  social_grid: () => [
    { title: 'Content', fields: [text('Heading', 'heading'), text('Handle / label', 'handle'), range('Columns', 'columns', 3, 6, 5)] },
    { title: 'Photos', fields: [blocks('Photos', 'photo')] },
    commonLayoutPanel,
  ],
  multicolumn: () => [
    { title: 'Content', fields: [text('Eyebrow', 'eyebrow', 'BENEFITS'), text('Heading', 'heading'), range('Columns', 'columns', 2, 4, 3)] },
    { title: 'Columns', fields: [blocks('Columns', 'column')] },
    commonLayoutPanel,
  ],
  faq: () => [
    { title: 'Content', fields: [text('Eyebrow', 'eyebrow', 'FAQ'), text('Heading', 'heading')] },
    { title: 'Questions', fields: [blocks('Questions', 'question')] },
    commonLayoutPanel,
  ],
  logo_list: () => [
    { title: 'Logos', fields: [blocks('Logos', 'logo')] },
    commonLayoutPanel,
  ],
  announcement: () => [
    { title: 'Announcement', fields: [
      toggle('Enabled', 'enabled', true),
      select('Position', 'position', ['above','below'], 'above'),
      [range('Height', 'height', 28, 72, 40), range('Rotation speed (sec)', 'speed', 1, 15, 6)],
      [toggle('Autoplay', 'autoplay', true), toggle('Dismissible', 'dismissible', true)],
      [toggle('Show icon', 'showIcon', false), select('Icon', 'icon', ['spark','truck','tag','gift','clock','megaphone'], 'spark')],
      toggle('Uppercase', 'uppercase', false),
    ] },
    { title: 'Messages', fields: [blocks('Messages', 'message')] },
  ],
  // Style, Mega menu and Navigation spacing used to live here too, but
  // components/store-nav-fixed.tsx (the actual live header) never reads
  // style/megaMenu/navSpacing at all. Wishlist/transparency toggles that ARE
  // read live are on the Theme settings -> Header category instead, since
  // they're global header behavior (theme.header), not per-template.
  header: () => [
    { title: 'Header', fields: [
      toggle('Sticky', 'sticky', true),
      toggle('Search', 'showSearch', true),
      toggle('Account', 'showAccount', true),
      toggle('Cart', 'showCart', true),
      range('Logo width', 'logoWidth', 80, 260, 160),
    ] },
  ],
  // Empty, not omitted: omitting the key here falls back to commonLayoutPanel,
  // which is just as dead for footer as a dedicated panel would be --
  // components/footer.tsx has its own fixed dark background. Footer's real
  // controls live on the Theme settings -> Footer category (theme.footer).
  footer: () => [],
  video: () => mediaPanels('video'),
  slideshow: () => mediaPanels('slideshow'),
  main_product: () => mainProductPanel(),
  main_collection_grid: () => mainCollectionGridPanel(),
}

// Choose specific products or collections, in the order they should appear. Empty means
// "automatic" (the section picks for itself), so existing sections keep working unchanged.
type PickerItem = { id: string; label: string; sub?: string; image?: string; editHref?: string }
function pickerItems(source: 'products' | 'collections', ctx: FieldCtx): PickerItem[] {
  if (source === 'products') {
    return ctx.products.map((p: any) => ({ id: String(p.id), label: p.name || 'Product', sub: p.sku || undefined, image: (p.images || [])[0]?.url || '', editHref: p.id ? `/admin/products/${p.id}` : undefined }))
  }
  return ctx.collections.map((c: any) => ({ id: String(c.id), label: c.name || 'Collection', sub: (() => { const count = c._count?.products ?? (Array.isArray(c.products) ? c.products.length : undefined); return count === undefined ? undefined : `${count} product${count === 1 ? '' : 's'}` })(), image: c.imageUrl || '', editHref: c.id ? `/admin/collections/${c.id}` : undefined }))
}
export function ItemPicker({ label, hint, source, items, value, onChange, loadError }: { label: string; hint?: string; source: 'products' | 'collections'; items: PickerItem[]; value: string[]; onChange: (ids: string[]) => void; loadError?: string }) {
  const [query, setQuery] = useState('')
  const noun = source === 'products' ? 'product' : 'collection'
  const byId = new Map(items.map(item => [item.id, item]))
  // Ids that no longer exist (a deleted collection) are dropped from the view; they are
  // cleared the next time the merchant changes the selection.
  const chosen = value.map(id => byId.get(id)).filter((item): item is PickerItem => !!item)
  const available = items.filter(item => !value.includes(item.id) && (!query.trim() || `${item.label} ${item.sub || ''}`.toLowerCase().includes(query.trim().toLowerCase())))
  const move = (index: number, delta: number) => {
    const next = chosen.map(item => item.id)
    const target = index + delta
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange(next)
  }
  const thumb = (item: PickerItem) => (item.image ? <img src={item.image} alt="" loading="lazy" /> : <span className="themePickerNoImage" title="No image yet">{noun === 'collection' ? '?' : ''}</span>)
  return (
    <div className="themeInspectorField themePicker">
      <span>{label}</span>
      {hint && <small className="themePickerHint">{hint}</small>}
      {chosen.length === 0 ? (
        <div className="themePickerAuto">Automatic: the section chooses {noun}s for you. Add some below to pick them yourself.</div>
      ) : (
        <ul className="themePickerChosen">
          {chosen.map((item, index) => (
            <li key={item.id}>
              {thumb(item)}
              <div><strong>{item.label}</strong>{item.sub && <em>{item.sub}</em>}{!item.image && noun === 'collection' && item.editHref && <a href={item.editHref} target="_blank" rel="noreferrer">No image: add one</a>}</div>
              <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
              <button type="button" aria-label="Move down" disabled={index === chosen.length - 1} onClick={() => move(index, 1)}>↓</button>
              <button type="button" aria-label={`Remove ${item.label}`} onClick={() => onChange(chosen.filter(other => other.id !== item.id).map(other => other.id))}><X size={13} /></button>
            </li>
          ))}
        </ul>
      )}
      {chosen.length > 0 && <button type="button" className="themePickerClear" onClick={() => onChange([])}>Clear selection (back to automatic)</button>}
      {items.length === 0 ? (
        loadError ? (
          <div className="themePickerAuto themePickerError">Couldn't load your {noun}s ({loadError}). Reload the editor to try again. {value.length > 0 && 'Your current selection is kept.'}</div>
        ) : (
          <div className="themePickerAuto">No active {noun}s yet. Add some in the admin first.</div>
        )
      ) : (
        <>
          {items.length > 6 && <input type="search" placeholder={`Search ${noun}s…`} value={query} onChange={event => setQuery(event.target.value)} />}
          <ul className="themePickerList">
            {available.slice(0, 40).map(item => (
              <li key={item.id}>
                <button type="button" onClick={() => onChange([...chosen.map(other => other.id), item.id])}>
                  {thumb(item)}
                  <div><strong>{item.label}</strong>{item.sub && <em>{item.sub}</em>}</div>
                  <Plus size={14} />
                </button>
              </li>
            ))}
            {available.length === 0 && <li className="themePickerEmpty">{value.length ? `All ${noun}s are selected.` : `No ${noun}s match.`}</li>}
          </ul>
        </>
      )}
    </div>
  )
}

export function renderField(schema: FieldSchema, ctx: FieldCtx, set: (patch: Record<string, any>) => void): React.ReactNode {
  const { s } = ctx
  // Arabic editing: each text box edits its Arabic version, the English shown as the hint.
  // Links, numbers and settings stay shared by both languages.
  if (ctx.lang === 'ar' && (schema.kind === 'text' || schema.kind === 'textarea') && schema.name && isTranslatableKey(schema.name)) {
    const key = `${schema.name}Ar`
    const Box = schema.kind === 'text' ? Field : TextArea
    return <Box key={key} label={`${schema.label} (Arabic)`} placeholder={String(s[schema.name] || schema.placeholder || '')} value={s[key]} onChange={value => set({ [key]: value })} />
  }
  if (ctx.lang === 'ar' && schema.kind === 'deliveryAreas') {
    return <TextArea key="areasAr" label={`${schema.label} (Arabic, one "Area | time" per line)`} placeholder={String(s.areas || '')} value={s.areasAr} onChange={value => set({ areasAr: value })} />
  }
  switch (schema.kind) {
    case 'text':
      return <Field key={schema.label} label={schema.label} placeholder={schema.placeholder} value={schema.get(s)} onChange={value => set(schema.set(value))} />
    case 'image':
      return <ImageField key={schema.label} label={schema.label} value={schema.get(s)} recommended={schema.recommended} onChange={value => set(schema.set(value))} />
    case 'textarea':
      return <TextArea key={schema.label} label={schema.label} placeholder={schema.placeholder} value={schema.get(s)} onChange={value => set(schema.set(value))} />
    case 'select': {
      const options = typeof schema.options === 'function' ? schema.options(ctx) : schema.options
      return <Select key={schema.label} label={schema.label} value={schema.get(s)} options={options} onChange={value => set(schema.set(value))} />
    }
    case 'toggle':
      return <Toggle key={schema.label} label={schema.label} value={schema.get(s)} onChange={value => set(schema.set(value))} />
    case 'range':
      return <Range key={schema.label} label={schema.label} min={schema.min} max={schema.max} step={schema.step} unit={schema.unit} value={schema.get(s)} onChange={value => set(schema.set(value))} />
    case 'color':
      return <ColorField key={schema.label} label={schema.label} value={schema.get(s)} swatches={ctx.swatches} allowDefault={schema.allowDefault} onChange={value => set(schema.set(value))} />
    case 'picker':
      return <ItemPicker key={schema.label} label={schema.label} hint={schema.hint} source={schema.source} items={pickerItems(schema.source, ctx)} value={schema.get(s)} onChange={ids => set(schema.set(ids))} loadError={ctx.loadError} />
    case 'blocks':
      return null
    case 'contrast':
      return <ContrastReadout key="contrast" colors={ctx.s} />
    case 'deliveryAreas':
      return <DeliveryAreasField key={schema.label} label={schema.label} value={schema.get(s)} onChange={value => set(schema.set(value))} />
  }
}

export function renderPanel(panel: PanelSchema, ctx: FieldCtx, set: (patch: Record<string, any>) => void, section?: Section, onUpdateBlocks?: (blocks: any[]) => void) {
  return (
    <SectionPanel key={panel.title} title={panel.title}>
      {panel.fields.map((entry, index) => {
        if (Array.isArray(entry)) {
          return <div className="themeInspectorGrid" key={index}>{entry.map(field => renderField(field, ctx, set))}</div>
        }
        if (entry.kind === 'blocks') {
          return section && onUpdateBlocks ? <BlocksEditor key={entry.label} section={section} type={entry.blockType} onUpdateBlocks={onUpdateBlocks} lang={ctx.lang} /> : null
        }
        return renderField(entry, ctx, set)
      })}
    </SectionPanel>
  )
}

// The Design tab of a section: its own background and text colour (lib/section-colors.ts).
// Sections without a band of their own say where their colours are set instead.
const COLOR_ELSEWHERE: Record<string, string> = {
  announcement_strip: 'This strip has its own Background and Text colours in the Content tab.',
  announcement: 'The announcement bar colours are in Theme settings > Colors.',
  header: 'The header colours are in Theme settings > Colors.',
  footer: 'The footer colours are in Theme settings > Footer.',
}
export function SectionDesign({ section, swatches, onUpdate }: { section: Section; swatches?: string[]; onUpdate: (patch: Record<string, any>) => void }) {
  const s = section.settings || {}
  if (NO_SECTION_COLORS.has(section.type)) {
    return <SectionPanel title="Colours"><p className="themeInspectorNote">{COLOR_ELSEWHERE[section.type] || 'This section is covered by its photo, so it has no background colour. Change the photo or the slide texts in the Content tab.'}</p></SectionPanel>
  }
  const bg = isHexColor(s.sectionBg) ? s.sectionBg : ''
  const fg = isHexColor(s.sectionText) ? s.sectionText : ''
  const shownText = fg || (bg ? readableTextOn(bg) : '')
  const hard = bg && shownText && contrastRatio(bg, shownText) < 4.5
  return (
    <SectionPanel title="Colours">
      <ColorField label="Background" value={bg} swatches={swatches} allowDefault onChange={value => onUpdate({ sectionBg: value })} />
      <ColorField label="Headings and links" value={fg} swatches={swatches} allowDefault onChange={value => onUpdate({ sectionText: value })} />
      <p className="themeInspectorNote">{bg && !fg ? 'Default text: white or black, whichever is easier to read on this background. ' : ''}Product cards keep their white background.</p>
      {hard && <p className="themeInspectorNote isWarn" role="status">These two colours are hard to read together. Pick a darker or lighter one.</p>}
    </SectionPanel>
  )
}

export default function SectionInspector({ section, products, collections, loadError, onUpdate, onUpdateBlocks, lang = 'en' }: Props) {
  const s = section.settings || {}
  const ctx: FieldCtx = { s, products, collections, loadError, lang }
  const set = (patch: Record<string, any>) => onUpdate(patch)
  const panels = (SECTION_PANELS[section.type] || (() => [commonLayoutPanel]))()
  return (
    <div className="themeInspector">
      {panels.map(panel => renderPanel(panel, ctx, set, section, onUpdateBlocks))}
    </div>
  )
}
