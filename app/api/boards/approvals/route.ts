// APPROVALS ON THE BOARD (Jon, 2026-12-12; lib/boards-agents). What the approvals cards on a board stand for, listed in
// the card's drawer with a yes and a no each.
//   GET                                        → { eve: [{ id, kind, action, summary, why, at }], ops: [...] | null, chat }
//                                                Eve's proposals waiting (the ones her approvals card counts); agent_ops
//                                                rows waiting on a yes (the owner only, never their args)
//   POST { kind: 'eve', id, op: 'approve' | 'decline', note? }
//                                              → executeProposal / rejectProposal, as the signed-in person: the same
//                                                functions and the same gate as Eve's page (/api/eve/agent), so
//                                                mayApprove, the caps and the human-only actions still decide
//   POST { kind: 'ops', id, op: 'decline' }    → the owner declines a queued agent action (status 'refused'). There is no
//                                                approve: a live row runs only with the cmsg_ id of Jon's yes in Eve's chat.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { listApprovals, decideApproval } from '@/lib/boards-agents'

export const dynamic = 'force-dynamic'
export const maxDuration = 120
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

export async function GET() {
  const g = await requireAdmin('admin'); if (!g.ok) return g.res
  try {
    return NextResponse.json({ ok: true, ...(await listApprovals(str(g.access.email).toLowerCase())) }, { headers: NO_STORE })
  } catch (e: any) {
    console.error('%s failed', 'boards/approvals', str(e?.message || e).slice(0, 500))
    return NextResponse.json({ ok: false, error: 'The approvals could not be read. Try again in a moment.' }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(req: NextRequest) {
  const g = await requireAdmin('admin'); if (!g.ok) return g.res
  const body = await req.json().catch(() => ({} as any))
  try {
    const r = await decideApproval(str(g.access.email).toLowerCase(), body.kind, body.id, body.op, body.note)
    return NextResponse.json(r.ok ? { ok: true, done: r.done || null } : { ok: false, error: r.error }, { status: r.ok ? 200 : r.status || 400, headers: NO_STORE })
  } catch (e: any) {
    console.error('%s failed', 'boards/approvals', str(e?.message || e).slice(0, 500))
    return NextResponse.json({ ok: false, error: 'Something went wrong on our side. Try again in a moment.' }, { status: 500, headers: NO_STORE })
  }
}
