import './admin-overhaul.css'
import './admin-glass.css'
import { unreadTotal } from '@/lib/team-chat/server'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission, type Permission } from '@/lib/permissions'
import { redirect } from 'next/navigation'
import AdminNav, { type AdminSidebarGroup } from '@/components/admin-nav'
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

const groups: AdminSidebarGroup[] = [
  { id: 'home', label: 'Home', items: [
    { href: '/admin', label: 'Dashboard', permission: 'dashboard.view', icon: 'dashboard' },
    { href: '/admin/notices', label: 'Team notices', permission: 'notices.manage', icon: 'notices' },
    // Every staff member (no permission needed): app/admin/team-chat.
    { href: '/admin/team-chat', label: 'Team chat', permission: 'staff', icon: 'teamChat' },
    { href: '/admin/staff-time', label: 'Staff time', permission: 'staff', icon: 'staffTime' },
  ]},
  { id: 'orders', label: 'Orders', moreLabel: 'Advanced', items: [
    { href: '/admin/orders', label: 'Orders', permission: 'orders.view', icon: 'orders' },
    { href: '/admin/orders/drivers', label: 'Drivers', permission: 'orders.view', icon: 'drivers' },
    { href: '/admin/returns', label: 'Returns', permission: 'returns.view', icon: 'returns' },
    { href: '/admin/draft-orders', label: 'Draft orders', permission: 'draftOrders.view', icon: 'draftOrders', more: true },
    { href: '/admin/pos', label: 'POS', permission: 'settings.view', icon: 'draftOrders', more: true },
    { href: '/admin/order-edits', label: 'Order edits', permission: 'orderEdits.view', icon: 'orderEdits', more: true },
  ]},
  { id: 'products', label: 'Products', moreLabel: 'Stock tools', items: [
    { href: '/admin/products', label: 'Products', permission: 'products.view', icon: 'products' },
    { href: '/admin/collections', label: 'Collections', permission: 'collections.view', icon: 'collections' },
    { href: '/admin/inventory', label: 'Inventory', permission: 'inventory.view', icon: 'inventory' },
    { href: '/admin/inventory/reorder', label: 'What to reorder', permission: 'inventory.view', icon: 'reorder' },
    { href: '/admin/products/prices', label: 'Change prices', permission: 'products.manage', icon: 'prices' },
    { href: '/admin/inventory/count', label: 'Stock count', permission: 'inventory.view', icon: 'stockCount', more: true },
    { href: '/admin/inventory/stock-takes', label: 'Stock takes', permission: 'inventory.view', icon: 'stockTakes', more: true },
    { href: '/admin/inventory/expiry', label: 'Batches & expiry', permission: 'inventory.view', icon: 'expiry', more: true },
    { href: '/admin/inventory/labels', label: 'Barcode stickers', permission: 'inventory.view', icon: 'labels', more: true },
    { href: '/admin/inventory/suppliers', label: 'Suppliers', permission: 'inventory.view', icon: 'suppliers', more: true },
    { href: '/admin/purchase-orders', label: 'Purchase orders', permission: 'purchaseOrders.view', icon: 'purchaseOrders', more: true },
    { href: '/admin/inventory/transfers', label: 'Transfers', permission: 'transfers.view', icon: 'transfers', more: true },
    { href: '/admin/operations', label: 'Operations', permission: 'inventory.view', icon: 'operations', more: true },
  ]},
  // Money customers owe, money the shop owes, and its books (docs/erp-receivables-2026-12.md, erp-payables-2026-12.md).
  { id: 'finance', label: 'Finance', items: [
    { href: '/admin/receivables', label: 'Customer accounts', permission: 'receivables.view', icon: 'receivables', alsoActive: ['/admin/receivables/invoice'] },
    { href: '/admin/payables', label: 'Supplier bills', permission: 'payables.view', icon: 'payables', alsoActive: ['/admin/payables/statement'] },
    { href: '/admin/payroll', label: 'Payroll', permission: 'payroll.view', icon: 'staffTime' },
    { href: '/admin/books', label: 'Books', permission: 'accounting.view', icon: 'books', alsoActive: ['/admin/books/setup'] },
    { href: '/admin/bank', label: 'Bank reconciliation', permission: 'accounting.view', icon: 'bank' },
    { href: '/admin/budgets', label: 'Budgets', permission: 'accounting.view', icon: 'budgets' },
    { href: '/admin/fixed-assets', label: 'Fixed assets', permission: 'accounting.view', icon: 'fixedAssets' },
    { href: '/admin/approvals', label: 'Approvals', permission: 'staff', icon: 'approvals' },
    { href: '/admin/stock-value', label: 'Stock value', permission: 'reports.view', icon: 'stockValue' },
  ]},
  { id: 'customers', label: 'Customers', items: [
    { href: '/admin/customers', label: 'Customers', permission: 'customers.view', icon: 'customers' },
    { href: '/admin/price-lists', label: 'Price lists', permission: 'priceLists.view', icon: 'prices' },
    { href: '/admin/wholesale', label: 'Wholesale inquiries', permission: 'customers.view', icon: 'customers' },
    { href: '/admin/customer-segments', label: 'Segments', permission: 'customerSegments.view', icon: 'segments' },
    { href: '/admin/gift-cards', label: 'Gift cards', permission: 'giftCards.view', icon: 'giftCards' },
  ]},
  { id: 'content', label: 'Content', items: [
    { href: '/admin/media', label: 'Files', permission: 'media.view', icon: 'files' },
    { href: '/admin/reviews', label: 'Reviews', permission: 'reviews.view', icon: 'reviews' },
    { href: '/admin/questions', label: 'Questions', permission: 'reviews.view', icon: 'questions' },
  ]},
  // Pages, Blog and URL redirects are listed too (behind "More"): without them those pages took the browser tab title
  // of the Overview, lit up Overview here, and the admin search could not find them.
  { id: 'online-store', label: 'Online Store', moreLabel: 'More', items: [
    { href: '/admin/online-store', label: 'Overview', permission: 'content.view', icon: 'store' },
    { href: '/admin/online-store/theme-editor', label: 'Theme editor', permission: 'content.view', icon: 'theme' },
    { href: '/admin/online-store/navigation', label: 'Navigation', permission: 'content.view', icon: 'navigation' },
    { href: '/admin/online-store/policies', label: 'Policies', permission: 'content.view', icon: 'content' },
    { href: '/admin/online-store/assistant', label: 'AI assistant', permission: 'assistant.view', icon: 'assistant' },
    { href: '/admin/online-store/assistant/live', label: 'Live chat', permission: 'assistant.view', icon: 'liveChat' },
    { href: '/admin/online-store/pages', label: 'Pages', permission: 'content.view', icon: 'pages', more: true },
    { href: '/admin/online-store/blog', label: 'Blog', permission: 'content.view', icon: 'blog', more: true },
    { href: '/admin/online-store/redirects', label: 'URL redirects', permission: 'content.view', icon: 'redirects', more: true },
  ]},
  { id: 'marketing', label: 'Marketing', moreLabel: 'More marketing', items: [
    { href: '/admin/coupons', label: 'Discounts', permission: 'coupons.view', icon: 'discounts' },
    { href: '/admin/bundles', label: 'Bundles', permission: 'products.view', icon: 'bundles' },
    { href: '/admin/marketing/quantity-deals', label: 'Quantity deals', permission: 'coupons.view', icon: 'quantityDeals' },
    { href: '/admin/newsletter', label: 'Email subscribers', permission: 'customers.view', icon: 'newsletter' },
    { href: '/admin/push-campaigns', label: 'Push campaigns', permission: 'customers.manage', icon: 'pushCampaigns' },
    { href: '/admin/marketing/win-back', label: 'Win back', permission: 'customers.view', icon: 'winback' },
    { href: '/admin/marketing/influencers', label: 'Influencers', permission: 'coupons.view', icon: 'influencers' },
    { href: '/admin/marketing/rewards', label: 'Rewards', permission: 'customers.view', icon: 'rewards', more: true },
    { href: '/admin/marketing/invites', label: 'Invite a friend', permission: 'customers.view', icon: 'invites', more: true },
    { href: '/admin/marketing/occasions', label: 'Occasions', permission: 'coupons.view', icon: 'occasions', more: true },
  ]},
  { id: 'analytics', label: 'Analytics', items: [
    { href: '/admin/reports', label: 'Analytics & reports', permission: 'reports.view', icon: 'analytics' },
    { href: '/admin/live-visitors', label: 'Live visitors', permission: 'reports.view', icon: 'liveVisitors' },
    { href: '/admin/searches', label: 'Searches', permission: 'reports.view', icon: 'analytics' },
  ]},
  { id: 'settings', label: 'Settings', items: [
    { href: '/admin/shipping', label: 'Shipping', permission: 'shipping.view', icon: 'shipping' },
    { href: '/admin/tax', label: 'Tax', permission: 'tax.view', icon: 'tax' },
    // One "Health" entry; its tabs (components/health-tabs.tsx) switch between the three pages.
    { href: '/admin/system', label: 'Health', permission: 'settings.view', icon: 'system', alsoActive: ['/admin/launch', '/admin/website-status'] },
    { href: '/admin/users', label: 'Users & roles', permission: 'users.view', icon: 'users' },
    { href: '/admin/activity', label: 'Activity log', permission: 'activity.view', icon: 'activity' },
    { href: '/admin/settings', label: 'Settings', permission: 'settings.view', icon: 'settings' },
    // Personal (theme and Liquid Glass level, saved per staff member): every staff member.
    { href: '/admin/appearance', label: 'Appearance', permission: 'staff', icon: 'theme' },
  ]},
]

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
body:has(.adminShell) .productTable th { background:#fbfbf9; padding:12px 14px; font-size:11px; text-transform:uppercase; letter-spacing:.06em; border-bottom:1px solid #e8e8e3; }
body:has(.adminShell) .productTable td { padding:13px 14px; height:68px; vertical-align:middle; }
body:has(.adminShell) .productTable tbody tr:hover { background:#fcfcfa; }
body:has(.adminShell) .productTable tbody tr.selectedRow { background:#f3f3ef; }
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
  const visibleGroups = groups.map(group => ({ ...group, items: group.items.filter(item => item.permission === 'staff' || hasPermission(user, item.permission as Permission)) })).filter(group => group.items.length)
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
          <AdminNav groups={visibleGroups} brand={brand} ordersToFulfill={ordersToFulfill} teamChatUnread={teamChatUnread} banner={<TeamNotices notices={notices} />} name={user.name} email={user.email} role={roleLabel} avatarUrl={user.avatarUrl ?? null} vapidPublicKey={process.env.VAPID_PUBLIC_KEY || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY}>
            <ReauthProvider>{children}</ReauthProvider>
          </AdminNav>
        </ConfirmProvider>
      </ToastProvider>
      </AdminAppearanceProvider>
    </div>
  </>
}
