// PRO ENHANCE: an AI image model on one listing photo (Jon, 2026-12-18: "there should be a much more powerful enhance
// model on flagged photos, especially the first 5 … powerful tools to enhance photos if needed").
//
//   POST { listingId, photoId, tool } → { ok, url, tool, label, honest, costUsd, estimated }
//
// The basic Enhance (lib/photo-auto, app/api/photo-enhance) is a free correction that runs on every photo. This is the
// paid tier: the photo goes to OpenAI's image edit endpoint with a fixed brief for the chosen tool, and the result is
// staged like any other version. Nothing reaches Guesty until the person saves the photo order.
//
// THE TOOLS. `honest: true` tools only correct the photo: light, colour, lens, detail. The others change what is in
// the frame (a sky, clutter), so the panel labels the result and they are never part of a bulk run.
//   enhance     professional retouch: balanced exposure, windows held, true white balance, straight verticals, detail
//   relight     a dark room shown in bright natural daylight, same room
//   straighten  vertical lines vertical, a level horizon, nothing else
//   declutter   small loose clutter removed (cords, bins, bottles, toiletries); never furniture, fixtures or wear
//   sky         a grey or blown sky replaced with a clear one (balcony and exterior shots)
// Every brief ends with the same rule: the room, its furniture, finishes, size and view must stay exactly as they are.
//
// THE MODEL is process.env.PHOTO_AI_MODEL, or gpt-image-2.5-sunburst (OpenAI's editing model as of 2026-12). THE KEY
// is process.env.OPENAI_API_KEY, never from the request. THE COST passes budgetBlock('photo-ai') first and every call,
// good or failed, writes one ai_usage row under 'photo-ai', so it counts toward Settings → AI models caps.
import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { requireLevel } from '@/lib/access'
import { budgetBlock, bustBudgetCache } from '@/lib/ai-budget'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { PRO_TOOLS, proBrief, proCostUsd, PRO_MODEL, type ProTool } from '@/lib/photo-pro'

export const dynamic = 'force-dynamic'
export const maxDuration = 180

const BUCKET = 'listing-photos'

