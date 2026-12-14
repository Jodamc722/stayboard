// REVIEW ACTIONS — the bridge between "guests keep saying X" and "someone fixed X".
//
// GET    ?status=open&kind=clean         list the board
// POST   { op:'generate', days? }        rebuild actions from recent reviews (idempotent upsert)
// PATCH  { id, status?, note? }          tick one off
//
// THE THRESHOLD, and why it is not just "two mentions". listingIntel only tells the field about a
// theme once TWO guests have raised it, which is right for a standing note on a task — one grumble
// is not a pattern. It is wrong for an action board: a single 2-star review saying the shower ran
// cold is the most actionable thing in the building. So the rule here is TWO mentions, OR ONE
// mention inside a review rated 3 or below.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { generateReviewActions } from '@/lib/review-actions'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// The generator, its window and thresholds live in lib/review-actions.ts.
function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }

export async function GET(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const sp = req.nextUrl.searchParams
  const status = str(sp.get('status')) || 'live'      // live = open + doing
  const kind = str(sp.get('kind')) || 'all'
  const listingId = str(sp.get('listingId'))

  const db = supabaseAdmin()
  let q = db.from('review_actions').select('*')
  if (status === 'live') q = q.in('status', ['open', 'doing'])
  else if (status !== 'all') q = q.eq('status', status)
  if (kind !== 'all') q = q.eq('kind', kind)
  if (listingId) q = q.eq('listing_id', listingId)

  const { data, error } = await q.order('severity', { ascending: true }).order('mentions', { ascending: false }).limit(500)
  if (error) {
    // The table only exists after its migration. A missing table must read as "nothing yet", not as
    // a broken page — the rest of the reviews board has to keep working.
    if (/relation .* does not exist|schema cache/i.test(str(error.message))) {
      return NextResponse.json({ ok: true, actions: [], counts: { open: 0, doing: 0, done: 0, dismissed: 0 }, needsMigration: true })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // COUNTED, NOT FETCHED (2026-11-10): this read every row's status to add them up, which stops at
  // 1,000 rows and so under-counts "done" once the table has a history. Four head counts instead.
  const counts = { open: 0, doing: 0, done: 0, dismissed: 0 } as Record<string, number>
  await Promise.all(Object.keys(counts).map(async st => {
    try { const { count } = await db.from('review_actions').select('id', { count: 'exact', head: true }).eq('status', st); counts[st] = count ?? 0 } catch { /* stays 0 */ }
  }))

  // THE TASK BEHIND A SENT ROW. Dispatching from the board writes "Breezeway task <id> scheduled
  // <date>" into the note; here that id is looked up in the Breezeway mirror so the row can say
  // whether the visit is still open or has been finished, instead of only that it was once sent.
  const actions = ((data || []) as any[])
  try {
    const idOf = (note: any) => { const m = str(note).match(/Breezeway task (\S+) scheduled (\d{4}-\d{2}-\d{2})/); return m ? { id: m[1], date: m[2] } : null }
    const ids = Array.from(new Set(actions.map(a => idOf(a.note)).filter(Boolean).map(x => (x as { id: string }).id)))
    if (ids.length) {
      const state: Record<string, any> = {}
      const chunks: string[][] = []
      for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150))
      const got = await Promise.all(chunks.map(part => db.from('breezeway_tasks_sync').select('id,status,finished_at,scheduled_date').in('id', part)))
      for (const g of got) for (const t of ((g.data || []) as any[])) state[str(t.id)] = t
      for (const a of actions) {
        const ref = idOf(a.note)
        if (!ref) continue
        const t = state[ref.id]
        const finished = !!(t && (t.finished_at || /complet|finish|close|approv/i.test(str(t.status))))
        const cancelled = !!(t && !finished && /cancel|delet|void/i.test(str(t.status)))
        a.task = {
          id: ref.id,
          date: t && t.scheduled_date ? str(t.scheduled_date).slice(0, 10) : ref.date,
          state: !t ? 'sent' : finished ? 'finished' : cancelled ? 'cancelled' : 'open',
          finishedAt: t && t.finished_at ? str(t.finished_at).slice(0, 10) : null,
        }
      }
    }
  } catch { /* no mirror: the row still shows that it was sent */ }

  return NextResponse.json({ ok: true, actions, counts })
}

export async function PATCH(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const body = await req.json().catch(() => ({} as any))
  const id = str(body?.id)
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })

  const patch: any = { updated_at: new Date().toISOString() }
  const status = str(body?.status)
  if (status) {
    if (!['open', 'doing', 'done', 'dismissed'].includes(status)) return NextResponse.json({ error: 'bad status' }, { status: 400 })
    patch.status = status
    // Stamp WHO finished it and when — a done row with no name is not an audit trail.
    patch.completed_at = (status === 'done' || status === 'dismissed') ? new Date().toISOString() : null
    patch.completed_by = (status === 'done' || status === 'dismissed') ? (access.email || access.role || 'user') : null
  }
  if (typeof body?.note === 'string') patch.note = body.note.slice(0, 600)

  const { data, error } = await supabaseAdmin().from('review_actions').update(patch).eq('id', id).select('*').maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, action: data })
}

export async function POST(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const body = await req.json().catch(() => ({} as any))
  if (str(body?.op) !== 'generate') return NextResponse.json({ error: 'unknown op' }, { status: 400 })

  const r = await generateReviewActions(Number(body?.days) || undefined)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json(r)
}
