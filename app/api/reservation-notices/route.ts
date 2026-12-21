// RESERVATION NOTICES — the desk behind /reservation-emails.
//
// One row = one booking we owe one building an email about. This route lists them, files new ones,
// edits them, marks them sent and soft-deletes. The email itself is composed by lib/reservation-draft
// so the desk, this API and the future Gmail sender never drift apart.
//
// Recipients/wording/lead time come from app_settings 'reservation_emails' (the /users admin card),
// never from this table — a building changing its front-desk address is not a schema change.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess, isSuperadmin , requireLevel} from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSetting } from '@/lib/app-settings'
import { RESERVATION_EMAILS_KEY, mergeProperties, renderBody, isPortal } from '@/lib/reservation-emails'
import { buildDraft, dupeKeyFor, tokensForNotice, urgencyOf, type Notice } from '@/lib/reservation-draft'
import { pageRows } from '@/lib/db-page'
import { guestTotal, portalFields, portalNames, portalTask } from '@/lib/portal-rules'
import { checksForNotices } from '@/lib/notice-checks'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const TABLE = 'reservation_notices'
const MISSING = 'This needs the reservation-notices migration — run supabase/migrations/015_reservation_notices.sql in Supabase, then reload.'

/**
 * Is this error just "the table isn't there yet"?
 *
 * Postgres says `relation "x" does not exist`, but PostgREST answers a MISSING table with
 * `Could not find the table 'public.x' in the schema cache` — a different sentence entirely.
 * It also says that when the table DOES exist but PostgREST hasn't reloaded its cache since the
 * migration ran, which is why the operator message below mentions the reload.
 */
function isMissingTable(msg: any): boolean {
  return /relation .* does not exist|does not exist|schema cache|find the table/i.test(String(msg || ''))
}

function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function trimmed(v: any, max = 300): string { return str(v).trim().slice(0, max) }
function dateOnly(v: any): string { const m = str(v).slice(0, 10).match(/^\d{4}-\d{2}-\d{2}$/); return m ? m[0] : '' }
function intOrNull(v: any): number | null {
  if (v === '' || v === null || v === undefined) return null
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n >= 0 && n < 100 ? n : null
}

/** The editable shape, shared by create and update so the two can never accept different fields. */
function fieldsFrom(b: any) {
  return {
    property_id: trimmed(b.property_id, 40).toLowerCase(),
    listing_id: trimmed(b.listing_id, 60) || null,
    unit_no: trimmed(b.unit_no, 40),
    guest_name: trimmed(b.guest_name, 120),
    guest_phone: trimmed(b.guest_phone, 60) || null,
    guest_email: trimmed(b.guest_email, 200) || null,
    arrival_date: dateOnly(b.arrival_date),
    departure_date: dateOnly(b.departure_date) || null,
    booking_date: dateOnly(b.booking_date) || null,
    eta: trimmed(b.eta, 40) || null,
    adults: intOrNull(b.adults),
    children: intOrNull(b.children),
    pets: trimmed(b.pets, 120) || null,
    pet_breed: trimmed(b.pet_breed, 120) || null,
    confirmation_code: trimmed(b.confirmation_code, 60) || null,
    channel: trimmed(b.channel, 60) || null,
  }
}

