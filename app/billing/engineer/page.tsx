// Money → Billing engineer (lib/billing-engineer; Jon, 2026-12-09). The capture score, today's
// missing-cost nudges (drafted for the GM in propose mode), upkeep due or late, how we charge, and
// the questions the engineer would rather ask than guess.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase-server'
import { Shell } from '@/components/Shell'
import { BillingEngineer } from '@/components/BillingEngineer'

export const dynamic = 'force-dynamic'

export default async function BillingEngineerPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  return (
    <Shell>
      <BillingEngineer />
    </Shell>
  )
}
