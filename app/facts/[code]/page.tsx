import { FactsForm } from '@/components/FactsForm'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Unit facts', robots: { index: false, follow: false } }

// The one-unit form a Breezeway "Unit facts check" links to (lib/fact-asks). Public: the code is the capability.
export default function FactsPage({ params }: { params: { code: string } }) {
  return <FactsForm code={params.code} />
}
