// HOW EVE TALKS IN THE ROOMS (Jon, 2026-12-27: "be more of a team member versus just a data import … clear, direct, but
// shouldn't be insanely weird"). Every post she starts herself is worded here, or follows these rules:
//   · Say what is needed, who can do it, and by when. Names are tagged inside the sentence, once.
//   · Units the way people say them: "17 West 403", never "17WEST - 403 - 3BR".
//   · No headings, no counts for their own sake, no icons, no "where the day stands", no thanks-all at the end.
//   · If she already knows something (an incident, a guest still inside), she says so instead of asking anyway.
// She stays an AI: lib/slack-label puts "Jon's AI assistant (Eve, chief of staff):" in front of every one of these.
// No imports: lib/eve/__tests__/teammate-voice.test.mjs.

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
export const count = (n: number): string => (n >= 0 && n < 10 ? NUM[n] : String(n))
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export function list(xs: string[]): string {
  const c = xs.filter(Boolean)
  return c.length < 2 ? c.join('') : c.slice(0, -1).join(', ') + ' and ' + c[c.length - 1]
}

/** "17WEST - 403 - 3BR" → "17 West 403"; "Eden 1202 - Suite" → "Eden 1202"; "101/4 Lucerne - STU" → "Lucerne 101/4". */
export function sayUnit(unit: string): string {
  let t = String(unit || '').replace(/\s+/g, ' ').trim()
  t = t.replace(/\s*[-·]\s*(\d?\s?(br|b|ba)\b.*|stu(dio)?\b.*|suite|loft|full|double w.*|king.*|w\/sofa.*|\d+\s?br.*|\d+br\/.*|\d+\s?day min)$/i, '')
  t = t.replace(/\s+(suite|studio)$/i, '').replace(/\s+full\s+\d+br$/i, ' full')
  t = t.replace(/^17\s?west\s*-?\s*/i, '17 West ').replace(/^icon brickell/i, 'Icon').replace(/^PT /, 'Park Towers ')
  const luc = /^(\d+\/\d+|\d+)\s+Lucerne\b\s*(.*)$/i.exec(t)
  if (luc) t = ('Lucerne ' + luc[1] + ' ' + luc[2]).trim()
  return t.replace(/\s*-\s*/g, ' ').replace(/\s+/g, ' ').trim() || String(unit || '')
}

/** "4:00 PM" → "4 PM"; "16:00" → "4 PM". */
export function sayTime(t: string | null | undefined): string {
  const m = /^(\d{1,2}):?(\d{2})?\s*([ap])?\.?m?/i.exec(String(t || '').trim())
  if (!m) return String(t || '')
  let h = Number(m[1]); const ap = m[3] ? m[3].toLowerCase() : h >= 12 ? 'p' : 'a'
  h = h % 12 || 12
  return h + (m[2] && m[2] !== '00' ? ':' + m[2] : '') + (ap === 'p' ? ' PM' : ' AM')
}

// ── Cleans that need somebody ──────────────────────────────────────────────────────────────────────────────────────

export type NeedClean = { unit: string; who: string | null; tags: string[]; arrivingAt: string | null }

/**
 * `area` is said only when there are several units. `again` = this room already heard from her today, so she only adds
 * what is new. `heldUnits` = open cleans she leaves alone because of an incident someone reported.
 */
