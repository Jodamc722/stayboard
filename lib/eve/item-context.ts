// WHAT EVERY QUESTION OR DECISION SHOWS (Jon, 2026-12-09: "sometimes you ask a question but no context,
// visibility etc"; Chief of Staff's Eve tab audit). Pure, shared by the server (lib/eve/inbox, questions)
// and the page (components/EveContextCard). Five lines, always the same order:
//   About            the unit / building / guest, by name. Never "this booking".
//   From             where it came from (Slack #room with a link, her weekly review, a conversation) and who said it.
//   Why              the existing why.
//   What each button does
//   If you say nothing
export type ItemContext = {
  about: string | null
  from: string
  fromLink: string | null
  who: string | null
  quote: string | null
  why: string | null
  buttons: { label: string; does: string }[]
  ifNothing: string
}

const s = (v: any) => (v == null ? '' : String(v)).trim()

/** Does a question say what it is about, or where it came from? */
export function hasContext(input: { scope?: string; source?: string; evidence?: any }): boolean {
  const ev = input.evidence && typeof input.evidence === 'object' ? input.evidence : {}
  const about = /^(building|unit|listing|guest|reservation|channel):\S/i.test(s(input.scope)) || ['unit', 'building', 'guest', 'listing_id', 'reservation_id', 'conversation_id'].some(k => s(ev[k]))
  const from = ['link', 'permalink', 'channel', 'channel_name', 'url', 'dedupe_key', 'ota', 'ota_playbook', 'what_i_will_assume', 'doc_id', 'review_id', 'memory_ids', 'expectation', 'calibration'].some(k => s(Array.isArray(ev[k]) ? ev[k].join(',') : ev[k]))
    || /^(eve|review|slack:#?[\w-]+|guest:|review:|audit:)/i.test(s(input.source))
  return about || from
}

/** Where a question came from, in words. */
export function questionOrigin(q: { source?: string | null; kind?: string | null; evidence?: any }): { label: string; link: string | null; who: string | null; quote: string | null } {
  const ev = q.evidence && typeof q.evidence === 'object' ? q.evidence : {}
  const src = s(q.source)
  const label = src.startsWith('slack:') ? 'Slack #' + src.slice(6).replace(/^#/, '')
    : ev.channel_name ? 'Slack #' + s(ev.channel_name)
    : src === 'review' || q.kind === 'plan' ? 'Her weekly review'
    : ev.doc_id ? 'A document she studied' + (ev.doc_title ? ': ' + s(ev.doc_title) : '')
    : q.kind === 'conflict' || q.kind === 'verify' ? 'Two things she was taught disagree'
    : src === 'eve' ? 'A conversation with her'
    : ev.ota || ev.ota_playbook ? 'The channel playbook'
    : ev.calibration ? 'Who does what, by building'
    : 'Her own checks'
  const link = s(ev.link || ev.permalink) || null
  return { label, link, who: s(ev.speaker) || null, quote: s(ev.quote) || null }
}

const scopeName = (scope: string) => {
  const m = /^(building|unit|listing|guest|channel):(.+)$/i.exec(s(scope))
  return m ? (m[1].toLowerCase() === 'channel' ? m[2] + ' (channel)' : m[2]) : ''
}

export function questionContext(q: { question?: string; why?: string | null; scope?: string | null; kind?: string | null; source?: string | null; evidence?: any }): ItemContext {
  const ev = q.evidence && typeof q.evidence === 'object' ? q.evidence : {}
  const o = questionOrigin(q)
  const about = [ev.unit ? 'Unit ' + s(ev.unit) : '', s(ev.building) || scopeName(s(q.scope)), ev.guest ? 'Guest ' + s(ev.guest) : ''].filter(Boolean).join(' · ') || (s(q.scope) === 'portfolio' || !s(q.scope) ? 'All properties' : null)
  const assume = s(ev.what_i_will_assume)
  const page = /^\/[a-z]/i.test(s(ev.link))
  return {
    about, from: o.label, fromLink: o.link && !page ? o.link : null, who: o.who, quote: o.quote, why: s(q.why) || null,
    buttons: page
      ? [{ label: 'Open the page', does: 'Takes you to the page where this gets filled in.' }, { label: 'Not now', does: 'Closes it. She will not ask again for 30 days.' }]
      : [{ label: 'Answer', does: 'Saved as a memory under your name. It outranks anything she inferred, and she uses it from her next reply.' },
         { label: 'Not worth answering', does: 'Closes it. She will not ask the same thing again for 30 days.' }],
    ifNothing: assume ? 'She assumes: ' + assume : 'Nothing changes. She keeps going on her current assumption and the question waits here.',
  }
}

export function loopContext(n: { unit?: string | null; building?: string | null; guest?: string | null; channelName?: string | null; raisedBy?: string | null; owner?: string | null; quote?: string | null; slackLink?: string | null; why?: string | null; loopKind?: string | null; small?: boolean }): ItemContext {
  const guestAsk = n.loopKind === 'guest_ask'
  return {
    about: [n.unit ? 'Unit ' + s(n.unit) : '', s(n.building), n.guest ? 'Guest ' + s(n.guest) : ''].filter(Boolean).join(' · ') || null,
    from: n.channelName ? 'Slack #' + s(n.channelName) : 'Slack',
    fromLink: n.slackLink || null,
    who: [n.raisedBy ? 'Said by ' + s(n.raisedBy) : '', n.owner ? 'handled by ' + s(n.owner) : ''].filter(Boolean).join(', ') || null,
    quote: n.quote || null,
    why: s(n.why) || null,
    buttons: [
      { label: 'Done — close it', does: 'Marks it handled. She stops following it.' },
      { label: 'Not a real loop', does: 'Removes it, and she learns that this kind of message is not one to follow.' },
    ],
    ifNothing: guestAsk
      ? 'She keeps it open and nudges the team on the guest-ask clock. It closes itself when the guest is answered.'
      : n.small ? 'Nobody is chased. She closes it herself when the matching task finishes, or it expires.'
      : 'She closes it herself when the matching task finishes or the guest is answered. Otherwise she nudges once after a day.',
  }
}
