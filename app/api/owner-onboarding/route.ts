// OWNER ONBOARDING, THE TEAM'S SIDE (lib/owner-onboard).
//   GET                → every onboarding link, newest activity first
//   POST { custom, attach, home?, teamNotes?, force? } → a new link (its code). If the owner may already be in onboarding
//     (same email, name or street address) nothing is made and the possible duplicates come back, unless force is true.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { listRecords, createRecord, readRecord } from '@/lib/owner-onboard-server'
import { unitsOf, type OOIndexRow } from '@/lib/owner-onboard'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { likelyDupes } from '@/lib/onboard-mail-rules'
import { sendNewOwnerNote, noteOnce } from '@/lib/owner-onboard-mail'
import { siteOrigin } from '@/lib/site-origin'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireLevel('owner-onboarding', 'view'); if (!g.ok) return g.res
  return NextResponse.json({ ok: true, links: await withLiveSince(await listRecords()) })
}

/**
 * ALREADY TAKING GUESTS (Lighthouse revamp PR 0, 2026-12-10). 2023 Miami Road read "Nov 1, passed 38 days ago" while its six
 * units had 14 stays since Nov 1: the stage only moves when the steps are ticked. A link whose live date has passed and
 * whose Guesty listings (unit 1's attach, plus each unit's own) already have a stay that began gets liveSince, the first
 * check-in, and the list shows "Live since" instead of the late flag. Read-only; nothing on the record changes.
 */
async function withLiveSince(rows: OOIndexRow[]): Promise<OOIndexRow[]> {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const late = rows.filter(r => !r.archived && r.stage !== 'Live' && r.liveDate && r.liveDate <= today).slice(0, 40)
  if (!late.length) return rows
  try {
    const idsBy = new Map<string, string[]>()
    await Promise.all(late.map(async r => {
      const rec = await readRecord(r.code).catch(() => null)
      const ids = [r.listingId, rec?.attach?.listingId, ...(rec ? unitsOf(rec).map(u => u.listingId) : [])].map(x => String(x || '').trim()).filter(Boolean)
      if (ids.length) idsBy.set(r.code, Array.from(new Set(ids)))
    }))
    const all = Array.from(new Set(Array.from(idsBy.values()).flat()))
    if (!all.length) return rows
    const { data } = await supabaseAdmin().from('guesty_reservations').select('listing_id,check_in,status')
      .in('listing_id', all).lte('check_in', today).in('status', ['confirmed', 'checked_in', 'checked_out']).order('check_in').limit(2000)
    const first = new Map<string, string>()
    for (const x of (data || []) as any[]) { const l = String(x.listing_id), d = String(x.check_in || '').slice(0, 10); if (d && (!first.has(l) || d < first.get(l)!)) first.set(l, d) }
    return rows.map(r => {
      const ids = idsBy.get(r.code)
      if (!ids) return r
      const d = ids.map(i => first.get(i)).filter(Boolean).sort()[0]
      return d ? { ...r, liveSince: d } : r
    })
  } catch { return rows }
}
export async function POST(req: NextRequest) {
  const g = await requireLevel('owner-onboarding', 'edit'); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({}))
  if (!b?.force) {
    const owners = [{ name: String(b?.custom?.ownerName || ''), email: String(b?.custom?.ownerEmail || '').trim().toLowerCase(), phone: '' }, ...(Array.isArray(b?.owners) ? b.owners : []).map((o: any) => ({ name: String(o?.name || ''), email: String(o?.email || '').trim().toLowerCase(), phone: '' }))]
    const rows = (await listRecords().catch(() => [])).map(r => ({ code: r.code, ownerName: r.ownerName, property: r.property, address: r.address, email: r.email, emails: r.emails, archived: r.archived }))
    const dupes = likelyDupes(rows, { owners, address: String(b?.home?.address || ''), property: String(b?.attach?.property || '') })
    if (dupes.length) return NextResponse.json({ ok: false, dupes, error: 'This owner may already be in onboarding.' })
  }
  try {
    const r = await createRecord(b, String(g.access.email || ''))
    // NEW OWNER → BETHANY (Jon, 2026-12-09: "send Bethany a notification anytime a new owner is added"). The link is made either way.
    // When the signed agreement is uploading right after, the note waits for it, so it goes with the agreement attached
    // (the desk then calls the agreement route with { newOwnerNote: true }, upload or not).
    if (b?.agreementComing) return NextResponse.json({ ok: true, code: r.code, newOwnerNote: 'after-agreement' })
    const note = await noteOnce(r, () => sendNewOwnerNote(r, siteOrigin(req.nextUrl.origin), String(g.access.email || 'the team')))
    return NextResponse.json({ ok: true, code: r.code, newOwnerNote: note.ok ? 'sent' : 'failed' })
  }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
