// ASK THE MEETING (Jon, 2026-12-21: "I need the same abilities to prompt like this in there"). A chat-style prompt on
// the weekly meeting: say what you want, in your own words, and the AI answers and drafts the slides for it from last
// week's numbers. The sibling of /api/weekly/compose-slide (one slide from what the person typed); this one may
// draft several and may use the meeting's own numbers.
//
// POST { prompt, lang?: 'en'|'es', facts?: string, sections: [{ id, title, kind, lead }], history?: [{ q, a }] }
//   -> { ok, reply, slides: [{ section, slide }] }
//   `facts` is the meeting's numbers as the page already shows them to this person (components/WeeklyMeeting
//   factsOf): the page builds it from the same reads its slides draw, so nothing here reads a board the person
//   could not open. The AI may use ONLY the prompt and these facts: a figure in a stat that is in neither is dropped
//   in code. `sections` are the ones this person may add slides to; a slide aimed anywhere else goes to the first.
//   Nothing is saved here: the page shows the drafts and the person adds the ones they want.
import { NextRequest, NextResponse } from 'next/server'
import { modelFor } from '@/lib/ai-models'
import { aiFetch } from '@/lib/ai-usage'
import { requireLevel } from '@/lib/access'
import { SLIDE_LAYOUTS, figureKnown, type SlideLayout } from '@/lib/weekly-meeting-rules'
import { cleanText } from '@/lib/api-v1-text'
import { noCodes } from '@/lib/briefs/field-recap'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const clip = (s: any, n: number) => str(s).replace(/\s+/g, ' ').trim().slice(0, n)
// Free text (action items, topic notes, onboarding next steps, the prompt) can hold door or gate codes typed by staff:
// it is masked before it goes to the AI, and everything the AI returns is masked again (Vic 12-21).
const mask = (s: any): string => noCodes(str(cleanText(str(s)) ?? ''))
const mclip = (s: any, n: number) => mask(clip(s, n))
const MAX_SLIDES = 6

