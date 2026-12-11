// TASKS & PROJECTS (the board Jon first asked for as "Leadership" on 2026-11-06, renamed and rebuilt
// 2026-11-25). Gated by the 'leadership' feature key, so every role keeps the level it had (admins by
// default; Users → Roles switches it per role). Deep link: /tasks?item=<id> opens that row.
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { TaskBoard } from '@/components/TaskBoard'
import { getAccess } from '@/lib/access'

export const dynamic = 'force-dynamic'

export default async function TasksPage({ searchParams }: { searchParams?: { item?: string; classic?: string } }) {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  const level = String(access.levels?.leadership || (access.role === 'admin' ? 'full' : 'off'))
  if (level === 'off') redirect('/command')
  // REVAMPED INTO BOARDS (Jon, 2026-12-11: "create and revamp the project board to this one"): Tasks & Projects opens
  // as the first shared board on /boards. This screen stays as "Classic view" for what the board view does not do yet:
  // meeting notes into tasks, photos, comments, the one-time import.
  if (searchParams?.classic !== '1') redirect('/boards?b=team' + (searchParams?.item ? '&card=' + encodeURIComponent(searchParams.item) : ''))
  return (
    <Shell>
      <TaskBoard initialItem={searchParams?.item || null} />
    </Shell>
  )
}