export function cleansText(o: { area: string; items: NeedClean[]; leads?: string[]; here?: boolean; again?: boolean; heldUnits?: string[] }): string {
  const items = o.items
  const lead = (o.here ? '<!here> ' : '') + (o.leads || []).map(t => t + ' ').join('')
  const who = (i: NeedClean) => (i.tags.length ? list(i.tags) : i.who ? list(i.who.split(/\s*\+\s*/)) : '')
  const out: string[] = []
  if (items.length === 1) {
    const i = items[0], u = '*' + sayUnit(i.unit) + '*', g = i.arrivingAt ? ', and its guests arrive at ' + sayTime(i.arrivingAt) : ''
    if (!who(i)) out.push(lead + (o.again ? 'One more: nobody' : 'Nobody') + ' has the clean at ' + u + ' yet' + g + '. Who can take it?')
    else out.push(who(i) + ', ' + u + " hasn't been started" + g + '. Can you get there next?', SAY_START)
  } else {
    const times = Array.from(new Set(items.map(i => (i.arrivingAt ? sayTime(i.arrivingAt) : ''))))
    const one = times.length === 1 && times[0] ? times[0] : ''
    const head = cap(count(items.length)) + (o.again ? ' more ' : ' ') + sayArea(o.area) + ' cleans still need a start' + (one ? ' before guests arrive at ' + one : '') + '.'
    const lines = items.map(i => '• *' + sayUnit(i.unit) + '*: ' + (who(i) || 'nobody yet') + (!one && i.arrivingAt ? ', guests at ' + sayTime(i.arrivingAt) : ''))
    out.push(head, '', ...lines, '')
    const open = items.filter(i => !who(i)).map(i => sayUnit(i.unit))
    if (open.length) out.push(lead + 'Who can take ' + list(open) + '?')
    if (open.length < items.length) out.push(SAY_START.replace('in there', 'in one'))
  }
  const held = (o.heldUnits || []).map(sayUnit)
  if (held.length) out.push("I'm leaving " + list(held) + ' out because of what was reported there earlier. Tell me here when it\'s clear to go in.')
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
const SAY_START = "If you're already in there, tap Start in Breezeway so I know. If something is in the way, say so here."
const sayArea = (a: string) => (/17\s?west/i.test(a) ? '17 West' : String(a || '').replace(/\s*\(vendor\)\s*/i, '').replace(/^North\b.*$/i, 'North').trim())

/** "put Ana on the same-day clean at 17 West 403 - 3BR (guest lands 4:00 PM)?" → a plain sentence that starts with a capital. */
export function sayAsk(s: string): string {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
    .replace(/ - (\d?\s?BR|Studio|STU|Suite)\b/gi, '').replace(/17WEST\s*-\s*/g, '17 West ').replace(/\s+—\s+/g, ', ')
    .replace(/\(guest lands ([^)]+)\)/i, (_m, at) => '(the guest arrives at ' + sayTime(at) + ')')
  return cap(t)
}

// ── Approval lists ─────────────────────────────────────────────────────────────────────────────────────────────────

/** What Eve would like to do, in the approvals room. `lines` come numbered. */
export function approvalsText(o: { lines: string[]; more: number; upkeep: number; upkeepUrl: string }): string {
  const n = o.lines.length, one = n === 1
  return [
    one ? 'I can do this one if you say *yes* here.' : 'I can do these ' + count(n) + ' if you say so. Reply here with *1 yes*, *2 no* or *all yes*.',
    '', o.lines.join('\n'),
    o.more ? '\nThere ' + plural(o.more, 'is 1 more', 'are ' + o.more + ' more') + ', and I will bring ' + plural(o.more, 'it', 'them') + ' next time.' : '',
    o.upkeep ? '\n' + cap(count(o.upkeep)) + ' upkeep ' + plural(o.upkeep, 'task is', 'tasks are') + ' waiting on <' + o.upkeepUrl + '|the Upkeep page>.' : '',
  ].filter((l, i) => l !== '' || i === 1).join('\n').trim()
}

