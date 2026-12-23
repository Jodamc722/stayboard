// VAULT — list, create, update, soft-delete.
//
// What this endpoint will NEVER return: a decrypted secret. Revealing one is a separate, logged
// request (see ./reveal). The list is safe to render, cache in a component, and screenshot.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess, isSuperadmin } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import {
  ITEMS, GRANTS, COLLECTIONS, accessFor, grantedItemIds, collectionsFor, logAccess, publicItem,
  encryptSecret, openWindow, vaultKeyReady, isMissingTable, vaultAccessFor, inAllowedVault, UNLOCK_SECONDS,
  type VaultKind, type VaultLevel,
} from '@/lib/vault'
import { snapshotVault } from '@/lib/vault-backup'
import { currentVaultCode } from '@/lib/shareAuth'
import { BANK, BANK_HINT, bankTouched, cleanBank, looksLikeAccountNumber, changedWords } from '@/lib/vault-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const str = (v: any, max = 2000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max)
const trimmed = (v: any, max = 2000) => str(v, max).trim()
const ipOf = (req: NextRequest) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null

export async function GET(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const me = String(access.email || '')
  const owner = isSuperadmin(access.email)

  try {
    const db = supabaseAdmin()
    const sp = req.nextUrl.searchParams
    const q = trimmed(sp.get('q'), 80).toLowerCase()
    const category = trimmed(sp.get('category'), 40)

    // THE DOOR (Jon, 2026-10-02: per-person access, not a role). No switched-on row → the page says
    // so and lists nothing. The owner is implied. Admins still see the Access tab (isAdmin) so they can
    // switch people on — that part is the one role-based thing left, and it is about granting, not opening.
    const va = await vaultAccessFor(me, owner)
    const accessInfo = {
      enabled: !!va && va.enabled, level: va?.level || null, hasPin: !!va?.hasPin, allVaults: !va || va.collections === null,
      vaults: va?.collections || null, lastUnlockAt: va?.lastUnlockAt || null, unlockSeconds: UNLOCK_SECONDS,
    }
    if (!va || !va.enabled) {
      return NextResponse.json({
        ok: true, items: [], grants: [], me, isOwner: owner, isAdmin: access.role === 'admin', collections: [],
        keyReady: vaultKeyReady(), codeSet: !!(await currentVaultCode()), access: accessInfo, counts: { total: 0, expiring: 0 },
      })
    }

    // LOCKED = NOTHING ON SCREEN (Jon, 2026-12-23). Names, usernames and links come only while the window is open.
    const win = await openWindow(req, me, owner)
    if (!win.ok) {
      return NextResponse.json({
        ok: true, locked: true, items: [], grants: [], me, isOwner: owner, isAdmin: access.role === 'admin', collections: [],
        keyReady: vaultKeyReady(), codeSet: !!(await currentVaultCode()), access: accessInfo, counts: { total: 0, expiring: 0 },
      })
    }

    let sel = db.from(ITEMS).select('*').is('deleted_at', null).order('updated_at', { ascending: false }).limit(1000)
    if (category) sel = sel.eq('category', category)
    const { data, error } = await sel
    if (error) {
      return NextResponse.json({
        ok: false, needsMigration: isMissingTable(error.message), error: error.message, items: [],
      })
    }

    // DENY BY DEFAULT. Filter in the app, not the query, so the rule lives in one readable place:
    // yours, or named on it, or in a vault you belong to, or you are the owner of the workspace.
    const mine = new Set(owner ? [] : await grantedItemIds(me))
    const myCols = await collectionsFor(me, access.accessRole, owner)
    const lower = (s: any) => String(s || '').trim().toLowerCase()
    const viaCol = (r: any): VaultLevel | null =>
      r.collection_id ? (myCols.get(String(r.collection_id)) || null) : null
    // The person's row decides which vaults open: null = every vault, a named list = only those.
    // Collection membership/roles still decide 'manage' inside a vault; the row's level caps it.
    const inVault = (r: any) => !!r.collection_id && inAllowedVault(va, String(r.collection_id))
    const cap = (l: VaultLevel | null): VaultLevel | null => (l === 'manage' && va.level !== 'manage' && !owner ? 'view' : l)
    let rows = ((data || []) as any[]).filter(r =>
      owner || lower(r.owner_email) === lower(me) || mine.has(String(r.id)) || inVault(r))

    if (q) {
      rows = rows.filter(r => (
        str(r.title) + ' ' + str(r.username) + ' ' +
        str(r.doc_name) + ' ' + str(r.property_id) + ' ' + str(r.unit_no) + ' ' +
        (Array.isArray(r.tags) ? r.tags.join(' ') : '')
      ).toLowerCase().includes(q))
    }

    // Widest door wins, same order as accessFor(): owner, then the named grant, then the vault.
    const items = rows.map(r => {
      let level: VaultLevel | null = null
      if (owner || lower(r.owner_email) === lower(me)) level = 'manage'
      else {
        if (mine.has(String(r.id))) level = 'view'
        const c = viaCol(r)
        if (c === 'manage') level = 'manage'
        else if ((c === 'view' || inVault(r)) && !level) level = 'view'
        level = cap(level)
      }
      return publicItem(r, level)
    })

    // Grants are shown only to people who can manage the item, so the card can list who else sees it.
    const manageIds = items.filter(i => i.level === 'manage').map(i => i.id)
    let grants: any[] = []
    if (manageIds.length) {
      const g = await db.from(GRANTS).select('item_id, email, level').in('item_id', manageIds)
      grants = (g.data || []) as any[]
    }

    let collectionList: any[] = []
    try {
      const c = await db.from(COLLECTIONS).select('id, name, slug, color, level, roles').is('deleted_at', null).order('name')
      collectionList = ((c.data || []) as any[]).map(x => ({ ...x, myLevel: myCols.get(String(x.id)) || null }))
    } catch { /* pre-052: no vaults yet, and the page says so */ }

    return NextResponse.json({
      ok: true, items, grants, me, isOwner: owner, isAdmin: access.role === 'admin',
      collections: collectionList,
      keyReady: vaultKeyReady(),
      // Whether the second lock exists yet. Without it nothing can be revealed — say so up front.
      codeSet: !!(await currentVaultCode()),
      access: accessInfo,
      counts: {
        total: items.length,
        expiring: items.filter(i => i.expires_on && daysUntil(i.expires_on) !== null && daysUntil(i.expires_on)! <= 30).length,
      },
    })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

function daysUntil(d: string): number | null {
  const t = Date.parse(String(d) + 'T12:00:00Z')
  if (!Number.isFinite(t)) return null
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  return Math.round((t - Date.parse(today + 'T12:00:00Z')) / 86400000)
}

export async function POST(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const me = String(access.email || '')

  const b = await req.json().catch(() => ({} as any))
  const win = await openWindow(req, me, isSuperadmin(access.email))
  if (!win.ok) return NextResponse.json({ ok: false, error: win.error, locked: win.locked }, { status: win.status })
  const kind = (['secret', 'file', 'note'].includes(b.kind) ? b.kind : 'secret') as VaultKind
  const title = trimmed(b.title, 160)
  if (!title) return NextResponse.json({ ok: false, error: 'Give it a name you would recognise in a year.' }, { status: 400 })

  // BANK DETAILS (2026-12-22, lib/vault-rules): every field is sealed as one value, nothing typed is kept
  // beside it, and the item is always private to its owner and the people named on it.
  const isBank = trimmed(b.category, 40) === BANK
  if (isBank) {
    if (looksLikeAccountNumber(title)) return NextResponse.json({ ok: false, error: 'Keep numbers out of the name: it shows on the list. Something like "Operating account" is enough.' }, { status: 400 })
    if (!vaultKeyReady()) return NextResponse.json({ ok: false, error: 'VAULT_KEY is not set on the server, so secrets cannot be stored yet.' }, { status: 503 })
    const bank = cleanBank(b.bank)
    if (!bank.ok) return NextResponse.json({ ok: false, error: bank.error }, { status: 400 })
    try {
      const { data, error } = await supabaseAdmin().from(ITEMS).insert({
        kind: 'secret', category: BANK, title, tags: [], collection_id: null, owner_email: me, created_by: me,
        secret_cipher: encryptSecret(JSON.stringify(bank.value)), secret_hint: BANK_HINT,
      }).select('*').single()
      if (error || !data) return NextResponse.json({ ok: false, error: 'Could not store that. Nothing was saved.' }, { status: 500 })
      await logAccess({ itemId: (data as any).id, email: me, action: 'create', detail: 'bank details: ' + title, ip: ipOf(req) })
      await snapshotVault('create', me)
      return NextResponse.json({ ok: true, item: publicItem(data, 'manage') })
    } catch { return NextResponse.json({ ok: false, error: 'Could not store that. Nothing was saved.' }, { status: 500 }) }
  }

  const secret = typeof b.secret === 'string' ? b.secret : ''
  if (kind === 'secret' && !secret) return NextResponse.json({ ok: false, error: 'Nothing to store — type the code or password.' }, { status: 400 })
  const notes = trimmed(b.description, 4000)
  if ((secret || notes) && !vaultKeyReady()) {
    return NextResponse.json({ ok: false, error: 'VAULT_KEY is not set on the server, so secrets cannot be stored yet.' }, { status: 503 })
  }

  try {
    const row: any = {
      kind,
      category: trimmed(b.category, 40) || 'company',
      title,
      property_id: trimmed(b.property_id, 60) || null,
      unit_no: trimmed(b.unit_no, 40) || null,
      reservation_id: trimmed(b.reservation_id, 60) || null,
      username: trimmed(b.username, 200) || null,
      url: trimmed(b.url, 500) || null,
      expires_on: trimmed(b.expires_on, 10) || null,
      tags: Array.isArray(b.tags) ? b.tags.map((t: any) => trimmed(t, 40)).filter(Boolean).slice(0, 12) : [],
      collection_id: trimmed(b.collection_id, 60) || null,
      owner_email: me,
      created_by: me,
    }
    if (secret) row.secret_cipher = encryptSecret(secret)
    if (notes) row.notes_cipher = encryptSecret(notes)

    const { data, error } = await supabaseAdmin().from(ITEMS).insert(row).select('*').single()
    if (error) {
      return NextResponse.json({ ok: false, needsMigration: isMissingTable(error.message), error: error.message }, { status: 500 })
    }
    await logAccess({ itemId: (data as any).id, email: me, action: 'create', detail: kind + ': ' + title, ip: ipOf(req) })
    await snapshotVault('create', me)
    return NextResponse.json({ ok: true, item: publicItem(data, 'manage') })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const me = String(access.email || '')

  const b = await req.json().catch(() => ({} as any))
  const id = trimmed(b.id, 60)
  if (!id) return NextResponse.json({ ok: false, error: 'Which item?' }, { status: 400 })
  const win = await openWindow(req, me, isSuperadmin(access.email))
  if (!win.ok) return NextResponse.json({ ok: false, error: win.error, locked: win.locked }, { status: win.status })

  try {
    const db = supabaseAdmin()
    const { data: item } = await db.from(ITEMS).select('id, owner_email, collection_id, title, category').eq('id', id).is('deleted_at', null).maybeSingle()
    if (!item) return NextResponse.json({ ok: false, error: 'That item no longer exists.' }, { status: 404 })

    const level = await accessFor(item as any, me, isSuperadmin(access.email), { accessRole: access.accessRole })
    if (level !== 'manage') {
      await logAccess({ itemId: id, email: me, action: 'denied', detail: 'edit', ip: ipOf(req) })
      return NextResponse.json({ ok: false, error: 'You cannot edit this item.' }, { status: 403 })
    }

    const wasBank = (item as any).category === BANK
    if (b.category !== undefined && (trimmed(b.category, 40) === BANK) !== wasBank) {
      return NextResponse.json({ ok: false, error: wasBank ? 'Bank details stay bank details. Delete this and add a new item instead.' : 'Add bank details as a new item, with the Add bank details button.' }, { status: 400 })
    }
    if (wasBank) {
      // Only two things change on a bank item: its name, and the whole sealed value.
      const p: any = { updated_at: new Date().toISOString() }
      if (b.title !== undefined) {
        const t = trimmed(b.title, 160)
        if (!t) return NextResponse.json({ ok: false, error: 'Give it a name.' }, { status: 400 })
        if (looksLikeAccountNumber(t)) return NextResponse.json({ ok: false, error: 'Keep numbers out of the name: it shows on the list.' }, { status: 400 })
        p.title = t
      }
      if (bankTouched(b.bank)) {
        if (!vaultKeyReady()) return NextResponse.json({ ok: false, error: 'VAULT_KEY is not set on the server.' }, { status: 503 })
        const bank = cleanBank(b.bank)
        if (!bank.ok) return NextResponse.json({ ok: false, error: bank.error }, { status: 400 })
        p.secret_cipher = encryptSecret(JSON.stringify(bank.value)); p.secret_hint = BANK_HINT
      }
      const { data, error } = await db.from(ITEMS).update(p).eq('id', id).select('*').single()
      if (error || !data) return NextResponse.json({ ok: false, error: 'Could not save. Nothing was changed.' }, { status: 500 })
      await logAccess({ itemId: id, email: me, action: 'update', detail: Object.keys(p).filter(k => k !== 'updated_at').map(k => k === 'secret_cipher' ? 'bank details' : k).filter(k => k !== 'secret_hint').join(', ') || 'no change', ip: ipOf(req) })
      await snapshotVault('update', me)
      return NextResponse.json({ ok: true, item: publicItem(data, 'manage') })
    }

    const patch: any = { updated_at: new Date().toISOString() }
    if (b.collection_id !== undefined) patch.collection_id = trimmed(b.collection_id, 60) || null
    for (const f of ['title', 'category', 'property_id', 'unit_no', 'reservation_id', 'username', 'url', 'expires_on'] as const) {
      if (b[f] !== undefined) patch[f] = trimmed(b[f], 4000) || null
    }
    if (b.description !== undefined) {
      const n = trimmed(b.description, 4000)
      if (n && !vaultKeyReady()) return NextResponse.json({ ok: false, error: 'VAULT_KEY is not set on the server.' }, { status: 503 })
      patch.notes_cipher = n ? encryptSecret(n) : null; patch.description = null
    }
    if (Array.isArray(b.tags)) patch.tags = b.tags.map((t: any) => trimmed(t, 40)).filter(Boolean).slice(0, 12)
    if (typeof b.secret === 'string' && b.secret) {
      if (!vaultKeyReady()) return NextResponse.json({ ok: false, error: 'VAULT_KEY is not set on the server.' }, { status: 503 })
      patch.secret_cipher = encryptSecret(b.secret)
      patch.secret_hint = null
    }

    const { data, error } = await db.from(ITEMS).update(patch).eq('id', id).select('*').single()
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    // The DETAIL says which fields moved, never what they moved to.
    await logAccess({ itemId: id, email: me, action: 'update', detail: changedWords(Object.keys(patch)), ip: ipOf(req) })
    await snapshotVault('update', me)
    return NextResponse.json({ ok: true, item: publicItem(data, 'manage') })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const me = String(access.email || '')
  const id = trimmed(req.nextUrl.searchParams.get('id'), 60)
  if (!id) return NextResponse.json({ ok: false, error: 'Which item?' }, { status: 400 })
  const win = await openWindow(req, me, isSuperadmin(access.email))
  if (!win.ok) return NextResponse.json({ ok: false, error: win.error, locked: win.locked }, { status: win.status })

  try {
    const db = supabaseAdmin()
    const { data: item } = await db.from(ITEMS).select('id, owner_email, collection_id, title').eq('id', id).is('deleted_at', null).maybeSingle()
    if (!item) return NextResponse.json({ ok: false, error: 'That item no longer exists.' }, { status: 404 })
    const level = await accessFor(item as any, me, isSuperadmin(access.email), { accessRole: access.accessRole })
    if (level !== 'manage') {
      await logAccess({ itemId: id, email: me, action: 'denied', detail: 'delete', ip: ipOf(req) })
      return NextResponse.json({ ok: false, error: 'You cannot delete this item.' }, { status: 403 })
    }
    // SOFT delete. The stored file and the audit trail both survive, so "who deleted the insurance
    // certificate the week before the claim" stays an answerable question.
    const { error } = await db.from(ITEMS).update({ deleted_at: new Date().toISOString() }).eq('id', id)
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    await logAccess({ itemId: id, email: me, action: 'delete', detail: str((item as any).title, 120), ip: ipOf(req) })
    await snapshotVault('delete', me)
    return NextResponse.json({ ok: true })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
