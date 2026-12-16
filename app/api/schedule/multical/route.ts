// THE SCHEDULER'S MULTI-CALENDAR (Jon, 2026-11-10: "Love a multi calendar for scheduler, so we can
// block units, but also filter by checkouts, checkout/arrivals, vacant etc." · "Blocks only for
// certain team" · "calendar on scheduler / multi cal view on tab at top").
//
//   GET  /api/schedule/multical?start=YYYY-MM-DD&days=21
//        → { today, days[], units[{ listingId, unit, building, market, beds, cells[], stays[] }], unsure[], canBlock }
//   POST /api/schedule/multical { op:'block', listingId, from, to, reason, note }
//        → blocks the NIGHTS from..to (inclusive) in Guesty
//
// REVAMP (Jon, 2026-11-10: "not great … blocking hard to do, hard to see, really ugly" → mockup
// approved "better"). The page gets the raw material and works out each day itself: the live stays
// (with their Guesty notes, and isNew for a booking made in the last 36h — "just say new booking"),
// and Guesty's own blocks collapsed into runs of nights with their reason and note.
//
// WHO MAY BLOCK. Blocking closes the dates on every channel, so it is gated twice: 'schedule' at edit
// level (the page's own write gate), AND the person is an admin, carries the per-person feature flag
// `calendar_blocker`, or is on the list in app_settings 'multical_blockers' ({ emails: [...] }).
// Until Jon names people, that means admins only.
// The server re-reads the stays before writing and refuses any night a live stay covers.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { blockListingNights, getToken } from '@/lib/guesty'
import { loadMultiCal, type MultiCalCore } from '@/lib/multical-data'
import { guestyFetch } from '@/lib/guesty-retry'
import { appendReservationNote } from '@/lib/claim-note'
import { isLiveStay } from '@/lib/stay-status'
import { getSetting } from '@/lib/app-settings'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const str = (v: any) => String(v ?? '').trim()
const isYmd = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)
const plus = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

// The types and the loader live in lib/multical-data (2026-12-16) so the task date picker and the
// scheduler prompt read exactly what this calendar reads. Re-exported for the page's import.
export type { McUnit, McStay, McBlock } from '@/lib/multical-data'
export type MultiCalData = MultiCalCore & { ok: true; canBlock: boolean }

async function mayBlock(access: any): Promise<boolean> {
  if (access?.role === 'admin') return true
  if (String(access?.email || '').toLowerCase() === 'jon@stay-hospitality.com') return true
  if ((access?.features as any)?.calendar_blocker === true) return true // per-person flag, like door_code_approver
  const email = String(access?.email || '').toLowerCase()
  if (!email) return false
  const v = await getSetting<any>('multical_blockers', null).catch(() => null)
  const list: string[] = Array.isArray(v?.emails) ? v.emails.map((x: any) => String(x).toLowerCase().trim()) : []
  return list.indexOf(email) >= 0
}

