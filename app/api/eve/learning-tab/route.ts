// THE LEARNING TAB ON TODAY (lib/eve/learning-tab.ts) — Customer Care, Ops and Admin teach Eve, counted a week at a time.
//   GET            → the whole tab for the signed-in person ({ can: false } for anyone not on a teaching team)
//   GET ?light=1   → only their own count against the weekly target (the number on the tab)
//   GET ?settings=1 → the weekly target, which role teaches for which team, and how many people that is (admins)
//   POST { op: 'settings', value: { target, roles: { ccs, ops, admin } } } → save them (admins)
//   POST { op: 'answer', id, answer } · { op: 'teach', text } · { op: 'confirm', id, text? } · { op: 'reject', id, right? } · { op: 'undo', id }
//        { op: 'pass', kind: 'q' | 'f', id, to? } (hand a card to a colleague, or step aside) · { op: 'dismiss', id } (admins)
import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/access'
import { isVrLogin } from '@/lib/vr-gate'
import { learningTab, learnAnswer, learnTeach, learnConfirm, learnReject, learnDismiss, learnUndo, learnPass, learningSettings, saveLearning } from '@/lib/eve/learning-tab'
import { isSuperadmin } from '@/lib/access'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const g = await requireUser()
  if (!g.ok) return g.res
  if (!isVrLogin(g.access)) return NextResponse.json({ ok: true, can: false })
  try {
    if (req.nextUrl.searchParams.get('settings') === '1') {
      if (!(g.access.role === 'admin' || isSuperadmin(g.access.email))) return NextResponse.json({ ok: false, error: 'Admins only.' }, { status: 403 })
      return NextResponse.json(await learningSettings(g.access))
    }
    return NextResponse.json(await learningTab(g.access, { light: req.nextUrl.searchParams.get('light') === '1' }))
  } catch (e: any) {
    return NextResponse.json({ ok: false, can: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const g = await requireUser()
  if (!g.ok) return g.res
  if (!isVrLogin(g.access)) return NextResponse.json({ ok: false, error: 'Teaching Eve is open to Customer Care, Ops and Admin.' }, { status: 403 })
  const body = await req.json().catch(() => ({} as any))
  const op = String(body?.op || '')
  const id = String(body?.id || '')
  if (op === 'settings') {
    const saved = await saveLearning(g.access, body?.value)
    if (!saved.ok) return NextResponse.json(saved, { status: /admin/i.test(saved.error || '') ? 403 : 400 })
    return NextResponse.json(await learningSettings(g.access))
  }
  let r: { ok: boolean; error?: string; note?: string }
  if (op === 'answer') r = await learnAnswer(g.access, id, String(body?.answer || ''))
  else if (op === 'teach') r = await learnTeach(g.access, String(body?.text || ''))
  else if (op === 'confirm') r = await learnConfirm(g.access, id, body?.text != null ? String(body.text) : undefined)
  else if (op === 'reject') r = await learnReject(g.access, id, body?.right != null ? String(body.right) : undefined)
  else if (op === 'undo') r = await learnUndo(g.access, id)
  else if (op === 'pass') r = await learnPass(g.access, String(body?.kind || ''), id, body?.to != null ? String(body.to) : undefined)
  else if (op === 'dismiss') r = await learnDismiss(g.access, id)
  else return NextResponse.json({ ok: false, error: 'op must be answer, teach, confirm, reject, undo, pass, dismiss or settings' }, { status: 400 })
  return NextResponse.json(r, { status: r.ok ? 200 : 400 })
}
