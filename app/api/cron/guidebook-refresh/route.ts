// GUIDEBOOKS WRITE AND REWRITE THEMSELVES (Jon, 2026-12-18: "Guidebooks should auto be generated and
// stay updating based on changes. Also, link does not push to guesty until approved").
//
// Every two hours:
//   1. An active unit with no guidebook gets one written (lib/guidebook-build — the same build as
//      the "Create guidebook" button, Guesty custom fields filling the blanks).
//   2. A unit whose listing facts changed since its book was written (lib/guidebook-source
//      fingerprint: name, rooms, address, amenities, times, Wi-Fi, photos, description, the
//      guest-facing custom fields) gets a NEW draft written from today's facts. The operator's own
//      typed answers, theme, tone and print format carry over; Guesty-sourced answers are re-read.
//
// NOTHING HERE TOUCHES GUESTY. Every book this job writes is a draft. The live book (and the link in
// Guesty's Guidebook field) stays exactly as it is until someone approves the new draft in Review,
// which is the only path that writes the link (app/api/guidebook/review → push-guesty).
//
// Drafts people are working on are left alone: a newest book that is a draft written by hand, or an
// auto draft someone has started reviewing, is skipped. An untouched auto draft whose facts changed
// again is replaced by a fresh one.
//
// The first run only records each existing book's fingerprint (it rebuilds nothing); changes are
// caught from then on. At most MAX_BUILDS books are written per run (each one is a vision pass and
// a writing pass), changed books first, then missing ones.
//
// GET ?dry=1 (a signed-in admin) lists what would be written and writes nothing.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { recordRun } from '@/lib/automation-runs'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { rollupBuilding } from '@/lib/optimize-score'
import { buildGuidebook, type BuildInput } from '@/lib/guidebook-build'
import { sourceHashes, readSourceMap, writeSourceMap } from '@/lib/guidebook-source'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const MAX_BUILDS = 2
const TIME_BUDGET_MS = 150_000   // never start a build after this; one build can take ~2 minutes

type Plan = { listingId: string; name: string; reason: 'missing' | 'changed'; prev: any | null; replaceDraft: string | null }

const str = (v: any): string => typeof v === 'string' ? v : (v == null ? '' : String(v))

/** A draft somebody has started on: a page ticked, a note, a needs-fix flag, or an approval. */
function touched(gb: any): boolean {
  const rv = gb?.sections?._review
  if (!rv || typeof rv !== 'object') return false
  return !!(rv.note || rv.needsFix || rv.approvedAt || (rv.pages && Object.keys(rv.pages).length))
}

