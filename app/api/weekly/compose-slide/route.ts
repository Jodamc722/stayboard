// BUILD A MEETING SLIDE FROM A PROMPT (Jon, 2026-12-21: "They can have AI generated slides where they can ask the AI
// to generate and build a slide based on what they want to discuss and talk about"). The weekly meeting's own copy of
// the owner reports' Build a slide (app/api/reports/compose-slide): the same six layouts and the same guardrails,
// written for an internal team meeting instead of an owner.
//
// POST { prompt, details?, photos?: string[], lang?: 'en' | 'es', section?, current? }
//   -> { ok, slide }: a `kind: 'composed'` slide (lib/weekly-meeting-rules CustomSlide) that
//      components/report/ComposedSlide draws. The model SEES the photos (downscaled). It writes ONLY from what the
//      person gave it: a figure that is not in the prompt or details is dropped in code, a quote layout needs a
//      quote, a gallery needs two photos. `lang` is the language the slide is written in (a manager can ask in
//      Spanish and get a Spanish slide). Nothing is saved here: the page adds the slide to the meeting and saves it.
//      `current` (an existing slide) lets Rebuild revise it.
import { NextRequest, NextResponse } from 'next/server'
import { modelFor } from '@/lib/ai-models'
import { aiFetch } from '@/lib/ai-usage'
import { requireLevel } from '@/lib/access'
import { SLIDE_LAYOUTS, type SlideLayout } from '@/lib/weekly-meeting-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const VISION_MODEL = 'claude-sonnet-5-5' // the same one the owner reports' slide builder looks at photos with
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const clip = (s: any, n: number) => str(s).replace(/\s+/g, ' ').trim().slice(0, n)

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
/** A photo as a small JPEG the model can look at (phone photos are 4–12 MB). Only our own storage is fetched. */
async function imageBlock(url: string): Promise<any | null> {
  try {
    const base = String(process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '')
    if (!base || !url.startsWith(base + '/storage/v1/object/public/')) return null
    const r = await fetch(url)
    if (!r.ok) return null
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length > 25 * 1024 * 1024) return null
    const sharp = (await import('sharp')).default
    const small = await sharp(buf).rotate().resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer()
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: small.toString('base64') } }
  } catch { return null }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('weekly', 'edit'); if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const prompt = str(body?.prompt).slice(0, 2000).trim()
  const details = str(body?.details).slice(0, 6000).trim()
  const lang = body?.lang === 'es' ? 'es' : 'en'
  const section = clip(body?.section, 80)
  const photos: string[] = (Array.isArray(body?.photos) ? body.photos : []).filter((u: any) => typeof u === 'string' && /^https:\/\//.test(u)).slice(0, 8)
  const current = body?.current && typeof body.current === 'object' ? body.current : null
  if (!prompt && !details && !photos.length) return NextResponse.json({ ok: false, error: 'Say what the slide is about, add details, or add photos.' }, { status: 400 })
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ ok: false, error: 'The AI is not set up on this deployment. Add the slide by hand instead.' }, { status: 503 })

  const blocks: any[] = []
  for (let i = 0; i < photos.length; i++) {
    const b = await imageBlock(photos[i])
    if (b) { blocks.push({ type: 'text', text: 'Photo ' + (i + 1) + ':' }); blocks.push(b) }
  }

  const sys = 'You design ONE slide for Stay Hospitality\'s internal weekly team meeting' + (section ? ' (the "' + section + '" part of the meeting)' : '') + '. '
    + 'Stay Hospitality is a short-term-rental operator in South Florida; the room is the general manager, the market managers and the field leads. '
    + 'Voice: plain, direct and specific, the way a good manager briefs a team. Short declarative sentences. No exclamation marks, no emojis, no corporate filler. '
    + 'Name what happened, what is needed and who owns it when the person told you. Never blame or criticise a named team member; state the fact and the ask. '
    + 'USE ONLY FACTS THE PERSON GAVE YOU. Never invent a number, a date, a price, a name, an owner or a result; if a figure is not in the prompt or details, it does not appear. '
    + 'Every element says something new: bullets never repeat the body, and a figure shown in "stats" is not repeated in a bullet or the body. If there is nothing new for bullets, return []. '
    + (lang === 'es' ? 'WRITE THE SLIDE IN SPANISH (neutral Latin American Spanish). Keep unit names, building names, people\'s names and figures exactly as given. ' : 'Write the slide in English. ')
    + 'Return STRICT JSON only, no markdown.'
  const text = [
    current ? 'The slide as it stands (revise it per the instruction, keep what still fits):\n' + JSON.stringify({ layout: current.layout, eyebrow: current.eyebrow, title: current.title, body: current.body, bullets: current.bullets, stats: current.stats, quote: current.quote, by: current.by, caps: current.caps }) : '',
    'What the slide should do: ' + (prompt || '(not stated: infer from the details and photos)'),
    details ? 'Details from the person (the only facts you may use):\n' + details : '',
    photos.length ? blocks.length / 2 + ' photo(s) are attached above, numbered in upload order.' : 'No photos.',
    'Choose the layout that fits what you were given:',
    '- "feature": 1–2 photos and a message: one strong photo beside a headline, a short paragraph, up to 4 bullets.',
    '- "gallery": 3+ photos where the pictures ARE the story (a unit walk, damage, work completed).',
    '- "stats": 2–4 figures the person supplied, each with a short label.',
    '- "list": 5–8 points (a plan, a checklist, next steps, who does what).',
    '- "quote": one guest, owner or team line worth a page of its own (only if the person gave the quote).',
    '- "text": words only, no photos.',
    'Return JSON: {"layout": one of ' + SLIDE_LAYOUTS.map(l => '"' + l + '"').join('|') + ', "eyebrow": 1–3 word label, "title": headline of at most 9 words, '
      + '"body": 1–3 short sentences (at most 60 words), "bullets": [0–8 short phrases, at most 12 words each], "stats": [{"value": exactly as given e.g. "$4,860" or "94%", "label": 2–5 words}] (only figures the person gave), '
      + '"quote": the quote text if layout is quote else "", "by": who said it if given else "", '
      + '"order": [photo numbers 1..' + Math.max(1, photos.length) + ' best first, every photo exactly once], "caps": [one caption per photo IN THE NEW ORDER, at most 8 words, describing what is actually visible; "" if nothing useful to say]}',
  ].filter(Boolean).join('\n\n')

  const out = await anthropic({ model: blocks.length ? VISION_MODEL : await modelFor('reports'), max_tokens: 1500, system: sys, messages: [{ role: 'user', content: [...blocks, { type: 'text', text }] }] })
  const j = parseJson(out)
  if (!j) return NextResponse.json({ ok: false, error: 'Could not build that slide. Try saying what it should show in one line.' }, { status: 422 })

  let layout: SlideLayout = (SLIDE_LAYOUTS as string[]).includes(str(j.layout)) ? j.layout : (photos.length >= 3 ? 'gallery' : photos.length ? 'feature' : 'text')
  const order: number[] = Array.isArray(j.order) ? j.order.map((n: any) => Number(n) - 1).filter((n: number) => Number.isInteger(n) && n >= 0 && n < photos.length) : []
  const seen = new Set<number>(); const ord: number[] = []
  for (const n of order) if (!seen.has(n)) { seen.add(n); ord.push(n) }
  for (let i = 0; i < photos.length; i++) if (!seen.has(i)) ord.push(i)
  const capsIn: string[] = Array.isArray(j.caps) ? j.caps.map((c: any) => clip(c, 80)) : []
  const stats = (Array.isArray(j.stats) ? j.stats : []).slice(0, 4).map((s: any) => ({ value: clip(s?.value, 16), label: clip(s?.label, 40) })).filter((s: any) => s.value)
  // A figure the person never typed is dropped: the model may not invent one.
  const given = (prompt + ' ' + details).replace(/,/g, '')
  const statsOk = stats.filter((s: any) => { const n = s.value.replace(/[^\d.]/g, ''); return !n || given.indexOf(n) >= 0 })
  if (layout === 'stats' && statsOk.length < 2) layout = photos.length ? 'feature' : 'text'
  if (layout === 'quote' && !clip(j.quote, 400)) layout = photos.length ? 'feature' : 'text'
  if (layout === 'gallery' && photos.length < 2) layout = photos.length ? 'feature' : 'text'

  const slide = {
    kind: 'composed', layout,
    eyebrow: clip(j.eyebrow, 40), title: clip(j.title, 90) || (lang === 'es' ? 'Nueva diapositiva' : 'New slide'), body: clip(j.body, 480),
    bullets: (Array.isArray(j.bullets) ? j.bullets : []).map((b: any) => clip(b, 110)).filter(Boolean).filter((b: string) => !statsOk.some((x: any) => x.value && b.indexOf(x.value) >= 0)).slice(0, 8),
    stats: statsOk, quote: clip(j.quote, 400), by: clip(j.by, 60),
    photos: ord.map(i => photos[i]), caps: ord.map((_, k) => capsIn[k] || ''),
    prompt, details,
  }
  return NextResponse.json({ ok: true, slide })
}
