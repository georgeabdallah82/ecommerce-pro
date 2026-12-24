import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { getLoginBrand } from '@/app/admin/login/login-brand'
import PosLoginForm from '@/components/pos-login-form'

// The POS's own sign-in (pos.yallahaul.com/pos/login), apart from the admin's: its own look, and only staff who may
// sell at the POS get in. The same password, 2-step code and lockout rules as the admin (app/api/admin/login).
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Till sign-in', robots: { index: false, follow: false } }

export default async function PosLoginPage() {
  const user = await getCurrentUser()
  if (user && user.role !== 'CUSTOMER' && hasPermission(user, 'pos.sell')) redirect('/pos')
  const brand = await getLoginBrand()
  return <PosLoginForm name={brand?.name || 'Shop'} logoUrl={brand?.logoUrl ?? null} accent={brand?.vars?.['--login-accent'] ?? null} accentInk={brand?.vars?.['--login-accent-ink'] ?? null}/>
}
