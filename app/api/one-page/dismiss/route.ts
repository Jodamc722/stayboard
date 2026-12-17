// ONE-PAGE DESK: PER-PERSON DISMISS (Jon, 2026-12-17). "Not important" / "Done" hides a Today row for the
// person who pressed it, for that day only; the shared clear (/api/command/dismiss) is untouched.
// GET → my rows hidden today · POST { key, outcome } → hide · DELETE { key } → bring back.
// Who and when is kept in the setting (lib/one-page-rules OP_DISMISS_KEY), so it is logged.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { setSetting } from '@/lib/app-settings'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { OP_DISMISS_KEY, applyOpDismiss, myOpDismissed } from '@/lib/one-page-rules'

export const dynamic = 'force-dynamic'
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)

async function read(): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const { data, error } = await supabaseAdmin().from('app_settings').select('value').eq('key', OP_DISMISS_KEY).maybeSingle()
  if (error) return { ok: false }
  try { const v = (data as any)?.value; return { ok: true, value: typeof v === 'string' ? JSON.parse(v) : (v || {}) } } catch { return { ok: true, value: {} } }
}

export async function GET() {
  const gate = await requireLevel('plan', 'view')
  if (!gate.ok) return gate.res
  const email = String(gate.access.email || '').toLowerCase()
  const r = await read()
  if (!r.ok) return NextResponse.json({ ok: false, error: 'Could not load.' }, { status: 500 })
  return NextResponse.json({ ok: true, hidden: email ? myOpDismissed(r.value, ymd(new Date()), email) : {} })
}

async function change(req: NextRequest, remove: boolean) {
  const gate = await requireLevel('plan', 'view')
  if (!gate.ok) return gate.res
  const email = String(gate.access.email || '').toLowerCase()
  if (!email) return NextResponse.json({ ok: false, error: 'No signed-in person.' }, { status: 400 })
  const body = await req.json().catch(() => ({} as any))
  const key = String(body?.key || '').slice(0, 200)
  if (!key) return NextResponse.json({ ok: false, error: 'key required' }, { status: 400 })
  const r = await read()
  if (!r.ok) return NextResponse.json({ ok: false, error: 'Could not save. Try again.' }, { status: 500 })
  const today = ymd(new Date())
  const next = applyOpDismiss(r.value, today, email, key, remove ? null : { outcome: body?.outcome === 'done' ? 'done' : 'skipped', at: new Date().toISOString() }, ymd(new Date(Date.now() - 7 * 86400000)))
  const w = await setSetting(OP_DISMISS_KEY, next, email)
  if (!w.ok) { console.error('op dismiss save', w.error); return NextResponse.json({ ok: false, error: 'Could not save. Try again.' }, { status: 500 }) }
  return NextResponse.json({ ok: true, hidden: myOpDismissed(next, today, email) })
}
export async function POST(req: NextRequest) { return change(req, false) }
export async function DELETE(req: NextRequest) { return change(req, true) }
