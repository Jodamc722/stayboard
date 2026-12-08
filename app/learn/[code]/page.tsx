// A PERSON'S TRAINING PAGE (Jon, 2026-10-26): no login — the code in the link is the key. Their
// assigned videos and FAQs, English or Spanish, with a Done button. Scoped to one person.
import { LearnPage } from '@/components/LearnPage'

export const dynamic = 'force-dynamic'
// Saved to a home screen, the icon opens THIS person's page (its own manifest), under the name "Stay".
export function generateMetadata({ params }: { params: { code: string } }) {
  return { title: 'Stay Team Portal', manifest: `/learn/${encodeURIComponent(params.code)}/manifest.webmanifest`, appleWebApp: { capable: true, title: 'Stay', statusBarStyle: 'black' as const } }
}

export default function Learn({ params, searchParams }: { params: { code: string }; searchParams?: { preview?: string } }) {
  return <LearnPage code={params.code} preview={searchParams?.preview === '1'} />
}
