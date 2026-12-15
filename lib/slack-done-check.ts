// lib/slack-done-check.ts — NEVER ASK FOR WORK THAT IS ALREADY DONE (Jon, 2026-12-15: "Can we make sure we audit every
// message slack before it goes out, to make sure the work was not completed").
//
// Every slack_post names the work it is about in `refs`: [{ kind, id, lines }] — a Breezeway task, a glitch, a claim or a
// reservation, and the exact line(s) of the post that ask about it (the English line and its Spanish line; `line` for one). `refs: []` says the post asks about no work (a
// shout-out, a heads-up). At send time the runner reads each ref LIVE and this module decides:
//   - a ref whose work is done: its line comes out of the post (numbered lists are renumbered);
//   - a done ref whose line can't be found in the text: the whole post is held (fail closed, nothing half-true goes out);
//   - every ref done: the whole post is held;
//   - a ref that could not be read: the whole post is held (we can't say the work is still open).
// Everything dropped is returned so the row's result logs it.
//
// Pure: no value imports, so node can test it directly.

export const REF_KINDS = ['bz_task', 'glitch', 'claim', 'reservation'] as const
export type RefKind = typeof REF_KINDS[number]
export type SlackRef = { kind: RefKind; id: string; lines: string[] }
/** What the live read found: done (finished, closed, cancelled), open, or unknown (the read failed). */
export type RefState = 'done' | 'open' | 'unknown'

const MAX_REFS = 10

/** Clean the refs from a queued row. Missing `refs` is an error: every post must say what work it is about. */
export function parseRefs(raw: any): { ok: true; refs: SlackRef[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: false, error: 'refs is required (Jon 12-15 done-check): list the work this post asks about as [{kind, id, line}] with kind one of ' + REF_KINDS.join(', ') + ', or refs: [] when it asks about no work' }
  if (!Array.isArray(raw)) return { ok: false, error: 'refs must be a list' }
  if (raw.length > MAX_REFS) return { ok: false, error: 'at most ' + MAX_REFS + ' refs (a post has at most 5 items)' }
  const out: SlackRef[] = []
  for (const r of raw) {
    const kind = String(r?.kind || '').trim() as RefKind
    if (!(REF_KINDS as readonly string[]).includes(kind)) return { ok: false, error: 'ref kind must be one of ' + REF_KINDS.join(', ') }
    const id = String(r?.id ?? '').trim()
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return { ok: false, error: 'ref id must be a plain id' }
    const lines = (Array.isArray(r?.lines) ? r.lines : [r?.line]).map((x: any) => String(x ?? '').trim().slice(0, 300)).filter(Boolean).slice(0, 2)
    if (!lines.length) return { ok: false, error: 'each ref needs the line(s) of the post it belongs to (exact text, English and Spanish), so a done item can be taken out' }
    out.push({ kind, id, lines })
  }
  return { ok: true, refs: out }
}

/** Is a live record's status "done"? Per kind, from the statuses the tables actually hold. */
export function isDoneStatus(kind: RefKind, status: string | null | undefined, extra: { finishedAt?: string | null } = {}): boolean {
  const s = String(status || '').trim().toLowerCase()
  if (kind === 'bz_task') return !!extra.finishedAt || /^(finished|completed?|closed|done|approved|deleted|cancel)/.test(s)
  if (kind === 'glitch') return s === 'closed' || s === 'resolved'
  if (kind === 'claim') return s === 'closed'
  // A reservation item (an extension, a move, a total) is moot once the booking is cancelled, declined or closed.
  return s === 'canceled' || s === 'cancelled' || s === 'declined' || s === 'closed'
}

const NUMBERED = /^(\s*)(\d+)([.)])\s+/

/**
 * The post as it may go out now. `states` is keyed by `${kind}:${id}`.
 * hold = do not post at all (why says which); text = the post with done lines taken out.
 */
export function applyDoneCheck(text: string, refs: SlackRef[], states: Record<string, RefState>): { hold: string | null; text: string; dropped: SlackRef[] } {
  const dropped: SlackRef[] = []
  if (!refs.length) return { hold: null, text, dropped }
  // A ref line may never be the post's opener ("Jon's AI assistant (…)"): taking it out would unlabel the post (Vic 12-15).
  const opener = String(text || '').split('\n')[0] || ''
  const badRef = refs.find(r => r.lines.some(l => opener.includes(l)))
  if (badRef) return { hold: 'ref ' + badRef.kind + ' ' + badRef.id + ' points at the opener line; point it at the item line', text, dropped }
  const unknown = refs.filter(r => (states[r.kind + ':' + r.id] || 'unknown') === 'unknown')
  if (unknown.length) return { hold: 'could not check ' + unknown.map(r => r.kind + ' ' + r.id).join(', ') + ' live; held rather than ask for work that may be done', text, dropped }
  const done = refs.filter(r => states[r.kind + ':' + r.id] === 'done')
  if (!done.length) return { hold: null, text, dropped }
  if (done.length === refs.length) return { hold: 'every item is already done: ' + done.map(r => r.kind + ' ' + r.id).join(', '), text, dropped: done.map(r => ({ ...r })) }
  let lines = String(text || '').split('\n')
  for (const r of done) {
    for (const want of r.lines) {
      const at = lines.findIndex(l => l.includes(want))
      if (at < 0) return { hold: 'done item ' + r.kind + ' ' + r.id + ' but its line is not in the post; fix the line and queue again', text, dropped: [] }
      lines.splice(at, 1)
    }
    dropped.push({ ...r })
  }
  // Renumber each "1. / 2) …" list so the post never reads 1, 3, 4. A list is a run of numbered lines; the English
  // list and the Spanish list each start again at 1.
  let n = 0, prevNumbered = false
  lines = lines.map(l => {
    const m = l.match(NUMBERED)
    if (!m) { prevNumbered = false; return l }
    n = prevNumbered ? n + 1 : 1
    prevNumbered = true
    return l.replace(NUMBERED, `${m[1]}${n}${m[3]} `)
  })
  return { hold: null, text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), dropped }
}