/** What a rebuild keeps from the book it replaces. */
function carryOver(prev: any): Partial<BuildInput> {
  if (!prev) return {}
  const a = (prev.answers && typeof prev.answers === 'object') ? prev.answers : {}
  const fromGuesty: string[] = Array.isArray(a._fromGuesty) ? a._fromGuesty.map(String) : []
  // The operator's own answers only: Guesty-filled ones (and the Wi-Fi note made from a custom field)
  // are read again from today's Guesty, which is the point of the rebuild.
  const answers: Record<string, any> = {}
  for (const [k, v] of Object.entries(a)) {
    if (k.startsWith('_') || k === 'wifiNotes' || fromGuesty.includes(k)) continue
    answers[k] = v
  }
  const sec = prev.sections || {}
  const recs = Array.isArray(sec.localPlaces?.items) ? sec.localPlaces.items : []
  const selectedRecs = recs.map((x: any) => typeof x === 'string' ? x : [str(x?.name), str(x?.note)].filter(Boolean).join(' — ')).filter(Boolean).slice(0, 8)
  // Photos the operator uploaded (our own storage), so a rebuild keeps them in the pool.
  const meta = Array.isArray(sec._photoMeta) ? sec._photoMeta : []
  const uploadedPhotos = meta.map((m: any) => str(m?.url)).filter((u: string) => u.includes('guidebook-assets')).slice(0, 10)
  return {
    answers, selectedRecs, uploadedPhotos,
    theme: str(prev.theme) || undefined,
    tone: str(a._tone) || undefined,
    audience: str(a._audience) || undefined,
    highlights: str(a._highlights) || undefined,
    printFormat: sec._print?.format === 'flyer' ? 'flyer' : (sec._print?.format === 'magazine' ? 'magazine' : undefined),
  }
}

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const dry = new URL(req.url).searchParams.get('dry') === '1'
  const t0 = Date.now()
  const db = supabaseAdmin()

  // Active units, counted exactly as the review queue counts them (app/api/guidebook/review GET).
  const { data: ls } = await db.from('guesty_listings').select('id, nickname, title, building, status').not('building', 'is', null).limit(1000)
  const listings = (ls || []).filter((l: any) => {
    if (/\bfull\b/i.test(str(l.nickname || l.title)) || /inactive|disabled|archived|deleted/i.test(str(l.status))) return false
    const b = rollupBuilding(str(l.building).trim())
    return !!b && b !== 'Unassigned'
  })

  const { rows: books } = await pageRows<any>((a, b) => db.from('guidebooks').select('id, listing_id, status, theme, updated_at, answers, sections').order('updated_at', { ascending: false }).order('id').range(a, b), 6)
  const newest: Record<string, any> = {}
  const writing = new Set<string>()   // a row with no sections yet is a book being written right now
  for (const gb of books || []) {
    const k = str(gb.listing_id)
    if (!k) continue
    if (!gb.sections) { writing.add(k); continue }
    if (!newest[k]) newest[k] = gb
  }

  const ids = listings.map((l: any) => str(l.id))
  const today = await sourceHashes(db, ids)
  const known = await readSourceMap(db)
  const baseline: Record<string, { hash: string; bookId: string }> = {}
  const changed: Plan[] = [], missing: Plan[] = [], skipped: { listingId: string; why: string }[] = []

  for (const l of listings as any[]) {
    const id = str(l.id)
    const name = str(l.nickname || l.title)
    const hash = today[id]
    if (!hash || writing.has(id)) continue
    const gb = newest[id]
    if (!gb) { missing.push({ listingId: id, name, reason: 'missing', prev: null, replaceDraft: null }); continue }
    const was = known[id]
    // First sight of this book: remember what it stands on today, rebuild nothing.
    if (!was) { baseline[id] = { hash, bookId: str(gb.id) }; continue }
    if (was.hash === hash) continue
    const st = str(gb.status)
    if (st === 'live' || st === 'approved') { changed.push({ listingId: id, name, reason: 'changed', prev: gb, replaceDraft: null }); continue }
    // The newest book is a draft. Replace it only when this job wrote it and nobody has started on it.
    if (gb.sections?._auto && !touched(gb)) { changed.push({ listingId: id, name, reason: 'changed', prev: gb, replaceDraft: str(gb.id) }); continue }
    skipped.push({ listingId: id, why: 'newest book is a draft someone is working on' })
  }

  const queue = [...changed, ...missing]
  if (dry) {
    return NextResponse.json({ ok: true, dry: true, wouldBuild: queue.slice(0, MAX_BUILDS).map(({ prev, ...p }) => p), changed: changed.length, missing: missing.length, baseline: Object.keys(baseline).length, skipped })
  }

  // Record first-seen fingerprints before building (the build records its own as it saves).
  if (Object.keys(baseline).length) {
    const map = await readSourceMap(db)
    const at = new Date().toISOString()
    for (const [k, v] of Object.entries(baseline)) if (!map[k]) map[k] = { hash: v.hash, bookId: v.bookId, at }
    await writeSourceMap(db, map, 'cron:guidebook-refresh')
  }

  const built: any[] = [], failed: any[] = []
  for (const p of queue) {
    if (built.length + failed.length >= MAX_BUILDS || Date.now() - t0 > TIME_BUDGET_MS) break
    const now = new Date().toISOString()
    const r = await buildGuidebook(db, {
      listingId: p.listingId,
      ...carryOver(p.prev),
      createdBy: 'cron:guidebook-refresh',
      auto: { at: now, reason: p.reason, replaces: p.prev ? str(p.prev.id) : null },
    }).catch((e: any) => ({ ok: false as const, error: String(e?.message || e), status: 500 }))
    if (!r.ok) { failed.push({ listingId: p.listingId, name: p.name, reason: p.reason, error: r.error }); continue }
    // An untouched auto draft that this one replaces goes; a live or approved book never does here.
    if (p.replaceDraft) await db.from('guidebooks').delete().eq('id', p.replaceDraft).eq('status', 'draft')
    built.push({ listingId: p.listingId, name: p.name, reason: p.reason, id: r.id })
  }

  const detail = { built, failed, waiting: Math.max(0, queue.length - built.length - failed.length), changed: changed.length, missing: missing.length, baseline: Object.keys(baseline).length, skipped: skipped.length }
  await recordRun({ name: 'guidebook-refresh', ok: !failed.length, itemCount: built.length, detail, ms: Date.now() - t0, error: failed.length ? failed.map((f) => f.name + ': ' + f.error).join('; ').slice(0, 500) : null })
  return NextResponse.json({ ok: true, ...detail })
}

export const GET = run
export const POST = run
