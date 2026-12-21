import { bzApi, mapBreezewayTask, breezewayConfigured } from '@/lib/breezeway'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { getSetting, setSetting } from '@/lib/app-settings'
import { buildingHome } from '@/lib/segments'

// Mirror refresh for breezeway_tasks_sync. Pulls each relevant property's Breezeway
// tasks (including assignees) and upserts them, so the scheduler shows current
// assignments without waiting on a webhook. Never throws.
//
// Reliability: a full pull of all ~235 properties can exceed one serverless
// invocation, so we (a) scope to properties that have a Guesty checkout in the
// visible window and (b) process them SOONEST-CHECKOUT-FIRST. That guarantees
// today's and tomorrow's cleans always get fresh assignees first, even if the
// run is time-boxed before reaching every property.

function asArray(d: any): any[] {
  if (Array.isArray(d)) return d
  if (Array.isArray(d?.results)) return d.results
  if (Array.isArray(d?.data)) return d.data
  return []
}
function etToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
}
function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export async function syncBreezewayTasks(
  budgetMs = 250000
): Promise<{ ok: boolean; upserted: number; properties: number; total: number; done: boolean; reason?: string; error?: string; failedCalls?: number; upsertErrors?: number; pruned?: number; sweepFrom?: number; sweepSize?: number }> {
  if (!breezewayConfigured()) return { ok: false, upserted: 0, properties: 0, total: 0, done: false, reason: 'not configured' }
  const db = supabaseAdmin()

  const { data: propRows } = await db
    .from('breezeway_properties')
    .select('home_id, reference_property_id, status')
    .not('reference_property_id', 'is', null)
  const active = ((propRows || []) as any[]).filter((p) => String(p.status || '').toLowerCase() === 'active')
  // Map EVERY property with a Guesty reference — not just 'active' ones. Some real, occupied units
  // (e.g. Oasis) carry a stale status flag here; skipping them meant their tasks never reached the
  // mirror, so the board showed assigned cleans as unassigned. The checkout window below already
  // bounds how many properties we refresh, so this stays cheap.
  const propByRef = new Map<string, any>()
  for (const p of ((propRows || []) as any[])) { if (p.reference_property_id != null) propByRef.set(String(p.reference_property_id), p) }

  // Properties with a checkout in the visible window, ordered soonest-first.
  const today = etToday()
  const from = addDays(today, -1)
  const to = addDays(today, 21)
  // PAGED (2026-09-29). Three weeks of checkouts of every status runs past 1,000 rows, and
  // .limit(5000) returned 1,000 — the window silently ended about two weeks out, so a unit whose next
  // checkout was later than that waited for the round-robin sweep. A read that stops early is logged
  // and the run goes on with what it has (the sweep still covers the rest).
  const depRead = await pageRows<any>((a, b) => db
    .from('guesty_reservations')
    .select('listing_id, check_out')
    .gte('check_out', from)
    .lte('check_out', to)
    .order('check_out', { ascending: true }).order('id')
    .range(a, b), 5)
  if (depRead.truncated) console.error('[breezeway-sync] the checkout-window read stopped early — some units wait for the sweep')
  const deps = depRead.rows

  // Sort deps so TODAY and forward come first (ascending), then recent past last.
  const depsSorted = deps.slice().sort((a, b) => {
    const ax = String(a.check_out || ''), bx = String(b.check_out || '')
    const aPast = ax < today ? 1 : 0, bPast = bx < today ? 1 : 0
    if (aPast !== bPast) return aPast - bPast
    return ax < bx ? -1 : ax > bx ? 1 : 0
  })
  const seen = new Set<string>()
  let ordered: any[] = []
  for (const d of depsSorted) {
    const k = String(d.listing_id || '')
    if (!k || seen.has(k)) continue
    seen.add(k)
    const p = propByRef.get(k)
    if (p) ordered.push(p)
  }
  // Fallback: if we somehow found none, refresh everything.
  if (!ordered.length) ordered = active
  // BUILDING HOMES (12-21): 17 West / Eden / Rustic common areas have no Guesty listing, so the window above never reached
  // them and tasks deleted there stayed on the boards. Known building homes are pulled every run, scoped like the window.
  const bRows = await db.from('breezeway_properties').select('home_id, reference_property_id, status, name').is('reference_property_id', null).eq('status', 'active').limit(200)
  const buildingHomes = ((bRows.data || []) as any[]).filter(h => buildingHome(String(h.name || '')))
  ordered = buildingHomes.concat(ordered)

  // COVERAGE SWEEP.
  // The window above only touches units with a checkout in the next three weeks, so a unit that has
  // sat empty for months was NEVER refreshed. That is exactly the unit the day sheet is asked about
  // ("when was anyone last in here?"), and a mirror gap there reads as neglect. So after the urgent
  // properties, each run also sweeps the next slice of the whole portfolio, round-robin via a
  // cursor. 30 per run on a 30-minute cron covers all ~232 units roughly every 4 hours.
  const SWEEP = 40
  const windowed = new Set<string>()
  const all = (active.length ? active : Array.from(propByRef.values()))
    .slice()
    .sort((a, b) => String(a.home_id).localeCompare(String(b.home_id)))
  let cursor = 0
  if (all.length) {
    cursor = Number(await getSetting<number>('breezeway_sweep_cursor', 0)) || 0
    if (!Number.isFinite(cursor) || cursor < 0 || cursor >= all.length) cursor = 0
    const inOrder = new Set(ordered.map((p: any) => String(p.home_id)))
    for (let n = 0; n < ordered.length; n++) windowed.add(String(ordered[n].home_id))
    for (let n = 0; n < SWEEP; n++) {
      const p = all[(cursor + n) % all.length]
      if (p && !inOrder.has(String(p.home_id))) { ordered.push(p); inOrder.add(String(p.home_id)) }
    }
    // Advance the cursor up front: a run that dies half way should still move on rather than
    // re-sweeping the same slice forever.
    try { await setSetting('breezeway_sweep_cursor', (cursor + SWEEP) % all.length, 'cron') } catch {}
  }

  // SCOPED PULL (2026-09-18). Every 30 minutes this fetched and upserted the ENTIRE task history of
  // every property with a checkout in the window — up to 500 rows a property, almost all of them
  // finished months ago and unchanged. That was the largest single source of Supabase writes. The
  // window properties now pull scheduled_date −60d..+60d (everything a board, the PM ledger or the
  // labor week reads live); older rows stay in the mirror from when they were first pulled. The
  // sweep slice still pulls a property's whole history, so an unscheduled task or a very old row
  // is refreshed within ~3 hours instead of never.
  const dISO = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10)
  const scopedRange = `&scheduled_date=${dISO(-60)},${dISO(60)}`
  const started = Date.now()
  let i = 0
  let upserted = 0
  // FAILURES ARE COUNTED, NOT SWALLOWED (2026-09-28 audit #5). Every failed property used to be a
  // silent `continue` and every upsert error was ignored, so a token failure, a 429 storm or a
  // schema drift in mapBreezewayTask recorded a green receipt with nothing written.
  let failedCalls = 0
  let upsertErrors = 0
  let pruned = 0
  let firstError = ''
  for (; i < ordered.length; i++) {
    if (Date.now() - started > budgetMs) break
    const p: any = ordered[i]
    let r: any
    try {
      const scoped = windowed.has(String(p.home_id))
      r = await bzApi('/task/?home_id=' + encodeURIComponent(String(p.home_id)) + (scoped ? scopedRange : '') + '&limit=500')
    } catch (e: any) {
      failedCalls++
      if (!firstError) firstError = String(e?.message || e).slice(0, 160)
      continue
    }
    if (!r?.ok) {
      failedCalls++
      if (!firstError) firstError = 'Breezeway ' + (r?.status ?? '?') + ' on home ' + String(p.home_id) + ': ' + String(r?.text || '').slice(0, 120)
      continue
    }
    const arr = asArray(r.data)
    const scopedPull = windowed.has(String(p.home_id))
    // DELETED IN BREEZEWAY (team feedback 12-21: "we delete the task in BW but it still shows in Lighthouse"). Breezeway's
    // task list leaves deleted tasks out, and this sync only ever upserted, so a task deleted in Breezeway kept its last
    // status ('created') in the mirror forever. After a COMPLETE pull (under the 500 cap, no next page) any open mirror row
    // of this home inside the pulled range that Breezeway no longer lists is checked one by one: a 404 or a 'deleted'
    // status marks it deleted. Anything else (an error, a task that still exists) is left alone.
    if (arr.length < 500 && !(r.data && r.data.next)) {
      try { pruned += await pruneGone(db, p.home_id, new Set(arr.map((t: any) => String(t?.id ?? '')).filter(Boolean)), scopedPull ? [dISO(-60), dISO(60)] : null, started, budgetMs) }
      catch (e: any) { if (!firstError) firstError = 'prune: ' + String(e?.message || e).slice(0, 160) }
    }
    if (!arr.length) continue
    const now = new Date().toISOString()
    const rows = arr
      .map(mapBreezewayTask)
      .filter((t: any) => t?.id)
      .map((t: any) => {
        const rp = parseFloat(String(t.rate_paid ?? '').replace(/[^0-9.]/g, ''))
        return {
          ...t,
          rate_paid: Number.isFinite(rp) ? rp : null,
          home_id: p.home_id,
          reference_property_id: p.reference_property_id,
          synced_at: now,
        }
      })
    if (!rows.length) continue
    // Keep going either way — a single property failure should not abort the whole refresh — but
    // count it: any upsert error fails the run.
    try {
      const { error } = await db.from('breezeway_tasks_sync').upsert(rows, { onConflict: 'id' })
      if (!error) upserted += rows.length
      else { upsertErrors++; if (!firstError) firstError = 'upsert: ' + String(error.message).slice(0, 160) }
    } catch (e: any) {
      upsertErrors++
      if (!firstError) firstError = 'upsert: ' + String(e?.message || e).slice(0, 160)
    }
  }
  // ok:false when more than a fifth of the properties this run reached failed, or any upsert did.
  const tooManyFailed = i > 0 && failedCalls > i * 0.2
  const ok = !tooManyFailed && upsertErrors === 0
  const reason = ok ? undefined
    : (tooManyFailed ? failedCalls + ' of ' + i + ' properties failed' : '') +
      (tooManyFailed && upsertErrors ? '; ' : '') +
      (upsertErrors ? upsertErrors + ' upsert error(s)' : '') +
      (firstError ? ' — first: ' + firstError : '')
  return {
    ok, upserted, properties: i, total: ordered.length, done: i >= ordered.length,
    failedCalls, upsertErrors, pruned, ...(ok ? {} : { reason, error: reason }),
    sweepFrom: cursor, sweepSize: SWEEP,
  }
}

