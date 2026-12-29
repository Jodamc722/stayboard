// THE FIX BUTTON'S API (Jon, 2026-12-19). lib/fix/agent.ts does the finding; this keeps the reports.
//   GET   ?id=…            one report (its reporter or an admin)
//   GET                    the reports: an admin sees all, anyone else their own
//   POST  { op: 'create', message, pagePath, pageLabel, picked, apis }   anyone signed in; the agent starts
//   POST  { op: 'reply', id, message }       "not quite — also check …": the agent runs again with the thread
//   POST  { op: 'approve' | 'reject', id, proposalId }   admins: a data fix is applied and read back here;
//                                             an approved code fix waits for Claude to build the pull request
//   POST  { op: 'undo', id, proposalId }      admins: put back the values an applied data fix replaced
//   POST  { op: 'done', id, proposalId }      admins: the code fix shipped
//   POST  { op: 'close', id }                 its reporter or an admin
import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { requireUser, isSuperadmin, canSeeMoney, type Access } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { maskMoneyStrings } from '@/lib/eve/redact'
import { runFixAgent } from '@/lib/fix/agent'
import { canUseEve } from '@/lib/eve/run'
import { applyData, undoData } from '@/lib/fix/apply'
import { cleanApis, isSealedPage, statusAfter, type Proposal, type DataProposal } from '@/lib/fix/rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const isAdmin = (a: Access) => isSuperadmin(a.email) || a.role === 'admin'
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const str = (v: any, n: number) => String(v ?? '').trim().slice(0, n)
const STALE_MS = 6 * 60_000

async function load(id: string) {
  const { data } = await supabaseAdmin().from('fix_requests').select('*').eq('id', id).maybeSingle()
  return data as any
}

function view(row: any, access: Access) {
  // A run that never came back (the function was cut off) reads as failed, so nobody waits on it forever.
  if (row.status === 'investigating' && Date.now() - new Date(row.updated_at).getTime() > STALE_MS) {
    row = { ...row, status: 'failed', error: row.error || 'The check did not finish. Send it again.' }
  }
  // WHAT THE AGENT READ STAYS WITH THE PEOPLE WHO MAY READ IT. It can see any table (guests, owners, pay), so
  // its finding and proposals are shown to admins and to people with Eve; anyone else sees that the report
  // reached the admins, and their own words.
  if (!isAdmin(access) && !canUseEve(access)) {
    row = { ...row, finding: null, proposals: [], run_meta: null,
      thread: (row.thread || []).filter((t: any) => t.role === 'user').concat(row.status !== 'investigating' && row.status !== 'failed' ? [{ role: 'agent', text: 'Thanks. The admins have this, with what the check found.' }] : []) }
  }
  return canSeeMoney(access) ? row : maskMoneyStrings(row)
}

async function investigate(id: string, io: { origin: string; cookie: string }) {
  const db = supabaseAdmin()
  const row = await load(id)
  if (!row) return
  const thread: { role: 'user' | 'agent'; text: string }[] = Array.isArray(row.thread) ? row.thread : []
  const last = [...thread].reverse().find(t => t.role === 'user')
  const run = await runFixAgent({
    message: last?.text || row.message,
    pagePath: row.page_path, pageLabel: row.page_label, picked: row.picked, apis: row.apis || [],
    thread: thread.slice(0, -1), reporter: row.reporter, today: todayET(),
  }, io).catch((e: any) => ({ ok: false as const, error: String(e?.message || e).slice(0, 400) }))
  const now = new Date().toISOString()
  if (!run.ok) {
    await db.from('fix_requests').update({ status: 'failed', error: run.error, updated_at: now }).eq('id', id)
    return
  }
  // Decided proposals stay as the record; ones nobody acted on are replaced by this round's.
  const kept: Proposal[] = (Array.isArray(row.proposals) ? row.proposals : []).filter((p: Proposal) => p.state !== 'proposed')
  const proposals = kept.concat(run.proposals)
  await db.from('fix_requests').update({
    finding: run.finding, proposals, status: statusAfter(proposals, run.finding.verdict), error: null,
    thread: thread.concat([{ role: 'agent', text: run.finding.summary, at: now } as any]),
    run_meta: run.meta, updated_at: now,
  }).eq('id', id)
}

export async function GET(req: NextRequest) {
  const g = await requireUser()
  if (!g.ok) return g.res
  const admin = isAdmin(g.access)
  const id = req.nextUrl.searchParams.get('id')
  if (id) {
    const row = await load(id)
    if (!row || (!admin && row.reporter !== g.access.email)) return NextResponse.json({ error: 'not found' }, { status: 404 })
    return NextResponse.json({ ok: true, admin, request: view(row, g.access) })
  }
  let q = supabaseAdmin().from('fix_requests').select('*').order('created_at', { ascending: false }).limit(150)
  if (!admin) q = q.eq('reporter', g.access.email || '__none__')
  const { data, error } = await q
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, admin, requests: (data || []).map(r => view(r, g.access)) })
}