async function anthropic(payload: any): Promise<string | null> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return null
  try {
    const r = await aiFetch('reports', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(payload) })
    const d: any = await r.json().catch(() => ({}))
    if (!r.ok) return null
    return Array.isArray(d?.content) ? d.content.map((x: any) => x?.text || '').join('').trim() : null
  } catch { return null }
}
function parseJson(text: string | null): any | null {
  const m = text ? text.match(/\{[\s\S]*\}/) : null
  if (!m) return null
  try { return JSON.parse(m[0]) } catch { return null }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('weekly', 'edit'); if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const prompt = mask(str(body?.prompt).slice(0, 3000)).trim()
  const facts = mask(str(body?.facts).slice(0, 16000)).trim()
  const lang = body?.lang === 'es' ? 'es' : 'en'
  const sections: { id: string; title: string; kind: string; lead: string }[] = (Array.isArray(body?.sections) ? body.sections : []).slice(0, 24)
    .map((s: any) => ({ id: clip(s?.id, 24), title: clip(s?.title, 80), kind: clip(s?.kind, 20), lead: clip(s?.lead, 60) })).filter((s: any) => s.id)
  const history: { q: string; a: string }[] = (Array.isArray(body?.history) ? body.history : []).slice(-4).map((h: any) => ({ q: mclip(h?.q, 600), a: mclip(h?.a, 900) }))
  if (!prompt) return NextResponse.json({ ok: false, error: 'Type what you want.' }, { status: 400 })
  if (!sections.length) return NextResponse.json({ ok: false, error: 'You cannot add slides to any section of this meeting.' }, { status: 403 })
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ ok: false, error: 'The AI is not set up on this deployment.' }, { status: 503 })

  const sys = 'You help run Stay Hospitality\'s weekly market meeting: the general manager with the market managers (Miami; Broward and Palm Beach). '
    + 'Stay Hospitality manages short-term rentals in South Florida. The person talks to you like a chat. Answer them briefly, and when they want slides, draft them. '
    + 'Voice: plain, direct and specific, the way a good manager briefs a team. Short sentences. No exclamation marks, no emojis, no filler. '
    + 'Never blame or criticise a named team member; state the fact and the ask. '
    + 'USE ONLY THE FACTS BELOW AND WHAT THE PERSON TYPED. Never invent a number, a date, a name or a result. If a number they ask for is not in the facts, say it is not in the meeting\'s numbers. '
    + 'A figure in "stats" must be copied exactly as it appears in the facts or the prompt. Bullets never repeat the body or a stat. '
    + (lang === 'es' ? 'WRITE THE REPLY AND THE SLIDES IN SPANISH (neutral Latin American Spanish). Keep unit, building and people\'s names and figures exactly as given. ' : 'Write in English. ')
    + 'Return STRICT JSON only, no markdown.'
  const text = [
    'THE MEETING\'S NUMBERS (last full week, Sunday to Saturday, as the meeting shows them):\n' + (facts || '(none loaded yet)'),
    'SECTIONS THIS PERSON MAY ADD SLIDES TO (use the id):\n' + sections.map(s => `- ${s.id}: ${s.title}${s.lead ? ' (presented by ' + s.lead + ')' : ''}`).join('\n'),
    history.length ? 'EARLIER IN THIS CONVERSATION:\n' + history.map(h => 'Person: ' + h.q + '\nYou: ' + h.a).join('\n') : '',
    'WHAT THE PERSON SAYS NOW:\n' + prompt,
    'Slide layouts: "stats" (2-4 figures from the facts, each with a short label), "list" (4-8 points: a plan, next steps, who does what), "text" (a short message), "quote" (only a quote the person gave). No photo layouts.',
    `Return JSON: {"reply": 1-3 sentences answering the person (what you drafted, or the answer to their question), "slides": [0-${MAX_SLIDES} of {"section": one section id from the list, "layout": "stats"|"list"|"text"|"quote", "eyebrow": 1-3 words, "title": at most 9 words, "body": at most 50 words, "bullets": [0-8 phrases of at most 12 words], "stats": [{"value": copied exactly, "label": 2-5 words}], "quote": "", "by": ""}]}. `
      + 'Draft slides only when the person asks for slides, a deck, a section, or something to present; for a plain question, answer in "reply" and return "slides": [].',
  ].filter(Boolean).join('\n\n')

  const out = await anthropic({ model: await modelFor('reports'), max_tokens: 3000, system: sys, messages: [{ role: 'user', content: [{ type: 'text', text }] }] })
  const j = parseJson(out)
  if (!j) return NextResponse.json({ ok: false, error: 'The AI did not answer. Try again, or say it in one line.' }, { status: 422 })

  const given = (prompt + ' ' + facts).replace(/,/g, '')
  const ids = new Set(sections.map(s => s.id))
  const slides = (Array.isArray(j.slides) ? j.slides : []).slice(0, MAX_SLIDES).map((x: any) => {
    let layout: SlideLayout = (['stats', 'list', 'text', 'quote'] as string[]).includes(str(x?.layout)) && (SLIDE_LAYOUTS as string[]).includes(str(x?.layout)) ? x.layout : 'text'
    const stats = (Array.isArray(x?.stats) ? x.stats : []).slice(0, 4).map((s: any) => ({ value: clip(s?.value, 16), label: mclip(s?.label, 40) })).filter((s: any) => s.value && figureKnown(s.value, given))
    if (layout === 'stats' && stats.length < 2) layout = 'list'
    if (layout === 'quote' && !mclip(x?.quote, 400)) layout = 'text'
    const bullets = (Array.isArray(x?.bullets) ? x.bullets : []).map((b: any) => mclip(b, 110)).filter(Boolean).filter((b: string) => !stats.some((st: any) => st.value && b.indexOf(st.value) >= 0)).slice(0, 8)
    if (layout === 'list' && !bullets.length) layout = 'text'
    return {
      section: ids.has(str(x?.section)) ? str(x.section) : sections[0].id,
      slide: {
        kind: 'composed', layout, eyebrow: mclip(x?.eyebrow, 40), title: mclip(x?.title, 90) || (lang === 'es' ? 'Nueva diapositiva' : 'New slide'), body: mclip(x?.body, 480),
        bullets, stats, quote: mclip(x?.quote, 400), by: mclip(x?.by, 60), photos: [], caps: [], prompt, details: '',
      },
    }
  })
  return NextResponse.json({ ok: true, reply: mclip(j.reply, 900) || (slides.length ? '' : (lang === 'es' ? 'No tengo una respuesta.' : 'I do not have an answer for that.')), slides })
}
