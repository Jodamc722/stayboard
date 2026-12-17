// MARKET HEADS ADD FIELD STAFF IN THEIR OWN MARKETS (2026-12-17): a market head (app_settings market_heads) adds a
// housekeeper, handyman or supervisor and sends them the Team portal.
//
// A narrow door, not Training access: a market head (app_settings market_heads, email -> markets) can list the field
// team in THEIR markets, add a housekeeper / handyman / supervisor there, and email that person their Team portal
// link. Nothing else in Training opens up (no notices, no other markets, no lessons, no scores).
//
// SWITCH: app_settings team_add_heads = { on: true }. Off (default) = admins only. Turning it on gives the heads
// this access, so it waits for the owner's yes (Vic, 2026-12-17: market scope is enforced here on the server).
import 'server-only'
import { getSettingFresh } from './app-settings'
import { cleanHeads, MARKET_HEADS_KEY, DESK_MARKETS, type DeskMarket } from './market-heads-rules'
import { supabaseAdmin } from './supabase-admin'
import { personByKey } from './training'
import { onboard, sendInvite, setApp } from './team-member'
import { roleOf } from './team-roles'

export const TEAM_ADD_KEY = 'team_add_heads'
export const ADD_ROLES = ['housekeeper', 'maintenance', 'supervisor'] as const
export type AddRole = (typeof ADD_ROLES)[number]
export type Scope = { ok: true; admin: boolean; markets: DeskMarket[] } | { ok: false; error: string }
export type Member = { key: string; name: string; role: string | null; market: string | null; lang: 'en' | 'es'; email: boolean; phone: boolean; invitedAt: string | null; onboardedAt: string | null; startDate: string | null; apps: Record<string, string | null>; training: { done: number; total: number } }

const str = (v: any) => (v == null ? '' : String(v)).trim()

/** Which markets this signed-in person may add people to. Admins: all. Heads: theirs, only while the switch is on. */
export async function scopeFor(email: string | null, admin: boolean): Promise<Scope> {
  if (admin) return { ok: true, admin: true, markets: DESK_MARKETS.slice() }
  const [on, raw] = await Promise.all([
    getSettingFresh<any>(TEAM_ADD_KEY, null).catch(() => null),
    getSettingFresh<unknown>(MARKET_HEADS_KEY, null).catch(() => null),
  ])
  if (!on || on.on !== true) return { ok: false, error: 'Adding team members is not switched on for managers yet.' }
  const mine = cleanHeads(raw)[str(email).toLowerCase()] || []
  if (!mine.length) return { ok: false, error: 'You are not set up as a market manager. Ask Jon.' }
  return { ok: true, admin: false, markets: mine }
}

const inScope = (market: string | null | undefined, s: { markets: DeskMarket[] }) => !!market && s.markets.some(m => m.toLowerCase() === str(market).toLowerCase())
/** In the caller's market AND a field role this door handles (never CCS or office people tagged to the market). */
async function mine(key: string, s: { markets: DeskMarket[] }) {
  const p = await personByKey(str(key))
  if (!p || !inScope(p.market, s)) return null
  const { data } = await supabaseAdmin().from('training_people').select('role_track').eq('key', p.key).maybeSingle()
  const role = roleOf((data as any)?.role_track)
  return role && (ADD_ROLES as readonly string[]).indexOf(role) >= 0 ? p : null
}

/** The field team in these markets: who is on file, invited, onboarded. No scores, no documents. */
export async function listMembers(s: { markets: DeskMarket[] }): Promise<Member[]> {
  const { data, error } = await supabaseAdmin().from('training_people').select('key,name,role_track,market,lang,email,phone,invited_at,onboarded_at,onboarding,start_date,active').in('market', s.markets)
  if (error) throw new Error(error.message)
  const keys = ((data || []) as any[]).map(r => str(r.key))
  const tr = new Map<string, { done: number; total: number }>()
  if (keys.length) {
    const { data: as } = await supabaseAdmin().from('training_assignments').select('person_key,completed_at').in('person_key', keys)
    for (const a of (as || []) as any[]) { const k = str(a.person_key); const t = tr.get(k) || { done: 0, total: 0 }; t.total++; if (a.completed_at) t.done++; tr.set(k, t) }
  }
  return ((data || []) as any[])
    .filter(r => r.active !== false)
    .map(r => {
      const role = roleOf(r.role_track)
      return { key: str(r.key), name: str(r.name), role, market: r.market ?? null, lang: (r.lang === 'es' ? 'es' : 'en') as 'en' | 'es', email: !!r.email, phone: !!r.phone, invitedAt: r.invited_at ?? null, onboardedAt: r.onboarded_at ?? null, startDate: r.start_date ?? null, apps: (r.onboarding?.apps && typeof r.onboarding.apps === 'object') ? r.onboarding.apps : {}, training: tr.get(str(r.key)) || { done: 0, total: 0 } }
    })
    .filter(m => !m.role || (ADD_ROLES as readonly string[]).indexOf(m.role) >= 0)
    .sort((a, b) => a.name.localeCompare(b.name))
}

export type AddInput = { name: string; role: string; market: string; lang?: 'en' | 'es'; email?: string | null; phone?: string | null; startDate?: string | null; invite?: boolean }

/** Add one person in the caller's market and (by default) email them their portal link. Never touches someone already on file. */
export async function addMember(inp: AddInput, s: { admin: boolean; markets: DeskMarket[] }, by: string) {
  const role = str(inp.role)
  if ((ADD_ROLES as readonly string[]).indexOf(role) < 0) return { ok: false as const, error: 'Pick housekeeper, handyman or supervisor.' }
  const market = s.markets.find(m => m.toLowerCase() === str(inp.market).toLowerCase())
  if (!market) return { ok: false as const, error: 'You can only add people to your own market.' }
  const name = str(inp.name).replace(/\s+/g, ' ')
  if (name.split(' ').length < 2) return { ok: false as const, error: 'Use their first and last name.' }
  const email = str(inp.email).toLowerCase() || null
  if (inp.invite !== false && !email) return { ok: false as const, error: 'The portal link goes by email: add their email, or untick Send invite.' }
  // Same name already on file (any market): never overwrite them from here.
  const key = 'crew:' + name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (await personByKey(key)) return { ok: false as const, error: `${name} is already on the team list. Use Resend invite, or ask Jon if this is a different person.` }
  if (email) {
    const { data: dup } = await supabaseAdmin().from('training_people').select('key').ilike('email', email.replace(/[\\%_]/g, m => '\\' + m)).limit(1)
    if (dup && dup.length) return { ok: false as const, error: 'That email already belongs to someone on the team list.' }
  }
  const r = await onboard({ key, name, email, phone: str(inp.phone) || null, track: role, market, lang: inp.lang === 'es' ? 'es' : 'en', startDate: inp.startDate || null, invite: inp.invite !== false }, by)
  return r
}

/** Email the portal link again, only for someone in the caller's markets. */
export async function resendInvite(key: string, s: { markets: DeskMarket[] }, by: string): Promise<{ ok: boolean; error?: string }> {
  const p = await mine(key, s)
  if (!p) return { ok: false, error: 'That person is not in your market.' }
  return sendInvite(p, by)
}

/** The team marks an app done once the person has access (Homebase, Breezeway, Slack, Lighthouse). Own market only. */
export async function markApp(key: string, app: string, on: boolean, s: { markets: DeskMarket[] }, by: string): Promise<{ ok: boolean; error?: string }> {
  const p = await mine(key, s)
  if (!p) return { ok: false, error: 'That person is not in your market.' }
  return setApp(p, app, on, by)
}
