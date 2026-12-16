// OWNER NOTES SLIDES — a few plain-text pages the team writes for the owner (Jon, 2026-12-16:
// "Highlights", "What we fixed", "Plan for the season", "Open items and next steps"). Each is a
// title and a short body; the body reads as paragraphs, and lines that start with "-", "*" or "•"
// read as bullets. Nothing else: no HTML, no markdown links, no formatting codes.
//
// WHERE THEY LIVE: content.noteSlides on the owner_reports row — the same JSON every other report
// setting is saved in (omit, basis, views, slideNotes…), so no migration. Written by the generator
// from the builder on /reports, edited afterwards on /reports (the Owner notes button on a review)
// or in place on the deck, and drawn on /r/[code] straight after the snapshot.
//
// PLAIN TEXT, ESCAPED. The renderer puts every string here into React text nodes, which escape it;
// nothing here is ever handed to dangerouslySetInnerHTML. cleanNoteSlides only trims, caps and
// strips control characters — "<b>" typed by someone stays the four characters "<b>" on the page.
//
// Pure: no imports, shared by the API route, the builder, the deck and the plain-node test.

// placement (Jon, 2026-12-16: "all of the text slides about work completed, things to discuss, guest experience
// should be at the end of the presentation"): 'end' puts a notes slide after the reviews and the work, at the end
// of the deck. Missing = right after the numbers, as before.
export type NoteSlide = { id: string; title: string; body: string; placement?: 'end' }
export type NoteBlock = { kind: 'p'; text: string } | { kind: 'ul'; items: string[] }

/** The four starters the builder offers (any title can be typed instead). */
export const NOTE_PRESETS: { title: string; hint: string }[] = [
  { title: 'Highlights', hint: '- The best thing that happened this month\n- A number worth calling out' },
  { title: 'What we fixed', hint: '- What broke, and what we did about it' },
  { title: 'Plan for the season', hint: 'What we are doing next, and why.' },
  { title: 'Open items and next steps', hint: '- What is still open\n- What we need from you' },
]

export const MAX_NOTE_SLIDES = 8
export const MAX_NOTE_TITLE = 80
export const MAX_NOTE_BODY = 2000

// Every control character except tab and newline goes; \r\n and \r become \n.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
function plain(v: unknown, max: number, singleLine: boolean): string {
  let s = typeof v === 'string' ? v : v == null ? '' : String(v)
  s = s.replace(/\r\n?/g, '\n').replace(CONTROL, '')
  if (singleLine) s = s.replace(/\s+/g, ' ')
  s = s.trim()
  return s.length > max ? s.slice(0, max).trim() : s
}

/**
 * Whatever arrived (from the builder, a PUT, an old row) as a clean list: at most eight slides,
 * each with an id, a one-line title of at most 80 characters and a body of at most 2,000. A slide
 * with neither a title nor a body is dropped; one with a body and no title is kept as "Notes".
 * Ids are kept when they are safe tokens and unique, otherwise numbered.
 */
export function cleanNoteSlides(input: unknown): NoteSlide[] {
  const list = Array.isArray(input) ? input : []
  const out: NoteSlide[] = []
  const used: Record<string, true> = {}
  for (const raw of list) {
    if (out.length >= MAX_NOTE_SLIDES) break
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const title = plain(r.title, MAX_NOTE_TITLE, true)
    const body = plain(r.body, MAX_NOTE_BODY, false)
    if (!title && !body) continue
    let id = typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.id) ? r.id : ''
    if (!id || used[id]) { let i = out.length + 1; while (used['n' + i]) i++; id = 'n' + i }
    used[id] = true
    out.push(r.placement === 'end' ? { id, title: title || 'Notes', body, placement: 'end' } : { id, title: title || 'Notes', body })
  }
  return out
}

const BULLET = /^\s*(?:[-*•–—])\s+(.*)$/

/**
 * A body read as blocks: a run of bullet lines is one list; any other run of lines, up to a blank
 * line, is one paragraph (its line breaks kept). Text only — the caller renders each string as text.
 */
export function noteBlocks(body: unknown): NoteBlock[] {
  const lines = plain(body, MAX_NOTE_BODY, false).split('\n')
  const out: NoteBlock[] = []
  let para: string[] = []
  let items: string[] = []
  const flushP = () => { if (para.length) { out.push({ kind: 'p', text: para.join('\n') }); para = [] } }
  const flushL = () => { if (items.length) { out.push({ kind: 'ul', items }); items = [] } }
  for (const line of lines) {
    const m = line.match(BULLET)
    if (m) {
      flushP()
      const t = m[1].trim()
      if (t) items.push(t)
      continue
    }
    if (!line.trim()) { flushP(); flushL(); continue }
    flushL()
    para.push(line.trim())
  }
  flushP(); flushL()
  return out
}

/** A new, empty slide for the builder, with a fresh id that is not already in the list. */
export function newNoteSlide(existing: { id: string }[], title = ''): NoteSlide {
  const ids: Record<string, true> = {}
  for (const s of existing || []) if (s && s.id) ids[s.id] = true
  let i = (existing || []).length + 1
  while (ids['n' + i]) i++
  return { id: 'n' + i, title, body: '' }
}

/**
 * NOTES ARE NEVER WIPED BY AN OLDER COPY (review 2026-12-16). The Owner notes panel on /reports
 * saves noteSlides on their own; a deck that was already open still holds the content it loaded
 * and, on its next save, would put the old notes back. Every write that changes the notes stamps
 * content.noteSlidesAt (ISO time); the PUT route keeps the stored notes whenever the incoming
 * content carries an older stamp (or none) than what is stored. Returns the content to write.
 */
export function keepNewerNotes<T extends Record<string, any>>(stored: Record<string, any> | null | undefined, incoming: T): T {
  const sAt = String((stored && stored.noteSlidesAt) || '')
  const iAt = String((incoming && incoming.noteSlidesAt) || '')
  if (!sAt || sAt <= iAt) return incoming
  return { ...incoming, noteSlides: stored ? stored.noteSlides : undefined, noteSlidesAt: sAt }
}

/** The content to send from an editor: stamped with noteSlidesAt when its notes differ from the
 *  notes it last saw (`baseline`, JSON), unchanged otherwise. */
export function stampNotes<T extends Record<string, any>>(content: T, baseline: string, now: string): { content: T; baseline: string } {
  const cur = JSON.stringify((content && content.noteSlides) || [])
  if (cur === baseline) return { content, baseline }
  return { content: { ...content, noteSlidesAt: now }, baseline: cur }
}
