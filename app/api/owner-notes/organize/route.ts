// ROUGH NOTES → A CLEAN NOTE AND TO-DOS (Jon, 2026-12-16: "where I can add details and you'll fill in details with AI to
// organize my thoughts into concrete words not just transcript"). POST { text, owner?: code or name } → a preview:
//   { ownerCode, ownerName, kind, title, note, todos: [{ title, due_date, assignee, priority }] }
// Nothing is saved here; the page saves what the person keeps through POST /api/owner-notes. Internal only.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { listRecords } from '@/lib/owner-onboard-server'
import { modelFor } from '@/lib/ai-models'
import { aiFetch } from '@/lib/ai-usage'
import { textOf } from '@/lib/anthropic-text'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const KINDS = ['call', 'meeting', 'email', 'text', 'note']
const SYS = `You organise a property manager's rough notes about a home owner who is being onboarded at Stay Hospitality, a short-term rental management company in South Florida. The notes may be typed fast or dictated, with filler words and jumps.

Return ONLY a JSON object:
{"owner_code": string|null, "owner_name": string, "kind": "call"|"meeting"|"email"|"text"|"note", "title": string, "note": string, "todos": [{"title": string, "due_date": "YYYY-MM-DD"|null, "assignee": string|null, "priority": "high"|"normal"}]}

Rules:
- owner_code: the code of the owner in OWNERS the note is about, or null if none clearly matches. If PICKED is given, use it. owner_name: that owner's name, or the name the note uses.
- kind: what the note records (a phone call, a meeting or walkthrough, an email, a text) or "note" for the team's own thoughts.
- title: 3 to 8 words saying what it was about, e.g. "Call about live date and linen".
- note: the clean internal write-up, in plain words. Short lines starting with "- " for each fact, decision or open question, grouped in the order they matter. Keep every concrete detail (dates, amounts, unit numbers, names, what the owner agreed or asked). Drop filler and repetition. Never invent facts, numbers or dates. Write "Owner" or their first name, not "he" or "she".
- todos: each concrete thing someone has to do, starting with a verb ("Send Bill the linen quote"). due_date only when the note gives or clearly implies one; resolve words like "Friday" or "next week" against TODAY (America/New_York; "next week" = the Monday after). assignee only when the note names who. priority "high" only when the note says it is urgent or blocks going live. No to-dos the note does not support. At most 10.`

const isDate = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T12:00:00').getTime())
const str = (v: any, n: number) => (typeof v === 'string' ? v : '').trim().slice(0, n)

export async function POST(req: NextRequest) {
  const gate = await requireLevel('owner-notes', 'edit')
  if (!gate.ok) return gate.res
  const b: any = await req.json().catch(() => ({}))
  const text = str(b.text, 12000)
  if (text.length < 3) return NextResponse.json({ ok: false, error: 'Write a few words first.' }, { status: 400 })
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return NextResponse.json({ ok: false, error: 'AI is not set up on this server.' }, { status: 503 })

  const recs = (await listRecords().catch(() => [])).filter(r => r && r.ownerName && !r.archived)
  const owners = recs.map(r => ({ code: r.code, name: r.ownerName, home: [r.property, r.unitLabel].filter(Boolean).join(' ') }))
  const pickRaw = str(b.owner, 160)
  const picked = owners.find(o => o.code === pickRaw.toLowerCase()) || owners.find(o => o.name.toLowerCase() === pickRaw.toLowerCase()) || null
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const weekday = new Date().toLocaleDateString('en-US', { weekday: 'long', timeZone: 'America/New_York' })

  try {
    const r = await aiFetch('owner-notes-organize', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: await modelFor('owner-notes-organize'), max_tokens: 2500, system: SYS,
        messages: [{ role: 'user', content: 'TODAY: ' + today + ' (' + weekday + ')\nOWNERS: ' + JSON.stringify(owners) + '\nPICKED: ' + (picked ? JSON.stringify(picked) : (pickRaw ? JSON.stringify({ name: pickRaw }) : 'none')) + '\n\nNOTES:\n' + text }],
      }),
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return NextResponse.json({ ok: false, error: 'The AI could not answer (' + r.status + '). Try again, or save the note as you wrote it.' }, { status: 502 })
    const m = textOf(j).match(/\{[\s\S]*\}/)
    const p = m ? JSON.parse(m[0]) : null
    if (!p) return NextResponse.json({ ok: false, error: 'The AI answer could not be read. Try again.' }, { status: 502 })
    const match = picked || owners.find(o => o.code === p.owner_code) || null
    const todos = (Array.isArray(p.todos) ? p.todos : []).slice(0, 10).map((t: any) => ({
      title: str(t?.title, 300), due_date: isDate(t?.due_date) ? t.due_date : null, assignee: str(t?.assignee, 120) || null, priority: t?.priority === 'high' ? 'high' : 'normal',
    })).filter((t: any) => t.title)
    return NextResponse.json({ ok: true,
      ownerCode: match ? match.code : null, ownerName: match ? match.name : (str(p.owner_name, 160) || pickRaw || ''), property: match ? match.home : '',
      kind: KINDS.includes(p.kind) ? p.kind : 'note', title: str(p.title, 200), note: str(p.note, 20000) || text, todos })
  } catch (e: any) { return NextResponse.json({ ok: false, error: 'Could not organise the note: ' + String(e?.message || e) }, { status: 500 }) }
}
