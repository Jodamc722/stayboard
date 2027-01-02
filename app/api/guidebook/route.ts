// Guest Guidebook engine v2 — "30 years of experience" pipeline.
// POST: (1) gathers listing facts, guest-review praise, per-building local recs (welcome-call guide),
// uploaded photos + PDF context docs; (2) VISION pass categorizes every photo (room type, brightness,
// cover-worthiness) so pages get the RIGHT image with readable text; (3) an expert hospitality
// copywriter prompt REWRITES the operator's raw answers into polished editorial prose, keeps the book
// LEAN (only sections that earn their place; appliance how-tos only for non-traditional gear), and
// assigns photos per page. The build itself lives in lib/guidebook-build (shared with the refresh
// job, app/api/cron/guidebook-refresh). GET/PUT/DELETE unchanged. AI failure falls back to a clean template.
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireLevel } from '@/lib/access'
import { buildEmergency, mergeEmergency } from '@/lib/emergency'
import { maskGuideDeep, CODES_NOTE } from '@/lib/guidebook-codes'
import { buildGuidebook } from '@/lib/guidebook-build'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }

async function requireUser() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return user
}

export async function GET(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const sp = new URL(req.url).searchParams
  const id = sp.get('id')
  const db = supabaseAdmin()
  const photosFor = sp.get('photosFor')
  if (photosFor) {
    // Photo-picker pool: the listing's live Guesty pictures (originals) for swapping book photos.
    const { data } = await db.from('guesty_listings').select('pictures:raw->pictures').eq('id', photosFor).limit(1)
    const pics: any[] = (data && data[0] && Array.isArray((data[0] as any).pictures)) ? (data[0] as any).pictures : []
    const photos = pics.map((p: any) => (p && (p.original || p.large || p.thumbnail)) || null).filter(Boolean).slice(0, 150)
    return NextResponse.json({ ok: true, photos })
  }
  if (id) {
    const { data, error } = await db.from('guidebooks').select('*').eq('id', id).limit(1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    const gb: any = (data || [])[0] || null
    // ── THE EMERGENCY PAGE HEALS ITSELF ON OPEN ──────────────────────────────────────────────
    // Jon, 2026-09-23: "Could we add local hospitals to the current created guide books? … This is
    // mandatory for all guide books."
    //
    // Mandatory has to mean mandatory. There is a backfill route and a button for it, but a button
    // is a thing somebody has to remember to press, and a book opened by a guest at 2am does not
    // care whose job that was. So a book without an emergency section grows one the first time it
    // is read, from its own listing's coordinates, and the result is written back so it is computed
    // once rather than on every open.
    //
    // Best-effort by construction: any failure here leaves the book exactly as it was and the read
    // still succeeds. A guidebook that will not load because the hospital lookup had a bad day is a
    // far worse outcome than a guidebook missing one page.
    // Rebuilt when the section is MISSING or still the old single-hospital shape — a book healed
    // earlier today carries `hospital`, not `hospitals`, and would print no hospitals at all.
    const emOld = gb && gb.sections && gb.sections.emergency
    // Also rebuilt once when the section predates the 2026-09-25 page (no `contacts` array): the
    // merge keeps anything the operator added and gains distances, ER notes and Poison Control.
    const emNeedsBuild = !emOld || !Array.isArray(emOld.hospitals) || !emOld.hospitals.length || !Array.isArray(emOld.contacts)
    if (gb && gb.listing_id && emNeedsBuild) {
      try {
        const { data: lrows } = await db.from('guesty_listings')
          .select('id, address_full, address_city, lat:raw->address->>lat, lng:raw->address->>lng')
          .eq('id', gb.listing_id).limit(1)
        const l: any = (lrows || [])[0]
        if (l) {
          const em = buildEmergency({ lat: l.lat, lng: l.lng, city: l.address_city, address: l.address_full })
          if (em.hospitals.length) {
            const sections = (gb.sections && typeof gb.sections === 'object') ? { ...gb.sections } : {}
            sections.emergency = mergeEmergency(emOld, em)
            sections.omit = (Array.isArray(sections.omit) ? sections.omit : []).filter((k: string) => k !== 'emergency')
            gb.sections = sections
            await db.from('guidebooks').update({ sections }).eq('id', gb.id)
          }
        }
      } catch (e) { console.error('guidebook: emergency backfill on read failed', e) }
    }
    return NextResponse.json({ ok: true, guidebook: gb })
  }
  const { data, error } = await db.from('guidebooks').select('id, listing_id, listing_name, title, theme, status, created_at, updated_at').order('updated_at', { ascending: false }).limit(200)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, guidebooks: data || [] })
}

