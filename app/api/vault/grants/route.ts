// SHARING — who else can open one item, and the log of who opened it.
//
// Granting is itself a privileged act: only someone who can MANAGE an item may share it, and both
// the grant and the revoke land in the audit trail. Sharing without a record is how a vault turns
// back into a group chat.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess, getRoles, hasVr, hideUsers, isSuperadmin, resolveLevels } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { ITEMS, GRANTS, LOG, accessFor, admitForItem, logAccess, openWindow, vaultAccessFor } from '@/lib/vault'
import { snapshotVault } from '@/lib/vault-backup'
import { BANK } from '@/lib/vault-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 20

const str = (v: any, max = 300) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max)
const email = (v: any) => str(v, 200).trim().toLowerCase()
const ipOf = (req: NextRequest) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null
const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

/** Everyone an item can be shared with: people with an active vacation-rental login. */
async function team(): Promise<{ email: string; name: string; page: boolean }[]> {
  const { data, error } = await supabaseAdmin().from('app_users').select('*').eq('status', 'active').limit(500)
  if (error) throw error
  const roles = await getRoles()
  return hideUsers((data || []) as any[]).filter(u => hasVr(u)).map(u => ({
    email: email(u.email), name: String(u.profile?.name || u.profile?.full_name || ''),
    page: isSuperadmin(u.email) || (resolveLevels(u, roles).levels.vault || 'off') !== 'off',
  })).sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))
}

