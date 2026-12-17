// ADD TEAM MEMBER — the market managers' door (lib/team-add). Any signed-in user reaches it, but the server scopes
// every call: admins see all markets; a market head sees only their markets, and only while team_add_heads is on.
//   GET                                           { markets, admin, people } for the caller's markets
//   POST { action: 'add', person }                create them in that market, assign onboarding, email the portal link
//   POST { action: 'invite', key }                email the portal link again
//   POST { action: 'app', key, app, on }          mark an app set up (Homebase, Breezeway, Slack, Lighthouse)
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, isSuperadmin } from '@/lib/access'
import { scopeFor, listMembers, addMember, resendInvite, markApp } from '@/lib/team-add'

export const dynamic = 'force-dynamic'
export const maxDuration = 120
const who = (g: any) => String(g.access.profile?.name || g.access.profile?.full_name || g.access.email || 'someone')
const reply = (r: any) => NextResponse.json(r, { status: r && r.ok === false ? 400 : 200 })

async function gate() {
  const g = await requireUser()
  if (!g.ok) return { g, s: null as any }
  const email = String(g.access.email || '').toLowerCase()
  const admin = isSuperadmin(email) || g.access.role === 'admin' || g.access.accessRole === 'admin'
  return { g, s: await scopeFor(email, admin) }
}

export async function GET() {
  const { g, s } = await gate()
  if (!g.ok) return g.res
  if (!s.ok) return NextResponse.json({ ok: false, error: s.error }, { status: 403 })
  try { return NextResponse.json({ ok: true, admin: s.admin, markets: s.markets, people: await listMembers(s) }) } catch (e: any) { return reply({ ok: false, error: String(e?.message || e) }) }
}

export async function POST(req: NextRequest) {
  const { g, s } = await gate()
  if (!g.ok) return g.res
  if (!s.ok) return NextResponse.json({ ok: false, error: s.error }, { status: 403 })
  const b = await req.json().catch(() => ({} as any))
  try {
    switch (String(b?.action || '')) {
      case 'add': return reply(await addMember(b.person || {}, s, who(g)))
      case 'invite': return reply(await resendInvite(String(b.key || ''), s, who(g)))
      case 'app': return reply(await markApp(String(b.key || ''), String(b.app || ''), b.on !== false, s, who(g)))
      default: return reply({ ok: false, error: 'Unknown action.' })
    }
  } catch (e: any) { return reply({ ok: false, error: String(e?.message || e) }) }
}
