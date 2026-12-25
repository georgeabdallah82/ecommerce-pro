import type { Permission } from '@/lib/permissions'

// How permissions are shown when building a role in Users & roles: one row per area, with a
// "can see" and (where it exists) a "can change" box. Client-safe (no db).
export type PermissionArea = { key: string; label: string; hint?: string; view?: Permission; manage?: Permission; extra?: { permission: Permission; label: string }[] }
export type PermissionSection = { title: string; areas: PermissionArea[] }

export const PERMISSION_SECTIONS: PermissionSection[] = [
  { title: 'Orders', areas: [
    { key: 'orders', label: 'Orders', view: 'orders.view', manage: 'orders.manage', extra: [{ permission: 'orders.refund', label: 'Give refunds' }] },
    { key: 'draftOrders', label: 'Draft orders & invoices', view: 'draftOrders.view', manage: 'draftOrders.manage' },
    { key: 'fulfillments', label: 'Shipping out orders', view: 'fulfillments.view', manage: 'fulfillments.manage' },
    { key: 'returns', label: 'Returns', view: 'returns.view', manage: 'returns.manage' },
    { key: 'orderEdits', label: 'Order edits', view: 'orderEdits.view', manage: 'orderEdits.manage' },
    { key: 'abandoned', label: 'Abandoned checkouts', view: 'abandonedCheckouts.view', manage: 'abandonedCheckouts.manage' },
    { key: 'pos', label: 'POS (point of sale)', hint: 'Sell at the counter on the POS\'s own address; a cashier needs only this', manage: 'pos.sell', extra: [{ permission: 'pos.discount', label: 'Give discounts at the POS' }, { permission: 'pos.approve', label: 'Approve at the POS with a PIN (manager)' }, { permission: 'pos.rates', label: 'Set the LBP exchange rate' }] },
  ] },
  { title: 'Products & stock', areas: [
    { key: 'products', label: 'Products', view: 'products.view', manage: 'products.manage' },
    { key: 'collections', label: 'Collections', view: 'collections.view', manage: 'collections.manage' },
    { key: 'inventory', label: 'Inventory', view: 'inventory.view', manage: 'inventory.manage' },
    { key: 'transfers', label: 'Stock transfers', view: 'transfers.view', manage: 'transfers.manage' },
    { key: 'purchaseOrders', label: 'Purchase orders', view: 'purchaseOrders.view', manage: 'purchaseOrders.manage' },
    { key: 'approvals', label: 'Approve requests', hint: 'Approve or turn down refunds, supplier payments, purchase orders and price cuts above the owner\'s limits', manage: 'approvals.decide' },
    { key: 'staffTime', label: 'Staff hours & commission', hint: 'See and correct everyone\'s hours, set commission rates (everyone clocks themselves in and out)', manage: 'staffTime.manage' },
    { key: 'accounting', label: 'The books (accounting)', hint: 'Profit and loss, balance sheet, journal; changing covers manual entries and closing months', view: 'accounting.view', manage: 'accounting.manage' },
    { key: 'receivables', label: 'Customer invoices & what customers owe', hint: 'See who owes what and how overdue it is; changing covers invoices, payments, payment terms, reminders and write-offs', view: 'receivables.view', manage: 'receivables.manage' },
    { key: 'payroll', label: 'Payroll & staff pay', hint: 'See what staff are paid, their advances and each month\'s payroll; changing covers pay, advances and paying a payroll', view: 'payroll.view', manage: 'payroll.manage' },
    { key: 'payables', label: 'Supplier bills & payments', hint: 'See what is owed to suppliers; changing covers entering bills, recording payments and voiding them', view: 'payables.view', manage: 'payables.manage' },
    { key: 'metafields', label: 'Custom product fields', view: 'metafields.view', manage: 'metafields.manage' },
  ] },
  { title: 'Customers', areas: [
    { key: 'customers', label: 'Customers', view: 'customers.view', manage: 'customers.manage' },
    { key: 'priceLists', label: 'Customer price lists', hint: 'Special prices for chosen customers or customer tags, used at the till and on invoices and quotes; changing covers prices and who gets them', view: 'priceLists.view', manage: 'priceLists.manage' },
    { key: 'segments', label: 'Customer segments', view: 'customerSegments.view', manage: 'customerSegments.manage' },
    { key: 'tags', label: 'Customer tags', view: 'customerTags.view', manage: 'customerTags.manage' },
    { key: 'credit', label: 'Store credit & coins', view: 'storeCredit.view', manage: 'storeCredit.manage' },
    { key: 'reviews', label: 'Reviews', view: 'reviews.view', manage: 'reviews.manage' },
  ] },
  { title: 'Marketing', areas: [
    { key: 'coupons', label: 'Discounts', view: 'coupons.view', manage: 'coupons.manage' },
    { key: 'giftCards', label: 'Gift cards', view: 'giftCards.view', manage: 'giftCards.manage' },
  ] },
  { title: 'Online store', areas: [
    { key: 'themes', label: 'Theme & design', view: 'themes.view', manage: 'themes.manage' },
    { key: 'content', label: 'Pages, blog & policies', view: 'content.view', manage: 'content.manage' },
    { key: 'navigation', label: 'Menus', view: 'navigation.view', manage: 'navigation.manage' },
    { key: 'media', label: 'Files & images', view: 'media.view', manage: 'media.manage' },
    { key: 'channels', label: 'Sales channels', view: 'salesChannels.view', manage: 'salesChannels.manage' },
    { key: 'assistant', label: 'AI shopping assistant', hint: 'See its chats; changing it covers switching it on or off, its daily budget and FAQ answers', view: 'assistant.view', manage: 'assistant.manage' },
  ] },
  { title: 'Reports', areas: [
    { key: 'dashboard', label: 'Dashboard', view: 'dashboard.view' },
    { key: 'analytics', label: 'Analytics', view: 'analytics.view' },
    { key: 'reports', label: 'Reports', view: 'reports.view' },
    { key: 'activity', label: 'Staff activity log', view: 'activity.view' },
  ] },
  { title: 'Store setup', areas: [
    { key: 'shipping', label: 'Shipping & delivery', view: 'shipping.view', manage: 'shipping.manage' },
    { key: 'tax', label: 'Taxes', view: 'tax.view', manage: 'tax.manage' },
    { key: 'settings', label: 'Settings', hint: 'Payments, store details, checkout', view: 'settings.view', manage: 'settings.manage' },
    { key: 'apiCredentials', label: 'API keys', view: 'apiCredentials.view', manage: 'apiCredentials.manage' },
    { key: 'notices', label: 'Post team notices', hint: 'Everyone on the staff sees the notices; this lets someone write and remove them', manage: 'notices.manage' },
    { key: 'users', label: 'See staff list', hint: 'Adding, editing and removing staff stays with the owner (super admin)', view: 'users.view' },
  ] },
]

// Built-in roles, described for the Roles tab.
export const BUILT_IN_ROLES: { key: 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'SUPPORT' | 'EDITOR'; name: string; description: string }[] = [
  { key: 'SUPER_ADMIN', name: 'Owner (super admin)', description: 'Everything, including staff accounts and roles.' },
  { key: 'ADMIN', name: 'Admin', description: 'Everything except staff accounts and store settings.' },
  { key: 'MANAGER', name: 'Manager', description: 'Day-to-day running: orders, products, customers, marketing.' },
  { key: 'SUPPORT', name: 'Customer support', description: 'Orders, returns, customers and reviews.' },
  { key: 'EDITOR', name: 'Content editor', description: 'Products, collections, pages, theme and menus.' },
]

export function builtInRoleName(role: string) {
  return BUILT_IN_ROLES.find(r => r.key === role)?.name || role
}
