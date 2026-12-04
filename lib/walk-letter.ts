// THE OWNER LETTER FOR A WALK (Jon, 2026-12-03: "For the Eden inspection please just take it from
// that one inspection that we created and generate the email each week"). Pure, so plain node can
// test it (lib/__tests__/walk-letter.test.mjs).
//
// The owners of a building get one email a week, and it is written from ONE thing: the walk itself.
// Every line here comes off the checklist the walker filled in. A line answered NO is something
// that needs attention; a line answered YES with a note is something the walker wanted said; the
// close-out lines are the walker's own follow-up. Nothing is added from any other task, chat or
// earlier email, so a reader can hold the letter against the walk and find every sentence.
//
// The shape is the letter Jon sends by hand (2026-11-30, "Eden, exterior check"): a greeting, a
// numbered "Needs attention" list with photos, what is still open, a closing ask, his signature.
// It is drafted, never sent: lib/walk-reports puts it in the mailbox as a draft for approval.

export type LetterItem = { section: string; action: string; response?: string; note: string; photos: string[]; state: 'pass' | 'issue' | 'open' }
export type LetterSign = { first: string; lines: string[] }

const str = (v: unknown) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim()
const esc = (s: unknown) => str(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** "2026-12-01" → "December 1". '' when it is not a date. */
export function longDay(ymd: string, weekday = false): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(ymd))
  if (!m) return ''
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12))
  if (isNaN(d.getTime())) return ''
  return (weekday ? WEEKDAYS[d.getUTCDay()] + ', ' : '') + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate()
}

/** The close-out section is the walker talking about the walk, not a part of the building. */
export const isCloseOut = (section: unknown) => /close.?out/i.test(str(section))

/**
 * What a checklist line is about, as a few words: "Rooftop condensers (from a safe vantage):
 * running, no rattle…" is "Rooftop condensers". A line with no colon is cut where the test starts
 * ("… sound, no stains below the sleeves"), and anything in brackets is an instruction to the walker.
 */
export function itemTitle(action: unknown): string {
  const a = str(action).replace(/\?+$/, '')
  if (!a) return ''
  let cut = a.length
  for (const mark of [':', ', no ', ' sound', ' intact', ' working']) { const i = a.indexOf(mark); if (i > 0 && i < cut) cut = i }
  let head = a.slice(0, cut).replace(/\s*\([^)]*\)/g, '').replace(/[\s,;.]+$/, '').trim()
  if (head.length > 80) head = head.slice(0, 80).replace(/\s+\S*$/, '')
  return head || a.slice(0, 80)
}
/** The test a line states, after its title: "running, no rattle or vibration, pads level…". */
export function itemCheck(action: unknown): string {
  const a = str(action).replace(/\?+$/, '')
  const i = a.indexOf(':')
  return i > 0 ? a.slice(i + 1).trim() : a
}

/**
 * A Breezeway photo as a small picture for the letter: their image address cuts it to size, so a
 * letter with fifteen photos does not make a mail program fetch fifteen full-size ones. The link
 * around it still opens the photo itself. Any other address is used as it is.
 */
export function thumbUrl(url: unknown): string {
  const m = /^https:\/\/s3\.amazonaws\.com\/brzw-photos\/([A-Za-z0-9._-]+)$/.exec(str(url))
  return m ? 'https://images.breezeway.io/320x240xfill/brzw-photos/' + m[1] : str(url)
}

/** Route order: the sections are numbered ("1. Street front", "2. Front building"), and Breezeway hands the lines back in no order. */
export function inRouteOrder<T extends { section: string }>(items: T[]): T[] {
  const n = (x: T) => { const m = /^\s*(\d+)/.exec(str(x.section)); return m ? Number(m[1]) : 9999 }
  return items.map((x, i) => ({ x, i })).sort((a, b) => n(a.x) - n(b.x) || a.i - b.i).map(o => o.x)
}

// ── the letter ───────────────────────────────────────────────────────────────────────────────────
// (Jon, 2026-12-04: "I don't understand the issues at all. Can we make it clean and easy to
// understand.") The first letter printed the checklist's own lines, and a checklist line is written
// for the walker. Now every flagged line is first put into plain words as an ITEM (a short title and
// a sentence: lib/walk-issues-rules), and the letter is written from the items: what is new this
// week, what is still open and where it stands, what was fixed, and one line for everything that
// passed. The same items are the live page the letter links to.
export type LetterIssue = { title: string; detail: string; photos: string[]; since?: string; status?: string; note?: string; unsure?: boolean }
export type Letter = {
  programName: string; place: string; scheduledDate: string
  /** The day the walk was finished (YYYY-MM-DD). Empty when nobody finished it: the letter then names no day. */
  walkedOn?: string
  /** Found on this walk. */
  fresh: LetterIssue[]
  /** Reported before and not done yet. */
  open: LetterIssue[]
  /** Done since the last letter, and what the walker said was put right. */
  fixed: { title: string; detail?: string; on?: string }[]
  clean: number; sections: string[]
  unfinished?: boolean; answered?: number; unanswered?: number
  /** Who put the lines into plain words: 'ai', or 'own words' (and why) when the lines spoke for themselves. */
  writer?: string; writerWhy?: string
}
export type LetterOpts = { greeting?: string; listLink?: string; walkLink?: string; sign?: LetterSign; sample?: boolean }

