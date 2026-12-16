import PosSettingsPage from '@/components/admin-pos-settings-page'

export const metadata = { title: 'POS sessions' }
export const dynamic = 'force-dynamic'

export default function Page() {
  return <PosSettingsPage view="sessions"/>
}
