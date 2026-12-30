// /api/mail/assist: agent help on one email in the shared inbox (GM desk spec step 1, Jon 2026-12-30).
//   GET  ?mailbox&id                          the summary and finished reply for the newest message (written once,
//                                             then kept; the GM desk's own draft is reused when it still fits)
//   POST {mailbox, id, do: 'redraft'|'draft'|'shorter'|'warmer'|'save', body?, ask?}
//        redraft = a fresh draft; draft = "Draft it for me" (ask = Jon's own words); shorter / warmer = rewrite the
//        draft on the page; save = keep Jon's own edit.
// The mailbox is checked on every call (lib/mail-gate: the signed-in person IS the mailbox, owner only for now), and
// agent help is on only for the GM desk's mailbox. Nothing here sends, archives, labels or drafts in Gmail.
import { NextRequest, NextResponse } from 'next/server'
import { mailGate } from '@/lib/mail-gate'
import { assistOpen, assistDo } from '@/lib/mail-assist'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const out = (r: Awaited<ReturnType<typeof assistOpen>>) =>
  r.ok ? NextResponse.json(r, { headers: { 'Cache-Control': 'no-store' } }) : NextResponse.json({ ok: false, error: r.why }, { status: r.status })

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const gate = await mailGate(sp.get('mailbox'))
  if (!gate.ok) return gate.res
  try { return out(await assistOpen(gate.mailbox, String(sp.get('id') || ''))) }
  catch { return NextResponse.json({ ok: false, error: 'Agent help could not run just now.' }, { status: 500 }) }
}

const ACTS = ['redraft', 'draft', 'shorter', 'warmer', 'save'] as const
export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => null)
  const gate = await mailGate(b?.mailbox ?? null)
  if (!gate.ok) return gate.res
  const act = String(b?.do || '') as typeof ACTS[number]
  if (!ACTS.includes(act)) return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  try { return out(await assistDo(gate.mailbox, String(b?.id || ''), act, { body: b?.body, ask: b?.ask })) }
  catch { return NextResponse.json({ ok: false, error: 'Agent help could not run just now.' }, { status: 500 }) }
}