/** What passed with nothing to add, and how much of the walk was answered. */
export function goodOrder(items: LetterItem[]): { clean: number; sections: string[]; answered: number; unanswered: number } {
  const all = inRouteOrder(Array.isArray(items) ? items : [])
  const cleanItems = all.filter(x => !isCloseOut(x.section) && x.state === 'pass' && !str(x.note))
  const sections: string[] = []
  for (const x of cleanItems) { const sec = str(x.section).replace(/^\d+\.\s*/, ''); if (sec && sections.indexOf(sec) < 0) sections.push(sec) }
  return { clean: cleanItems.length, sections, answered: all.filter(x => x.state !== 'open').length, unanswered: all.filter(x => x.state === 'open').length }
}

/** "Harbor House, exterior walk, week of November 30": the letter is the week's, whatever day the walk was done. */
export function letterSubject(l: Pick<Letter, 'programName' | 'place' | 'scheduledDate' | 'walkedOn'>): string {
  const what = str(l.place).toLowerCase() === str(l.programName).toLowerCase() ? '' : str(l.place).toLowerCase()
  const week = longDay(weekStart(str(l.walkedOn) || str(l.scheduledDate)))
  return [str(l.programName), what, week ? 'week of ' + week : ''].filter(Boolean).join(', ')
}

/** What the people approving the draft should look at before it goes: said to them, never to the owners. */
export function reviewFlags(l: Letter): string[] {
  const out: string[] = []
  const guess = l.fresh.filter(x => x.unsure).length
  if (l.unfinished) out.push('The walk was not marked finished in Breezeway: ' + (l.answered || 0) + ' line' + (l.answered === 1 ? '' : 's') + ' answered' + (l.unanswered ? ', ' + l.unanswered + ' left blank' : '') + '.')
  if (l.writer && l.writer !== 'ai') out.push('The items are in the checklist\'s own words' + (l.writerWhy ? ' (' + l.writerWhy + ')' : '') + ': reword them before it goes.')
  else if (guess) out.push(guess + ' new item' + (guess === 1 ? ' is' : 's are') + ' a best guess from the photos, because the walker left no note: check the wording.')
  if (!l.fresh.length && !l.open.length) out.push('Nothing is new and nothing is open.')
  return out
}

const FONT = 'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1c1c1a'
const H2 = 'font-size:15px;margin:22px 0 8px'
const MUTED = 'color:#6b6a66'
const thumbs = (urls: string[]) => urls.length ? `<div style="margin:6px 0 2px">${urls.map(u => `<a href="${esc(u)}"><img src="${esc(thumbUrl(u))}" alt="" width="160" height="120" style="width:160px;height:120px;object-fit:cover;border-radius:8px;margin:0 6px 6px 0;border:1px solid #e6e4df"></a>`).join('')}</div>` : ''
const stop = (t: string) => (/[.!?]$/.test(t) ? t : t + '.')

