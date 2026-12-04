// THE OWNER LETTER, ON ITS OWN PAGE TO EDIT (Jon, 2026-12-04: "can we please do the exterior email
// and revamp it and make it easy to edit"). Opened from Upkeep → Property programs → Reports. Every
// part of the email is a box to type in, with the email as it will arrive beside it; saving writes it
// into the Gmail draft. Gated like the rest of Upkeep (the API checks the level).
import { redirect } from 'next/navigation'
import { Mail } from 'lucide-react'
import { Shell } from '@/components/Shell'
import { LeanHead } from '@/components/lean'
import { WalkLetterEditor } from '@/components/WalkLetterEditor'
import { getAccess } from '@/lib/access'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Owner letter — Lighthouse' }

export default async function LetterPage({ params }: { params: { code: string } }) {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  return (
    <Shell>
      <LeanHead title="Owner letter" icon={<Mail size={20} className="text-brand-600" />} sub="Type over anything. The email on the right is what the owners receive." />
      <WalkLetterEditor code={String(params.code || '')} />
    </Shell>
  )
}
