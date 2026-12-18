// PUBLIC, PII-SAFE weekly board for vendors + Salato front desk.
// Arrivals / Departure cleans / Active reservations for one scope's listings.
// No guest names / phone / email / notes — unit, dates, times, bedrooms, door code, guest count, source.
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { linkGate } from '@/lib/passcode-gate'
import { customFieldNameMap } from '@/lib/custom-fields'
import { isDepartureCleanName } from '@/lib/breezeway'
import { salatoListings } from '@/lib/salato-units'
import { salatoVerifyToken } from '@/lib/salato-verify-token'
import { pageRows } from '@/lib/db-page'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// AUDIENCE (2026-09-18 audit). The header of this file promised "no guest names / phone / email /
// notes" and the rows carried all three to any share-password holder. A cleaning crew needs the
// unit, the dates and the day-of code; the Salato FRONT DESK checks guests in by name and calls
// them, so that board keeps them. 'crew' is the default for anything added here later.
type Audience = 'crew' | 'desk'
const SCOPES: Record<string, { label: string; re: RegExp; audience: Audience }> = {
  botanica: { label: 'Botanica', re: /botanica/i, audience: 'crew' },
  pt: { label: 'Park Towers', re: /park\s*towers?|\bpt\b/i, audience: 'crew' },
  'amrit-capri-lucerne': { label: 'Amrit / Capri / Lucerne', re: /amrit|capri|lucerne/i, audience: 'crew' },
  salato: { label: 'Salato', re: /salato/i, audience: 'desk' },
}
const LIVE = /confirm|checked/i
const DOOR_CODE_FIELD = '695af1454ebbdc00137c3f41'
// Per-reservation access code (changes per stay) — this is the code valid on that day.
const RES_CODE_FIELD = '693adec2ab73940025856e56'
// Two-way notes live in Guesty's "reservation_notes" custom field (welcome-call writes it too).
const RES_NOTES_FIELD = '695f16830cb54c001400b3ff'
// Any custom field whose NAME contains "code" is an access secret — never dumped in the generic list.
const isCodeField = (name: string) => /code/i.test(name)
// A real EXTENSION is signalled only by a DEPARTURE/turnover clean scheduled while the guest is still
// in-house (their planned checkout clean got overrun). Mid-stay / refresh / linen / strip / inspection /
// walkthrough / touch-up tasks during a stay are NORMAL and must NEVER be flagged as an extension —
// flagging those was showing "Extended · do not clean" on guests (e.g. Wahiba) who never extended.
// The departure-clean test is the ONE shared rule in lib/breezeway (name must SAY it is the
// turnover) — this file used to keep a looser local copy where a bare "clean" matched, which is
// exactly the drift the shared rule was written to stop (owner policy, 2026-08-04).
// Internal/tracking fields (QC flags, OTA ids, sync markers) — not useful to a vendor, kept off the board.
const isInternalField = (name: string) => /sensitive|verified|booking_call|welcome|_id$|confirmation_number|_email_sent|added_to_app|date_of_last|asana|breezeway|glitch/i.test(name)
function prettyLabel(s: string): string { return String(s || '').replace(/[_/]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()).trim() }
function ymd(d: Date) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) }
function addDays(iso: string, n: number) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function hhmm(v: any): string { const s = v ? String(v) : ''; return s.length >= 16 ? s.slice(11, 16) : '' }
function timeET(iso: any): string { if (!iso) return ''; const d = new Date(String(iso)); if (isNaN(d.getTime())) return ''; return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) }
function cfValue(raw: any, fieldId: string): string | null {
  const arr = Array.isArray(raw?.customFields) ? raw.customFields : []
  for (const c of arr) { const fid = typeof c?.fieldId === 'object' ? c?.fieldId?._id : c?.fieldId; if (String(fid) === fieldId) return c?.value != null ? String(c.value) : null }
  return null
}

