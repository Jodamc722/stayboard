// TWO MORE LISTS ON THE LISTING DESK (Jon, 2026-12-22, the admin desk "should also give her … visibility
// on … data that's incorrect"; picked to build first 2026-12-28): the listing details that do not match,
// from the copy audit, and the owner onboarding to-dos, which the administrator opens more days than the
// desk itself. Both already have a page of their own; this is the short list, with the way in.
//
// Only what a line shows is sent: no owner note, no phone, no email, no bank or tax detail.
import 'server-only'
import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from './supabase-admin'
import { buildCopyAudit } from './copy-audit'
import { ADMIN_DESK_CACHE_TAG, DESK_SYNC_SECONDS } from './admin-desk'
import { listWithNext } from './owner-onboard-list'
import { readRow, chipOf, type NextRow } from './owner-onboard-next'
import type { CopyFix, OnboardTodo, OnboardOwner } from './desk-extras-rules'
import { sortTodos } from './desk-extras-rules'

const str = (v: any) => (v == null ? '' : String(v)).trim()

/** The listings whose copy must be fixed, saved until the next desk sync like the rest of the desk. */
export const deskCopyFixes = unstable_cache(async (): Promise<{ at: string; rows: CopyFix[] }> => {
  const a = await buildCopyAudit()
  return {
    at: a.at,
    rows: a.rows.map(r => ({ id: r.id, name: r.name, building: r.building, fixes: r.findings.filter(f => f.level === 'fix').map(f => ({ kind: f.kind, field: f.field, message: f.message })) })).filter(r => r.fixes.length > 0),
  }
}, ['admin-desk-copy-v1'], { tags: [ADMIN_DESK_CACHE_TAG], revalidate: DESK_SYNC_SECONDS })

export async function deskOnboarding(today: string): Promise<{ todos: OnboardTodo[]; owners: OnboardOwner[] }> {
  const [t, links] = await Promise.all([
    supabaseAdmin().from('owner_todos').select('id, owner_name, property, title, priority, due_date, assignee').is('deleted_at', null).eq('status', 'open').order('created_at', { ascending: false }).limit(500),
    listWithNext(),
  ])
  if (t.error) throw new Error(t.error.message)
  const now = Date.now()
  const owners = (links as NextRow[]).filter(l => !l.archived).map(l => readRow(l, today, now)).filter(x => chipOf(x) === 'us')
    .map(x => ({ code: str(x.row.code), name: str(x.row.ownerName) || 'Owner', home: [x.row.property, x.row.unitLabel].filter(Boolean).join(' '), next: x.next.text, liveDate: str(x.row.liveDate), daysLate: x.status.key === 'late' ? x.status.daysLate || 0 : 0 }))
    .sort((a, b) => b.daysLate - a.daysLate || (a.liveDate || '9999').localeCompare(b.liveDate || '9999') || a.name.localeCompare(b.name))
  return {
    todos: sortTodos((t.data || []).map((x: any) => ({ id: str(x.id), title: str(x.title), owner: str(x.owner_name), home: str(x.property), due: str(x.due_date), high: x.priority === 'high', assignee: str(x.assignee) }))),
    owners,
  }
}
