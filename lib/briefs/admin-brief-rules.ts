// THE ADMIN MORNING, REBUILT (Jon, 2026-12-31: "looks terrible… it's not to our new Stay Hospitality theme, and
// I'm not sure the information is super helpful or useful"). The old email was counts: "Vrbo · failed 15",
// "185 open", the same review to dispute ten mornings running, a league table. Nobody could act on it.
//
// Now it is a to-do list. Every item names the unit, says what happened, the next step and whose it is. What
// has been waiting for weeks sits in one table below, worst first, and yesterday's work is three numbers at
// the end. A thing that is not work today is not in the email.
//
// Pure: facts in, email out (type-only imports), so the sample, the tests and the 7:01 send draw the same thing.
// lib/briefs/admin-desk.ts gathers the facts.

export type OffUnit = {
  id: string; unit: string; channel: 'airbnb2' | 'bookingCom' | 'homeaway2' | 'expedia'
  verdict: 'delisted' | 'suspended' | 'failed' | 'disconnected'
  /** Eastern date the channel check first saw it, or null. */
  since: string | null
  /** Nights with a booking in the next 14; null when not known. */
  booked14: number | null
  /** The whole apartment sold alongside its halves: its halves carry the news, so it is not listed again. */
  combined?: boolean
  /** Has it ever taken a booking? A unit that never has is still being set up, not "stopped selling". */
  sold: boolean
}
export type LowReply = { id: string; unit: string; channel: string; score: string; date: string; quote: string; draft: 'none' | 'ready' | 'held' }
/** A review, any score, where a guest reports being hurt or a serious matter: nobody answers it from a to-do list. */
export type HoldReply = { id: string; unit: string; channel: string; score: string; date: string }
export type ClaimDue = { id: string; unit: string; channel: string; what: string; deadline: string; receipt: boolean; approved: boolean }
export type NoFeeStay = { unit: string; guest: string; checkIn: string; checkOut: string; channel: string }
export type Dispute = { id: string; unit: string; score: string; channel: string; date: string; ground: string; quote: string; evidence: string }
export type AdminFacts = {
  today: string            // YYYY-MM-DD, Eastern
  site: string
  off: OffUnit[]
  noCleaningFee: string[]
  lowReplies: LowReply[]
  holdReplies: HoldReply[]
  otherReplies: number
  claims: ClaimDue[]
  /** Paid by the channel according to the board, nobody has confirmed the money arrived. */
  claimsUnconfirmed: { n: number; total: number; oldest: string | null }
  noFeeStays: NoFeeStay[]
  statementMonth: string   // "December"
  statementKey?: string    // "2026-12": the Owner audit page opens on this month
  disputes: Dispute[]
  refresh: { next: { unit: string; booked14: number | null }[]; never: number; due: number }
  done: { label: string; value: string }[]
  /** Parts that could not be read this morning: said out loud, never shown as "nothing to do". */
  unread: string[]
}
export type Who = { listings: string; reviews: string; claims: string; statements: string }
// Jon, 2026-12-15: listing items go to Bernadette, claims stay with Suleman. app_settings 'admin_brief' { who } overrides.
export const WHO: Who = { listings: 'Bernadette', reviews: 'Bernadette', claims: 'Suleman', statements: '' }

/** Words that mean a person looks before anyone replies or asks for a removal. Wide on purpose: a wrong hold costs a day. */
export const needsHold = (text: string) => /\b(broken glass|(piece|shard)s? of glass|stepped on|bleed(ing)?|blood|injur(y|ed|ies)|got hurt|hurt (my|his|her|our|their)|hospital|emergency room|ambulance|burn(ed|t) (my|his|her|our|their)|electrocuted|slipped|fell (down|off|through)|needles?|syringes?|police|lawyers?|attorneys?|lawsuit|sue|suing|hidden camera|discriminat\w*|racis[tm]|assault\w*|carbon monoxide|gas leak)\b/i.test(text)

/** Guests and staff do type door codes into reviews and claims, and an email sits in mailboxes for years: every
 *  piece of free text goes through `mask` before it is drawn (whole, so clipping cannot hide the word "code"). */
export const maskFacts = (f: AdminFacts, mask: (s: string) => string): AdminFacts => ({
  ...f,
  lowReplies: f.lowReplies.map(r => ({ ...r, quote: mask(r.quote) })),
  claims: f.claims.map(c => ({ ...c, what: mask(c.what) })),
  disputes: f.disputes.map(d => ({ ...d, ground: mask(d.ground), quote: mask(d.quote), evidence: mask(d.evidence) })),
})

