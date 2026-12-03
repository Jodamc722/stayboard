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
export type LetterWalk = {
  programName: string; place: string; scheduledDate: string; finishedBy: string
  /** The day the walk was finished (YYYY-MM-DD). Empty when nobody finished it: the letter then names no day. */
  walkedOn?: string
  items: LetterItem[]
  carried?: { action: string; note: string; photos: string[]; date: string }[]
  /** Filed from a walk nobody marked finished: the letter is the same, the reviewers are told. */
  unfinished?: boolean
}
export type LetterSign = { first: string; lines: string[] }
export type LetterOpts = { greeting?: string; link?: string; sign?: LetterSign; sample?: boolean }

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

export type LetterLine = { title: string; text: string; photos: string[]; hasNote: boolean; section: string }
export type LetterParts = {
  attention: LetterLine[]; noted: LetterLine[]; followUp: string[]
  carried: { title: string; note: string; photos: string[]; date: string }[]
  /** Lines answered YES with nothing to add, and the sections they sit in. */
  clean: number; sections: string[]
  answered: number; unanswered: number; photos: number
}

/** The walk, sorted into what the letter says. */
export function letterParts(w: LetterWalk): LetterParts {
  const items = inRouteOrder(Array.isArray(w.items) ? w.items : [])
  const body = items.filter(x => !isCloseOut(x.section))
  const line = (x: LetterItem, issue: boolean): LetterLine => {
    const note = str(x.note)
    const whole = str(x.action).replace(/\?+$/, '')
    // An issue nobody described still has to be said, and said as what it is: a line marked NO. With
    // a colon the line splits into what it is about and the test; without one the whole line is both.
    const bare = issue && !note
    const split = whole.indexOf(':') > 0
    return {
      title: bare && !split ? whole.replace(/[.\s]+$/, '').slice(0, 160) : itemTitle(x.action), section: str(x.section), photos: (x.photos || []).slice(0, 3), hasNote: !!note,
      text: note || (bare ? 'Marked as an issue on the walk.' + (split ? ' The check was: ' + itemCheck(x.action).replace(/[.\s]+$/, '') + '.' : '') : ''),
    }
  }
  const attention = body.filter(x => x.state === 'issue').map(x => line(x, true))
  const noted = body.filter(x => x.state === 'pass' && str(x.note)).map(x => line(x, false))
  const cleanItems = body.filter(x => x.state === 'pass' && !str(x.note))
  const sections: string[] = []
  for (const x of cleanItems) { const s = str(x.section).replace(/^\d+\.\s*/, ''); if (s && sections.indexOf(s) < 0) sections.push(s) }
  return {
    attention, noted,
    followUp: items.filter(x => isCloseOut(x.section) && str(x.note)).map(x => str(x.note)),
    carried: (w.carried || []).map(c => ({ title: itemTitle(c.action), note: str(c.note), photos: (c.photos || []).slice(0, 3), date: c.date })),
    clean: cleanItems.length, sections,
    answered: items.filter(x => x.state !== 'open').length, unanswered: items.filter(x => x.state === 'open').length,
    photos: items.reduce((n, x) => n + (x.photos || []).length, 0),
  }
}

/** "Harbor House, exterior walk, week of November 30 (with photos)": the letter is the week's, whatever day the walk was done. */
export function letterSubject(w: LetterWalk): string {
  const p = letterParts(w)
  const what = str(w.place).toLowerCase() === str(w.programName).toLowerCase() ? '' : str(w.place).toLowerCase()
  const week = longDay(weekStart(str(w.walkedOn) || str(w.scheduledDate)))
  return [str(w.programName), what, week ? 'week of ' + week : ''].filter(Boolean).join(', ') + (p.photos ? ' (with photos)' : '')
}

/** What the people approving the draft should look at before it goes: said to them, never to the owners. */
export function reviewFlags(w: LetterWalk): string[] {
  const p = letterParts(w)
  const out: string[] = []
  const bare = p.attention.filter(x => !x.hasNote).length
  const noPhoto = p.attention.filter(x => !x.photos.length).length
  if (w.unfinished) out.push('The walk was not marked finished in Breezeway: ' + p.answered + ' line' + (p.answered === 1 ? '' : 's') + ' answered' + (p.unanswered ? ', ' + p.unanswered + ' left blank' : '') + '.')
  if (bare) out.push(bare + ' issue' + (bare === 1 ? ' has' : 's have') + ' no note: say what was found before it goes.')
  if (noPhoto) out.push(noPhoto + ' issue' + (noPhoto === 1 ? ' has' : 's have') + ' no photo.')
  if (!p.attention.length && !p.noted.length) out.push('Nothing was marked as an issue and no notes were left.')
  return out
}