/** The customer care room: things Eve can do, and replies she has drafted, one numbered list. */
export function deskText(o: { asks: string[]; drafts: string[]; more: number }): string {
  const n = o.asks.length + o.drafts.length, one = n === 1
  const say = one ? (o.asks.length ? 'Reply *yes* or *no* here.' : 'Reply *send* here and it goes to the guest from you, or *no* to drop it.')
    : 'Anyone can answer here: ' + [o.asks.length ? '*1 yes*' : '', o.asks.length ? '*2 no*' : '', o.drafts.length ? '*' + n + ' send*' : ''].filter(Boolean).join(', ') + '.' + (o.drafts.length ? ' A reply goes to the guest from you.' : '')
  const intro = [
    !o.asks.length ? '' : o.asks.length === 1 ? 'I can take care of this one for you.' : 'I can take care of these ' + count(o.asks.length) + ' for you.',
    !o.drafts.length ? '' : (o.asks.length ? 'I also wrote ' : 'I wrote ') + (o.drafts.length === 1 ? 'a reply to a guest who is waiting.' : 'replies to ' + count(o.drafts.length) + ' guests who are waiting.'),
  ].filter(Boolean).join(' ')
  return [intro, say, '', ...o.asks, ...o.drafts, o.more ? 'I have ' + o.more + ' more for the next list.' : ''].filter((l, i) => l !== '' || i === 2).join('\n').trim()
}

// ── Guest asks nobody has answered ─────────────────────────────────────────────────────────────────────────────────

const sayAge = (min: number) => (min >= 120 ? Math.round(min / 60) + ' hours' : min >= 60 ? 'an hour' : Math.round(min) + ' minutes')

export function askNudge(o: { who: string | null; guest: string | null; unit: string | null; kind: string; minutes: number }): string {
  const g = (o.guest || 'the guest') + (o.unit ? ' at ' + sayUnit(o.unit) : '')
  return (o.who ? o.who + ', did' : 'Did') + ' anyone get back to ' + g + ' about ' + o.kind + '? It came in ' + sayAge(o.minutes) + ' ago and I don\'t see an answer here. Say "done" if it\'s handled, or tell me what you need.'
}

/** Asked twice, still open: to the people who can settle it. */
export function askEscalation(o: { tags: string[]; guest: string | null; unit: string | null; kind: string; summary: string; owner: string | null }): string {
  const g = (o.guest || 'A guest') + (o.unit ? ' at ' + sayUnit(o.unit) : '')
  return (o.tags.length ? o.tags.join(' ') + ' ' : '') + g + ' is still waiting on us about ' + o.kind + '. ' + o.summary.replace(/\s+/g, ' ').trim().slice(0, 160).replace(/[.\s]*$/, '.')
    + ' ' + (o.owner ? o.owner + ' has it. Can you help close it?' : 'Nobody has picked it up. Who can?') + ' Say "done" here once it is settled.'
}

