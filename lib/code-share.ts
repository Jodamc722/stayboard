// WHO AN AGENT MAY GIVE A DOOR CODE TO (Jon, 2026-12-09: "Door codes can be seen by agents but are only
// permitted to be shared with particular users only" · "Me, CCS, Karla, Bernadette, Eric, Ryan").
//
// code_share_allowlist (migration 192) lists the people, by email, phone, Slack id or a whole Lighthouse
// role (CCS = access_role 'cs'), for every building or one. Every agent, Eve included, checks it before a
// code goes to anyone, in any channel, and every give or refusal lands in code_share_log.
//
// Eve's own door-code flow (lib/eve/door-code.ts) keeps all its gates (occupancy, guest permission, the
// per-person Direct / Ask setting, approvals); this is one more in front of them. It switches on with
// app_settings `code_share_enforce` = true, set from /faq → Code sharing, so the list can be checked
// before it starts refusing people. Until then each check is still logged, marked "not enforced yet".
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { codeShareAllowed, type AllowRow, type Asker } from './unit-facts-rules'

export const ENFORCE_KEY = 'code_share_enforce'
const str = (v: any) => (v == null ? '' : String(v)).trim()
const missing = (e: any) => /code_share_|does not exist|schema cache/i.test(String(e?.message || e || ''))

export async function allowlist(includeRevoked = false): Promise<{ ready: boolean; rows: any[] }> {
  let q: any = supabaseAdmin().from('code_share_allowlist').select('*').order('granted_at', { ascending: true })
  if (!includeRevoked) q = q.is('revoked_at', null)
  const { data, error } = await q
  if (error) return { ready: !missing(error), rows: [] }
  return { ready: true, rows: (data || []) as any[] }
}
export async function enforced(): Promise<boolean> {
  return (await getSettingFresh<any>(ENFORCE_KEY, false).catch(() => false)) === true
}
export async function setEnforced(on: boolean, by: string) { return setSetting(ENFORCE_KEY, on, by) }

/** Fill in the person's Lighthouse role (for role rows like CCS) when only an email is known. */
async function withRole(who: Asker): Promise<Asker> {
  if (who.accessRole || !who.email) return who
  try {
    const { data } = await supabaseAdmin().from('app_users').select('access_role').ilike('email', str(who.email)).maybeSingle()
    return { ...who, accessRole: str((data as any)?.access_role) || null }
  } catch { return who }
}

export type ShareCheck = { allowed: boolean; enforced: boolean; reason: string }
/** May this person be given a code for a unit in `building`? Superadmin-agnostic on purpose: Jon is on the list. */
/** strict: the list always applies, whatever the enforce switch says (the /faq reveal: Security, 2026-12-09). */
export async function mayShareCode(who: Asker, building: string | null, opts: { strict?: boolean } = {}): Promise<ShareCheck> {
  const [list, sw] = await Promise.all([allowlist(), enforced()])
  const on = sw || !!opts.strict
  if (!list.ready) return { allowed: !on, enforced: on, reason: 'The allowlist table is not set up yet (migration 192).' }
  const ok = codeShareAllowed(list.rows as AllowRow[], await withRole(who), building)
  if (ok) return { allowed: true, enforced: on, reason: 'On the code-sharing list.' }
  return { allowed: !on, enforced: on, reason: on ? 'Not on the code-sharing list. Ask your manager.' : 'Not on the code-sharing list (not enforced yet).' }
}

/**
 * Is this Slack asker on the list, for asking in any channel (lib/eve/door-code-rooms 'shared')? Always strict:
 * the list applies whatever the enforce switch says. A Slack id row matches by the id Slack signed; an email
 * row counts only when the login was not matched on a display name (anyone can rename themselves "Jon").
 */
export async function shareListedAnywhere(who: { email?: string | null; slackId?: string | null; how?: string | null }): Promise<boolean> {
  const email = who.how === 'name' ? null : (who.email || null)
  if (!email && !who.slackId) return false
  const r = await mayShareCode({ email, slackId: who.slackId || null }, null, { strict: true }).catch(() => null)
  return !!(r && r.allowed && r.enforced)
}

export async function logCodeShare(row: { agent: string; asker?: string | null; askerName?: string | null; listingId?: string | null; unit?: string | null; kind?: string | null; channel?: string | null; allowed: boolean; reason?: string | null }): Promise<void> {
  try {
    await supabaseAdmin().from('code_share_log').insert({
      agent: row.agent, asker: row.asker || null, asker_name: row.askerName || null, listing_id: row.listingId || null, unit: row.unit || null,
      kind: row.kind || 'door_code', channel: row.channel || null, allowed: row.allowed, reason: (row.reason || '').slice(0, 300) || null,
    })
  } catch { /* the log never blocks the answer */ }
}

export async function addAllow(row: { name?: string; email?: string; phone?: string; slack_id?: string; access_role?: string; scope?: string; building?: string; note?: string }, by: string) {
  const r = {
    name: str(row.name).slice(0, 120) || null, email: str(row.email).toLowerCase().slice(0, 200) || null, phone: str(row.phone).slice(0, 40) || null,
    slack_id: str(row.slack_id).slice(0, 40) || null, access_role: str(row.access_role).slice(0, 40) || null,
    scope: row.scope === 'building' ? 'building' : 'all', building: row.scope === 'building' ? str(row.building).slice(0, 120) || null : null,
    note: str(row.note).slice(0, 300) || null, granted_by: by,
  }
  if (!r.email && !r.phone && !r.slack_id && !r.access_role) return { ok: false, error: 'Give an email, phone, Slack id or role.' }
  if (r.scope === 'building' && !r.building) return { ok: false, error: 'Which building?' }
  const { error } = await supabaseAdmin().from('code_share_allowlist').insert(r)
  return error ? { ok: false, error: error.message } : { ok: true }
}
/** Revoking keeps the row (who had access, and until when). */
export async function revokeAllow(id: string, by: string) {
  const { error } = await supabaseAdmin().from('code_share_allowlist').update({ revoked_at: new Date().toISOString(), revoked_by: by }).eq('id', id).is('revoked_at', null)
  return error ? { ok: false, error: error.message } : { ok: true }
}
export async function recentShares(limit = 50): Promise<any[]> {
  const { data } = await supabaseAdmin().from('code_share_log').select('*').order('at', { ascending: false }).limit(limit).then(r => r, () => ({ data: [] as any[] }))
  return (data || []) as any[]
}