async function logSpend(row: { usd: number; estimated: boolean; usage?: any; ms: number; ok: boolean; status: number; tool: string }) {
  try {
    const insert = supabaseAdmin().from('ai_usage').insert({
      task: 'photo-ai', model: PRO_MODEL,
      input_tokens: Number(row.usage?.input_tokens) || 0, output_tokens: Number(row.usage?.output_tokens) || 0,
      cache_read: 0, cache_write: 0, cost_usd: Number(row.usd.toFixed(6)), ms: row.ms, ok: row.ok, status: row.status,
      stop_reason: row.ok ? (row.estimated ? `est:${row.tool}` : `usage:${row.tool}`) : 'failed',
      route: 'app/api/photo-enhance/ai',
    })
    await Promise.race([insert, new Promise(res => setTimeout(res, 2500))])
    bustBudgetCache()
  } catch { /* the ledger is best-effort */ }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('optimize', 'edit')
  if (!gate.ok) return gate.res
  const key = process.env.OPENAI_API_KEY
  if (!key) return NextResponse.json({ ok: false, noKey: true, error: 'Add OPENAI_API_KEY in Vercel to turn on Pro enhance.' }, { status: 503 })

  const b = await req.json().catch(() => ({} as any))
  const listingId = String(b?.listingId || '')
  const photoId = String(b?.photoId || '')
  const tool: ProTool = (PRO_TOOLS.map(t => t.key) as string[]).includes(b?.tool) ? b.tool : 'enhance'
  if (!listingId || !photoId) return NextResponse.json({ ok: false, error: 'listingId and photoId required' }, { status: 400 })

  const blocked = await budgetBlock('photo-ai')
  if (blocked) return NextResponse.json({ ok: false, budget: true, error: blocked + ' An admin can raise it in Settings → AI models.' }, { status: 429 })

  const sb = supabaseAdmin()
  const { data: row } = await sb.from('guesty_listings').select('raw, pictures').eq('id', listingId).maybeSingle()
  const raw: any = (row as any)?.raw || {}
  const pics: any[] = Array.isArray(raw.pictures) ? raw.pictures : (Array.isArray((row as any)?.pictures) ? (row as any).pictures : [])
  const pic = pics.find(p => String(p?._id || '') === photoId)
  const src = String(pic?.original || pic?.large || pic?.thumbnail || '')
  if (!src) return NextResponse.json({ ok: false, error: 'That photo is not on this listing any more. Refresh the page.' }, { status: 404 })

  // The source, as a PNG the edit endpoint takes, long edge 2048 at most.
  let input: Buffer, w = 0, h = 0
  try {
    const ir = await fetch(src, { cache: 'no-store' })
    if (!ir.ok) throw new Error('download ' + ir.status)
    const buf = Buffer.from(await ir.arrayBuffer())
    const out = await sharp(buf, { failOn: 'none' }).rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').png().toBuffer({ resolveWithObject: true })
    input = out.data; w = out.info.width; h = out.info.height
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: 'Could not read the photo (' + String(e?.message || e).slice(0, 60) + ').' }, { status: 502 })
  }

  const form = new FormData()
  form.append('model', PRO_MODEL)
  form.append('prompt', proBrief(tool))
  form.append('image', new Blob([new Uint8Array(input)], { type: 'image/png' }), 'photo.png')
  form.append('quality', 'high')
  form.append('size', w >= h * 1.2 ? '1536x1024' : h >= w * 1.2 ? '1024x1536' : 'auto')
  form.append('output_format', 'png')

  const t0 = Date.now()
  let r: Response
  try {
    r = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form, signal: AbortSignal.timeout(170_000) })
  } catch (e: any) {
    await logSpend({ usd: 0, estimated: true, ms: Date.now() - t0, ok: false, status: 0, tool })
    return NextResponse.json({ ok: false, error: 'The AI photo service did not answer. Try again in a minute.' }, { status: 504 })
  }
  const d: any = await r.json().catch(() => null)
  const ms = Date.now() - t0
  if (!r.ok) {
    await logSpend({ usd: 0, estimated: true, ms, ok: false, status: r.status, tool })
    const msg = String(d?.error?.message || '').slice(0, 200)
    const error = r.status === 401 ? 'OpenAI refused the key. Check OPENAI_API_KEY in Vercel.'
      : r.status === 429 ? 'OpenAI is rate-limiting this account or it is out of credit. Give it a minute.'
      : r.status === 403 || r.status === 404 ? `This OpenAI account cannot use ${PRO_MODEL} yet. Set PHOTO_AI_MODEL in Vercel to a model it can use.`
      : 'The AI photo service said ' + r.status + (msg ? ': ' + msg : '') + '.'
    return NextResponse.json({ ok: false, error }, { status: 502 })
  }
  const b64 = String(d?.data?.[0]?.b64_json || '')
  const cost = proCostUsd(d?.usage || null)
  await logSpend({ usd: cost.usd, estimated: cost.estimated, usage: d?.usage, ms, ok: !!b64, status: r.status, tool })
  if (!b64) return NextResponse.json({ ok: false, error: 'The AI photo service answered with no picture. Try again.' }, { status: 502 })

  // Back to the photo's own shape and size (the model works at fixed sizes), sRGB JPEG like every other version.
  try {
    const jpg = await sharp(Buffer.from(b64, 'base64')).resize(w, h, { fit: 'cover', kernel: 'lanczos3' })
      .toColourspace('srgb').withIccProfile('srgb').jpeg({ quality: 90, mozjpeg: true }).toBuffer()
    const path = `${listingId}/${photoId}/pro-${tool}-${Date.now()}.jpg`
    const up = await sb.storage.from(BUCKET).upload(path, jpg, { contentType: 'image/jpeg', upsert: true })
    if (up.error) throw new Error(up.error.message)
    const url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
    const t = PRO_TOOLS.find(x => x.key === tool)!
    return NextResponse.json({ ok: true, url, tool, label: t.label, honest: t.honest, costUsd: Math.round(cost.usd * 1000) / 1000, estimated: cost.estimated })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: 'Could not save the new version (' + String(e?.message || e).slice(0, 80) + ').' }, { status: 500 })
  }
}