export type Todo = { title: string; why: string; next: string; who: string; isNew: boolean; link: { label: string; path: string }; quote?: string }

const DAY = 86400000
const at = (ymd: string) => Date.parse(ymd.slice(0, 10) + 'T12:00:00Z')
export const daysBetween = (from: string, to: string) => Math.round((at(to) - at(from)) / DAY)
export const addDays = (ymd: string, n: number) => new Date(at(ymd) + n * DAY).toISOString().slice(0, 10)
const fmt = (ymd: string, o: Intl.DateTimeFormatOptions) => new Date(at(ymd)).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' })
const md = (ymd: string) => fmt(ymd, { month: 'short', day: 'numeric' })
const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
const word = (n: number) => WORDS[n] || String(n)
export const listOf = (xs: string[], max = 4) => {
  const shown = xs.slice(0, max), rest = xs.length - shown.length
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}
const CH: Record<string, string> = { airbnb2: 'Airbnb', bookingCom: 'Booking.com', homeaway2: 'Vrbo', expedia: 'Expedia' }
const PROBLEM: Record<string, string> = { delisted: 'Removed', suspended: 'Suspended', failed: 'Failing', disconnected: 'Disconnected' }
const LONG: Record<string, string> = { delisted: 'page removed', suspended: 'suspended', failed: 'connection failing', disconnected: 'disconnected' }
const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); if (t.length <= n) return t; const c = t.slice(0, n); return c.slice(0, Math.max(c.lastIndexOf(' '), n - 20)).replace(/[\s,;:.]+$/, '') + '…' }
/** The month whose folios need fixing. Through the 10th that is last month until every statement is signed off, and
 *  also while Guesty has not made its statements yet (the first days): that is when a fix still counts. The Owner
 *  audit page moves on to the new month then, and on Jan 1 2027 the email dropped two open December folios with it. */
export const prepMonth = (today: string, pagePick: string, prev: { month: string; statements: number; unsigned: boolean }) =>
  Number(today.slice(8, 10)) <= 10 && (prev.statements === 0 || prev.unsigned) ? prev.month : pagePick
/** "Rustic 16 - 1BR" reads "Rustic 16": the size is noise when the unit is named. */
export const plainUnit = (label: string) => label.replace(/\s+-\s+(\d+\s*(br|bd|b)\b.*|studio.*|stu\b.*|suite.*)$/i, '').trim()

/** New = the channel check first saw it yesterday or today. */
const isNewOff = (o: OffUnit, today: string) => !!o.since && daysBetween(o.since, today) <= 1

