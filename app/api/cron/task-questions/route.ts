// STAFF QUESTIONS ON TASKS (lib/task-questions): every 15 minutes, 6am to 11pm Eastern, copy each Breezeway task comment
// tagged "@Stay Help" on today's and yesterday's tasks into task_questions. Reads Breezeway; writes only that table.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { scanTaskQuestions } from '@/lib/task-questions'

export const dynamic = 'force-dynamic'
export const maxDuration = 90

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(new Date()))
  if (gate.viaSecret && (h < 6 || h >= 23)) return NextResponse.json({ ok: true, skipped: 'Overnight: the crew is not working.' })
  const r = await scanTaskQuestions({ deadline: Date.now() + 70_000 })
  return NextResponse.json({ ...r, count: r.added }, { status: r.ok ? 200 : 500 })
}
const receipted = withRouteReceipt('task-questions', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