export async function GET(req: NextRequest) {
  const code = String(new URL(req.url).searchParams.get('v') || '').toLowerCase()
  // ITS OWN LINK ROW, ITS OWN PASSCODE (2026-09-18). /vendor/<code> is share_links row `<code>`:
  // the four original boards keep their old codes (botanica, pt, amrit-capri-lucerne, salato) and
  // any extra board minted on /links carries a random code with scope.vendor naming the crew. The
  // vendor password every crew used to share is gone. A link may also be cut down to some of the
  // scope's buildings (scope.buildings) so one crew's link shows one tower.
  const gate = await linkGate(code, { kinds: ['vendor-board'] })
  if (!gate.ok) return gate.res
  const v = String(gate.link.scope?.vendor || code).toLowerCase()
  const scope = SCOPES[v]
  if (!scope) return NextResponse.json({ ok: false, error: 'Unknown link' }, { status: 404 })
  const onlyBuildings = Array.isArray(gate.link.scope?.buildings) ? gate.link.scope.buildings.map((b: any) => String(b).toLowerCase()).filter(Boolean) : []
  // Signed-in Stayboard user (not just a share-password viewer)? Guest ID/selfie/signature photos
  // are shown ONLY to signed-in users; a share-only viewer never receives the image URLs.
  // A LIGHTHOUSE user (allowlisted, active), the same bar as the field board: this flag now also
  // decides who sees guest names / phones on a crew board, so a bare Supabase session is not enough.
  const isAppUser = gate.signedIn
  try {
    const db = supabaseAdmin()
    const today = ymd(new Date())
    const start = addDays(today, -1)
    const end = addDays(today, 6)
    const farEnd = addDays(today, 30)
    const pastStart = addDays(today, -30)
    const { data: listings } = await db.from('guesty_listings').select('id,nickname,title,building,bedrooms,pictures,cfRaw:raw->customFields,coRaw:raw->>defaultCheckOutTime,ciRaw:raw->>defaultCheckInTime')
    // The Salato scope reads the team's editable unit set so a new building shows on the vendor
    // board the moment it is added at /salato → Units; every other scope stays on its name rule.
    const salatoIds = v === 'salato' ? (await salatoListings(db)).match : null
    const inScope = (id: string, name: string, building: any) => {
      if (onlyBuildings.length && onlyBuildings.indexOf(str(building).toLowerCase()) < 0) return false
      return salatoIds ? salatoIds[id] !== undefined : (scope.re.test(str(building)) || scope.re.test(name))
    }
    const match: Record<string, { name: string; bedrooms: number | null; doorCode: string | null; checkOutTime: string | null; checkInTime: string | null }> = {}
    const bannerCands: { name: string; url: string; count: number; full: boolean }[] = []
    for (const l of (listings || []) as any[]) {
      const name = l.nickname || l.title || 'Unit'
      if (inScope(String(l.id), name, l.building)) {
        match[String(l.id)] = { name, bedrooms: l.bedrooms ?? null, doorCode: cfValue({ customFields: l.cfRaw }, DOOR_CODE_FIELD), checkOutTime: l.coRaw || null, checkInTime: l.ciRaw || null }
        // Photos live on the mirror as an array of URL strings (see lib/guesty pictures map).
        const pics = Array.isArray(l.pictures) ? l.pictures.filter((p: any) => typeof p === 'string' && p.indexOf('https://') === 0) : []
        if (pics.length) bannerCands.push({ name, url: str(pics[0]), count: pics.length, full: /\bfull\b/i.test(name) })
      }
    }
    // Banner photo for this scope: prefer a "Full"/building hero, then the listing with the most photos.
    bannerCands.sort((a, b) => (a.full === b.full ? 0 : a.full ? -1 : 1) || b.count - a.count)
    const autoBanner = bannerCands.length ? bannerCands[0].url : null
    const seenBanner = new Set<string>()
    const bannerOptions: { name: string; url: string }[] = []
    for (const c of bannerCands) { if (seenBanner.has(c.url)) continue; seenBanner.add(c.url); bannerOptions.push({ name: c.name, url: c.url }); if (bannerOptions.length >= 12) break }
    // A saved pick (app_settings key 'banner_overrides') wins over the auto-pick, for everyone on the link.
    let bannerOverride: string | null = null
    try {
      const { data: bo } = await db.from('app_settings').select('value').eq('key', 'banner_overrides').limit(1)
      const row: any = Array.isArray(bo) ? bo[0] : null
      if (row && row.value) { const j = JSON.parse(row.value); const u = j && typeof j === 'object' ? j['board:' + v] : null; if (typeof u === 'string' && u) bannerOverride = u }
    } catch {}
    const bannerImage = bannerOverride || autoBanner
    const ids = Object.keys(match)
    if (!ids.length) return NextResponse.json({ ok: true, label: scope.label, today, start, end, unitCount: 0, bannerImage, bannerOverride, bannerOptions, arrivals: [], departures: [], active: [], upcoming: [], past: [], needsVerify: [] })
    // custom-field id -> human name (for the parking / details list). Resolves from the table first,
    // falls back to Guesty's live definitions, cached 1h — so names work even if the table is unpopulated.
    const cfNameById = await customFieldNameMap()
    // Pull reservations touching [start, farEnd] (a 30-day horizon so we can also show what's upcoming),
    // paged to clear the 1000-row cap on bigger scopes — on a stable order, so a page boundary can
    // never repeat or skip a booking (lib/db-page).
    const resPaged = await pageRows((a, b) => db.from('guesty_reservations').select('id,listing_id,guest_name,guest_phone,check_in,check_out,nights,status,source,confirmation_code,notes,custom_fields,raw').in('listing_id', ids).lte('check_in', farEnd).gte('check_out', pastStart).order('id').range(a, b), 6)
    if (resPaged.truncated) console.error('public/board: reservation read stopped early —', v)
    const resAll: any[] = resPaged.rows
    const live = resAll.filter(r => LIVE.test(str(r.status)))
    const arrKey: Record<string, boolean> = {}
    for (const r of live) arrKey[String(r.listing_id) + '|' + str(r.check_in).slice(0, 10)] = true
    const row = (r: any) => {
      const m = match[String(r.listing_id)]
      const raw = r.raw || {}
      const ci = str(r.check_in).slice(0, 10)
      const co = str(r.check_out).slice(0, 10)
      // Code valid on THIS stay's day: the reservation's own access code, else the listing's static code.
      const resCode = cfValue({ customFields: Array.isArray(r.custom_fields) && r.custom_fields.length ? r.custom_fields : raw.customFields }, RES_CODE_FIELD)
      // All non-secret custom fields (parking, plate, amenities, etc.) + the two-way reservation_notes value.
      const cfArr: any[] = Array.isArray(r.custom_fields) && r.custom_fields.length ? r.custom_fields : (Array.isArray(raw.customFields) ? raw.customFields : [])
      const customFields: { label: string; value: string }[] = []
      let resNotes = ''
      for (const c of cfArr) {
        const fid = typeof c?.fieldId === 'object' ? c?.fieldId?._id : c?.fieldId
        const val = c?.value == null ? '' : String(c.value)
        if (!val) continue
        const nm = cfNameById[String(fid)] || String(c?.fieldName || '')
        if (String(fid) === RES_NOTES_FIELD || /reservation[_ ]?notes/i.test(nm)) { resNotes = val; continue }
        if (!nm || isCodeField(nm) || isInternalField(nm) || String(fid) === DOOR_CODE_FIELD || String(fid) === RES_CODE_FIELD) continue
        customFields.push({ label: prettyLabel(nm), value: val })
      }
      return {
        id: String(r.id), customFields, resNotes,
        listingId: String(r.listing_id), extended: false, extendedTo: null as string | null, cleanDay: null as string | null,
        unit: m ? m.name : 'Unit', checkIn: ci, checkOut: co, nights: r.nights ?? null,
        bedrooms: m ? m.bedrooms : null, doorCode: resCode || (m ? m.doorCode : null),
        guestName: r.guest_name || null, phone: r.guest_phone || null,
        confirmationCode: r.confirmation_code || null,
        notes: r.notes ? String(r.notes) : null,
        checkInTime: hhmm(raw.checkInDateLocalized) || timeET(raw.checkIn) || (m && m.checkInTime) || null,
        checkOutTime: hhmm(raw.checkOutDateLocalized) || timeET(raw.checkOut) || (m && m.checkOutTime) || '11:00',
        guests: raw.guestsCount ?? raw.numberOfGuests ?? null,
        source: r.source || raw.source || null,
        sameDayTurn: !!arrKey[String(r.listing_id) + '|' + co],
      }
    }
    const all = live.map(row)
    // PII only for the desk audience (or a signed-in Lighthouse user opening the same link).
    if (scope.audience !== 'desk' && !isAppUser) {
      for (const r of all) { r.guestName = null; r.phone = null; r.notes = null }
    }
    const byUnitDate = (a: any, b: any) => a.unit.localeCompare(b.unit)
    const arrivals = all.filter(r => r.checkIn >= today && r.checkIn <= end).sort((a, b) => a.checkIn.localeCompare(b.checkIn) || byUnitDate(a, b))
    const seen: Record<string, boolean> = {}
    const departures = all.filter(r => {
      // ALL upcoming departure cleans (today out to the 30-day horizon), not just this week —
      // otherwise a checkout a day past the week (e.g. Salato Briana 07-29) silently disappears.
      if (!(r.checkOut >= today && r.checkOut <= farEnd)) return false
      const k = r.unit + '|' + r.checkOut
      if (seen[k]) return false
      seen[k] = true
      return true
    }).sort((a, b) => a.checkOut.localeCompare(b.checkOut) || (b.sameDayTurn ? 1 : 0) - (a.sameDayTurn ? 1 : 0) || byUnitDate(a, b))
    const active = all.filter(r => r.checkIn <= today && r.checkOut > today).sort((a, b) => a.checkOut.localeCompare(b.checkOut) || byUnitDate(a, b))
    // Future arrivals beyond this week, out to the 30-day horizon (front desk wants to see what's coming).
    const upcoming = all.filter(r => r.checkIn > end && r.checkIn <= farEnd).sort((a, b) => a.checkIn.localeCompare(b.checkIn) || byUnitDate(a, b))
    // Past checkouts in the last 30 days — most recent first. Lets the front desk look back at recent
    // guests and (for Salato) their completed verification.
    const past = all.filter(r => r.checkOut < today && r.checkOut >= pastStart).sort((a, b) => b.checkOut.localeCompare(a.checkOut) || byUnitDate(a, b))
    // EXTENSION GUARD (walk-in prevention): Breezeway still has a clean scheduled on a day, but the
    // guest's stay now runs past it — i.e. they extended. Surface it so nobody cleans an occupied unit.
    const depSet: Record<string, boolean> = {}
    for (const dp of departures) depSet[dp.listingId + '|' + (dp.cleanDay || dp.checkOut)] = true
    // Reservation identity (confirmation code, else listing+dates). Only ONE extended row per
    // reservation: if several stale cleans overlap one extended stay we flag the first and skip the rest,
    // so a guest can never pile up as 3+ rows. (Real departure + a single extension row IS intended.)
    const resKeyOf = (r: any) => String(r.confirmation_code || '') || (String(r.listing_id) + '|' + str(r.check_in).slice(0, 10) + '|' + str(r.check_out).slice(0, 10))
    const extAdded = new Set()
    // Every housekeeping task this week, paged in date order (was one capped, unordered read): a stale
    // clean that fell past the cap was an extension nobody got warned about.
    const bzPaged = await pageRows((a, b) => db.from('breezeway_tasks_sync').select('id,reference_property_id,scheduled_date,status,name').eq('type_department', 'housekeeping').in('reference_property_id', ids).gte('scheduled_date', today).lte('scheduled_date', end).order('scheduled_date').order('id').range(a, b))
    if (bzPaged.truncated) console.error('public/board: housekeeping read stopped early —', v)
    for (const t of bzPaged.rows as any[]) {
      const lid = String(t.reference_property_id)
      const dd = str(t.scheduled_date).slice(0, 10)
      if (!match[lid] || !dd) continue
      if (depSet[lid + '|' + dd]) continue
      if (/complete|cancel/i.test(str(t.status))) continue
      // Only a DEPARTURE/turnover clean mid-stay means an extension — skip mid-stay/strip/inspection/etc.
      if (!isDepartureCleanName(str(t.name))) continue
      // guest still in-house on the day the clean is scheduled => the stay was extended past it
      const stay = live.find((r: any) => String(r.listing_id) === lid && str(r.check_in).slice(0, 10) < dd && str(r.check_out).slice(0, 10) > dd)
      if (!stay) continue
      // at most one extended row per reservation, even if several stale cleans overlap the stay
      if (extAdded.has(resKeyOf(stay))) continue
      const base = row(stay)
      // keep checkIn/checkOut/nights as the ACTUAL (extended) reservation; cleanDay is only where it groups
      departures.push(Object.assign({}, base, { cleanDay: dd, sameDayTurn: false, extended: true, extendedTo: str(stay.check_out).slice(0, 10) }))
      depSet[lid + '|' + dd] = true
      extAdded.add(resKeyOf(stay))
    }
    departures.sort((a, b) => (a.cleanDay || a.checkOut).localeCompare(b.cleanDay || b.checkOut) || (b.sameDayTurn ? 1 : 0) - (a.sameDayTurn ? 1 : 0) || a.unit.localeCompare(b.unit))
    // ACCESS-CODE POLICY: a code is only revealed on the day of that unit's departure clean.
    // Vendors must never hold codes ahead of time, so we strip them server-side (not just in the
    // UI) — otherwise they'd still leak via this JSON and the CSV export. Extended = occupied,
    // nobody should be going in, so no code there either.
    for (const r of arrivals) r.doorCode = null
    for (const r of active) r.doorCode = null
    for (const r of upcoming) r.doorCode = null
    for (const r of past) r.doorCode = null
    for (const r of departures) { if ((r.cleanDay || r.checkOut) !== today || r.extended) r.doorCode = null }

    // Salato in-person verification: attach status + (this board is already password-gated) short-lived
    // signed links to the ID / selfie / signature, so the front desk can view them right here.
    const verifyEnabled = v === 'salato'
    if (verifyEnabled) {
      try {
        const guestRows: any[] = arrivals.concat(active).concat(upcoming).concat(departures).concat(past)
        const rids: string[] = []
        for (const r of guestRows) { if (r.id && rids.indexOf(r.id) < 0) rids.push(r.id) }
        if (rids.length) {
          const { data: sv } = await db.from('app_settings').select('key,value').in('key', rids.map(id => 'sv:' + id))
          const recs: Record<string, any> = {}
          for (const rowv of (sv || []) as any[]) { const id = String(rowv.key).slice(3); if (rowv.value) { try { recs[id] = JSON.parse(rowv.value) } catch {} } }
          const sign = async (p: string) => { if (!p) return null; try { const s = await db.storage.from('salato-verify').createSignedUrl(p, 600); return s.data ? s.data.signedUrl : null } catch { return null } }
          for (const r of guestRows) {
            const rec = recs[r.id]
            r.verifyToken = salatoVerifyToken(r.id)
            if (rec && rec.status === 'verified') {
              r.verified = true; r.verifiedAt = rec.signedAt || null
              // Photos are for signed-in users only — a share-password-only viewer sees the
              // "Verified" badge but never the ID/selfie/signature images. Email send status is
              // shown to signed-in users too, so "did it email the team?" is answerable at a glance.
              if (isAppUser) {
                r.idUrl = await sign(str(rec.idPath)); r.selfieUrl = await sign(str(rec.selfiePath)); r.signatureUrl = await sign(str(rec.signaturePath))
                r.emailedTo = Array.isArray(rec.emailedTo) ? rec.emailedTo : []
                r.emailedCc = Array.isArray(rec.emailedCc) ? rec.emailedCc : []
                r.emailError = rec.emailError || null
              }
            } else { r.verified = false }
          }
        }
      } catch {}
    }

    // NEEDS VERIFICATION (Jon, 2026-12-18: "Needs verifications should show as a tab"). Every Salato
    // guest the desk still has to verify, in one list: in house, arriving this week, leaving, and
    // anyone who checked out in the last 30 days without a verification on file.
    const needsVerify: any[] = []
    if (verifyEnabled) {
      const seen: Record<string, boolean> = {}
      for (const r of (active.concat(arrivals).concat(departures).concat(past) as any[])) {
        if (!r.id || seen[r.id] || r.verified || r.extended) continue
        seen[r.id] = true
        needsVerify.push(r)
      }
      needsVerify.sort((a, b) => a.checkIn.localeCompare(b.checkIn) || byUnitDate(a, b))
    }

    // when the reservation mirror was last pulled from Guesty (drives 'last synced' + the 30-min resync throttle)
    const { data: syncSt } = await db.from('guesty_sync_status').select('last_sync_at').eq('entity', 'reservations').maybeSingle()
    const lastSync = syncSt && syncSt.last_sync_at ? String(syncSt.last_sync_at) : null
    return NextResponse.json({ ok: true, label: scope.label, today, start, end, farEnd, pastStart, unitCount: ids.length, verifyEnabled, isAppUser, bannerImage, bannerOverride, bannerOptions, lastSync, arrivals, departures, active, upcoming, past, needsVerify })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
