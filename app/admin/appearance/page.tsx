import { requireStaff } from '@/lib/auth'
import AdminAppearanceSettings from '@/components/admin-appearance-settings'

// Admin › Appearance: this staff member's own light/dark choice and Liquid Glass level (lib/admin-appearance.ts).
// Personal, like My profile, so every staff member can open it; the storefront is never affected.
export default async function AppearancePage() {
  await requireStaff()
  return <AdminAppearanceSettings />
}