export async function GET(req: NextRequest) {
  const gate = await requireLevel('schedule', 'view')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const start = isYmd(str(sp.get('start'))) ? str(sp.get('start')) : plus(ymd(new Date()), -2)
  const n = Math.min(42, Math.max(7, Number(sp.get('days')) || 21))
  try {
    const core = await loadMultiCal({ start, days: n })
    const body: MultiCalData = { ok: true, ...core, canBlock: await mayBlock(gate.access) }
    return NextResponse.json(body)
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const who = String(gate.access?.email || '').split('@')[0] || 'team'

  // ADD A NOTE (Jon, 2026-11-10 "ok do it"): appended — never replacing — to the reservation's
  // Guesty Reservation Notes, read from Guesty first (lib/claim-note's safe write). Anyone with
  // edit on the schedule can note; only blocking is limited.
  if (body?.op === 'note') {
    const reservationId = str(body?.reservationId)
    const text = str(body?.note).replace(/\s+/g, ' ').slice(0, 400)
    if (!reservationId || !text) return NextResponse.json({ error: 'write a note first' }, { status: 400 })
    const today = ymd(new Date())
    const r = await appendReservationNote(supabaseAdmin(), reservationId, `[${today}] ${who}: ${text}`)
    if (!r.ok) return NextResponse.json({ error: r.error || 'Guesty refused the note' }, { status: 502 })
    return NextResponse.json({ ok: true })
  }

  // LIFT A BLOCK: sets the block's nights back to available in Guesty. Only the nights of a block
  // the page showed, only from today on, and only by someone allowed to block.
  if (body?.op === 'unblock') {
    if (!(await mayBlock(gate.access))) return NextResponse.json({ error: 'Only approved team members can lift blocks.' }, { status: 403 })
    const listingId = str(body?.listingId)
    const today = ymd(new Date())
    let from = str(body?.from).slice(0, 10)
    const to = str(body?.to).slice(0, 10)
    if (!listingId || !isYmd(from) || !isYmd(to) || to < from) return NextResponse.json({ error: 'which block?' }, { status: 400 })
    if (to < today) return NextResponse.json({ error: 'that block is already in the past' }, { status: 400 })
    if (from < today) from = today
    let token = ''
    try { token = await getToken() } catch { token = '' }
    if (!token) return NextResponse.json({ error: 'no Guesty token' }, { status: 502 })
    const base = process.env.GUESTY_BASE_URL || 'https://open-api.guesty.com/v1'
    const res = await guestyFetch(`${base}/availability-pricing/api/calendar/listings/${encodeURIComponent(listingId)}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ startDate: from, endDate: to, status: 'available', note: `Unblocked from Lighthouse Schedule calendar by ${who}` }),
    })
    if (!res.ok) return NextResponse.json({ error: 'Guesty refused: ' + res.status + ' ' + (await res.text().catch(() => '')).slice(0, 140) }, { status: 502 })
    return NextResponse.json({ ok: true, from, to })
  }

  if (body?.op !== 'block') return NextResponse.json({ error: 'unknown op' }, { status: 400 })
  if (!(await mayBlock(gate.access))) return NextResponse.json({ error: 'Blocking is limited to approved team members — ask Jon to add you.' }, { status: 403 })
  const listingId = str(body?.listingId)
  const from = str(body?.from).slice(0, 10)
  const to = str(body?.to || body?.from).slice(0, 10)
  const today = ymd(new Date())
  if (!listingId || !isYmd(from) || !isYmd(to) || to < from) return NextResponse.json({ error: 'pick a unit and the nights to block' }, { status: 400 })
  if (from < today) return NextResponse.json({ error: 'pick nights from today on' }, { status: 400 })
  if (plus(from, 60) < to) return NextResponse.json({ error: 'block at most 60 nights at a time' }, { status: 400 })
  const reason = body?.reason === 'Owner block' ? 'Owner block' : body?.reason === 'Other' ? 'Other' : 'Maintenance'
  // Re-read the stays now — never trust the page's copy. Any live stay covering a chosen night stops it.
  const { data: rs } = await supabaseAdmin().from('guesty_reservations').select('check_in,check_out,status,guest_name')
    .eq('listing_id', listingId).lte('check_in', to).gt('check_out', from).limit(20)
  const clash = ((rs || []) as any[]).filter(x => isLiveStay(x.status))
  if (clash.length) return NextResponse.json({ error: `${clash[0].guest_name || 'A guest'} is booked ${str(clash[0].check_in).slice(0, 10)} → ${str(clash[0].check_out).slice(0, 10)} — nothing was blocked` }, { status: 409 })
  const note = `${str(body?.note).slice(0, 200) || reason} — blocked from Lighthouse Schedule calendar by ${who}`
  try { await blockListingNights(listingId, from, to, note, reason) } catch (e: any) {
    return NextResponse.json({ error: 'Guesty refused: ' + String(e?.message || e).slice(0, 160) }, { status: 502 })
  }
  return NextResponse.json({ ok: true, listingId, from, to, reason })
}
