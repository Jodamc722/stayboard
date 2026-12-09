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

/** Only a real web address becomes a link (Security, 2026-12-09): never javascript:, data: or a bare path. */
export const safeLink = (v: any): string | null => { const x = s(v); return /^https:\/\/[^\s"'<>]+$/i.test(x) ? x : null }
/** A guest is named by first name only. */
export const firstName = (v: any): string => s(v).split(/\s+/)[0]?.slice(0, 40) || ''
/** Words quoted from Slack, with email addresses and phone numbers taken out. */
export function scrubQuote(v: any): string | null {
  const t = s(v)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(\+?\d[\d\s().-]{8,}\d)/g, m => (m.replace(/\D/g, '').length >= 10 ? '[phone]' : m))
  return t || null
}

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
    : 'Her routine checks'
  // Words from a vendor room are not repeated on the card (Security, 2026-12-09).
  return { label, link: safeLink(ev.link || ev.permalink), who: s(ev.speaker) || null, quote: ev.vendor_room ? null : scrubQuote(ev.quote) }
}

const scopeName = (scope: string) => {
  const m = /^(building|unit|listing|guest|channel):(.+)$/i.exec(s(scope))
  return m ? (m[1].toLowerCase() === 'channel' ? m[2] + ' (channel)' : m[2]) : ''
}

export function questionContext(q: { question?: string; why?: string | null; scope?: string | null; kind?: string | null; source?: string | null; evidence?: any }): ItemContext {
  const ev = q.evidence && typeof q.evidence === 'object' ? q.evidence : {}
  const o = questionOrigin(q)
  const about = [ev.unit ? 'Unit ' + s(ev.unit) : '', s(ev.building) || scopeName(s(q.scope)), ev.guest ? 'Guest ' + firstName(ev.guest) : ''].filter(Boolean).join(' · ') || (s(q.scope) === 'portfolio' || !s(q.scope) ? 'All properties' : null)
  const assume = s(ev.what_i_will_assume)
  const page = /^\/[a-z]/i.test(s(ev.link))
  return {
    about, from: o.label, fromLink: page ? null : o.link, who: o.who, quote: o.quote, why: s(q.why) || null,
    buttons: page
      ? [{ label: 'Open the page', does: 'Takes you to the page where this gets filled in.' }, { label: 'Not now', does: 'Closes it. She will not ask again for 30 days.' }]
      : [{ label: 'Answer', does: 'She saves your answer and uses it from now on. It overrides anything she guessed.' },
         { label: 'Skip', does: 'Closes it. She will not ask the same thing again for 30 days.' }],
    ifNothing: assume ? 'She assumes: ' + assume : 'Nothing changes. She keeps going on her current assumption and the question waits here.',
  }
}

export function loopContext(n: { unit?: string | null; building?: string | null; guest?: string | null; channelName?: string | null; raisedBy?: string | null; owner?: string | null; quote?: string | null; vendorRoom?: boolean; slackLink?: string | null; why?: string | null; loopKind?: string | null; small?: boolean }): ItemContext {
  const guestAsk = n.loopKind === 'guest_ask'
  return {
    about: [n.unit ? 'Unit ' + s(n.unit) : '', s(n.building), n.guest ? 'Guest ' + firstName(n.guest) : ''].filter(Boolean).join(' · ') || null,
    from: n.channelName ? 'Slack #' + s(n.channelName) : 'Slack',
    fromLink: safeLink(n.slackLink),
    who: [n.raisedBy ? 'Said by ' + s(n.raisedBy) : '', n.owner ? 'handled by ' + s(n.owner) : ''].filter(Boolean).join(', ') || null,
    quote: n.vendorRoom ? null : scrubQuote(n.quote),
    why: s(n.why) || null,
    buttons: [
      { label: 'Done — close it', does: 'Marks it handled. She stops following it.' },
      { label: "Don't follow this", does: 'Removes it, and she learns not to follow messages like this.' },
    ],
    ifNothing: guestAsk
      ? 'She keeps reminding the team until the guest has an answer, then closes it.'
      : n.small ? 'No reminders. She closes it when the task is done, or it expires.'
      : 'She closes it herself when the matching task finishes or the guest is answered. Otherwise she nudges once after a day.',
  }
}
