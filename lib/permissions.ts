import { Role } from '@prisma/client'

export type Permission =
  | 'dashboard.view'
  | 'products.view' | 'products.manage'
  | 'inventory.view' | 'inventory.manage'
  | 'transfers.view' | 'transfers.manage'
  | 'purchaseOrders.view' | 'purchaseOrders.manage'
  // Supplier bills and payments (lib/payables-server.ts): see what is owed; enter bills, pay and void them.
  | 'payables.view' | 'payables.manage'
  // Customer invoices and what customers owe (lib/receivables-server.ts): see it; invoice, take payments, write off.
  | 'receivables.view' | 'receivables.manage'
  // Customer price lists (lib/price-lists.ts): see them; set prices and who gets them.
  | 'priceLists.view' | 'priceLists.manage'
  // Payroll (lib/payroll.ts): see pay, advances and payrolls; set pay, record advances, prepare and pay payrolls.
  | 'payroll.view' | 'payroll.manage'
  // The books (lib/accounting-sync.ts): see them; post manual entries and close months; reopen a closed month.
  | 'accounting.view' | 'accounting.manage' | 'accounting.reopen'
  // Approvals (lib/approvals.ts): decide requests; set the rules (owner only). Staff time: everyone's hours and commission.
  | 'approvals.decide' | 'approvals.rules' | 'staffTime.manage'
  | 'orders.view' | 'orders.manage' | 'orders.refund'
  | 'draftOrders.view' | 'draftOrders.manage'
  | 'fulfillments.view' | 'fulfillments.manage'
  | 'returns.view' | 'returns.manage'
  | 'orderEdits.view' | 'orderEdits.manage'
  | 'customers.view' | 'customers.manage'
  | 'customerSegments.view' | 'customerSegments.manage'
  | 'customerTags.view' | 'customerTags.manage'
  | 'storeCredit.view' | 'storeCredit.manage'
  | 'collections.view' | 'collections.manage'
  | 'coupons.view' | 'coupons.manage'
  | 'giftCards.view' | 'giftCards.manage'
  | 'reviews.view' | 'reviews.manage'
  | 'users.view' | 'users.manage'
  | 'activity.view'
  | 'shipping.view' | 'shipping.manage'
  | 'tax.view' | 'tax.manage'
  | 'content.view' | 'content.manage'
  | 'media.view' | 'media.manage'
  | 'navigation.view' | 'navigation.manage'
  | 'themes.view' | 'themes.manage'
  | 'metafields.view' | 'metafields.manage'
  | 'salesChannels.view' | 'salesChannels.manage'
  | 'apiCredentials.view' | 'apiCredentials.manage'
  | 'abandonedCheckouts.view' | 'abandonedCheckouts.manage'
  | 'assistant.view' | 'assistant.manage'
  | 'notices.manage'
  | 'analytics.view'
  | 'reports.view'
  | 'settings.view' | 'settings.manage'
  // The shop's till (lib/pos.ts, the POS's own address): ring up sales, and give a discount there.
  | 'pos.sell' | 'pos.discount'
  // Approve at the POS with a PIN (cash out, a larger discount, a drawer that does not match); set the LBP rate.
  | 'pos.approve' | 'pos.rates'

