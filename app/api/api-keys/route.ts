// A person's own API keys (lib/api-keys.ts). Session only — a key cannot mint or revoke keys.
//   GET                          → my keys (prefix, label, created, last used, revoked)
//   POST { label, features? }    → make one; the plaintext comes back ONCE. features = the feeds it may read
//   POST { kind:'app', appName, features } → (Jon only) an APP key: owned by Jon, reads only those feeds
//   DELETE { id }                → revoke
import { NextRequest, NextResponse } from 'next/server'
import { isSuperadmin, canReadAll } from '@/lib/access'
import { requireVrUser } from '@/lib/vr-gate'
import { createApiKey, listApiKeys, revokeApiKey, listAllApiKeys, decideApiKey } from '@/lib/api-keys'
import { logAdmin } from '@/lib/activity'
import { cleanFeatures } from '@/lib/api-key-scope'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireVrUser(); if (!g.ok) return g.res
  const email = String(g.access.email || '')
  const superuser = isSuperadmin(email)
  // The superadmin sees every key so he can approve them (2026-09-25); everyone else sees their own.
  return NextResponse.json({ ok: true, superuser, keys: await listApiKeys(email), all: canReadAll(g.access) ? await listAllApiKeys() : [] })
}
export async function POST(req: NextRequest) {
  const g = await requireVrUser(); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({}))
  const email = String(g.access.email || '')
  // APP KEYS (Security, 2026-12-09): an outside app gets its own key, owned by Jon, limited to the
  // feeds it needs. Only Jon makes them, so they are approved as they are made.
  const app = b?.kind === 'app'
  const features = cleanFeatures(b?.features)
  if (app) {
    if (!isSuperadmin(email)) return NextResponse.json({ error: 'Only Jon makes app keys.' }, { status: 403 })
    if (!String(b?.appName || '').trim()) return NextResponse.json({ error: 'Name the app.' }, { status: 400 })
    if (!features?.length) return NextResponse.json({ error: 'Pick what the app may read.' }, { status: 400 })
  }
  const live = (await listApiKeys(email)).filter(k => !k.revoked_at && (k.kind === 'app') === app)
  if (live.length >= (app ? 20 : 5)) return NextResponse.json({ error: app ? 'Twenty live app keys is the limit — revoke one first.' : 'Five live keys is the limit — revoke one first.' }, { status: 400 })
  const r = await createApiKey(email, String(b?.label || b?.appName || ''), email, { kind: app ? 'app' : 'person', appName: String(b?.appName || '').trim(), features: features && features.length ? features : null })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 500 })
  // AUDIT (B-11): the key's id and 12-character prefix — never the key itself.
  await logAdmin({ email, area: 'api-keys', action: 'create', target: r.row.id, req, detail: { prefix: r.row.prefix, label: r.row.label, approved: !!r.row.approved_at, kind: app ? 'app' : 'person', app: app ? String(b?.appName || '') : undefined, features: features && features.length ? features : 'all' } })
  // Tell Jon a key is waiting on him (his own are approved on creation).
  if (!r.row.approved_at) {
    try {
      const { notify } = await import('@/lib/notify')
      await notify(['jon@stay-hospitality.com'], { kind: 'api_key', actor: email, link: '/api-keys', title: `API key waiting for your approval: ${email}`, body: r.row.label ? `"${r.row.label}" · ${r.row.prefix}…` : r.row.prefix + '…' })
    } catch { /* the request still stands */ }
  }
  return NextResponse.json({ ok: true, key: r.key, row: r.row })
}
// PATCH { id, approve: true|false } — the superadmin decides.
export async function PATCH(req: NextRequest) {
  const g = await requireVrUser(); if (!g.ok) return g.res
  const email = String(g.access.email || '')
  if (!isSuperadmin(email)) return NextResponse.json({ error: 'Only Jon approves API keys.' }, { status: 403 })
  const b = await req.json().catch(() => ({}))
  const ok = await decideApiKey(String(b?.id || ''), !!b?.approve, email)
  if (ok) await logAdmin({ email, area: 'api-keys', action: b?.approve ? 'approve' : 'reject', target: String(b?.id || ''), req })
  return NextResponse.json({ ok })
}
export async function DELETE(req: NextRequest) {
  const g = await requireVrUser(); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({}))
  const ok = await revokeApiKey(String(b?.id || ''), String(g.access.email || ''))
  if (ok) await logAdmin({ email: g.access.email, area: 'api-keys', action: 'revoke', target: String(b?.id || ''), req })
  return NextResponse.json({ ok })
}
