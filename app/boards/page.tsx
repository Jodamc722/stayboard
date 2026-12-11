// BOARDS (Jon, 2026-12-11): My board for every login, and the shared boards they are on. Everyone (EVERYONE_PAGES);
// each board checks who may see it on every call (lib/boards). /boards?b=me|team|<id>&card=<id> opens one.
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { Boards } from '@/components/Boards'
import { getAccess } from '@/lib/access'

export const dynamic = 'force-dynamic'

export default async function BoardsPage({ searchParams }: { searchParams?: { b?: string; card?: string } }) {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  return (
    <Shell>
      <Boards initial={searchParams?.b || null} initialCard={searchParams?.card || null} />
    </Shell>
  )
}
