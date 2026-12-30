// REIMBURSE (Jon, 2026-12-30: "I'd rather us charge the owner for the work and reimburse it later").
// GET  ?month=YYYY-MM          → credits landing on that month, and credits made against its charges.
// POST { taskId, month, amount?, reason } → a credit for an audited (or sent) charge billed in `month`.
//       It lands on the first month after `month` that has not gone to accounting, as a minus line on the
//       owner's file. A sent month is never edited. GM only.
// DELETE { id } → takes a credit back, only while the month it lands on has not been sent. GM only.
import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { requireLevel } from '@/lib/access'
import { billingMonth } from '@/lib/billing'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { creditMonth, creditProblem, BILLING_CREDITS_KEY, type BillingCredit } from '@/lib/billing-send'
import { cleanText } from '@/lib/api-v1-text'
import { noCodes } from '@/lib/briefs/field-recap'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const BILLING_SENT_KEY = 'billing_sent'
const isMonth = (m: string) => /^\d{4}-\d{2}$/.test(m)
const all = async () => { const v = await getSettingFresh<BillingCredit[]>(BILLING_CREDITS_KEY, []); return Array.isArray(v) ? v : [] }
const sentMonths = async () => (await getSettingFresh<Record<string, unknown>>(BILLING_SENT_KEY, {})) || {}

export async function GET(req: NextRequest) {
  const gate = await requireLevel('billing', 'view')
  if (!gate.ok) return gate.res
  const month = String(req.nextUrl.searchParams.get('month') || '').slice(0, 7)
  if (!isMonth(month)) return NextResponse.json({ ok: false, error: 'Pick a month.' }, { status: 400 })
  const list = await all()
  return NextResponse.json({ ok: true, month, landing: list.filter(c => c.toMonth === month), against: list.filter(c => c.fromMonth === month) })
}

async function gm() {
  const gate = await requireLevel('billing', 'edit')
  if (!gate.ok) return { res: gate.res, email: '' }
  if (gate.access.role !== 'admin') return { res: NextResponse.json({ ok: false, error: 'Only the GM credits owners.' }, { status: 403 }), email: '' }
  return { res: null, email: gate.access.email || '' }
}

export async function POST(req: NextRequest) {
  const g = await gm(); if (g.res) return g.res
  const body = await req.json().catch(() => ({} as any))
  const month = String(body?.month || '').slice(0, 7)
  const taskId = String(body?.taskId || '').slice(0, 40)
  const reason = noCodes(cleanText(String(body?.reason || '')) || '').replace(/\s+/g, ' ').trim().slice(0, 200)
  try {
    if (!isMonth(month)) return NextResponse.json({ ok: false, error: 'Pick the month the charge was billed in.' }, { status: 400 })
    const { tasks } = await billingMonth(month)
    const t = tasks.find(x => String(x.id) === taskId) || null
    const list = await all()
    const sent = await sentMonths()
    const already = list.filter(c => c.taskId === taskId && c.fromMonth === month).reduce((s, c) => s + c.amount, 0)
    const amount = body?.amount == null || body?.amount === ''
      ? Math.round(((t?.billedAmount || 0) - already) * 100) / 100
      : Math.round(Number(body.amount) * 100) / 100
    const why = creditProblem(t, month, amount, reason, sent, already)
    if (why || !t) return NextResponse.json({ ok: false, error: why || 'That job is not in that month.' }, { status: 400 })
    const c: BillingCredit = {
      id: randomUUID(), taskId, ownerId: t.ownerId ? String(t.ownerId) : null, ownerName: t.ownerName, unit: t.unit,
      title: noCodes(cleanText(t.title || t.name) || '').slice(0, 120), fromMonth: month, toMonth: creditMonth(month, sent),
      amount, reason, by: g.email, at: new Date().toISOString(),
    }
    const w = await setSetting(BILLING_CREDITS_KEY, [...list, c], g.email || null)
    if (!w.ok) return NextResponse.json({ ok: false, error: 'Not saved: ' + (w.error || 'unknown') }, { status: 500 })
    return NextResponse.json({ ok: true, credit: c })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  const g = await gm(); if (g.res) return g.res
  const body = await req.json().catch(() => ({} as any))
  const id = String(body?.id || '')
  const list = await all()
  const c = list.find(x => x.id === id)
  if (!c) return NextResponse.json({ ok: false, error: 'No such credit.' }, { status: 404 })
  const sent = await sentMonths()
  if (sent[c.toMonth]) return NextResponse.json({ ok: false, error: 'That credit has gone to accounting with its month. Make a new charge instead.' }, { status: 400 })
  const w = await setSetting(BILLING_CREDITS_KEY, list.filter(x => x.id !== id), g.email || null)
  if (!w.ok) return NextResponse.json({ ok: false, error: 'Not saved: ' + (w.error || 'unknown') }, { status: 500 })
  return NextResponse.json({ ok: true, removed: id })
}
