// GUIDEBOOK PHOTO TAGGER: the vision pass that tags every photo in a book's pool (category, quality, cover-worthy,
// text and lock tags). Used by POST /api/guidebook when a book is built, and by the agent-ops op guidebook_retag,
// which re-tags an existing book's photos without touching its words.
// 12-11 (Lucy + Lola): the old single hasText tag counted wall art and signs, so Oasis books lost up to 16 of 20
// photos. It is now three tags (rules: lib/guide-stay-rules.ts blocksPhoto). hasText is still written, as
// overlayText OR showsLock, for the classic view and older readers.
import { aiFetch } from '@/lib/ai-usage'
import { modelFor } from '@/lib/ai-models'

export type TaggedPhoto = {
  url: string; category: string; brightness: string; quality: number; coverWorthy: boolean
  hasText: boolean; overlayText: boolean; sceneText: boolean; showsLock: boolean; collage?: boolean; label?: string
}

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

/** One untagged placeholder per photo: used when there is no key or the model fails. */
export const untagged = (u: string): TaggedPhoto => ({ url: u, category: 'other', brightness: 'mid', quality: 3, coverWorthy: false, hasText: false, overlayText: false, sceneText: false, showsLock: false, label: '' })

/** The model's row for one photo, checked. A model that still answers the old hasText is read as overlay text. */
export function fromModel(url: string, p: any): TaggedPhoto {
  const overlayText = p?.overlayText === true || (p?.overlayText === undefined && p?.hasText === true)
  const showsLock = p?.showsLock === true
  const collage = p?.collage === true
  return {
    url, category: str(p?.category) || 'other', brightness: str(p?.brightness) || 'mid', quality: Number(p?.quality) || 3,
    coverWorthy: p?.coverWorthy === true && !collage, overlayText, sceneText: p?.sceneText === true, showsLock,
    hasText: overlayText || showsLock, collage, label: str(p?.label).slice(0, 60),
  }
}

function parseArray(raw: string): any[] | null {
  const t = String(raw || '')
  const a = t.indexOf('['), b = t.lastIndexOf(']')
  if (a < 0 || b <= a) return null
  try { const v = JSON.parse(t.slice(a, b + 1)); return Array.isArray(v) ? v : null } catch { return null }
}

export function tagPrompt(n: number): string {
  return `You are a photo editor for a luxury rental guidebook. For EACH of the ${n} images above, in order, return a JSON array of objects: {"i":index,"category":"bedroom|living|kitchen|dining|bathroom|pool|beach|view|exterior|amenity|appliance|logo|other","brightness":"dark|mid|bright","quality":1-5,"coverWorthy":true|false,"overlayText":true|false,"sceneText":true|false,"showsLock":true|false,"collage":true|false,"label":""}. collage = several photos combined in one frame (grid, split screen, side-by-side, before/after, montage, picture-in-picture) - when in doubt true; a collage is NEVER used in the guidebook (Jon, 2026-11-06). coverWorthy = striking, well-lit, works full-bleed behind white text. overlayText = text or graphics laid OVER the photo after it was taken: captions, watermarks, logos stamped on the image, badges, promotional banners, graphic overlays, framed borders with text, map labels, or a screenshot. When in doubt about an overlay, set overlayText TRUE. sceneText = text that is physically part of the scene: wall art or a framed print with words, a sign on a building, a book spine, a brand name on an appliance. sceneText alone does NOT make a photo unusable, so do not set overlayText for it. showsLock = the photo shows a door keypad, smart lock, lockbox, key safe, or any visible access code or PIN: set TRUE whenever one is visible, even small. A photo that is PRIMARILY a document, flyer, service menu, or info sheet is category "other" with overlayText true, even if artfully shot. category "appliance" = a close-up of a specific appliance or control (cooktop, oven, thermostat, washer, smart panel) - never coverWorthy; for appliance photos ONLY, set "label" to the appliance with BRAND and MODEL when visible - READ any text printed on the appliance or its badge (e.g. "Keurig K-Elite coffee maker", "Wolf E-series wall oven"). A logo/graphic is category "logo" and never coverWorthy. quality judges EDITORIAL usability: sharp, well-lit, well-framed = 4-5; casual phone snapshots, harsh flash, crooked framing, plain control panels or labels = 3 or lower. STRICT minified JSON array only.`
}

/** Tag every photo in the pool. With no key, or if the model fails twice, every photo comes back untagged. */
export async function tagPhotos(pool: string[], key: string | undefined = process.env.ANTHROPIC_API_KEY): Promise<TaggedPhoto[]> {
  const out = pool.map(untagged)
  if (!key || !pool.length) return out
  const content: any[] = pool.flatMap((u, i) => [{ type: 'text', text: 'IMAGE ' + i + ':' }, { type: 'image', source: { type: 'url', url: u } }])
  content.push({ type: 'text', text: tagPrompt(pool.length) })
  for (let attempt = 0; attempt < 2; attempt++) {
    let text: string | null = null
    try {
      const r = await aiFetch('guidebook', {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: await modelFor('guidebook'), max_tokens: 3000, messages: [{ role: 'user', content }] }),
      })
      const d: any = await r.json().catch(() => ({}))
      if (r.ok && Array.isArray(d?.content)) text = d.content.map((x: any) => x?.text || '').join('').trim()
    } catch { text = null }
    const parsed = parseArray(text || '')
    if (parsed && parsed.length) {
      for (const p of parsed) { const i = Number(p?.i); if (Number.isInteger(i) && out[i]) out[i] = fromModel(pool[i], p) }
      return out
    }
  }
  return out
}