/** Today's work, in order: money lost today, deadlines, guests waiting, money to collect. */
export function todos(f: AdminFacts, who: Who = WHO): Todo[] {
  const out: Todo[] = []
  if (f.noCleaningFee.length) out.push({
    title: `Set a cleaning fee on ${listOf(f.noCleaningFee)}`, why: 'Guests are charged nothing for the clean on every booking until it is set.',
    next: 'Add the fee in Guesty, or mark it not needed on the Admin desk.', who: who.listings, isNew: false, link: { label: 'Open the Admin desk', path: '/admin' },
  })
  // One item per unit, however many channels dropped it.
  const fresh = new Map<string, OffUnit[]>()
  for (const o of f.off) if (o.sold && isNewOff(o, f.today)) fresh.set(o.id, [...(fresh.get(o.id) || []), o])
  for (const os of Array.from(fresh.values()).sort((a, b) => (a[0].booked14 ?? 99) - (b[0].booked14 ?? 99)).slice(0, 3)) {
    const o = os[0], gone = os.find(x => x.channel === 'airbnb2' && x.verdict !== 'failed')
    out.push({
      title: `${o.unit} dropped off ${listOf(os.map(x => CH[x.channel]))}`,
      why: os.map(x => `${CH[x.channel]}: ${LONG[x.verdict]} since ${md(x.since as string)}.`).join(' ') + nightsLine(o.booked14),
      // Jon, 2026-12-11: a removed Airbnb unit is fixed and reinstated, never listed again as a new one.
      next: gone ? 'Find the reason in the Airbnb account and ask for it back. Do not create a new listing.' : 'Reconnect it in Guesty and check the page is live.',
      who: who.listings, isNew: true, link: { label: 'Open Channels', path: `/channels?listing=${encodeURIComponent(o.id)}&problems=1` },
    })
  }
  const late = f.claims.filter(c => c.deadline < f.today), soon = f.claims.filter(c => c.deadline >= f.today && daysBetween(f.today, c.deadline) <= 3)
  for (const c of soon.slice(0, 3)) out.push({
    title: `File the ${c.unit} claim by ${c.deadline === f.today ? 'today' : md(c.deadline)}`, why: `${c.channel}. ${clip(c.what, 90)}`,
    // Jon, 2026-12-11: no claim without a real invoice and proof we paid it.
    next: !c.receipt ? 'It has no invoice yet. Add the real invoice and proof we paid it. Without both, do not file.' : c.approved ? 'File it with the channel.' : 'Get it approved, then file it.',
    who: who.claims, isNew: false, link: { label: 'Open Claims', path: '/claims' },
  })
  for (const h of f.holdReplies) out.push({
    title: `Do not reply yet to the ${h.score} review on ${h.unit}`, why: `${h.channel}, ${md(h.date)}. It needs a closer look first.`,
    next: 'Leave it as it is until Jon says how to answer. Do not message the guest about it or offer money.', who: who.reviews, isNew: false, link: { label: 'Open Reviews', path: '/reviews' },
  })
  if (f.lowReplies.length === 1) {
    const r = f.lowReplies[0]
    out.push({ title: `Answer the ${r.score} review on ${r.unit}`, why: `${r.channel}, ${md(r.date)}.`, quote: clip(r.quote, 260), next: replyNext(r.draft), who: who.reviews, isNew: false, link: { label: 'Open Reviews', path: '/reviews' } })
  } else if (f.lowReplies.length) out.push({
    title: `Answer ${count(f.lowReplies.length, 'low review')}`, why: f.lowReplies.slice(0, 5).map(r => `${r.unit} (${r.score} ${r.channel}, ${md(r.date)})`).join(', ') + (f.lowReplies.length > 5 ? ` and ${f.lowReplies.length - 5} more` : '') + '.',
    next: replyNext(f.lowReplies.some(r => r.draft === 'held') ? 'held' : f.lowReplies.every(r => r.draft === 'ready') ? 'ready' : 'none'), who: who.reviews, isNew: false, link: { label: 'Open Reviews', path: '/reviews' },
  })
  for (const d of f.disputes.slice(0, 2)) out.push({
    title: `Ask ${d.channel} to remove the ${d.score} review on ${d.unit}`, why: `${d.ground.replace(/\.$/, '')}.`, quote: clip(d.quote, 260),
    next: d.evidence ? `Attach: ${clip(d.evidence.replace(/\.$/, ''), 140)}.` : 'File the removal request.', who: who.reviews, isNew: false, link: { label: 'Open Reviews', path: '/reviews' },
  })
  if (f.noFeeStays.length) {
    const byUnit = Array.from(new Set(f.noFeeStays.map(s => s.unit)))
    out.push({
      title: `Add the cleaning fee to ${count(f.noFeeStays.length, 'stay')} at ${listOf(byUnit, 2)}`,
      why: f.noFeeStays.slice(0, 4).map(s => `${s.guest.split(/\s+/)[0] || 'Guest'}, ${md(s.checkIn)} to ${md(s.checkOut)} (${s.channel})`).join('; ') + (f.noFeeStays.length > 4 ? `; and ${f.noFeeStays.length - 4} more` : '') + '. The folio has no fees at all.',
      next: `Fix both folios before the ${f.statementMonth} statements go out.`.replace('both folios', f.noFeeStays.length === 1 ? 'the folio' : f.noFeeStays.length === 2 ? 'both folios' : 'the folios'),
      who: who.statements, isNew: false, link: { label: 'Open Owner audit', path: '/owner-audit' + (f.statementKey ? `?month=${f.statementKey}` : '') },
    })
  }
  if (late.length) out.push({
    title: `Close ${count(late.length, 'claim')} that missed the filing date`, why: late.slice(0, 4).map(c => `${c.unit} (${c.channel}, due ${md(c.deadline)})`).join(', ') + (late.length > 4 ? ` and ${late.length - 4} more` : '') + '.',
    next: 'Close it, or file only if the channel still accepts it and we have the real invoice.'.replace(/^Close it/, late.length === 1 ? 'Close it' : 'Close them').replace('accepts it', late.length === 1 ? 'accepts it' : 'accepts them'),
    who: who.claims, isNew: false, link: { label: 'Open Claims', path: '/claims' },
  })
  const u = f.claimsUnconfirmed
  if (u.n) out.push({
    title: `Confirm we received the money on ${count(u.n, 'claim')}`, why: `The board says the channels paid $${Math.round(u.total).toLocaleString('en-US')}, and nobody has marked it received.${u.oldest ? ` The oldest was filed ${md(u.oldest)}.` : ''}`,
    next: 'Match each one to a payout and close it. Start with the oldest.', who: who.claims, isNew: false, link: { label: 'Open Claims', path: '/claims' },
  })
  return out
}
const nightsLine = (n: number | null) => n == null ? '' : n === 0 ? ' Nothing booked in the next 14 nights.' : ` ${n} of the next 14 nights booked.`
const replyNext = (d: LowReply['draft']) => d === 'held' ? 'A reply is drafted. Check it against what happened, then get Jon\'s OK to post it.' : d === 'ready' ? 'A reply is drafted. Check it against what happened, then post it.' : 'Write the reply and post it.'