/** GET ?people=1 — who can be picked. GET ?id= — who this item is shared with, and its recent access history. */
export async function GET(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const me = String(access.email || '')
  const win = await openWindow(req, me, isSuperadmin(access.email))
  if (!win.ok) return NextResponse.json({ ok: false, error: win.error, locked: win.locked }, { status: win.status })
  if (req.nextUrl.searchParams.get('people')) {
    try { return NextResponse.json({ ok: true, people: (await team()).filter(p => p.email !== me.toLowerCase()) }) }
    catch { return NextResponse.json({ ok: false, error: 'Could not load the team.' }, { status: 500 }) }
  }
  const id = str(req.nextUrl.searchParams.get('id'), 60).trim()
  if (!id) return NextResponse.json({ ok: false, error: 'Which item?' }, { status: 400 })

  try {
    const db = supabaseAdmin()
    const { data: item } = await db.from(ITEMS).select('id, owner_email, collection_id').eq('id', id).is('deleted_at', null).maybeSingle()
    if (!item) return NextResponse.json({ ok: false, error: 'That item no longer exists.' }, { status: 404 })
    const level = await accessFor(item as any, me, isSuperadmin(access.email), { accessRole: access.accessRole })
    // The history of who opened an item is itself sensitive — only managers see it.
    if (level !== 'manage') return NextResponse.json({ ok: false, error: 'You cannot manage sharing on this item.' }, { status: 403 })

    const [g, l] = await Promise.all([
      db.from(GRANTS).select('id, email, level, granted_by, created_at').eq('item_id', id).order('created_at', { ascending: true }),
      db.from(LOG).select('email, action, detail, created_at').eq('item_id', id).order('created_at', { ascending: false }).limit(100),
    ])
    return NextResponse.json({ ok: true, grants: g.data || [], log: l.data || [], owner: (item as any).owner_email })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

/** POST — grant someone access. */
export async function POST(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const me = String(access.email || '')
  const win = await openWindow(req, me, isSuperadmin(access.email))
  if (!win.ok) return NextResponse.json({ ok: false, error: win.error, locked: win.locked }, { status: win.status })

  const b = await req.json().catch(() => ({} as any))
  const id = str(b.id, 60).trim()
  const who = email(b.email)
  if (!id) return NextResponse.json({ ok: false, error: 'Which item?' }, { status: 400 })
  if (!looksLikeEmail(who)) return NextResponse.json({ ok: false, error: 'That does not look like an email address.' }, { status: 400 })

  try {
    const db = supabaseAdmin()
    const { data: item } = await db.from(ITEMS).select('id, owner_email, collection_id, title, category').eq('id', id).is('deleted_at', null).maybeSingle()
    if (!item) return NextResponse.json({ ok: false, error: 'That item no longer exists.' }, { status: 404 })
    const mine = await accessFor(item as any, me, isSuperadmin(access.email), { accessRole: access.accessRole })
    if (mine !== 'manage') {
      await logAccess({ itemId: id, email: me, action: 'denied', detail: 'grant', ip: ipOf(req) })
      return NextResponse.json({ ok: false, error: 'You cannot share this item.' }, { status: 403 })
    }

    // Bank details can be opened by the person they are shared with, never edited or passed on by them.
    const level = b.level === 'manage' && (item as any).category !== BANK ? 'manage' : 'view'
    const person = (await team()).find(p => p.email === who)
    if (!person) return NextResponse.json({ ok: false, error: 'Nobody with an active Lighthouse login has that email.' }, { status: 400 })

    const { error } = await db.from(GRANTS)
      .upsert({ item_id: id, email: who, level, granted_by: me }, { onConflict: 'item_id,email' })
    if (error) {
      // The unique index is on lower(email), which upsert's onConflict cannot name directly on
      // every PostgREST version — fall back to an explicit replace rather than failing the share.
      await db.from(GRANTS).delete().eq('item_id', id).eq('email', who)
      const retry = await db.from(GRANTS).insert({ item_id: id, email: who, level, granted_by: me })
      if (retry.error) return NextResponse.json({ ok: false, error: retry.error.message }, { status: 500 })
    }
    await logAccess({ itemId: id, email: me, action: 'grant', detail: who + ' (' + level + ')', ip: ipOf(req) })
    // The owner sharing an item is also what lets the person through the door, to that item alone.
    let door: { on: boolean; hasPin: boolean }
    if (isSuperadmin(access.email) && !isSuperadmin(who)) {
      const a = await admitForItem(who, me)
      if (a.switchedOn) await logAccess({ email: me, action: 'access_grant', detail: who + ' · switched on, named items only', ip: ipOf(req) })
      door = { on: true, hasPin: a.hasPin }
    } else {
      const a = await vaultAccessFor(who, isSuperadmin(who))
      door = { on: !!a?.enabled, hasPin: !!a?.hasPin }
    }
    await snapshotVault('grant', me)
    return NextResponse.json({ ok: true, person, door })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

/** DELETE ?id=&email= — take access away. */
export async function DELETE(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const me = String(access.email || '')
  const win = await openWindow(req, me, isSuperadmin(access.email))
  if (!win.ok) return NextResponse.json({ ok: false, error: win.error, locked: win.locked }, { status: win.status })
  const id = str(req.nextUrl.searchParams.get('id'), 60).trim()
  const who = email(req.nextUrl.searchParams.get('email'))
  if (!id || !who) return NextResponse.json({ ok: false, error: 'Which item, and whose access?' }, { status: 400 })

  try {
    const db = supabaseAdmin()
    const { data: item } = await db.from(ITEMS).select('id, owner_email, collection_id').eq('id', id).is('deleted_at', null).maybeSingle()
    if (!item) return NextResponse.json({ ok: false, error: 'That item no longer exists.' }, { status: 404 })
    const mine = await accessFor(item as any, me, isSuperadmin(access.email), { accessRole: access.accessRole })
    if (mine !== 'manage') return NextResponse.json({ ok: false, error: 'You cannot change sharing on this item.' }, { status: 403 })

    const { error } = await db.from(GRANTS).delete().eq('item_id', id).eq('email', who)
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    await logAccess({ itemId: id, email: me, action: 'revoke', detail: who, ip: ipOf(req) })
    await snapshotVault('revoke', me)
    return NextResponse.json({ ok: true })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
