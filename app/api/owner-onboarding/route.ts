// OWNER ONBOARDING, THE TEAM'S SIDE (lib/owner-onboard).
//   GET                → every onboarding link, newest activity first
//   POST { custom, attach, home?, teamNotes?, force? } → a new link (its code). If the owner may already be in onboarding
//     (same email, name or street address) nothing is made and the possible duplicates come back, unless force is true.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { listRecords, createRecord } from '@/lib/owner-onboard-server'
import { listWithNext } from '@/lib/owner-onboard-list'
import { ownerRef } from '@/lib/onboard-board'
import { likelyDupes } from '@/lib/onboard-mail-rules'
import { sendNewOwnerNote, noteOnce } from '@/lib/owner-onboard-mail'
import { siteOrigin } from '@/lib/site-origin'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireLevel('owner-onboarding', 'view'); if (!g.ok) return g.res
  // Each active row also carries its next reminder and live-since (lib/owner-onboard-list), for the Next step column.
  // `ref` is the owner's handle on the onboarding board, whose answers carry no code.
  return NextResponse.json({ ok: true, links: (await listWithNext()).map(r => ({ ...r, ref: ownerRef(r.code) })) })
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
    // NEW OWNER → THE TEAM, ONCE A DAY (Jon, 2026-12-18; was one email per owner from 2026-12-09). noteOnce sends nothing
    // now: the owner goes in the evening digest (lib/owner-onboard-mail sendNewOwnerDigest). The link is made either way.
    // When the signed agreement is uploading right after, the note waits for it, so it goes with the agreement attached
    // (the desk then calls the agreement route with { newOwnerNote: true }, upload or not).
    if (b?.agreementComing) return NextResponse.json({ ok: true, code: r.code, newOwnerNote: 'after-agreement' })
    const note = await noteOnce(r, () => sendNewOwnerNote(r, siteOrigin(req.nextUrl.origin), String(g.access.email || 'the team')))
    return NextResponse.json({ ok: true, code: r.code, newOwnerNote: note.error === 'daily' ? 'in the daily email' : note.ok ? 'sent' : 'failed' })
  }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