/** Off Airbnb for more than a day, emptiest calendar first. A unit in today's list is not repeated. */
export function stillOffAirbnb(f: AdminFacts): OffUnit[] {
  const fresh = new Set(f.off.filter(o => o.sold && isNewOff(o, f.today)).map(o => o.id))
  return f.off.filter(o => o.channel === 'airbnb2' && o.sold && !o.combined && !fresh.has(o.id))
    .sort((a, b) => (a.booked14 ?? 99) - (b.booked14 ?? 99) || String(a.since || '').localeCompare(String(b.since || '')) || a.unit.localeCompare(b.unit))
}
/** The other channels, one line each: the unit still sells on Airbnb, so it is a list and not a table. */
export function otherChannels(f: AdminFacts): { channel: string; units: string[]; oldest: string | null }[] {
  const fresh = new Set(f.off.filter(o => o.sold && isNewOff(o, f.today)).map(o => o.id))
  return (['homeaway2', 'bookingCom', 'expedia'] as const).map(ch => {
    const xs = f.off.filter(o => o.channel === ch && o.sold && !o.combined && !fresh.has(o.id))
    return { channel: CH[ch], units: xs.map(o => o.unit).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), oldest: xs.map(o => o.since || '').filter(Boolean).sort()[0] || null }
  }).filter(x => x.units.length)
}

// ── THE LOOK. The same shell as the Stay partner emails (lib/botanica-pacer-rules): the logo on navy, bold navy
// section names in normal case, sand tiles, a table with a navy rule. No tracked capitals, no gold.
const NAVY = '#0A175F', BUTTON = '#07185F', SAND = '#F3EADB', ON_NAVY = '#C9CFE6', PAPER = '#FBF7F4', RULE = '#E6E1D6', INK = '#142143', SLATE = '#6D7480'
const FONT = 'font-family:Arial,Helvetica,sans-serif;'
export const esc = (x: unknown) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const para = (h: string, mb = 24) => `<p style="margin:0 0 ${mb}px 0;${FONT}font-size:15px;line-height:1.6;color:${INK};">${h}</p>`
const head = (t: string, sub?: string) => `<p style="margin:0 0 ${sub ? 2 : 10}px 0;${FONT}font-size:17px;line-height:22px;font-weight:bold;color:${NAVY};">${esc(t)}</p>${sub ? `<p style="margin:0 0 10px 0;${FONT}font-size:13px;line-height:1.5;color:${SLATE};">${esc(sub)}</p>` : ''}`

