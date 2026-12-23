// VAULT IMPORT — many logins in one go (Jon, 2026-12-23: "do an export and then an upload … and then sort it out").
//
// The file itself never comes here. The browser of the person who picked it reads and sorts it (lib/vault-import);
// what arrives is the rows they approved, over the same private request as typing one in by hand.
//
//   POST { action: 'check', rows } → for each row: is this login new, already saved, or saved with another password?
//        Compared in memory against logins the person can manage. The answer says same or different, never a value.
//   POST { action: 'save', rows, collection_id } → each row is encrypted and stored. A row with `replace` updates
//        that login's password instead of adding a second one.
//
// Admins with an open vault only. Nothing from a row is logged, echoed back or put in an error message; the log
// gets one line with the counts. Notes are sealed like the password.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess, isSuperadmin } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { ITEMS, COLLECTIONS, collectionsFor, decryptSecret, encryptSecret, isMissingTable, logAccess, openWindow, readNotesOf, vaultKeyReady } from '@/lib/vault'
import { snapshotVault } from '@/lib/vault-backup'
import { pageRows } from '@/lib/db-page'
import { IMPORT_TYPES, safeUrl, siteOf } from '@/lib/vault-import'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_ROWS = 1000
const text = (v: any, max: number) => (typeof v === 'string' ? v : '').trim().slice(0, max)
const lower = (s: any) => String(s || '').trim().toLowerCase()
const ipOf = (req: NextRequest) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null
const no = (error: string, status = 400, more: any = {}) => NextResponse.json({ ok: false, error, ...more }, { status, headers: { 'Cache-Control': 'no-store' } })

type Row = { title: string; username: string; password: string; url: string; building: string; unit: string; category: string; tags: string[]; notes: string; replace: string }
const shape = (r: any): Row => ({
  title: text(r?.title, 160), username: text(r?.username, 200), password: text(r?.password, 4000), url: safeUrl(text(r?.url, 500)).url,
  building: text(r?.building, 60), unit: text(r?.unit, 40), category: IMPORT_TYPES.some(t => t.id === r?.category) ? String(r.category) : 'apps',
  tags: (Array.isArray(r?.tags) ? r.tags : []).map((t: any) => text(t, 40)).filter(Boolean).slice(0, 12), notes: text(r?.notes, 4000), replace: text(r?.replace, 60),
})

type Saved = { id: string; title: string; username: string | null; url: string | null; secret_cipher: string | null; notes_cipher: string | null; description: string | null; updated_at: string }
export type Verdict = { state: 'new' } | { state: 'same' | 'different'; id: string; title: string; updated_at: string }

/** How one row compares with what is already saved. */
function compare(r: Row, saved: Saved[], open: (s: Saved) => string): Verdict {
  const say = (state: 'same' | 'different', s: Saved): Verdict => ({ state, id: s.id, title: s.title, updated_at: s.updated_at })
  const title = lower(r.title), user = lower(r.username), site = siteOf(r.url)
  const near = saved.filter(s => lower(s.username) === user && (user || lower(s.title) === title))
  const same = near.find(s => open(s) === r.password && (lower(s.title) === title || (!!user && !!r.password)))
  if (same) return say('same', same)
  const twin = near.find(s => lower(s.title) === title) || near.find(s => !!site && siteOf(s.url || '') === site)
  return twin ? say('different', twin) : { state: 'new' }
}

