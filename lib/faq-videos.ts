// FAQ VIDEOS (Jon, 2026-12-11: "add link to video in faq"). Properties filed the how-to videos from Slack
// #vr-property-videos into the FAQ quirks as "Video: <title> (YYYY-MM-DD) <https link>", on units (unit_faq.quirks,
// one per item) and on buildings (property_faq.quirks, one per line). This turns them into a Videos list and makes
// any other https link in a quirk clickable. Pure, so lib/__tests__/faq-videos.test.mjs runs it.

export type FaqVideo = { title: string; date: string; url: string }
export type Seg = { text: string } | { url: string }

const URL_RE = /https:\/\/[^\s<>"')\]]+/g

/** Only plain https links, so a quirk can never carry a javascript: or data: link into an href. */
export function safeUrl(u: string): string {
  const s = String(u || '').trim().replace(/[.,;:!?]+$/, '')
  return /^https:\/\/[a-z0-9.-]+(?::\d+)?(\/[^\s<>"]*)?$/i.test(s) ? s : ''
}

/** "Video: Sofa bed (2025-12-21) https://…" → { title, date, url }; null when the text is not a video line. */
export function videoOf(text: string): FaqVideo | null {
  const t = String(text || '').trim()
  if (!/^video\s*:/i.test(t)) return null
  const m = t.match(URL_RE)
  const url = m ? safeUrl(m[0]) : ''
  if (!url) return null
  let rest = t.replace(/^video\s*:\s*/i, '').replace(m![0], '').trim()
  const d = rest.match(/\((\d{4}-\d{2}-\d{2})\)\s*$/)
  const date = d ? d[1] : ''
  if (d) rest = rest.slice(0, d.index).trim()
  return { title: rest || 'Video', date, url }
}

/** A quirk's text cut into plain text and https links, in order. */
export function linkify(text: string): Seg[] {
  const t = String(text || '')
  const out: Seg[] = []
  let at = 0
  for (const m of Array.from(t.matchAll(URL_RE))) {
    const raw = m[0], i = m.index || 0
    const url = safeUrl(raw)
    if (!url) continue
    if (i > at) out.push({ text: t.slice(at, i) })
    out.push({ url })
    at = i + url.length
  }
  if (at < t.length) out.push({ text: t.slice(at) })
  return out
}

/** Unit quirks split into videos (newest first) and the rest. */
export function splitUnitQuirks<Q extends { text: string }>(qs: Q[] | null | undefined): { videos: (FaqVideo & { q: Q })[]; other: Q[] } {
  const videos: (FaqVideo & { q: Q })[] = []
  const other: Q[] = []
  for (const q of Array.isArray(qs) ? qs : []) { const v = videoOf(q?.text); if (v) videos.push({ ...v, q }); else if (q) other.push(q) }
  videos.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
  return { videos, other }
}

/** A building's quirks text split by line into videos and the remaining text. */
export function splitBuildingQuirks(text: string | null | undefined): { videos: FaqVideo[]; rest: string } {
  const videos: FaqVideo[] = []
  const rest: string[] = []
  for (const line of String(text || '').split('\n')) { const v = videoOf(line); if (v) videos.push(v); else rest.push(line) }
  videos.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
  return { videos, rest: rest.join('\n').trim() }
}
