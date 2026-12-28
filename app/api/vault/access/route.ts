// VAULT ACCESS — who may open the vault, person by person (Jon, 2026-10-02: "revamp the vault, make
// it more accessible, but still secure. Log all activity and track access and be able to remove
// access. This should be a per user setting vs a role").
//
// GET  → every active app user × their vault_access row (or none), with how they have used it:
//        last unlock, unlocks, opens and copies in the last 30 days, wrong PINs. Admins only.
// POST → { email, enabled?, level?, collections?, clearPin?, note?, revoke? }. Every change writes its own
//        audit row ('grant', 'revoke', 'pin', 'access'). A revoke bumps `version`, which kills any
//        unlock window the person holds on their next request.
// WHO MAY (2026-12-22): letting someone in is the owner's alone; closing a team member's door is any
// admin's (lib/vault-rules accessChangeProblem). Nobody sets a PIN for anyone else — each person
// chooses their own (/api/vault/pin), so a line in the log is that person; here it can only be cleared.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess, isSuperadmin } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { ACCESS, LOG, allVaultAccess, logAccess, isMissingTable, openWindow, setVaultPin } from '@/lib/vault'
import { accessChangeProblem } from '@/lib/vault-rules'
import { getRoles, hasVr, resolveLevels } from '@/lib/access'

export const dynamic = 'force-dynamic'
export const maxDuration = 20

const lower = (s: any) => String(s || '').trim().toLowerCase()
const ipOf = (req: NextRequest) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null

async function admin() {
  const access = await getAccess()
  if (!access.allowed) return { res: NextResponse.json({ error: 'unauthorized' }, { status: 401 }) }
  if (!isVrLogin(access)) return { res: hotelOnlyRes() }
  if (access.role !== 'admin') return { res: NextResponse.json({ ok: false, error: 'Admins only.' }, { status: 403 }) }
  return { access }
}

export async function GET() {
  const g = await admin()
  if ('res' in g) return g.res
  try {
    const db = supabaseAdmin()
    const since = new Date(Date.now() - 30 * 86400000).toISOString()
    const [{ data: users }, rows, { data: log }, roles, { data: first }] = await Promise.all([
      db.from('app_users').select('email,profile,role,access_role,workspace,features,status,businesses').eq('status', 'active').limit(300),
      allVaultAccess(),
      db.from(LOG).select('email,action,detail,created_at').gte('created_at', since).limit(5000),
      getRoles(),
      db.from('app_settings').select('value').eq('key', 'vault_let_in').maybeSingle(),
    ])
    // Who starts ticked under "Let people in": the emails the owner named (app_settings vault_let_in), nobody else.
    const named = new Set(String((first as any)?.value || '').split(/[\s,]+/).map(lower).filter(Boolean))
    const byEmail = new Map(rows.map(r => [r.email, r]))
    const use: Record<string, { unlocks: number; copies: number; opens: number; wrong: number; last: string | null }> = {}
    for (const l of (log || []) as any[]) {
      const e = lower(l.email); if (!e) continue
      const u = (use[e] ||= { unlocks: 0, copies: 0, opens: 0, wrong: 0, last: null })
      const a = String(l.action || '')
      if (a === 'unlock') u.unlocks++
      else if (a === 'copy') u.copies++
      else if (a === 'reveal' || a === 'open' || a === 'download' || a === 'file') u.opens++
      else if (a === 'denied' && /wrong/i.test(String(l.detail || ''))) u.wrong++
      if (!u.last || l.created_at > u.last) u.last = l.created_at
    }
    const people = ((users || []) as any[]).filter(u => hasVr(u)).map(u => {
      const email = lower(u.email)
      const a = byEmail.get(email) || null
      const owner = isSuperadmin(email)
      return {
        email, name: String((u.profile && (u.profile.name || u.profile.full_name)) || ''), role: u.role || null, owner,
        page: owner || (resolveLevels(u, roles).levels.vault || 'off') !== 'off',   // does Vault show in their menu
        named: named.has(email),
        enabled: owner ? true : !!a?.enabled, level: owner ? 'manage' : (a?.level || null), collections: owner ? null : (a ? a.collections : null),
        hasRow: !!a, hasPin: !!a?.hasPin, grantedBy: a?.grantedBy || null, grantedAt: a?.grantedAt || null,
        revokedAt: a?.revokedAt || null, revokedBy: a?.revokedBy || null, note: a?.note || null,
        lastUnlockAt: a?.lastUnlockAt || null, unlockCount: a?.unlockCount || 0,
        use30: use[email] || { unlocks: 0, copies: 0, opens: 0, wrong: 0, last: null },
      }
    }).sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.email.localeCompare(b.email))
    // Rows for people no longer in app_users (left the company, row never removed) — still shown so they can be revoked.
    const known = new Set(people.map(p => p.email))
    for (const a of rows) if (!known.has(a.email)) people.push({
      email: a.email, name: '', role: null, page: false, named: false, owner: false, enabled: a.enabled, level: a.level, collections: a.collections, hasRow: true, hasPin: a.hasPin,
      grantedBy: a.grantedBy, grantedAt: a.grantedAt, revokedAt: a.revokedAt, revokedBy: a.revokedBy, note: (a.note ? a.note + ' · ' : '') + 'no longer an app user',
      lastUnlockAt: a.lastUnlockAt, unlockCount: a.unlockCount, use30: use[a.email] || { unlocks: 0, copies: 0, opens: 0, wrong: 0, last: null },
    })
    return NextResponse.json({ ok: true, people, isOwner: isSuperadmin(g.access.email) })
  } catch (e: any) {
    const msg = String(e?.message || e)
    return NextResponse.json({ ok: false, needsMigration: isMissingTable(msg), error: msg.slice(0, 200) }, { status: 500 })
  }
}

