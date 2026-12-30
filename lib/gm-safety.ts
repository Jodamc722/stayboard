// GUEST SAFETY ON THE TO-DO (server). Reads the Breezeway mirror and today's stays; rules in lib/gm-safety-rules.ts.
// READ ONLY: no write, no model call, no send. JON ONLY: called from readTodo (/api/gm/todo is requireAdmin('owner')).
// Columns are the task's own fields. The description is cut to the guest's own words (guestSaid) the moment it arrives;
// its header (guest name and phone) and the troubleshooting tips are dropped there and never kept, logged or returned.
// Codes in a name or extract are masked.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { isLiveStay } from './stay-status'
import { maskSecrets } from './gm-desk-rules'
import { etDay } from './gm-board-rules'
import { OPEN_STATUSES, REPORT_DAYS, safetyRows, safetyFeed, mirrorStale, guestSaid, stripContacts, type BzTask, type SafetyFeed } from './gm-safety-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const TASK_COLS = 'id,name,status,reference_property_id,home_id,type_department,synced_at,created:raw->>created_at,prio:raw->type_priority,reported:raw->reported_issue,desc:raw->>description'

/**
 * Open, reported safety tasks on units with a guest in them today. A failed read or a stale mirror is NOT an empty list:
 * it comes back as problem 'read' or 'stale' so the page says it could not check (an empty list would read as all safe).
 */
export async function guestSafety(): Promise<SafetyFeed> {
  try {
    const db = supabaseAdmin()
    const now = new Date()
    const today = etDay(now)
    const since = new Date(now.getTime() - (REPORT_DAYS + 1) * 86400000).toISOString()
    // Reported tasks only (the CCS template's lead-in, or Breezeway's reported flag). A handful a day; capped anyway.
    const tr = await db.from('breezeway_tasks_sync').select(TASK_COLS)
      .in('status', OPEN_STATUSES as unknown as string[])
      .gte('synced_at', since)
      .or('name.ilike.guest reported*,name.ilike.field reported*,raw->>reported_issue.eq.true')
      .order('id', { ascending: false }).limit(400) // deliberate cap: open reported tasks across ~290 units
    if (tr.error) throw new Error(tr.error.message)
    const tasks: BzTask[] = ((tr.data || []) as any[]).map(t => ({
      id: str(t.id), name: str(t.name), said: guestSaid(t.desc), status: str(t.status),
      priority: typeof t.prio === 'string' ? t.prio : str(t.prio?.code || t.prio?.name || ''),
      reported: t.reported, created: str(t.created), synced_at: str(t.synced_at),
      listing_id: str(t.reference_property_id), home_id: t.home_id, department: str(t.type_department),
    }))
    const lids = Array.from(new Set(tasks.map(t => str(t.listing_id)).filter(Boolean)))
    // Is the mirror alive? Its newest sync of any open task.
    const nr = await db.from('breezeway_tasks_sync').select('synced_at').in('status', OPEN_STATUSES as unknown as string[]).order('synced_at', { ascending: false }).limit(1)
    if (nr.error) throw new Error(nr.error.message)
    if (mirrorStale((nr.data as any[])?.[0]?.synced_at, now.toISOString())) return { rows: [], more: 0, problem: 'stale' }
    if (!lids.length) return safetyFeed([])
    const [sr, lr] = await Promise.all([
      db.from('guesty_reservations').select('listing_id,check_in,check_out,status').in('listing_id', lids.slice(0, 300))
        .lte('check_in', today + 'T23:59:59').gte('check_out', today).limit(1000), // deliberate cap: today's stays at a few units
      db.from('guesty_listings').select('id,nickname,title').in('id', lids.slice(0, 300)),
    ])
    if (sr.error) throw new Error(sr.error.message)
    const names: Record<string, string> = {}
    for (const l of ((lr.data || []) as any[])) names[str(l.id)] = str(l.nickname || l.title)
    const rows = safetyRows({
      tasks,
      stays: ((sr.data || []) as any[]).map(s => ({ listing_id: str(s.listing_id), check_in: str(s.check_in), check_out: str(s.check_out), status: str(s.status) })),
      today, now: now.toISOString(), live: isLiveStay,
      unitOf: t => names[str(t.listing_id)] || '',
    })
    return safetyFeed(rows.map(r => ({ ...r, title: maskSecrets(stripContacts(r.title)).slice(0, 140), unit: maskSecrets(r.unit).slice(0, 60) })))
  } catch (e: any) {
    console.error('[gm-safety] ' + str(e?.message || e).slice(0, 160))
    return { rows: [], more: 0, problem: 'read' }
  }
}
