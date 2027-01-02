import './admin-overhaul.css'
import './admin-glass.css'
import './admin-midnight.css'
import './admin-motion.css'
import './admin-brand.css'
import { unreadTotal } from '@/lib/team-chat/server'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { redirect } from 'next/navigation'
import AdminNav from '@/components/admin-nav'
import { navPinsKey, parsePins, visibleActions, visibleAreas } from '@/lib/admin-areas'
import { parseSavedViews, savedViewsKey } from '@/lib/admin-saved-views'
import { SavedViewsProvider } from '@/components/admin-saved-views'
import { ToastProvider } from '@/components/admin-toast'
import { AdminAppearanceProvider } from '@/components/admin-appearance'
import { appearanceSettingKey, parseAppearance } from '@/lib/admin-appearance'
import { ConfirmProvider } from '@/components/admin-confirm'
import { ReauthProvider } from '@/components/admin-reauth'
import { getThemeState } from '@/lib/theme'
import { adminBrandCss } from '@/lib/admin-accent'
import { db } from '@/lib/prisma'
import { OrderStatus } from '@prisma/client'
import { builtInRoleName } from '@/lib/permission-groups'
import { getStaffRoles } from '@/lib/staff-roles'
import TeamNotices from '@/components/team-notices'
import { getNotices } from '@/lib/team-notices-server'
import { activeNotices, noticeAge } from '@/lib/team-notices'

// The areas, sections and pages of the admin live in lib/admin-areas.ts (docs/admin-redesign-2026-12.md).

/*
 * Design tokens and shared page-content rules (cards, buttons, tables, the shell's
 * own min-height/flex box) live in ./admin-overhaul.css. The nav itself - top bar,
 * dropdowns, mobile drawer, search - lives entirely in components/admin-nav.tsx and
 * its CSS module, not here. Keep only page-specific rules in this string.
 */