export function buildAdminEmail(f: AdminFacts, who: Who = WHO): { subject: string; html: string; text: string; todo: number; fresh: number } {
  const link = (label: string, path: string) => `<a href="${esc(f.site + path)}" style="color:${NAVY};font-weight:bold;text-decoration:underline;">${esc(label)}</a>`
  const list = todos(f, who), fresh = list.filter(t => t.isNew).length
  const intro = !list.length ? (f.unread.length ? 'Nothing found to do today, but part of the check did not run (see the end).' : 'Good morning. Nothing needs you today.')
    : `Good morning. ${word(list.length)} ${list.length === 1 ? 'thing needs' : 'things need'} doing today${fresh ? `, ${fresh === list.length ? 'all' : word(fresh).toLowerCase()} new since yesterday` : ''}.`

  const items = list.map((t, i) => `<tr>
<td width="30" valign="top" style="padding:${i ? 16 : 4}px 0 16px 0;${i ? `border-top:1px solid ${RULE};` : ''}${FONT}font-size:17px;line-height:22px;font-weight:bold;color:${NAVY};">${i + 1}</td>
<td valign="top" style="padding:${i ? 16 : 4}px 0 16px 0;${i ? `border-top:1px solid ${RULE};` : ''}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td valign="top" style="${FONT}font-size:16px;line-height:22px;font-weight:bold;color:${INK};">${esc(t.title)}${t.isNew ? ` <span style="font-size:12px;line-height:16px;color:${NAVY};border:1px solid ${NAVY};border-radius:9px;padding:0 7px;white-space:nowrap;">New</span>` : ''}</td>${t.who ? `<td align="right" valign="top" style="padding-left:10px;white-space:nowrap;"><span style="display:inline-block;background:${SAND};border-radius:11px;padding:2px 10px;${FONT}font-size:13px;line-height:18px;font-weight:bold;color:${NAVY};">${esc(t.who)}</span></td>` : ''}</tr></table>
<div style="${FONT}font-size:14px;line-height:21px;color:${INK};padding-top:3px;">${esc(t.why)}</div>${t.quote ? `
<div style="${FONT}font-size:14px;line-height:21px;color:${SLATE};padding-top:3px;">“${esc(t.quote)}”</div>` : ''}
<div style="${FONT}font-size:14px;line-height:21px;color:${INK};padding-top:6px;"><strong style="color:${NAVY};">Next step:</strong> ${esc(t.next)} ${link(t.link.label, t.link.path)}</div>
</td></tr>`).join('')
  const todoHtml = list.length ? head('To do today') + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px 0;">${items}</table>` : ''

  const off = stillOffAirbnb(f), CAP = 10
  const cell = (h: string, i: number, extra = '') => `<td align="${i > 1 ? 'right' : 'left'}" valign="top" style="padding:9px ${i > 2 ? 0 : 6}px 9px ${i ? 6 : 0}px;border-bottom:1px solid ${RULE};${FONT}font-size:14px;line-height:20px;color:${INK};${extra}">${h}</td>`
  const th = ['Unit', 'Airbnb says', 'Off since', 'Booked, next 14 nights'].map((h, i) => `<td align="${i > 1 ? 'right' : 'left'}" valign="bottom" style="padding:8px ${i > 2 ? 0 : 6}px 8px ${i ? 6 : 0}px;border-bottom:2px solid ${NAVY};${FONT}font-size:13px;line-height:17px;font-weight:bold;color:${SLATE};">${h}</td>`).join('')
  const offRows = off.slice(0, CAP).map(o => `<tr>${cell(esc(o.unit), 0, 'font-weight:bold;')}${cell(esc(PROBLEM[o.verdict]), 1)}${cell(o.since ? esc(md(o.since)) : 'Not known', 2, 'white-space:nowrap;')}${cell(o.booked14 == null ? 'Not known' : String(o.booked14), 3, o.booked14 === 0 ? `font-weight:bold;color:${NAVY};` : '')}</tr>`).join('')
  const others = otherChannels(f)
  const otherHtml = others.map(o => para(`<strong>${esc(o.channel)} not working on ${count(o.units.length, 'unit')}:</strong> ${esc(listOf(o.units, 12))}.${o.oldest ? ` The longest has been down since ${esc(md(o.oldest))}.` : ''}`, 10)).join('')
  const offHtml = off.length || others.length ? head('Still off a channel', off.length ? 'These sold on Airbnb before and still do not. Emptiest calendar first.' : undefined)
    + (off.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px 0;"><tr>${th}</tr>${offRows}</table>${off.length > CAP ? para(`And ${off.length - CAP} more.`, 10) : ''}` : '')
    + otherHtml + para(link('Open Channels', '/channels?problems=1')) : ''

  const rf = f.refresh
  const refreshHtml = rf.next.length ? head('Listings to refresh next', 'Live units never optimized, emptiest calendar first.')
    + para(`<strong>${esc(listOf(rf.next.map(x => x.unit), 5))}.</strong> ${rf.never > rf.next.length ? `${rf.never} live units have never been done, and ${rf.due} more are due again.` : rf.due ? `After these, ${rf.due} are due again.` : ''}`) : ''

  // Only what was done: a row of zeros is not news.
  const done = f.done.filter(d => d.value !== '0').slice(0, 4)
  const doneHtml = done.length ? head('Done yesterday') + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px 0;"><tr>${done.map((d, i) => `${i ? '<td width="8" style="font-size:0;line-height:0;">&nbsp;</td>' : ''}<td bgcolor="${SAND}" align="center" valign="top" style="background:${SAND};border-radius:6px;padding:12px 8px;"><div style="${FONT}font-size:22px;line-height:26px;font-weight:bold;color:${NAVY};">${esc(d.value)}</div><div style="${FONT}font-size:12px;line-height:16px;color:${SLATE};padding-top:2px;">${esc(d.label)}</div></td>`).join('')}</tr></table>` : ''
  const otherReplies = f.otherReplies ? para(`${count(f.otherReplies, 'other review')} (4 stars and up) ${f.otherReplies === 1 ? 'needs' : 'need'} a reply. ${link('Open Reviews', '/reviews')}`) : ''
  const unread = f.unread.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px 0;"><tr><td bgcolor="${SAND}" style="background:${SAND};border-left:3px solid ${NAVY};border-radius:4px;padding:12px 16px;${FONT}font-size:13px;line-height:1.5;color:${INK};"><strong>Not checked this morning:</strong> ${esc(listOf(f.unread, 6))}. Look at the page itself for these.</td></tr></table>` : ''
  const button = `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${BUTTON}" style="background:${BUTTON};border-radius:6px;"><a href="${esc(f.site)}/admin" style="display:inline-block;padding:12px 22px;${FONT}font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;">Open the Admin desk</a></td></tr></table>`

  const subject = list.length ? `Admin morning, ${fmt(f.today, { weekday: 'short', month: 'short', day: 'numeric' })}: ${list.length} to do${fresh ? `, ${fresh} new` : ''}` : `Admin morning, ${fmt(f.today, { weekday: 'short', month: 'short', day: 'numeric' })}: nothing to do`
  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>'
    + `<body bgcolor="${PAPER}" style="margin:0;padding:0;background:${PAPER};">`
    + `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${PAPER};font-size:1px;line-height:1px;">${esc(list.slice(0, 2).map(t => t.title).join('. '))}</div>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${PAPER}" style="background:${PAPER};"><tr><td align="center" style="padding:20px 10px;">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid ${RULE};">`
    + `<tr><td bgcolor="${NAVY}" style="background:${NAVY};padding:22px 24px;"><img src="${esc(f.site)}/stay-logo-white.png" width="120" height="50" alt="Stay Hospitality" style="display:block;width:120px;height:auto;border:0;color:#ffffff;${FONT}font-size:14px;font-weight:bold;">`
    + `<div style="${FONT}font-size:22px;line-height:28px;font-weight:bold;color:#ffffff;padding-top:16px;">Admin morning</div><div style="${FONT}font-size:15px;line-height:20px;color:${ON_NAVY};padding-top:2px;">${esc(fmt(f.today, { weekday: 'long', month: 'long', day: 'numeric' }))}</div></td></tr>`
    + `<tr><td style="padding:26px 24px 28px 24px;">${para(esc(intro), 20)}${todoHtml}${otherReplies}${offHtml}${refreshHtml}${doneHtml}${unread}${button}</td></tr>`
    + `<tr><td bgcolor="${NAVY}" align="center" style="background:${NAVY};padding:20px 24px;"><div style="${FONT}font-size:13px;font-weight:bold;color:#ffffff;">Stay Hospitality</div><div style="${FONT}font-size:12px;line-height:18px;padding-top:4px;color:${ON_NAVY};">Sent by Lighthouse every morning at 7:01</div></td></tr>`
    + '</table></td></tr></table></body></html>'
  const text = [intro, '', ...list.map((t, i) => `${i + 1}. ${t.title}${t.isNew ? ' (new)' : ''}\n   ${t.why}\n   Next step${t.who ? ' for ' + t.who : ''}: ${t.next}`)].join('\n')
  return { subject, html, text, todo: list.length, fresh }
}