export async function POST(req: NextRequest) {
  const access = await getAccess()
  if (!access.allowed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  if (access.role !== 'admin') return no('Only an admin can load logins from a file.', 403)
  const me = String(access.email || ''), owner = isSuperadmin(access.email)
  const win = await openWindow(req, me, owner)
  if (!win.ok) return no(win.error, win.status, { locked: win.locked })
  if (!vaultKeyReady()) return no('VAULT_KEY is not set on the server, so passwords cannot be stored yet.', 503)

  const b = await req.json().catch(() => null)
  if (!b || !Array.isArray(b.rows)) return no('Nothing was sent.')
  if (!b.rows.length) return no('Nothing is ticked.')
  if (b.rows.length > MAX_ROWS) return no('That is more than ' + MAX_ROWS + ' logins. Split the file in two.')
  const rows: Row[] = b.rows.map(shape)
  if (rows.some(r => !r.title)) return no('Every login needs a name.')

  try {
    const db = supabaseAdmin()
    // Only logins this person manages are compared or replaced: everything for the owner, their own for another admin.
    const read = await pageRows<any>((lo, hi) => {
      let q = db.from(ITEMS).select('id, title, username, url, secret_cipher, notes_cipher, description, updated_at').is('deleted_at', null).neq('category', 'bank')
      if (!owner) q = q.eq('owner_email', me.toLowerCase())
      return q.order('id').range(lo, hi)
    })
    if (read.truncated) {
      const { error } = await db.from(ITEMS).select('id, notes_cipher').limit(1)
      return no(error && isMissingTable(error.message) ? 'The vault needs its December 23 database update first (254_vault_sealed_notes.sql).' : 'Could not read what is already saved, so nothing was loaded. Try again.', 500)
    }
    const saved = read.rows as Saved[]
    const opened = new Map<string, string>()
    const open = (s: Saved): string => {
      if (!opened.has(s.id)) { let v = ''; try { v = s.secret_cipher ? decryptSecret(s.secret_cipher) : readNotesOf(s) } catch { v = '\u0000unreadable' } opened.set(s.id, v) }
      return opened.get(s.id)!
    }
    const locked = (r: Row): Row => r.password ? r : { ...r, password: r.notes }      // no password: the notes are the login
    const verdicts = rows.map(r => compare(locked(r), saved, open))
    if (b.action !== 'save') return NextResponse.json({ ok: true, verdicts }, { headers: { 'Cache-Control': 'no-store' } })

    let collection: string | null = null, group = 'only the person who loaded them'
    if (text(b.collection_id, 60)) {
      const { data: c } = await db.from(COLLECTIONS).select('id, name').eq('id', text(b.collection_id, 60)).is('deleted_at', null).maybeSingle()
      if (!c) return no('That group no longer exists.', 404)
      if (!owner && (await collectionsFor(me, access.accessRole, false)).get(String((c as any).id)) !== 'manage') return no('You cannot add logins to that group.', 403)
      collection = String((c as any).id); group = String((c as any).name)
    }

    const byId = new Map(saved.map(s => [s.id, s]))
    const now = new Date().toISOString()
    const add: any[] = [], change: { id: string; patch: any }[] = []
    let skipped = 0
    rows.forEach((r, i) => {
      const v = verdicts[i]
      if (v.state === 'same') { skipped++; return }           // pressing Save twice never doubles anything
      if (r.replace) {
        if (!byId.has(r.replace) || !r.password) { skipped++; return }
        const patch: any = { secret_cipher: encryptSecret(r.password), secret_hint: null, updated_at: now }
        const old = byId.get(r.replace)!
        if (r.notes && !readNotesOf(old)) patch.notes_cipher = encryptSecret(r.notes)
        change.push({ id: r.replace, patch }); return
      }
      add.push({
        kind: r.password ? 'secret' : 'note', category: r.category, title: r.title, username: r.username || null, url: r.url || null,
        property_id: r.building || null, unit_no: r.unit || null, tags: r.tags, collection_id: collection,
        secret_cipher: r.password ? encryptSecret(r.password) : null, notes_cipher: r.notes ? encryptSecret(r.notes) : null,
        owner_email: me.toLowerCase(), created_by: me.toLowerCase(),
      })
    })

    if (change.length && !(await snapshotVault('before-import', me))) return no('Could not write a backup first, so nothing was changed. Try again.', 503)
    let created = 0, updated = 0, problem = ''
    for (let i = 0; i < add.length && !problem; i += 100) {
      const { data, error } = await db.from(ITEMS).insert(add.slice(i, i + 100)).select('id')
      if (error) problem = isMissingTable(error.message) ? 'The vault needs its December 23 database update first (254_vault_sealed_notes.sql).' : 'The database stopped part way.'
      else created += (data || []).length
    }
    for (const c of problem ? [] : change) {
      const { error } = await db.from(ITEMS).update(c.patch).eq('id', c.id)
      if (error) { problem = 'The database stopped part way.'; break }
      updated++
      await logAccess({ itemId: c.id, email: me, action: 'update', detail: 'password, from a file', ip: ipOf(req) })
    }
    if (created || updated) {
      await logAccess({ email: me, action: 'import', detail: created + ' added, ' + updated + ' passwords replaced, ' + skipped + ' already saved. Can be opened by: ' + group, ip: ipOf(req) })
      await snapshotVault('import', me)
    }
    if (problem) return no(problem + (created || updated ? ' ' + (created + updated) + ' were saved. Press Save again and the rest will load without doubling.' : ' Nothing was saved.'), 500, { created, updated })
    return NextResponse.json({ ok: true, created, updated, skipped })
  } catch {
    return no('Something went wrong and the load stopped. Press Save again: anything already saved is not doubled.', 500)
  }
}