/** The letter as HTML, ready to sit in a mailbox as a draft. */
export function letterHtml(l: Letter, opts: LetterOpts = {}): string {
  const day = longDay(str(l.walkedOn), true)
  const what = str(l.place) && str(l.place).toLowerCase() !== str(l.programName).toLowerCase() ? str(l.place).toLowerCase() + ' for ' + str(l.programName) : str(l.programName) + ' walk'
  const who = str(opts.greeting)
  const sign = opts.sign
  const parts: string[] = []
  if (opts.sample) parts.push(`<p style="margin:0 0 12px;padding:8px 12px;border-radius:8px;background:#f9eeda;color:#633806;font-size:13px"><b>SAMPLE.</b> This is what ownership receives after a walk. The answers below are illustrative; the real ones come from the walk in the field app.</p>`)
  parts.push(`<p style="margin:0 0 10px">${who ? 'Hi ' + esc(who) : 'Hello'},</p>`)
  parts.push(`<p style="margin:0">Here is this week&rsquo;s ${esc(what)}${day ? ', walked on ' + esc(day) : ''}.</p>`)
  if (l.fresh.length) parts.push(`<h2 style="${H2}">New this week</h2><ol style="margin:0;padding-left:22px">${l.fresh.map(x => `<li style="margin:0 0 12px"><b>${esc(stop(x.title))}</b>${x.detail ? ' ' + esc(stop(x.detail)) : ''}${thumbs(x.photos.slice(0, 2))}</li>`).join('')}</ol>`)
  else parts.push(`<p style="margin:12px 0 0">Nothing new came up on this week&rsquo;s walk.</p>`)
  if (l.open.length) parts.push(`<h2 style="${H2}">Still open</h2><ul style="margin:0;padding-left:22px">${l.open.map(x => {
    const where = [x.status && x.status !== 'Open' ? x.status : '', x.note].filter(Boolean).join('. ')
    return `<li style="margin:0 0 6px"><b>${esc(stop(x.title))}</b>${where ? ' ' + esc(stop(where)) : ''}${x.since ? ` <span style="${MUTED}">Reported ${esc(longDay(x.since))}.</span>` : ''}</li>`
  }).join('')}</ul>`)
  if (l.fixed.length) parts.push(`<h2 style="${H2}">Fixed</h2><ul style="margin:0;padding-left:22px">${l.fixed.map(x => `<li style="margin:0 0 6px"><b>${esc(stop(x.title))}</b>${x.detail ? ' ' + esc(stop(x.detail)) : ''}${x.on ? ` <span style="${MUTED}">${esc(longDay(x.on))}.</span>` : ''}</li>`).join('')}</ul>`)
  if (l.clean) parts.push(`<p style="margin:18px 0 0">${l.fresh.length ? 'Everything else' : 'Everything'} we checked was in good order${l.sections.length ? ': ' + esc(l.sections.join(', ').toLowerCase()) : ''}.</p>`)
  if (opts.listLink) parts.push(`<p style="margin:14px 0 0">Every open item and where it stands, kept up to date between these emails: <a href="${esc(opts.listLink)}" style="color:#185fa5">${esc(l.programName)} open items</a></p>`)
  if (l.fresh.length || l.open.length) parts.push(`<p style="margin:14px 0 0">Please let us know which of these you would like us to handle, and we will schedule accordingly.</p>`)
  parts.push(`<p style="margin:16px 0 0">Thank you,<br>${esc(sign ? sign.first : 'Stay Hospitality')}</p>`)
  if (sign && sign.lines.length) parts.push(`<p style="margin:14px 0 0;font-size:13px;color:#4a4946;line-height:1.45">${sign.lines.map((x, i) => (i === 0 ? '<b>' + esc(x) + '</b>' : esc(x))).join('<br>')}</p>`)
  if (opts.walkLink) parts.push(`<p style="margin:14px 0 0;font-size:12px"><a href="${esc(opts.walkLink)}" style="${MUTED}">The full walk, line by line with every photo</a></p>`)
  return `<div style="${FONT};max-width:640px;font-size:14px;line-height:1.55">${parts.join('\n')}</div>`
}

// ── the week a walk belongs to ───────────────────────────────────────────────────────────────────
const shift = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
/** The Monday of the week a day sits in. */
export function weekStart(ymd: string): string {
  const d = new Date(ymd + 'T12:00:00Z')
  if (isNaN(d.getTime())) return ymd
  return shift(ymd, -((d.getUTCDay() + 6) % 7))
}
/** Days a walk may sit unfinished after its day before the week is called: Monday's walk is looked at on Wednesday. */
export const GRACE_DAYS = 2
/** Lines a walk nobody finished must have answered before a letter is drafted from it as it stands. */
export const MIN_ANSWERED = 5
/**
 * The day this week's walk was due, when the place walks on fixed weekdays: the first of its days in
 * the week of `today`. '' when the place has no fixed day (an "N days after it is done" clock, or none).
 */
export function dueThisWeek(days: number[], today: string): string {
  const set = Array.from(new Set((Array.isArray(days) ? days : []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6)))
  if (!set.length || set.length === 7) return ''
  const mon = weekStart(today)
  for (let i = 0; i < 7; i++) { const d = shift(mon, i); if (set.indexOf(new Date(d + 'T12:00:00Z').getUTCDay()) >= 0) return d }
  return ''
}
/** What the weekly check should do today for one place. */
export function weekVerdict(a: { days: number[]; today: string; filedThisWeek: boolean; answered: number; alreadyNoted: boolean }): 'nothing' | 'file' | 'note' {
  if (a.filedThisWeek) return 'nothing'
  const due = dueThisWeek(a.days, a.today)
  if (!due || a.today < shift(due, GRACE_DAYS)) return 'nothing'
  if (a.answered >= MIN_ANSWERED) return 'file'
  return a.alreadyNoted ? 'nothing' : 'note'
}

/**
 * A walk somebody made by hand from the program's checklist carries the template's name, not the
 * program's title ("Eden Walk Weekly 1.0", where the program files "Eden: Exterior walk"). It is
 * the same walk. The template name without its version, and the name without a cadence word, is
 * what is matched: "Eden Walk 1.0" and "Eden Walk Weekly 1.0" are both "eden walk".
 */
export function templateStem(name: unknown): string {
  return str(name).toLowerCase().replace(/\bv?\d+(\.\d+)*\s*$/, '').replace(/\b(daily|weekly|monthly)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()
}
export function namedForTemplate(taskName: unknown, templateName: unknown): boolean {
  const stem = templateStem(templateName)
  if (stem.split(' ').filter(Boolean).length < 2) return false
  return templateStem(taskName) === stem
}