/** Several people in one go (Jon, 2026-12-23: "everybody in lighthouse should have" Vault access). Owner only. Each person
 *  starts view-only, chooses their own password, and opens only the groups ticked here; somebody already in is left alone. */
async function letIn(b: any, me: string, ip: string | null) {
  if (!isSuperadmin(me)) {
    await logAccess({ email: me, action: 'denied', detail: 'change vault access of several people', ip })
    return NextResponse.json({ ok: false, error: 'Only the owner can let someone into the vault.' }, { status: 403 })
  }
  const asked = Array.from(new Set((b.people as any[]).map(lower).filter(Boolean))).slice(0, 100)
  const collections = Array.isArray(b.collections) ? b.collections.map((x: any) => String(x)).filter(Boolean).slice(0, 100) : []
  if (!asked.length) return NextResponse.json({ ok: false, error: 'Nobody is ticked.' }, { status: 400 })
  try {
    const db = supabaseAdmin()
    const [{ data: users, error }, rows] = await Promise.all([db.from('app_users').select('email,businesses').eq('status', 'active').limit(300), allVaultAccess()])
    if (error) throw error
    const team = new Set(((users || []) as any[]).filter(u => hasVr(u)).map(u => lower(u.email)))
    const inside = new Set(rows.filter(r => r.enabled).map(r => r.email))
    const now = new Date().toISOString(), added: string[] = []
    for (const email of asked) {
      if (!team.has(email) || inside.has(email) || isSuperadmin(email)) continue
      const { error: e } = await db.from(ACCESS).upsert({ email, enabled: true, level: 'view', collections, granted_by: me, granted_at: now, revoked_at: null, revoked_by: null, updated_at: now }, { onConflict: 'email' })
      if (e) throw e
      added.push(email)
      await logAccess({ email: me, action: 'access_grant', detail: email + ' · switched on, ' + (collections.length ? collections.length + ' vault' + (collections.length === 1 ? '' : 's') : 'named items only'), ip })
    }
    return NextResponse.json({ ok: true, added: added.length, skipped: asked.length - added.length })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const g = await admin()
  if ('res' in g) return g.res
  const me = lower(g.access.email)
  const win = await openWindow(req, me, isSuperadmin(g.access.email))
  if (!win.ok) return NextResponse.json({ ok: false, error: win.error, locked: win.locked }, { status: win.status })
  const b = await req.json().catch(() => ({} as any))
  if (Array.isArray(b.people)) return letIn(b, me, ipOf(req))
  const email = lower(b.email)
  if (!email || !email.includes('@')) return NextResponse.json({ ok: false, error: 'Whose access?' }, { status: 400 })
  const ip = ipOf(req)
  try {
    const db = supabaseAdmin()
    const { data: target, error: tErr } = await db.from('app_users').select('role').eq('email', email).maybeSingle()
    if (tErr) throw tErr
    const problem = accessChangeProblem({
      byOwner: isSuperadmin(me), self: email === me, targetOwner: isSuperadmin(email), targetAdmin: (target as any)?.role === 'admin',
      closing: b.revoke === true || (b.enabled === false && b.level === undefined && b.collections === undefined && !b.clearPin),
    })
    if (problem) {
      await logAccess({ email: me, action: 'denied', detail: 'change vault access of ' + email, ip })
      return NextResponse.json({ ok: false, error: problem }, { status: 403 })
    }
    const { data: cur } = await db.from(ACCESS).select('*').eq('email', email).maybeSingle()
    const now = new Date().toISOString()
    const changed: string[] = []

    if (b.revoke === true) {
      // One switch: closes the door AND kills any open window (version bump).
      const version = (Number((cur as any)?.version) || 1) + 1
      const { error } = await db.from(ACCESS).upsert({ email, enabled: false, revoked_at: now, revoked_by: me, version, updated_at: now, granted_by: (cur as any)?.granted_by || me }, { onConflict: 'email' })
      if (error) throw error
      await logAccess({ email: me, action: 'access_revoke', detail: email + (b.note ? ' · ' + String(b.note).slice(0, 120) : ''), ip })
      return NextResponse.json({ ok: true })
    }

    const row: any = { email, updated_at: now }
    if (b.enabled !== undefined) {
      row.enabled = !!b.enabled
      if (row.enabled) { row.revoked_at = null; row.revoked_by = null; if (!cur || !(cur as any).enabled) { row.granted_by = me; row.granted_at = now } }
      else { row.revoked_at = now; row.revoked_by = me; row.version = (Number((cur as any)?.version) || 1) + 1 }
      changed.push(row.enabled ? 'switched on' : 'switched off')
    } else if (!cur) return NextResponse.json({ ok: false, error: 'Switch them on first.' }, { status: 400 })
    // Nobody starts with every vault open: a new row sees named items only until the owner widens it.
    if (row.enabled && !cur && b.collections === undefined) { row.collections = []; changed.push('named items only') }
    if (b.level === 'view' || b.level === 'manage') { row.level = b.level; changed.push('level ' + b.level) }
    if (b.collections !== undefined) {
      row.collections = Array.isArray(b.collections) ? b.collections.map((x: any) => String(x)).filter(Boolean).slice(0, 100) : null
      changed.push(row.collections ? row.collections.length + ' vault' + (row.collections.length === 1 ? '' : 's') : 'all vaults')
    }
    if (typeof b.note === 'string') row.note = b.note.trim().slice(0, 300) || null

    if (changed.length || typeof b.note === 'string') {
      const { error } = await db.from(ACCESS).upsert(row, { onConflict: 'email' })
      if (error) throw error
      if (changed.length) await logAccess({ email: me, action: changed.includes('switched on') && (!cur || !(cur as any).enabled) ? 'access_grant' : 'access', detail: email + ' · ' + changed.join(', '), ip })
    }

    if (b.clearPin === true) {
      await setVaultPin(email, null)
      await logAccess({ email: me, action: 'access_pin', detail: email + ' · PIN cleared', ip })
    }
    return NextResponse.json({ ok: true })
  } catch (e: any) {
    const msg = String(e?.message || e)
    return NextResponse.json({ ok: false, needsMigration: isMissingTable(msg), error: msg.slice(0, 200) }, { status: 500 })
  }
}
