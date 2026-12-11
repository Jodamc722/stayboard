// THE TEAM'S NOTE ON AN OWNER (Owner Contacts, the page's only write). One note per Guesty owner, Lighthouse
// only: nothing goes to Guesty. Table owner_contact_notes (migration 206).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { cleanNote } from '@/lib/owner-contacts'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const gate = await requireLevel('owners_contacts', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({}))
  const ownerId = String(body?.ownerId || '').trim()
  if (!/^[0-9a-zA-Z_-]{6,64}$/.test(ownerId)) return NextResponse.json({ ok: false, error: 'Which owner?' }, { status: 400 })
  const db = supabaseAdmin()
  const { data: o } = await db.from('guesty_owners').select('id').eq('id', ownerId).maybeSingle()
  if (!o) return NextResponse.json({ ok: false, error: 'No such owner.' }, { status: 404 })
  const note = cleanNote(body?.note)
  const row = { owner_id: ownerId, note, updated_by: gate.access.email || null, updated_at: new Date().toISOString() }
  const { error } = await db.from('owner_contact_notes').upsert(row, { onConflict: 'owner_id' })
  if (error) return NextResponse.json({ ok: false, error: /does not exist|schema cache/i.test(error.message) ? 'Notes are not switched on yet.' : 'That did not save.' }, { status: 500 })
  return NextResponse.json({ ok: true, note: row })
}
