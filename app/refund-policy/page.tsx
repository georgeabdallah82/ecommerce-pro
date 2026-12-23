import type { Metadata } from 'next'
import { PolicyPage } from '@/components/legal-page'
import { storeAlternates } from '@/lib/lang-alternates'

export async function generateMetadata(): Promise<Metadata> { return { title: 'Refund policy', alternates: await storeAlternates('/refund-policy') } }

export const dynamic = 'force-dynamic'
export const revalidate = 0

// Text is edited in Online Store › Policies (components/legal-page.tsx PolicyPage).
export default function RefundPolicy() {
  return <PolicyPage kind="refund" />
}
