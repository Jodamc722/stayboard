// AD STUDIO — THE CHAT BOX UNDER THE PLAYER (Jon 12-11: Mia inside the studio).
// POST { doc, message, history?, photos? } → { reply, ops, usd, budget }
// The model answers with one reply line and a list of ops. Nothing is applied here: the browser applies the ops with
// lib/adx/chat-ops applyOps (the editor's own functions, through its undo history), which refuses any op that breaks a
// brand rule, then re-runs Mia's checks.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { reopenComposition, cleanText, photoSrcAllowed } from '@/lib/adx/composition'
import { runMiaChat, type ChatTurn } from '@/lib/adx/mia'
import { adxSpend } from '@/lib/adx/budget'
import { logMia } from '@/lib/adx/mia-log'
import { MUSIC } from '@/lib/ad-engine'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const g = await requireLevel('ads', 'edit'); if (!g.ok) return g.res
  try {
    const b = await req.json().catch(() => ({} as any))
    const { doc } = reopenComposition(b?.doc)
    if (!doc.scenes.length) return NextResponse.json({ ok: false, error: 'There is no piece to change.' }, { status: 400 })
    const message = cleanText(b?.message, 400)
    if (!message) return NextResponse.json({ ok: false, error: 'Type what you would like changed.' }, { status: 400 })
    const history: ChatTurn[] = (Array.isArray(b?.history) ? b.history : []).slice(-6)
      .map((t: any) => ({ role: t?.role === 'mia' ? 'mia' as const : 'person' as const, text: cleanText(t?.text, 400) })).filter((t: ChatTurn) => t.text)
    const lib: string[] = []
    for (const [k, p] of Object.entries(b?.photos && typeof b.photos === 'object' ? b.photos : {}).slice(0, 12) as [string, any][]) {
      if (!/^p\d{1,2}$/.test(k) || !p || !photoSrcAllowed(String(p.src || ''))) continue
      lib.push(`${k}: ${cleanText(p.building, 60)} ${cleanText(p.area, 30)} — ${cleanText(p.shows, 200) || 'no description'} (${Math.round(Number(p.w) || 0)}x${Math.round(Number(p.h) || 0)})`)
    }
    const music = MUSIC.map(m => `${m.key}: ${m.label} (${m.mood})`).join('\n')
    const r = await runMiaChat(doc, message, history, lib.join('\n'), music)
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error, capped: !!r.budget }, { status: r.status })
    await logMia({ kind: 'chat', piece_id: doc.id, by_email: String(g.access.email || ''), message, reply: r.reply, ops: r.ops, usd: r.usd })
    return NextResponse.json({ ok: true, reply: r.reply, ops: r.ops, dropped: r.dropped, usd: r.usd, budget: await adxSpend(true) })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