export async function POST(req: NextRequest) {
  const g = await requireUser()
  if (!g.ok) return g.res
  const access = g.access
  const admin = isAdmin(access)
  const b = await req.json().catch(() => ({} as any))
  const op = String(b?.op || '')
  const db = supabaseAdmin()
  const io = { origin: req.nextUrl.origin, cookie: req.headers.get('cookie') || '' }
  const now = new Date().toISOString()

  if (op === 'create') {
    const message = str(b.message, 3000)
    if (!message) return NextResponse.json({ error: 'Say what looks wrong.' }, { status: 400 })
    const picked = !isSealedPage(b.pagePath) && b.picked && typeof b.picked === 'object' ? { text: str(b.picked.text, 300), label: str(b.picked.label, 200), context: str(b.picked.context, 800) } : null
    const { data, error } = await db.from('fix_requests').insert({
      reporter: access.email, page_path: str(b.pagePath, 300) || null, page_label: str(b.pageLabel, 120) || null,
      picked, apis: cleanApis(b.apis), message, thread: [{ role: 'user', text: message, at: now }], status: 'investigating',
    }).select('id').single()
    if (error || !data) return NextResponse.json({ ok: false, error: error?.message || 'Could not save it.' }, { status: 500 })
    waitUntil(investigate(data.id, io))
    return NextResponse.json({ ok: true, id: data.id })
  }

  const id = str(b.id, 60)
  const row = id ? await load(id) : null
  if (!row) return NextResponse.json({ error: 'not found' }, { status: 404 })
  const mine = row.reporter === access.email

  if (op === 'reply') {
    if (!admin && !mine) return NextResponse.json({ error: 'not found' }, { status: 404 })
    const message = str(b.message, 3000)
    if (!message) return NextResponse.json({ error: 'Say what to check or change.' }, { status: 400 })
    if (row.status === 'investigating' && Date.now() - new Date(row.updated_at).getTime() < STALE_MS) return NextResponse.json({ error: 'Still checking the last one. Give it a minute.' }, { status: 409 })
    const thread = (Array.isArray(row.thread) ? row.thread : []).concat([{ role: 'user', text: message, at: now, by: access.email }])
    await db.from('fix_requests').update({ thread, status: 'investigating', error: null, updated_at: now }).eq('id', id)
    waitUntil(investigate(id, io))
    return NextResponse.json({ ok: true })
  }

  if (op === 'close') {
    if (!admin && !mine) return NextResponse.json({ error: 'not found' }, { status: 404 })
    await db.from('fix_requests').update({ status: 'closed', updated_at: now }).eq('id', id)
    return NextResponse.json({ ok: true })
  }

  // Everything below changes data or the plan for the code: admins only.
  if (!admin) return NextResponse.json({ error: 'forbidden', message: 'An admin approves fixes.' }, { status: 403 })
  const proposals: Proposal[] = Array.isArray(row.proposals) ? row.proposals : []
  const i = proposals.findIndex(p => p.id === str(b.proposalId, 40))
  if (i < 0) return NextResponse.json({ error: 'No such proposed fix.' }, { status: 404 })
  const p = proposals[i]
  const who = access.email || null
  let result: any = { ok: true }

  if (op === 'reject') {
    if (p.state !== 'proposed') return NextResponse.json({ error: 'Already decided.' }, { status: 409 })
    proposals[i] = { ...p, state: 'rejected', decided_by: who, decided_at: now, note: str(b.note, 500) || null } as Proposal
  } else if (op === 'approve') {
    if (p.state !== 'proposed') return NextResponse.json({ error: 'Already decided.' }, { status: 409 })
    if (p.kind === 'code') {
      proposals[i] = { ...p, state: 'approved', decided_by: who, decided_at: now }
    } else {
      const r = await applyData(p)
      if (!r.ok) {
        proposals[i] = { ...p, state: 'failed', decided_by: who, decided_at: now, note: r.error }
        result = { ok: false, error: r.error }
      } else {
        proposals[i] = { ...p, state: 'applied', decided_by: who, decided_at: now, before: r.before, rows: r.rows, note: null } as DataProposal
        result = { ok: true, rows: r.rows, after: r.after }
      }
    }
  } else if (op === 'undo') {
    if (p.kind !== 'data' || p.state !== 'applied') return NextResponse.json({ error: 'Only an applied data fix can be undone.' }, { status: 409 })
    const r = await undoData(p)
    if (!r.ok) return NextResponse.json(r, { status: 500 })
    proposals[i] = { ...p, state: 'undone', note: `Undone by ${who} at ${now}: ${r.restored} restored` + (r.skipped ? `, ${r.skipped} left alone because they changed again since` : '') }
    result = r
  } else if (op === 'done') {
    if (p.kind !== 'code' || (p.state !== 'approved' && p.state !== 'proposed')) return NextResponse.json({ error: 'Only a code fix can be marked shipped.' }, { status: 409 })
    proposals[i] = { ...p, state: 'done', decided_by: p.decided_by || who, decided_at: p.decided_at || now, note: str(b.note, 500) || p.note || null }
  } else {
    return NextResponse.json({ error: 'unknown op' }, { status: 400 })
  }

  const verdict = row.finding?.verdict || 'unsure'
  await db.from('fix_requests').update({ proposals, status: statusAfter(proposals, verdict), updated_at: now }).eq('id', id)
  return NextResponse.json({ ...result, request: view({ ...row, proposals, status: statusAfter(proposals, verdict), updated_at: now }, access) }, { status: result.ok === false ? 500 : 200 })
}
