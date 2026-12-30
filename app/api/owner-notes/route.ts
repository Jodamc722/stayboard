// OWNER NOTES AND TO-DOS (Jon, 2026-12-16): internal notes on conversations with owners, and the to-dos that come out
// of them. Claude writes here from Claude Duet when Jon recaps a call, mail or meeting; the team works it on /owner-notes.
//   GET                → { notes, todos, owners }: every live note and to-do (newest first), plus the onboarding
//                        owners for the picker. ?owner=<name or onboarding code> narrows to one owner.
//   POST   { type: 'note' | 'todo', ... }  → add one
//   PATCH  { type, id, ... }               → change one (a to-do's status, due date, who; a note's text)
//   DELETE { type, id }                    → remove one (kept, marked deleted)
// Tables: owner_notes, owner_todos (241_owner_notes.sql). Gated by 'owner-notes' (follows Owner onboarding).
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireLevel } from '@/lib/access'
import { listRecords } from '@/lib/owner-onboard-server'
import { ensureLaunch } from '@/lib/onboarding-launch-server'

export const dynamic = 'force-dynamic'

const KINDS = ['call', 'meeting', 'email', 'text', 'note'] as const
const str = (v: any, max = 4000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, max)
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T12:00:00').getTime())
const dateOrNull = (v: any) => { const s = str(v, 10); return isDate(s) ? s : null }
const codeOrNull = (v: any) => { const s = str(v, 32).toLowerCase(); return /^[0-9a-f]{10,32}$/.test(s) ? s : null }
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

export async function GET(req: NextRequest) {
  const gate = await requireLevel('owner-notes', 'view')
  if (!gate.ok) return gate.res
  try {
    // THE LAUNCH CHECKLIST (2026-12-30): every owner in onboarding has its seven rows before the list is read.
    await ensureLaunch().catch(() => null)
    const db = supabaseAdmin()
    const owner = str(req.nextUrl.searchParams.get('owner'), 160)
    let nq = db.from('owner_notes').select('*').is('deleted_at', null).order('happened_on', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(1000)
    let tq = db.from('owner_todos').select('*').is('deleted_at', null).order('created_at', { ascending: false }).limit(2000)
    const code = codeOrNull(owner)
    if (code) { nq = nq.eq('oo_code', code); tq = tq.eq('oo_code', code) } else if (owner) { nq = nq.ilike('owner_name', owner); tq = tq.ilike('owner_name', owner) }
    const [n, t, recs] = await Promise.all([nq, tq, listRecords().catch(() => [])])
    if (n.error) return bad(n.error.message, 500)
    if (t.error) return bad(t.error.message, 500)
    const owners = (recs || []).filter(r => r && r.ownerName && !r.archived)
      .map(r => ({ code: r.code, name: r.ownerName, property: [r.property, r.unitLabel].filter(Boolean).join(' ') }))
      .sort((a, b) => a.name.localeCompare(b.name))
    return NextResponse.json({ ok: true, notes: n.data || [], todos: t.data || [], owners })
  } catch (e: any) { return bad(String(e?.message || e), 500) }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('owner-notes', 'edit')
  if (!gate.ok) return gate.res
  const by = gate.access.email || null
  const b: any = await req.json().catch(() => ({}))
  const owner_name = str(b.owner_name, 160)
  if (!owner_name) return bad('Name the owner.')
  const base = { owner_name, oo_code: codeOrNull(b.oo_code), property: str(b.property, 200) || null, source: 'lighthouse' as const }
  const db = supabaseAdmin()
  if (b.type === 'note') {
    const body = str(b.body, 20000)
    if (!body) return bad('Write the note.')
    const kind = (KINDS as readonly string[]).includes(b.kind) ? b.kind : 'note'
    const { data, error } = await db.from('owner_notes').insert({ ...base, kind, title: str(b.title, 200) || null, body, raw: str(b.raw, 20000) || null, happened_on: dateOrNull(b.happened_on), author: by }).select('*').single()
    if (error) return bad(error.message, 500)
    return NextResponse.json({ ok: true, note: data })
  }
  if (b.type === 'todo') {
    const title = str(b.title, 300)
    if (!title) return bad('Say what needs doing.')
    const { data, error } = await db.from('owner_todos').insert({ ...base, title, detail: str(b.detail, 4000) || null, due_date: dateOrNull(b.due_date), assignee: str(b.assignee, 120) || null,
      priority: b.priority === 'high' ? 'high' : 'normal', note_id: str(b.note_id, 40) || null, created_by: by }).select('*').single()
    if (error) return bad(error.message, 500)
    return NextResponse.json({ ok: true, todo: data })
  }
  return bad('Unknown type.')
}

export async function PATCH(req: NextRequest) {
  const gate = await requireLevel('owner-notes', 'edit')
  if (!gate.ok) return gate.res
  const by = gate.access.email || null
  const b: any = await req.json().catch(() => ({}))
  const id = str(b.id, 40)
  if (!id) return bad('Missing id.')
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  if (b.type === 'todo') {
    const p: Record<string, any> = { updated_at: now }
    if ('title' in b) { const t = str(b.title, 300); if (!t) return bad('Say what needs doing.'); p.title = t }
    if ('detail' in b) p.detail = str(b.detail, 4000) || null
    if ('due_date' in b) p.due_date = dateOrNull(b.due_date)
    if ('assignee' in b) p.assignee = str(b.assignee, 120) || null
    if ('priority' in b) p.priority = b.priority === 'high' ? 'high' : 'normal'
    if ('status' in b) { p.status = b.status === 'done' ? 'done' : 'open'; p.done_at = p.status === 'done' ? now : null; p.done_by = p.status === 'done' ? by : null; p.status_by_hand = true }
    const { data, error } = await db.from('owner_todos').update(p).eq('id', id).is('deleted_at', null).select('*').single()
    if (error) return bad(error.message, 500)
    return NextResponse.json({ ok: true, todo: data })
  }
  if (b.type === 'note') {
    const p: Record<string, any> = { updated_at: now }
    if ('body' in b) { const t = str(b.body, 20000); if (!t) return bad('The note is empty.'); p.body = t }
    if ('title' in b) p.title = str(b.title, 200) || null
    if ('kind' in b) p.kind = (KINDS as readonly string[]).includes(b.kind) ? b.kind : 'note'
    if ('happened_on' in b) p.happened_on = dateOrNull(b.happened_on)
    const { data, error } = await db.from('owner_notes').update(p).eq('id', id).is('deleted_at', null).select('*').single()
    if (error) return bad(error.message, 500)
    return NextResponse.json({ ok: true, note: data })
  }
  return bad('Unknown type.')
}

export async function DELETE(req: NextRequest) {
  const gate = await requireLevel('owner-notes', 'edit')
  if (!gate.ok) return gate.res
  const b: any = await req.json().catch(() => ({}))
  const id = str(b.id, 40)
  const table = b.type === 'note' ? 'owner_notes' : b.type === 'todo' ? 'owner_todos' : ''
  if (!id || !table) return bad('Missing id or type.')
  const { error } = await supabaseAdmin().from(table).update({ deleted_at: new Date().toISOString() }).eq('id', id)
  if (error) return bad(error.message, 500)
  return NextResponse.json({ ok: true })
}