const FONT = 'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1c1c1a'
const H2 = 'font-size:15px;margin:20px 0 6px'
const thumbs = (urls: string[]) => urls.length ? `<div style="margin:6px 0 2px">${urls.map(u => `<a href="${esc(u)}"><img src="${esc(thumbUrl(u))}" alt="" width="160" height="120" style="width:160px;height:120px;object-fit:cover;border-radius:8px;margin:0 6px 6px 0;border:1px solid #e6e4df"></a>`).join('')}</div>` : ''
const listItem = (l: { title: string; text: string; photos: string[] }, extra = '') =>
  `<li style="margin:0 0 10px"><b>${esc(l.title)}.</b>${l.text ? ' ' + esc(l.text) : ''}${extra}${thumbs(l.photos)}</li>`

/** The letter as HTML, ready to sit in a mailbox as a draft. */
export function letterHtml(w: LetterWalk, opts: LetterOpts = {}): string {
  const p = letterParts(w)
  const day = longDay(str(w.walkedOn), true)
  const what = str(w.place) && str(w.place).toLowerCase() !== str(w.programName).toLowerCase() ? str(w.place).toLowerCase() + ' for ' + str(w.programName) : str(w.programName) + ' walk'
  const who = str(opts.greeting)
  const sign = opts.sign
  const quiet = !p.attention.length && !p.noted.length
  const parts: string[] = []
  if (opts.sample) parts.push(`<p style="margin:0 0 12px;padding:8px 12px;border-radius:8px;background:#f9eeda;color:#633806;font-size:13px"><b>SAMPLE.</b> This is what ownership receives after a walk. The answers below are illustrative; the real ones come from the walk in the field app.</p>`)
  parts.push(`<p style="margin:0 0 10px">${who ? 'Hi ' + esc(who) : 'Hello'},</p>`)
  parts.push(`<p style="margin:0 0 6px">Here is this week&rsquo;s ${esc(what)}${day ? ', walked on ' + esc(day) : ''}${str(w.finishedBy) ? ' by ' + esc(w.finishedBy) : ''}${p.photos ? ', with photos' : ''}.</p>`)
  if (p.attention.length) parts.push(`<h2 style="${H2}">Needs attention</h2><ol style="margin:0;padding-left:22px">${p.attention.map(l => listItem(l)).join('')}</ol>`)
  else parts.push(`<p style="margin:10px 0 0">Nothing on this walk was marked as needing attention.</p>`)
  if (p.noted.length) parts.push(`<h2 style="${H2}">Also noted on the walk</h2><ul style="margin:0;padding-left:22px">${p.noted.map(l => listItem(l)).join('')}</ul>`)
  if (p.carried.length) parts.push(`<h2 style="${H2}">Still open from earlier walks</h2><ul style="margin:0;padding-left:22px">${p.carried.map(c => listItem({ title: c.title, text: c.note, photos: c.photos }, ` <span style="color:#6b6a66">Open since ${esc(longDay(c.date))}.</span>`)).join('')}</ul>`)
  if (p.followUp.length) parts.push(`<h2 style="${H2}">Repairs and follow-up</h2><ul style="margin:0;padding-left:22px">${p.followUp.map(t => `<li style="margin:0 0 6px">${esc(t)}</li>`).join('')}</ul>`)
  if (p.clean) parts.push(`<p style="margin:16px 0 0">${quiet ? 'All' : 'The other'} ${p.clean} check${p.clean === 1 ? '' : 's'} ${quiet ? '' : 'on the walk '}${p.clean === 1 ? 'was' : 'were'} in good order${p.sections.length ? ': ' + esc(p.sections.join(', ').toLowerCase()) : ''}.</p>`)
  if (opts.link) parts.push(`<p style="margin:12px 0 0"><a href="${esc(opts.link)}" style="color:#185fa5">The full walk, line by line with every photo</a></p>`)
  if (p.attention.length || p.carried.length) parts.push(`<p style="margin:16px 0 0">Please let us know which of these you would like us to handle, and we will schedule accordingly.</p>`)
  parts.push(`<p style="margin:16px 0 0">Thank you,<br>${esc(sign ? sign.first : 'Stay Hospitality')}</p>`)
  if (sign && sign.lines.length) parts.push(`<p style="margin:14px 0 0;font-size:13px;color:#4a4946;line-height:1.45">${sign.lines.map((l, i) => (i === 0 ? '<b>' + esc(l) + '</b>' : esc(l))).join('<br>')}</p>`)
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