export async function GET(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()

  const properties = mergeProperties(await getSetting<any>(RESERVATION_EMAILS_KEY, null))
  const byId: Record<string, any> = {}
  for (const p of properties) byId[p.id] = p

  const sp = req.nextUrl.searchParams
  const q = trimmed(sp.get('q'), 80).toLowerCase()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const back = new Date(); back.setDate(back.getDate() - 60)
  const floor = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(back)

  try {
    // ONE fetch, split into Today and Upcoming below.
    //
    // The window is bounded at 60 days back so sent history cannot grow without limit, but note
    // what survives the filter afterwards: today's notices (sent or not) AND anything older that
    // was never sent. A missed notice from a previous day must never quietly disappear — that is
    // the exact failure this whole screen exists to catch.
    //
    // PAGED (2026-09-29). The auto-pull files a notice for every booking at a configured building (30
    // days ahead hourly, up to 120 by hand), so 60 days back plus what is ahead can pass 1,000 rows —
    // and one capped read, soonest first, would silently drop the furthest-out notices and undercount
    // Upcoming. The first query error is kept so the missing-table message below still works.
    let error: any = null
    // ?scope=today (the Today tile, 2026-11-09 audit). The tile prints today's list and its counts,
    // and was paying for 60 days of sent history plus everything ahead on every poll. Scoped, the
    // read is exactly the Today section below — arriving today, or earlier and still unsent — so
    // `upcoming` comes back empty and the counts cover today only. The Notices board does not pass it.
    const todayOnly = sp.get('scope') === 'today'
    const dayAfter = new Date(today + 'T12:00:00Z'); dayAfter.setUTCDate(dayAfter.getUTCDate() + 1)
    const tomorrow = dayAfter.toISOString().slice(0, 10)
    const paged = await pageRows((a, b) => {
      let read = supabaseAdmin().from(TABLE).select('*')
        .is('deleted_at', null)
        .gte('arrival_date', floor)
      if (todayOnly) read = read.lt('arrival_date', tomorrow).or('sent_at.is.null,arrival_date.gte.' + today)
      return read
        .order('arrival_date', { ascending: true }).order('id')
        .range(a, b)
        .then((r: any) => { if (r && r.error && !error) error = r.error; return r })
    })
    const data = paged.rows
    if (paged.truncated && !error) console.error('reservation-notices: read stopped at the page budget')
    // The table only exists after migration 015 — say so plainly instead of throwing a 500.
    if (error) {
      return NextResponse.json({
        ok: false, needsMigration: isMissingTable(error.message),
        error: error.message, properties, rows: [],
      })
    }

    const now = new Date()
    let rows = ((data || []) as any[]).map(r => {
      const p = byId[r.property_id]
      // A notice whose building was renamed or removed from the config must still be visible and
      // still say which building it was for — it just cannot be drafted until the config is fixed.
      const viaPortal = isPortal(p)
      const draft = p && !viaPortal ? buildDraft(p, r as Notice) : null
      // A PORTAL BUILDING GETS A STEP, NOT A LETTER (Jon, 2026-12-21): the link, the details to copy
      // in, and what the row is asking for (register, update, or take a guest back out).
      const portal = p && viaPortal ? {
        url: p.portalUrl, login: p.portalLogin || '', task: portalTask(r), note: r.portal_change ? str(r.portal_change.note) : '',
        fields: portalFields(r, renderBody(p, tokensForNotice(p, r as Notice))),
        names: portalNames(r), guests: guestTotal(r),
      } : null
      return {
        ...r,
        propertyName: p ? p.name : r.property_id,
        propertyMissing: !p,
        leadHours: p ? p.leadHours : null,
        urgency: p ? urgencyOf(r as Notice, p.leadHours, now) : 'upcoming',
        attach: p ? p.attachPdf : false,
        // Only auto-build where the building actually wants a form AND auto-build is left on.
        autoBuild: !!(p && p.attachPdf && p.autoBuildForm),
        propertyOrder: p ? properties.findIndex(x => x.id === p.id) : 999,
        // Nobody to write to is only a gap where somebody is written to.
        hasRecipient: !!(p && (viaPortal || p.to.trim())),
        draft, portal,
      }
    })

    if (q) {
      rows = rows.filter(r => (str(r.guest_name) + ' ' + str(r.unit_no) + ' ' + str(r.propertyName) + ' ' + str(r.confirmation_code)).toLowerCase().includes(q))
    }

    const onDay = (r: any) => String(r.arrival_date || '').slice(0, 10)
    // TODAY = arriving today, plus anything already overdue and still unsent.
    const today_ = rows.filter(r => onDay(r) === today || (onDay(r) < today && !r.sent_at))
    const upcoming = rows.filter(r => onDay(r) > today)
    // Unsent first inside each section — the work sorts above the record of work done.
    // Grouped by building, then work above done, then soonest first.
    const bySend = (a: any, b: any) =>
      (a.propertyOrder - b.propertyOrder) ||
      ((a.sent_at ? 1 : 0) - (b.sent_at ? 1 : 0)) ||
      onDay(a).localeCompare(onDay(b))
    today_.sort(bySend); upcoming.sort(bySend)

    // CHANNEL, ID AND DEPOSIT, ON THE LINE (Jon, 2026-10-07). Only for the two lists the desk
    // actually reads — the 60 days of sent history behind them would double the work for nothing.
    try {
      const live = today_.concat(upcoming).slice(0, 600)
      const checks = await checksForNotices(live)
      for (const r of live) (r as any).check = checks[r.id] || null
    } catch (e: any) {
      // The ID/deposit side is an addition to this screen, never a reason it fails to load.
      console.error('reservation-notices: checks lookup failed', String(e?.message || e))
    }

    const openToday = today_.filter(r => !r.sent_at)
    return NextResponse.json({
      // Scoped, `rows` would be the Today list a second time.
      ok: true, today: today_, upcoming, rows: todayOnly ? [] : rows, properties, todayDate: today,
      counts: {
        toSend: openToday.length,
        sentToday: today_.length - openToday.length,
        upcoming: upcoming.length,
        upcomingToSend: upcoming.filter(r => !r.sent_at).length,
        late: openToday.filter(r => r.urgency === 'late').length,
        due: openToday.filter(r => r.urgency === 'due').length,
        blocked: today_.concat(upcoming).filter(r => !r.sent_at && !r.hasRecipient).length,
      },
    })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200), properties, rows: [] }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'reservation-emails' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('reservation-emails', 'edit')
  if (!__gate.ok) return __gate.res
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const b = await req.json().catch(() => ({} as any))
  const f = fieldsFrom(b)

  if (!f.property_id) return NextResponse.json({ ok: false, error: 'Which building is this for?' }, { status: 400 })
  if (!f.unit_no) return NextResponse.json({ ok: false, error: 'Unit number is required.' }, { status: 400 })
  if (!f.guest_name) return NextResponse.json({ ok: false, error: 'Guest name is required.' }, { status: 400 })
  if (!f.arrival_date) return NextResponse.json({ ok: false, error: 'Arrival date is required.' }, { status: 400 })
  if (f.departure_date && f.departure_date < f.arrival_date) {
    return NextResponse.json({ ok: false, error: 'Departure is before arrival.' }, { status: 400 })
  }

  const properties = mergeProperties(await getSetting<any>(RESERVATION_EMAILS_KEY, null))
  if (!properties.some(p => p.id === f.property_id)) {
    return NextResponse.json({ ok: false, error: 'That building is not set up in Users & admin → Reservation emails.' }, { status: 400 })
  }

  const row = {
    ...f,
    reservation_id: trimmed(b.reservation_id, 60) || null,
    dupe_key: dupeKeyFor(f),
    created_by: access.email || null,
  }

  try {
    const { data, error } = await supabaseAdmin().from(TABLE).insert(row).select().single()
    if (error) {
      if (/duplicate key|unique/i.test(error.message)) {
        return NextResponse.json({ ok: false, duplicate: true, error: 'That booking is already on the list.' }, { status: 409 })
      }
      return NextResponse.json({ ok: false, needsMigration: isMissingTable(error.message), error: isMissingTable(error.message) ? MISSING : error.message }, { status: 400 })
    }
    return NextResponse.json({ ok: true, row: data })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'reservation-emails' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('reservation-emails', 'edit')
  if (!__gate.ok) return __gate.res
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const b = await req.json().catch(() => ({} as any))
  const id = trimmed(b.id, 60)
  if (!id) return NextResponse.json({ ok: false, error: 'Which notice?' }, { status: 400 })

  const patch: Record<string, any> = { updated_at: new Date().toISOString() }

  // Marking sent is its own action rather than a field edit — it is the thing that takes a row off
  // the desk, and it records WHO said so.
  if (b.markSent === true) { patch.sent_at = new Date().toISOString(); patch.sent_by = access.email || null }
  else if (b.markSent === false) { patch.sent_at = null; patch.sent_by = null }

  // Every guest to register at a portal building, one per line. Guesty only knows the lead guest.
  if (typeof b.guestNames === 'string') patch.guest_names = portalNames({ guest_name: '', guest_names: b.guestNames.slice(0, 2400) }).join('\n') || null

  // "Not registered after all" also forgets what we thought the portal held.
  if (b.markSent === false) {
    const { data: was } = await supabaseAdmin().from(TABLE).select('*').eq('id', id).maybeSingle()
    const reg = was ? (was as any).portal_registered : null
    if (reg && reg.removed) {
      // Undoing a removal: the guest is still in the portal, so the row asks for the removal again.
      patch.portal_registered = { ...reg, removed: false }
      patch.portal_change = { kind: 'cancelled', at: patch.updated_at, note: 'The portal still has ' + str(reg.unit_no) + ', and the booking is gone.' }
    } else if (reg) { patch.portal_registered = null; patch.portal_change = null }
  }

  if (b.fields && typeof b.fields === 'object') {
    const f = fieldsFrom(b.fields)
    if (!f.unit_no || !f.guest_name || !f.arrival_date) {
      return NextResponse.json({ ok: false, error: 'Unit, guest and arrival date are all required.' }, { status: 400 })
    }
    if (f.departure_date && f.departure_date < f.arrival_date) {
      return NextResponse.json({ ok: false, error: 'Departure is before arrival.' }, { status: 400 })
    }
    Object.assign(patch, f, { dupe_key: dupeKeyFor(f) })
  }

  try {
    const { data, error } = await supabaseAdmin().from(TABLE).update(patch).eq('id', id).is('deleted_at', null).select().single()
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true, row: data })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'reservation-emails' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('reservation-emails', 'edit')
  if (!__gate.ok) return __gate.res
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  // Deleting is owner-only and soft: a notice is the evidence we told a building, so it is never
  // actually removed. The partial unique indexes ignore deleted rows, so the booking can be re-filed.
  if (!isSuperadmin(access.email)) return NextResponse.json({ ok: false, error: 'Only the owner can delete a notice.' }, { status: 403 })
  const id = trimmed(req.nextUrl.searchParams.get('id'), 60)
  if (!id) return NextResponse.json({ ok: false, error: 'Which notice?' }, { status: 400 })
  try {
    const { error } = await supabaseAdmin().from(TABLE).update({ deleted_at: new Date().toISOString() }).eq('id', id)
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