/** Open statuses a deleted task could be stuck on in the mirror. */
const OPEN = ['created', 'in_progress', 'pending', 'scheduled']
/**
 * Mirror rows of one home that Breezeway's complete list no longer has: confirm each with a single-task read and mark the
 * deleted ones. At most 15 checks per home per run (a big gap heals over a few runs). Returns how many were marked.
 */
async function pruneGone(db: any, homeId: any, listed: Set<string>, range: [string, string] | null, started: number, budgetMs: number): Promise<number> {
  let q = db.from('breezeway_tasks_sync').select('id').eq('home_id', homeId).in('status', OPEN)
  if (range) q = q.gte('scheduled_date', range[0]).lte('scheduled_date', range[1])
  const { data, error } = await q.limit(400)
  if (error) throw new Error(error.message)
  const gone = ((data || []) as any[]).map(x => String(x.id)).filter(id => !listed.has(id)).slice(0, 15)
  let n = 0
  for (const id of gone) {
    if (Date.now() - started > budgetMs) break
    const one = await bzApi('/task/' + encodeURIComponent(id)).catch(() => null)
    if (!one) continue
    const st = String(one.data?.type_task_status?.code || one.data?.status || '').toLowerCase()
    if (one.status === 404 || (one.ok && st === 'deleted')) {
      const { error: e2 } = await db.from('breezeway_tasks_sync').update({ status: 'deleted', synced_at: new Date().toISOString() }).eq('id', id).in('status', OPEN)
      if (!e2) n++
    }
  }
  return n
}
