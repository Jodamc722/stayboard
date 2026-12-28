// THE LISTING DESK'S TWO BORROWED LISTS (lib/desk-extras): listing details that do not match, and the
// owner onboarding to-dos. Read on its own so neither holds up the desk. Each part keeps its own page's
// permission: somebody without owner onboarding gets the desk without that bar.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { deskCopyFixes, deskOnboarding } from '@/lib/desk-extras'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  const g = await requireLevel('admin-desk', 'view')
  if (!g.ok) return g.res
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const levels = g.access.levels as Record<string, any>
  const mayOnboard = atLeast(levels['owner-notes'], 'view') && atLeast(levels['owner-onboarding'], 'view')
  const [copy, onboarding] = await Promise.all([
    deskCopyFixes().catch(() => null),
    mayOnboard ? deskOnboarding(today).catch(() => null) : null,
  ])
  return NextResponse.json({ ok: true, today, copy, onboarding })
}