export type OpenAsk = { guest: string | null; unit: string | null; kind: string; summary: string; owner: string | null; minutes: number; times: number }
/** The shift change list in the customer care room. */
export function shiftText(asks: OpenAsk[]): string {
  const n = asks.length
  if (!n) return ''
  const need = asks.filter(a => !a.owner)
  const row = (a: OpenAsk) => '• *' + ((a.guest || 'Guest') + (a.unit ? ', ' + sayUnit(a.unit) : '')) + '*: ' + (a.summary ? a.summary.replace(/\s+/g, ' ').trim().slice(0, 110).replace(/[.\s]+$/, '') : a.kind) + '. ' + (a.owner ? a.owner + ' has it' : 'Nobody has it yet') + (a.times ? (a.times === 1 ? ', and this is the second time I bring it up' : ', and I keep bringing it up') : '') + '.'
  const sorted = [...asks].sort((a, b) => Number(!!a.owner) - Number(!!b.owner) || b.minutes - a.minutes)
  return [
    (n === 1 ? 'One guest is' : cap(count(n)) + ' guests are') + ' still waiting on us as the shift changes' + (need.length && n > 1 ? ', and ' + (need.length === n ? 'none has a name on it' : need.length === 1 ? 'one has nobody on it' : count(need.length) + ' have nobody on them') : '') + '.',
    '', ...sorted.slice(0, 12).map(row), n > 12 ? '• and ' + (n - 12) + ' more in Lighthouse' : '', '',
    (need.length ? 'Who can take the open ' + plural(need.length, 'one', 'ones') + '? ' : '') + 'Say "done" in its thread when one is settled and I take it off.',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n').trim()
}

// ── A safety report ────────────────────────────────────────────────────────────────────────────────────────────────

const HAPPENED: Record<string, string> = {
  injury: 'says someone is hurt', lockout: 'is locked out', leak: 'has a water leak', fire: 'reports fire or smoke', 'walk-in': 'says someone walked in on them', security: 'reports a security problem',
}
/** `kind` is the incident type; `quote` the guest's words; `answeredAt` set when one of us has written back since. */
export function safetyText(o: { tags: string[]; guest: string | null; unit: string | null; kind: string; quote: string; answeredAt: string | null; unread?: boolean; call?: boolean; saidAt?: string; link: string }): string {
  const k = String(o.kind || '').toLowerCase()
  const what = Object.keys(HAPPENED).find(x => k.includes(x.replace('-', '')) || k.includes(x)) || 'security'
  const q = o.quote.replace(/\s+/g, ' ').replace(/https?:\/\/\S+/g, '').trim().slice(0, 200)
  return [
    (o.tags.length ? o.tags.join(' ') + ' ' : '') + '*' + (o.guest || 'A guest') + (o.unit ? ' at ' + sayUnit(o.unit) : '') + ' ' + HAPPENED[what] + '.*',
    q ? '"' + q.replace(/^["“]|["”]$/g, '') + '"' : '',
    o.call && !o.answeredAt ? 'They told us on a call' + (o.saidAt ? ' at ' + o.saidAt : '') + '. Is someone on it?' : o.unread ? "I couldn't open the conversation just now, so please check whether someone has already answered." : o.answeredAt ? 'We answered at ' + o.answeredAt + ", but the guest hasn't said it's sorted." : "Nobody has answered yet. Who's calling them?",
    '<' + o.link + '|Open the conversation>',
  ].filter(Boolean).join('\n')
}

// ── A clean that moved because the guest extended ──────────────────────────────────────────────────────────────────

export function extensionText(o: { unit: string; from: string; to: string; cleaners: string[]; removed: boolean }): string {
  const who = list(o.cleaners)
  const many = o.cleaners.length > 1
  return '*' + sayUnit(o.unit) + '*: the guest is staying longer, so the clean moves from ' + o.from + ' to ' + o.to + '. '
    + (!who ? 'It needs a cleaner for ' + o.to + '.' : o.removed ? who + (many ? ' are' : ' is') + ' off it for ' + o.from + '. Who can take it on ' + o.to + '?' : "I couldn't take " + who + ' off it in Breezeway. Can someone do that by hand?')
}

// ── Jon's check-in DM ──────────────────────────────────────────────────────────────────────────────────────────────

const strip = (s: string) => String(s || '').replace(/^(?:[\u2190-\u2BFF\u2600-\u27BF\uFE0F]|[\uD800-\uDFFF]|\s)+/, '').trim()
/** A stored line ("Miami: ⚡ 17WEST - 403 - 3BR: not started, guest at 4 PM") the way a person would say it. */
export function sayLine(raw: string): string {
  const m = /^([A-Za-z0-9 ]{3,12}):\s+([\s\S]*)$/.exec(String(raw || '').replace(/_/g, '').trim())
  const market = m ? m[1] : '', rest = strip(m ? m[2] : raw)
  let x = /^(.+?): not started(?:, would finish (.+?))?(?:, guest at (.+))?$/.exec(rest)
  if (x) return sayUnit(x[1]) + " hasn't been started" + (x[3] ? ', guests at ' + x[3] : '') + (x[2] ? '. Started now, it would finish around ' + x[2] : '') + '.'
  x = /^(.+?): projected finish (.+?)(?:, guest at (.+))?$/.exec(rest)
  if (x) return sayUnit(x[1]) + ' should finish around ' + x[2] + (x[3] ? ', guests at ' + x[3] : '') + '.'
  x = /^(.+?): ((?:\d+ h ?)?(?:\d+ m)?) over standard$/.exec(rest)
  if (x) return 'The clean at ' + sayUnit(x[1]) + ' is running ' + x[2].trim() + ' over.'
  x = /^(.+?): on pace for ([\d.]+) h vs ([\d.]+) h KPI.*?(?:Why: (.+))?$/.exec(rest)
  if (x) return x[1] + (market ? ' (' + market + ')' : '') + ' is heading for ' + x[2] + ' hours against ' + x[3] + ' planned' + (x[4] ? ': ' + x[4].replace(/\s*\(11 AM\)/, '') : '') + '.'
  x = /^(.+?): overtime watch, ([\d.]+) h so far this week, projected ([\d.]+) h.*$/.exec(rest)
  if (x) return x[1] + (market ? ' (' + market + ')' : '') + ' is heading for ' + Math.round(Number(x[3])) + ' hours this week.'
  x = /^Team: ([\d.]+) h left \/ ([\d.]+) h capacity \((\d+)%\)(?:.*?moving (\d+) cleans?)?$/.exec(rest)
  if (x) return (market || 'The team') + ' has more cleaning than people: ' + x[1] + ' hours of work, ' + x[2] + ' hours of crew' + (x[4] ? '. Moving ' + count(Number(x[4])) + ' ' + plural(Number(x[4]), 'clean', 'cleans') + ' would fix it' : '') + '.'
  return (market && !rest.startsWith(market) ? market + ': ' : '') + rest
}

export function checkinText(o: { hour: string; lines: string[]; more: number; settled: number; boardUrl?: string }): string {
  const n = o.lines.length
  if (!n) return ''
  const done = o.settled ? ' ' + cap(count(o.settled)) + ' I was going to raise ' + plural(o.settled, 'is', 'are') + ' already handled.' : ''
  return [
    (n === 1 ? 'One thing' : cap(count(n)) + ' things') + ' to look at, as of ' + o.hour + '.' + done, '',
    ...o.lines.map(l => '• ' + sayLine(l).replace(/\s*\n\s*/g, ' ').slice(0, 240)),
    o.more ? '\n' + (o.boardUrl ? '<' + o.boardUrl + '|The board>' : 'The board') + ' has ' + o.more + ' smaller ' + plural(o.more, 'one', 'ones') + '.' : '',
  ].filter((l, i) => l !== '' || i === 1).join('\n').trim()
}

// ── Owners arriving ────────────────────────────────────────────────────────────────────────────────────────────────

export type OwnerLine = { unit: string; owner: string; time: string | null; clean: string; missing: string[]; noCode: boolean; confirmUrl: string }
export function ownersText(o: { items: OwnerLine[]; tags: string[] }): string {
  const one = o.items.length === 1
  const row = (x: OwnerLine) => {
    const facts = [
      x.clean === 'done' ? 'The unit is ready.' : x.clean === 'in progress' ? 'The clean is under way.' : x.clean === 'not started' ? "The clean hasn't been started." : '',
      x.missing.length ? "I don't see that we sent " + list(x.missing) + '.' : '', x.noCode ? 'There is no door code on file.' : '',
    ].filter(Boolean).join(' ')
    return '*' + x.owner + '* (owner) arrives at ' + sayUnit(x.unit) + ' at ' + sayTime(x.time || '4:00 PM') + '. ' + facts + ' <' + x.confirmUrl + '|Tap here once they have everything>.'
  }
  const ask = (o.tags.length ? o.tags.join(' ') + ' can' : 'Can') + ' one of you check with ' + (one ? 'them' : 'each of them') + ' now? If it went by text or a call, just tap the link.'
  return one ? row(o.items[0]) + '\n' + ask : [...o.items.map(x => '• ' + row(x)), '', ask].join('\n')
}
