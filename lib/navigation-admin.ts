import { db } from '@/lib/prisma'
import { defaultNavigation, getThemeEditorState } from '@/lib/theme'
import { MAX_MENU_DEPTH, depthOf, menuProblems, normalizeMenu, pageLinks, type MenuItem } from '@/lib/menu-editor'

// The store's top menu for the staff app (app/api/mobile/v1/navigation): the same list Admin > Online store >
// Navigation edits, saved to the same draft and put live by the same Publish (app/api/admin/theme/publish).

export const MAX_MENU_ITEMS = 300
const text = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)

export async function navigationForApp() {
  const [state, collections, pages, rows] = await Promise.all([
    getThemeEditorState(),
    db.collection.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, slug: true } }),
    db.page.findMany({ orderBy: { title: 'asc' }, select: { title: true, handle: true, status: true }, take: 500 }),
    db.setting.findMany({ where: { key: { in: ['theme.draft', 'theme.config', 'theme.draft.sections', 'theme.sections'] } }, select: { key: true, value: true } }),
  ])
  const items = normalizeMenu((Array.isArray(state.navigation) ? state.navigation : defaultNavigation) as MenuItem[])
  const value = (key: string) => rows.find(r => r.key === key)?.value
  // Unpublished design changes besides the menu (made in the theme editor): Publish puts those live too.
  const otherChanges = state.draft && (value('theme.draft') !== value('theme.config') || (value('theme.draft.sections') != null && value('theme.draft.sections') !== value('theme.sections')))
  return {
    items,
    collections,
    links: pageLinks(pages),
    problems: menuProblems(items, collections, pages),
    draft: state.draft,
    otherChanges: Boolean(otherChanges),
    // The staff app (android-admin) still reads this: the store's dropdown has no headings or picture tiles.
    grouped: false,
    maxDepth: MAX_MENU_DEPTH,
  }
}

// Cleans what the app sent: known fields only, no circles, at most MAX_MENU_DEPTH levels. Like the web editor's
// Save, a picture with no image is left out and an item with no name is saved as "Untitled".
export function cleanMenu(raw: unknown): { ok: true; items: MenuItem[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: 'The menu is missing.' }
  if (raw.length > MAX_MENU_ITEMS) return { ok: false, error: `A menu can have up to ${MAX_MENU_ITEMS} items.` }
  const seen = new Set<string>()
  const items: MenuItem[] = []
  for (const r of raw as Record<string, unknown>[]) {
    const id = text(r?.id, 64)
    if (!id || seen.has(id)) return { ok: false, error: 'Two menu items have the same id.' }
    seen.add(id)
    const imageUrl = r?.imageUrl == null ? null : text(r.imageUrl, 2000)
    if (imageUrl === '') continue
    items.push({
      id,
      label: text(r?.label, 80) || 'Untitled',
      labelAr: text(r?.labelAr, 80) || null,
      url: text(r?.url, 2000) || '#',
      type: r?.type === 'collection' ? 'collection' : 'custom',
      parentId: text(r?.parentId, 64) || null,
      resourceId: text(r?.resourceId, 64) || null,
      group: text(r?.group, 60) || null,
      imageUrl,
    })
  }
  const menu = normalizeMenu(items)
  // A parent chain that loops back would hide items forever; and the store shows three levels at most.
  for (const item of menu) {
    let current: MenuItem | undefined = item
    const chain = new Set<string>()
    while (current?.parentId) {
      if (chain.has(current.id)) return { ok: false, error: 'A menu item is placed under itself.' }
      chain.add(current.id)
      current = menu.find(x => x.id === current!.parentId)
    }
    if (depthOf(menu, item.id) >= MAX_MENU_DEPTH) return { ok: false, error: `Menus go ${MAX_MENU_DEPTH} levels deep at most.` }
  }
  return { ok: true, items: menu }
}

// Saves the menu as the draft. Publish needs a design draft too (app/api/admin/theme/publish): when there is none, the
// live design is copied into it unchanged, so publishing changes the menu and nothing else.
export async function saveMenuDraft(items: MenuItem[]) {
  const rows = await db.setting.findMany({ where: { key: { in: ['theme.draft', 'theme.config', 'theme.sections'] } }, select: { key: true, value: true } })
  const value = (key: string) => rows.find(r => r.key === key)?.value
  const writes = [db.setting.upsert({ where: { key: 'navigation.draft' }, create: { key: 'navigation.draft', value: JSON.stringify(items) }, update: { value: JSON.stringify(items) } })]
  if (value('theme.draft') == null) {
    const state = value('theme.config') == null ? await getThemeEditorState() : null
    const theme = value('theme.config') ?? JSON.stringify(state!.theme)
    const sections = value('theme.sections') ?? (state ? JSON.stringify(state.sections) : null)
    writes.push(db.setting.upsert({ where: { key: 'theme.draft' }, create: { key: 'theme.draft', value: theme }, update: { value: theme } }))
    if (sections != null) writes.push(db.setting.upsert({ where: { key: 'theme.draft.sections' }, create: { key: 'theme.draft.sections', value: sections }, update: { value: sections } }))
  }
  await db.$transaction(writes)
}