export async function PUT(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'guidebooks' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('guidebooks', 'edit')
  if (!__gate.ok) return __gate.res
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => ({} as any))
  // ONE THEME FOR EVERY BOOK (Jon, 2026-11-06: smart themes for every property). { action: 'theme_all',
  // theme: 'smart' } sets the saved theme on every guidebook; 'smart' then resolves per property.
  if (body?.action === 'theme_all') {
    const theme = str(body?.theme || 'smart').slice(0, 40)
    const { data, error } = await supabaseAdmin().from('guidebooks').update({ theme, updated_at: new Date().toISOString() }).neq('theme', theme).select('id')
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, changed: (data || []).length })
  }
  const id = str(body?.id)
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const patch: Record<string, any> = { updated_at: new Date().toISOString() }
  // Codes never get saved into a book (the /g link is public): masked here, and the editor is told (Vic 12-11).
  let codesRemoved = 0
  if (body.sections && typeof body.sections === 'object') { const m = maskGuideDeep(body.sections); patch.sections = m.value; codesRemoved = m.changed }
  if (body.title != null) patch.title = str(body.title).slice(0, 160)
  if (body.theme != null) patch.theme = str(body.theme).slice(0, 40)
  if (body.status != null) patch.status = str(body.status).slice(0, 40)
  const { error } = await supabaseAdmin().from('guidebooks').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, ...(codesRemoved ? { codesRemoved, warning: CODES_NOTE } : {}) })
}

export async function DELETE(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-full access on 'guidebooks' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('guidebooks', 'full')
  if (!__gate.ok) return __gate.res
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const id = new URL(req.url).searchParams.get('id') || ''
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const { error } = await supabaseAdmin().from('guidebooks').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function POST(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'guidebooks' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('guidebooks', 'edit')
  if (!__gate.ok) return __gate.res
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => ({} as any))
  const listingId = str(body?.listingId)
  const selectedRecs = Array.isArray(body?.selectedRecs) ? body.selectedRecs.map((x: any) => String(x).trim()).filter(Boolean) : []
  const selectedAuditHowTos: any[] = Array.isArray(body?.selectedAuditHowTos) ? body.selectedAuditHowTos.slice(0, 10).map((x: any) => ({ title: String(x && x.title || '').slice(0, 120), body: String(x && x.body || '').slice(0, 600) })).filter((x: any) => x.title && x.body) : []
  const force = body?.force === true
  const typed = (body?.answers && typeof body.answers === 'object') ? body.answers : {}
  // New books pick their colours from the property (lib/guide-themes smart); 'editorial' was the old default.
  const theme = str(body?.theme) || 'smart'
  const tone = str(body?.tone) || 'warm'
  const audience = str(body?.audience) || 'all guests'
  const highlights = str(body?.highlights).slice(0, 1500)
  const uploadedPhotos: string[] = Array.isArray(body?.uploadedPhotos) ? body.uploadedPhotos.filter((u: any) => typeof u === 'string').slice(0, 16) : []
  const docUrls: string[] = Array.isArray(body?.docUrls) ? body.docUrls.filter((u: any) => typeof u === 'string').slice(0, 3) : []
  if (!listingId) return NextResponse.json({ error: 'listingId required' }, { status: 400 })

  const db = supabaseAdmin()
  const { data: existingBooks } = await db.from('guidebooks').select('id').eq('listing_id', listingId)
  if (existingBooks && existingBooks.length && !force) {
    return NextResponse.json({ exists: true, existingId: existingBooks[0].id, message: 'Guidebook already created. Would you like to recreate?' })
  }
  if (existingBooks && existingBooks.length && force) {
    await db.from('guidebooks').delete().eq('listing_id', listingId)
  }
  const r = await buildGuidebook(db, { listingId, answers: typed, selectedRecs, selectedAuditHowTos, theme, tone, audience, highlights, uploadedPhotos, docUrls, createdBy: user.email || null })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ ok: true, id: r.id })
}
