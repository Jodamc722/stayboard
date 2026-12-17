// Money & team → Expedia split (Jon, 2026-12-16: "Build the Expedia fee split into Lighthouse, then let's test and
// audit"). Lives under Statement review, so the same role setting governs it: view to look, edit to split.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase-server'
import { Shell } from '@/components/Shell'
import { ExpediaSplit } from '@/components/ExpediaSplit'

export const dynamic = 'force-dynamic'

export default async function ExpediaSplitPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  return (
    <Shell>
      <div><ExpediaSplit /></div>
    </Shell>
  )
}
