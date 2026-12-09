import { Shell } from '@/components/Shell'
import { FaqHome } from '@/components/FaqHome'

export const dynamic = 'force-dynamic'

// Each unit's living knowledge base. Unit facts (2026-12-09: Wi-Fi, codes behind the vault PIN, parking,
// quirks, last inspection, what is missing) and the Q&A desk (facts, FAQs, how-tos, key details).
export default function FaqPage() {
  return (
    <Shell>
      <FaqHome />
    </Shell>
  )
}