const adminCss = `
body:has(.adminShell) > .nav, body:has(.adminShell) .nav { display:none !important; }
body:has(.adminShell) .catalogStats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin:0 0 16px; }
body:has(.adminShell) .statCard { appearance:none; width:100%; padding:16px 18px; border:1px solid var(--admin-border); border-radius:14px; background:var(--admin-surface); text-align:left; cursor:pointer; box-shadow:0 1px 2px rgba(0,0,0,.03); transition:border .15s ease,box-shadow .15s ease,transform .15s ease; }
body:has(.adminShell) .statCard:hover { border-color:#cfcfc8; box-shadow:0 5px 18px rgba(0,0,0,.05); transform:translateY(-1px); }
body:has(.adminShell) .statCard.active { border-color:var(--admin-ink); box-shadow:0 0 0 1px var(--admin-ink) inset; }
body:has(.adminShell) .statCard span { display:block; font-size:12px; }
body:has(.adminShell) .statCard strong { display:block; margin-top:6px; font-size:25px; line-height:1; letter-spacing:-.03em; }
body:has(.adminShell) .catalogToolbar { display:grid; grid-template-columns:minmax(320px,1.4fr) auto minmax(300px,.9fr); gap:10px; align-items:center; padding:12px; margin-bottom:14px; border-radius:15px; overflow:visible; box-shadow:0 1px 2px rgba(0,0,0,.02); }
body:has(.adminShell) .productSearch { max-width:none; height:44px; border-radius:10px; }
body:has(.adminShell) .catalogFilters { display:grid; grid-template-columns:1fr 1fr auto; gap:10px; align-items:center; }
body:has(.adminShell) .catalogFilters .input { min-width:0; }
body:has(.adminShell) .catalogToolbar .btn { min-height:44px; }
body:has(.adminShell) .productTableCard { border-radius:15px; box-shadow:0 1px 2px rgba(0,0,0,.03); }
body:has(.adminShell) .tableTopline { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:12px 16px; border-bottom:1px solid var(--admin-border-soft); }
body:has(.adminShell) .tableTopline .input.compact { height:34px; min-width:74px; }
body:has(.adminShell) .productTable { min-width:980px; }
body:has(.adminShell) .productTable th { background:color-mix(in srgb, var(--admin-ink) 2.5%, var(--admin-surface)); padding:12px 14px; font-size:11px; text-transform:uppercase; letter-spacing:.06em; border-bottom:1px solid var(--admin-border); }
body:has(.adminShell) .productTable td { padding:13px 14px; height:68px; vertical-align:middle; }
body:has(.adminShell) .productTable tbody tr:hover { background:color-mix(in srgb, var(--admin-ink) 2.5%, var(--admin-surface)); }
body:has(.adminShell) .productTable tbody tr.selectedRow { background:color-mix(in srgb, var(--admin-ink) 6%, var(--admin-surface)); }
body:has(.adminShell) .productListName { min-width:280px; }
body:has(.adminShell) .statusPill { padding:6px 9px; border:1px solid transparent; }
body:has(.adminShell) .table .iconBtn { width:34px; height:34px; border-radius:9px; }
body:has(.adminShell) .catalogPagination { display:flex; align-items:center; justify-content:space-between; padding:12px 16px; border-top:1px solid var(--admin-border-soft); }
body:has(.adminShell) .alert { margin-bottom:12px; }
body:has(.adminShell) .btn { box-shadow:0 1px 1px rgba(0,0,0,.04); transition:transform .15s ease,box-shadow .15s ease; }
body:has(.adminShell) .btn:hover:not(:disabled) { transform:translateY(-1px); box-shadow:0 5px 14px rgba(0,0,0,.08); }
body:has(.adminShell) .btn:disabled { opacity:.55; cursor:not-allowed; }
body:has(.adminShell) .input:focus, body:has(.adminShell) .textarea:focus { outline:none; border-color:#8e8e87; box-shadow:0 0 0 3px rgba(23,23,23,.06); }
.opsTabs{display:flex;gap:4px;overflow:auto;padding:4px;margin-bottom:16px;border:1px solid var(--admin-border);background:var(--admin-surface);border-radius:12px}.opsTabs button{border:0;background:transparent;padding:10px 14px;border-radius:8px;font:inherit;font-weight:600;color:#6a6a64;white-space:nowrap;cursor:pointer}.opsTabs button.active{background:var(--admin-ink);color:var(--admin-surface)}
/* Still consumed by components/shipping-admin-pro.tsx's zone-rate editor (not yet migrated onto a CSS Module) - do not remove until that page is componentized too. */
.opsPanel{padding:20px}.opsList{display:grid;gap:8px;margin-top:16px}.opsRow{display:grid;grid-template-columns:minmax(0,1.5fr) auto minmax(100px,.8fr);align-items:center;gap:12px;padding:11px 12px;background:#fafaf8;border:1px solid #ecece7;border-radius:10px;font-size:13px}
@media(max-width:1100px){body:has(.adminShell) .catalogToolbar{grid-template-columns:1fr}}
@media(max-width:760px){.catalogStats{grid-template-columns:repeat(2,1fr) !important}.catalogToolbar{grid-template-columns:1fr !important}.catalogFilters{grid-template-columns:1fr !important}.productTableCard{overflow:auto}.productTable{min-width:860px}}
`

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()
  // Customer accounts sign in on the storefront; the admin is for staff only.
  if (!user || user.role === 'CUSTOMER') redirect('/admin/login')
  // The areas this person may open, in the order that suits their job (lib/admin-areas.ts).
  const areas = visibleAreas(p => hasPermission(user, p), user.role, !!user.staffRoleId)
  // Search actions this person may run, and their pinned pages (saved on their account, every device).
  const actions = visibleActions(p => hasPermission(user, p))
  const [pinSetting, viewsSetting] = await Promise.all([navPinsKey(user.id), savedViewsKey(user.id)].map(key => db.setting.findUnique({ where: { key } }).catch(() => null)))
  const pinned = parsePins(pinSetting?.value)
  // Their saved views of list pages (lib/admin-saved-views.ts), also on their account.
  const savedViews = parseSavedViews(viewsSetting?.value)
  // The admin's accent follows the store's published Primary colour (see lib/admin-accent.ts).
  // If the theme can't be read, the admin keeps its default accent.
  const theme = await getThemeState().then(state => state.theme).catch(() => null)
  const brandCss = theme ? adminBrandCss(theme.colors) : ''
  const brand = { name: theme?.brandName || 'Control Center', logoUrl: theme?.logoUrl || undefined, logoDarkUrl: theme?.logoUrlDark || undefined, iconUrl: theme?.faviconUrl || undefined }
  // Badge on Orders in the sidebar and phone tab bar: orders still waiting to ship.
  const ordersToFulfill = hasPermission(user, 'orders.view')
    ? await db.order.count({ where: { status: { in: [OrderStatus.PENDING, OrderStatus.CONFIRMED, OrderStatus.PROCESSING] } } }).catch(() => 0)
    : 0
  // Badge on Team chat: messages from others this person hasn't read (lib/team-chat/server.ts).
  const teamChatUnread = await unreadTotal(user.id).catch(() => 0)
  // The team notice board: staff only, and never allowed to break a page.
  const now = new Date()
  const notices = activeNotices(await getNotices().catch(() => []), now).map(n => ({ id: n.id, text: n.text, authorName: n.authorName, age: noticeAge(n.createdAt, now) }))
  // This staff member's own appearance (Admin › Appearance): theme and Liquid Glass level, saved per person.
  const appearance = parseAppearance((await db.setting.findUnique({ where: { key: appearanceSettingKey(user.id) } }).catch(() => null))?.value)
  const roleLabel = user.staffRoleId ? (await getStaffRoles().catch(() => [])).find(r => r.id === user.staffRoleId)?.name || 'Staff' : builtInRoleName(user.role)

  return <>
    <style dangerouslySetInnerHTML={{__html:adminCss}} />
    {brandCss && <style dangerouslySetInnerHTML={{__html:brandCss}} />}
    <div className="adminShell">
      <AdminAppearanceProvider initial={appearance}>
      <ToastProvider>
        <ConfirmProvider>
          <SavedViewsProvider initial={savedViews}>
          <AdminNav areas={areas} actions={actions} initialPinned={pinned} brand={brand} ordersToFulfill={ordersToFulfill} teamChatUnread={teamChatUnread} banner={<TeamNotices notices={notices} />} name={user.name} email={user.email} role={roleLabel} avatarUrl={user.avatarUrl ?? null} vapidPublicKey={process.env.VAPID_PUBLIC_KEY || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY}>
            <ReauthProvider>{children}</ReauthProvider>
          </AdminNav>
          </SavedViewsProvider>
        </ConfirmProvider>
      </ToastProvider>
      </AdminAppearanceProvider>
    </div>
  </>
}
