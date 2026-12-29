// SHOW OR COPY ONE THING — the only endpoint in the app that returns vault plaintext.
//
// POST { id, action: 'open' | 'copy', field: 'password' | 'username' | 'notes' }
//
// Jon, 2026-12-23: "it creates a log of whose access it and whatever they copy with the copy feature or open up."
// So a copy is its own request and its own line, even when the value is already on screen, and the line is written
// BEFORE the answer: if it cannot be written, nothing is handed over.
//   - POST, so it can never be triggered by a link, an <img>, a prefetch or browser history.
//   - One field of one login per call, so "who saw what, when" has a single unambiguous answer.
//   - no-store, so the plaintext is not sitting in a disk cache afterwards.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess, isSuperadmin } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { ITEMS, UNLOCK_SECONDS, accessFor, decryptSecret, keepOpen, logAccess, openWindow, readNotesOf, vaultKeyReady } from '@/lib/vault'

export const dynamic = 'force-dynamic'
export const maxDuration = 20

const ipOf = (req: NextRequest) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null

export async function POST(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const me = String(access.email || '')

  const b = await req.json().catch(() => ({} as any))
  const id = String(b?.id || '').trim()
  const action = b?.action === 'copy' ? 'copy' : 'open'
  const field = ['username', 'notes'].includes(b?.field) ? String(b.field) : 'password'
  if (!id) return NextResponse.json({ ok: false, error: 'Which item?' }, { status: 400 })
  if (!vaultKeyReady()) return NextResponse.json({ ok: false, error: 'VAULT_KEY is not set on the server, so nothing can be decrypted.' }, { status: 503 })

  try {
    const win = await openWindow(req, me, isSuperadmin(access.email))
    if (!win.ok) {
      if (!win.locked) await logAccess({ itemId: id, email: me, action: 'denied', detail: 'no vault access (' + action + ')', ip: ipOf(req) })
      return NextResponse.json({ ok: false, error: win.error, locked: win.locked }, { status: win.status })
    }
    const db = supabaseAdmin()
    const { data: item } = await db.from(ITEMS).select('*').eq('id', id).is('deleted_at', null).maybeSingle()
    if (!item) return NextResponse.json({ ok: false, error: 'That item no longer exists.' }, { status: 404 })
    const row = item as any

    const level = await accessFor(row, me, isSuperadmin(access.email), { accessRole: access.accessRole, access: win.access })
    if (!level) {
      // A refused attempt is the single most interesting line in the log. Record it first.
      await logAccess({ itemId: id, email: me, action: 'denied', detail: action + ' ' + field, ip: ipOf(req) })
      return NextResponse.json({ ok: false, error: 'You do not have access to this item.' }, { status: 403 })
    }

    let value: string
    try {
      value = field === 'username' ? String(row.username || '') : field === 'notes' ? readNotesOf(row) : row.secret_cipher ? decryptSecret(String(row.secret_cipher)) : ''
    } catch {
      // Wrong key or tampered ciphertext. Say so plainly — a vault that returns garbage that looks
      // like a password is how someone locks themselves out of a building at 11pm.
      return NextResponse.json({ ok: false, error: 'That could not be decrypted. If VAULT_KEY was changed, items stored under the old key must be re-entered.' }, { status: 500 })
    }
    if (!value) return NextResponse.json({ ok: false, error: 'Nothing is stored there.' }, { status: 404 })

    const logged = await logAccess({ itemId: id, email: me, action, detail: field, ip: ipOf(req) })
    if (!logged) return NextResponse.json({ ok: false, error: 'This could not be written to the log, so it was not opened. Try again.' }, { status: 503 })

    const res = new NextResponse(JSON.stringify({ ok: true, value, seconds: UNLOCK_SECONDS }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, max-age=0' },
    })
    keepOpen(res, me, win.access.version)
    return res
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not open that. Try again.' }, { status: 500 })
  }
}