export const ALL_PERMISSIONS: Permission[] = [
  'dashboard.view',
  'products.view', 'products.manage',
  'inventory.view', 'inventory.manage',
  'transfers.view', 'transfers.manage',
  'purchaseOrders.view', 'purchaseOrders.manage',
  'payables.view', 'payables.manage',
  'receivables.view', 'receivables.manage',
  'priceLists.view', 'priceLists.manage',
  'payroll.view', 'payroll.manage',
  'accounting.view', 'accounting.manage', 'accounting.reopen',
  'approvals.decide', 'approvals.rules', 'staffTime.manage',
  'orders.view', 'orders.manage', 'orders.refund',
  'draftOrders.view', 'draftOrders.manage',
  'fulfillments.view', 'fulfillments.manage',
  'returns.view', 'returns.manage',
  'orderEdits.view', 'orderEdits.manage',
  'customers.view', 'customers.manage',
  'customerSegments.view', 'customerSegments.manage',
  'customerTags.view', 'customerTags.manage',
  'storeCredit.view', 'storeCredit.manage',
  'collections.view', 'collections.manage',
  'coupons.view', 'coupons.manage',
  'giftCards.view', 'giftCards.manage',
  'reviews.view', 'reviews.manage',
  'users.view', 'users.manage',
  'activity.view',
  'shipping.view', 'shipping.manage',
  'tax.view', 'tax.manage',
  'content.view', 'content.manage',
  'media.view', 'media.manage',
  'navigation.view', 'navigation.manage',
  'themes.view', 'themes.manage',
  'metafields.view', 'metafields.manage',
  'salesChannels.view', 'salesChannels.manage',
  'apiCredentials.view', 'apiCredentials.manage',
  'abandonedCheckouts.view', 'abandonedCheckouts.manage',
  'assistant.view', 'assistant.manage',
  'notices.manage',
  'analytics.view',
  'reports.view',
  'settings.view', 'settings.manage',
  'pos.sell', 'pos.discount', 'pos.approve', 'pos.rates'
]

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  SUPER_ADMIN: ALL_PERMISSIONS,
  // ADMIN can see who has access (users.view) but can't create/promote/deactivate
  // accounts (users.manage) or touch settings.manage - those stay SUPER_ADMIN-only
  // so a compromised or careless ADMIN account can't escalate its own privileges.
  // The LBP rate is the owner's (pos.rates): a custom role can be given it.
  // Reopening a closed month of the books is the owner's alone.
  ADMIN: ALL_PERMISSIONS.filter(p => !['settings.manage', 'users.manage', 'pos.rates', 'accounting.reopen', 'approvals.rules'].includes(p)),
  MANAGER: ALL_PERMISSIONS.filter(p => ![
    'settings.manage', 'users.view', 'users.manage', 'activity.view',
    'media.manage', 'content.manage', 'themes.manage', 'navigation.manage',
    'apiCredentials.manage', 'assistant.manage', 'pos.rates',
    // Paying suppliers is the owner's or an admin's; a manager sees what is owed.
    'payables.manage',
    // Invoicing customers, writing off what they owe: the owner's or an admin's; a manager sees who owes what.
    'receivables.manage',
    // Special prices for customers are the owner's or an admin's; a manager sees them (and the till uses them).
    'priceLists.manage',
    // What staff are paid is the owner's or an admin's to see and do.
    'payroll.view', 'payroll.manage',
    // A manager reads the books; entries and month close are the owner's or an admin's.
    'accounting.manage', 'accounting.reopen', 'approvals.rules'
  ].includes(p)),
  SUPPORT: [
    'dashboard.view',
    'orders.view', 'orders.manage',
    'draftOrders.view', 'draftOrders.manage',
    'fulfillments.view', 'fulfillments.manage',
    'returns.view', 'returns.manage',
    'customers.view', 'customers.manage',
    'customerSegments.view', 'customerTags.view',
    'storeCredit.view',
    'reviews.view', 'reviews.manage',
    // The AI assistant's chats: a shopper the assistant sent to support may be asking about one.
    'assistant.view'
  ],
  EDITOR: [
    'dashboard.view',
    'products.view', 'products.manage',
    'collections.view', 'collections.manage',
    'reviews.view', 'reviews.manage',
    'content.view', 'content.manage',
    'media.view', 'media.manage',
    'navigation.view', 'navigation.manage',
    'themes.view', 'themes.manage',
    'metafields.view', 'metafields.manage'
  ],
  CUSTOMER: []
}

// A staff member on a custom role (Users & roles) carries its permissions, resolved when they
// are loaded (lib/auth getCurrentUser); otherwise their built-in role decides.
export type PermissionSubject = Role | { role: Role; permissions?: Permission[] | null }

export function permissionsFor(subject: PermissionSubject): Permission[] {
  if (typeof subject === 'string') return ROLE_PERMISSIONS[subject] ?? []
  if (subject.role === 'CUSTOMER') return []
  if (Array.isArray(subject.permissions)) return subject.permissions
  return ROLE_PERMISSIONS[subject.role] ?? []
}

export function hasPermission(subject: PermissionSubject, permission: Permission) {
  return permissionsFor(subject).includes(permission)
}

// Custom roles can't hand out staff management: only the owner adds, edits or removes staff,
// so nobody can grant themselves (or a friend) more access than they were given.
export const OWNER_ONLY_PERMISSIONS: Permission[] = ['users.manage', 'accounting.reopen', 'approvals.rules']
