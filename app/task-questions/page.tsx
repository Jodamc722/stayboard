// STAFF QUESTIONS ON TASKS (lib/task-questions): what the crew asked with "@Stay Help", answers to approve, and
// completions to confirm. Anyone with the Scheduler can read it; posting and completing need it at edit (the API checks).
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { TaskQuestionsView } from '@/components/TaskQuestionsView'
import { getAccess } from '@/lib/access'
import { atLeast } from '@/lib/features'

export const dynamic = 'force-dynamic'

export default async function TaskQuestionsPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  if (!atLeast(access.levels['task-questions'], 'view')) redirect('/no-access')
  return (
    <Shell>
      <TaskQuestionsView />
    </Shell>
  )
}
