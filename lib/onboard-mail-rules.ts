// ONBOARDING BY EMAIL — the rules, importing only other rules, so plain node can test them
// (lib/__tests__/onboard-mail.test.mjs). The Gmail reading, the onboarding record and the answer are lib/onboard-mail.ts.
//
// Jon, 2026-12-08: "create Onboarding Jon email that when included it auto adds them to the onboarding / if needs
// info responds to our sales guy, Ryan or Nick, asking for the details needed."
//   - THE ADDRESS: jon+onboarding@stay-hospitality.com, a plus-address on jon@ like jon+review@ and jon+invoices@.
//   - WHAT IT DOES: reads the email, the earlier messages and the signed agreement, then adds the owner to Owner
//     onboarding (or fills in the one already there). Once the owner's name, email and the signed agreement are in,
//     the welcome (intro) email goes to the owner FROM JON, copying Ryan, Nick, Eric and the area's supervisor
//     (Jon, 2026-12-08). Once only; never the portal invite (that stays a person's decision on the owner's page).
//   - WHO IS ANSWERED: the salesperson on the deal (Ryan or Nick), with Jon and this address copied, so a reply-all
//     with the missing details comes back here and fills them in. Never the owner, never anyone outside Stay.
import { addressOf, nameOf, isTeam, skipReason as baseSkip, type MailHeaders } from './clean-invoice-mail-rules'

export const ONBOARD_ADDRESS = 'jon+onboarding@stay-hospitality.com'
export const ONBOARD_MAILBOX = 'jon@stay-hospitality.com'
/** Our own answers start with this subject tag and carry MARK in the body. */
export const REPLY_TAG = 'Onboarding'
export const MARK = 'Lighthouse onboarding desk'
export const MAX_PER_DAY = 25
/** The salespeople. The first intro email to a new owner always copies both (Jon, 2026-12-08). */
export const SALES_TEAM = ['ryan@stay-hospitality.com', 'nicholas@stay-hospitality.com']

/**
 * WHO IS COPIED ON THE OWNER'S WELCOME (intro) EMAIL (Jon, 2026-12-08: "the owner email should go out from me to owner
 * from Lighthouse. Copied Ryan and Nick and Eric and whoever the supervisor is for the area").
 * Supervisors by market, from the staff roster (dept supervision): Yoslenis (Miami), Guillermo (Broward), at the
 * addresses they sign in to Lighthouse with. Palm Beach has no supervisor on the roster yet, so nobody is added there.
 */
// Karla (admin) and Bernadette (field support) are copied too (Jon, 2026-12-10).
export const INTRO_TEAM = [...SALES_TEAM, 'eric@stay-hospitality.com', 'karla@stay-hospitality.com', 'bernadette@stay-hospitality.com']
export const AREA_SUPERVISORS: Record<'miami' | 'broward', string[]> = {
  miami: ['rhyosenis575@gmail.com'],
  broward: ['guillermo.stayhospitality@gmail.com'],
}
const MIAMI = /\b(miami|brickell|wynwood|edgewater|coral gables|doral|hialeah|aventura|sunny isles|bal harbou?r|bay harbor|key biscayne|surfside,?\s*fl|north bay village|homestead|cutler bay|kendall|miami gardens|opa[- ]locka|medley|sweetwater|el portal|biscayne park)\b/i
const BROWARD = /\b(fort lauderdale|ft\.? lauderdale|lauderdale|hollywood|pompano|dania|deerfield|hallandale|plantation|sunrise|davie|coral springs|wilton manors|oakland park|lighthouse point|weston|pembroke|miramar|tamarac|margate|coconut creek|parkland|lauderhill|cooper city|hillsboro beach|sea ranch lakes)\b/i
/** The market an address is in, from its city: 'miami', 'broward' or '' (unknown, or Palm Beach). */
export function areaOf(address: string): 'miami' | 'broward' | '' {
  const a = String(address || '')
  if (BROWARD.test(a)) return 'broward'
  if (MIAMI.test(a)) return 'miami'
  return ''
}
/** Everyone copied on the welcome email: Ryan, Nick, Eric and the area's supervisor; never the sender or the owner. */
export function introCc(address: string, sender: string, owner: string, team: string[] = INTRO_TEAM): string[] {
  const area = areaOf(address)
  const skip = new Set([String(sender || '').toLowerCase(), String(owner || '').toLowerCase()])
  return Array.from(new Set([...team, ...(area ? AREA_SUPERVISORS[area] : [])].map(x => x.toLowerCase()))).filter(x => !skip.has(x))
}
/** WHO IS COPIED WHEN A NEW OWNER IS ADDED (Jon, 2026-12-14: "The new owner added should send to our team, Eric, Ryan,
 *  Nick and Supervisor of the market area"): the onboarding team list, the salespeople, Eric and the area's
 *  supervisor; never anyone already in To, never the sender. An address outside Miami and Broward adds no supervisor. */
export function newOwnerCc(address: string, to: string[], sender: string, team: string[] = []): string[] {
  const area = areaOf(address)
  const skip = new Set([...to, sender].map(x => String(x || '').trim().toLowerCase()))
  return Array.from(new Set([...team, ...SALES_TEAM, 'eric@stay-hospitality.com', ...(area ? AREA_SUPERVISORS[area] : [])].map(x => String(x || '').trim().toLowerCase()).filter(Boolean))).filter(x => !skip.has(x))
}
/** The welcome email's plain text as simple HTML paragraphs with clickable links (it should read like a person wrote it). */
export function introHtml(body: string): string {
  const e = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1f2937">' + e(String(body || '')).split(/\n{2,}/).map(p => '<p style="margin:0 0 14px">' + p.replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+[^\s<.,)])/g, '<a href="$1">$1</a>') + '</p>').join('') + '</div>'
}
/** The welcome email goes out on its own only once the owner's name, email and the signed agreement are in. */
export const readyForIntro = (h: { ownerName: string; ownerEmail: string; agreement: boolean; introSent: boolean }) => !!h.ownerName && /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(h.ownerEmail) && h.agreement && !h.introSent

/** Why a message is left alone, or '' when it should be read. */
export function skipReason(h: MailHeaders, bodyText = ''): string {
  const s = baseSkip(h, ONBOARD_ADDRESS)
  if (s) return s.replace('the invoice address', 'the onboarding address')
  const from = addressOf(h.from)
  const ours = from.replace(/\+[^@]*@/, '@') === ONBOARD_MAILBOX && new RegExp('^((re|fwd?):\\s*)*' + REPLY_TAG + ':', 'i').test(h.subject.trim())
  if (ours || bodyText.includes(MARK)) return 'one of our own answers'
  if (!isTeam(from)) return 'sent from outside Stay (only the team can add an owner)'
  return ''
}

export type IntakeOwner = { name: string; email: string; phone: string }
export type Intake = {
  isOnboarding: boolean
  owners: IntakeOwner[]
  entity: string
  property: string
  address: string
  units: number | null
  unitLabels: string[]
  fee: number | null
  liveDate: string
  agreementFile: string
  agreementSigned: boolean
  salesName: string
  salesEmail: string
  needs: string
  notes: string
  /** the salesperson's answer to our "is this the owner already in onboarding?" question */
  dupAnswer: 'same' | 'new' | ''
  /** the building exactly as the email's building field writes it (checked against Guesty, never trusted) */
  building?: string
  /** conditions on the fee, as written (e.g. "12% only while Salato 302, 602 and 902 stay managed") */
  feeTerms?: string
  /** what the signed agreement itself says, read from the PDF, to compare with the email */
  agreement?: { ownerName: string; address: string; unit: string; fee: number | null; feeTerms: string } | null
}
export const EMPTY_INTAKE: Intake = { isOnboarding: false, owners: [], entity: '', property: '', address: '', units: null, unitLabels: [], fee: null, liveDate: '', agreementFile: '', agreementSigned: false, salesName: '', salesEmail: '', needs: '', notes: '', dupAnswer: '' }

export const INTAKE_PROMPT = `You read an email that a salesperson at Stay Hospitality (a short-term rental manager in South Florida) sent, copied or forwarded so that a new property owner is added to onboarding. Read the email, the earlier messages of the conversation, and any attached documents (usually the signed owner/management agreement).

Return ONLY a JSON object, no prose, with these keys:
{
  "is_onboarding": true if this is about bringing on a new owner or property, else false,
  "owners": [{ "name": "", "email": "", "phone": "" }]  the property OWNERS (never Stay staff, never the salesperson),
  "entity": "the owning company if the agreement names one, e.g. Bunkhouse Holdings, LLC, else empty",
  "property": "a short name for the property: the building name if there is one, else the street address",
  "address": "full street address with city, state and zip, as written",
  "units": number of units under management, or null if not stated,
  "unit_labels": ["unit numbers or names if stated"],
  "fee": management fee as a percentage number (15 for 15%), from the agreement or email, or null,
  "live_date": "YYYY-MM-DD the day Stay can start running the unit(s), only if stated, else empty",
  "agreement_file": "the exact file name of the attached management agreement, or empty",
  "agreement_signed": true only if that agreement is signed (signatures or e-sign certificate present),
  "sales_name": "the Stay salesperson who brought the deal (the person who wrote the email, or who wrote the forwarded email)",
  "sales_email": "their email address",
  "needs": "one sentence: what the salesperson says the owner needs from us (linen quote, photos, listings, inventory...)",
  "notes": "two or three short facts the onboarding team should know that are not above (start date, special terms, registrations). Plain words.",
  "building": "the building name exactly as the email's building field writes it, else empty",
  "fee_terms": "any condition on the fee, in a few plain words as written (e.g. 12% only while other units stay managed), else empty",
  "agreement": { "owner_name": "the owner's name exactly as the signed agreement writes it", "address": "the property address the agreement names", "unit": "the unit number the agreement names", "fee": the fee percentage the agreement states or null, "fee_terms": "any condition on that fee in the agreement, including exhibits" } or null when no agreement is attached,
  "dup_answer": "only when an earlier message from Lighthouse in this conversation asked whether this owner is already in onboarding: read the salesperson's newest reply and put same (it is the owner already there, use that one) or new (a different owner or property, add it); else empty"
}
Rules: use only what is written. Report the email and the agreement separately even when they disagree; never fix one with the other. Never guess an email, phone, fee or date. Empty string or null when absent. Owners' names as written.`

const s = (v: any, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
const em = (v: any) => { const x = s(v, 160).toLowerCase(); return /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(x) ? x : '' }
export function parseIntake(text: string): Intake {
  let o: any = null
  const t = String(text || '')
  const a = t.indexOf('{'), b = t.lastIndexOf('}')
  if (a >= 0 && b > a) { try { o = JSON.parse(t.slice(a, b + 1)) } catch { o = null } }
  if (!o || typeof o !== 'object') return { ...EMPTY_INTAKE }
  const owners: IntakeOwner[] = (Array.isArray(o.owners) ? o.owners : []).slice(0, 5)
    .map((x: any) => ({ name: s(x?.name, 120), email: em(x?.email), phone: s(x?.phone, 40) }))
    .filter((x: IntakeOwner) => (x.name || x.email) && !isTeam(x.email))
  const fee = o.fee == null || o.fee === '' ? null : Number(String(o.fee).replace('%', ''))
  const units = o.units == null || o.units === '' ? null : Math.round(Number(o.units))
  const live = s(o.live_date, 10)
  return {
    isOnboarding: o.is_onboarding === true || o.is_onboarding === 'true',
    owners, entity: s(o.entity, 160), property: s(o.property, 120), address: s(o.address, 200),
    units: units != null && Number.isFinite(units) && units > 0 && units <= 30 ? units : null,
    unitLabels: (Array.isArray(o.unit_labels) ? o.unit_labels : []).map((x: any) => s(String(x ?? ''), 40)).filter(Boolean).slice(0, 30),
    fee: fee != null && Number.isFinite(fee) && fee > 0 && fee <= 100 ? Math.round(fee * 100) / 100 : null,
    liveDate: /^\d{4}-\d{2}-\d{2}$/.test(live) ? live : '',
    agreementFile: s(o.agreement_file, 200), agreementSigned: o.agreement_signed === true || o.agreement_signed === 'true',
    salesName: s(o.sales_name, 80), salesEmail: em(o.sales_email), needs: s(o.needs, 400), notes: s(o.notes, 800),
    dupAnswer: o.dup_answer === 'same' || o.dup_answer === 'new' ? o.dup_answer : '',
    building: s(o.building, 120), feeTerms: s(o.fee_terms, 300),
    agreement: o.agreement && typeof o.agreement === 'object' ? (() => {
      const af = o.agreement.fee == null || o.agreement.fee === '' ? null : Number(String(o.agreement.fee).replace('%', ''))
      return { ownerName: s(o.agreement.owner_name, 120), address: s(o.agreement.address, 200), unit: s(String(o.agreement.unit ?? ''), 40), fee: af != null && Number.isFinite(af) && af > 0 && af <= 100 ? Math.round(af * 100) / 100 : null, feeTerms: s(o.agreement.fee_terms, 300) }
    })() : null,
  }
}

/** What onboarding still needs, in the words the salesperson is asked. */
export type Have = { ownerName: string; ownerEmail: string; ownerPhone: string; address: string; units: number | null; fee: number | null; liveDate: string; agreement: boolean }
export function missingOf(h: Have): string[] {
  const m: string[] = []
  if (!h.ownerName) m.push("The owner's full name")
  if (!h.ownerEmail) m.push("The owner's email (their onboarding link goes there)")
  if (!h.ownerPhone) m.push("The owner's phone number")
  if (!h.address) m.push('The property address')
  if (h.units == null) m.push('How many units, and their unit numbers')
  if (h.fee == null) m.push('The management fee (%)')
  if (!h.agreement) m.push('The signed management agreement (attach the PDF)')
  if (!h.liveDate) m.push('The live date: the day we can start running it')
  return m
}

/**
 * Who gets the answer: the salesperson on the deal (named in the email, or whoever on the team sent it), with Jon and
 * this address copied so a reply-all with the details comes straight back. Only ever Stay people.
 */
export function answerRecipients(fromHeader: string, salesEmail: string): { to: string[]; cc: string[] } {
  const me = ONBOARD_MAILBOX, from = addressOf(fromHeader).replace(/\+[^@]*@/, '@')
  const sales = isTeam(salesEmail) && salesEmail !== me ? salesEmail : ''
  const to = sales ? [sales] : isTeam(from) && from !== me ? [from] : [me]
  const cc = [me, ONBOARD_ADDRESS].filter(x => !to.includes(x))
  return { to, cc }
}

export function answerSubject(original: string): string {
  const t = String(original || '').replace(/^\s*((re|fwd?):\s*)+/i, '').replace(new RegExp('^' + REPLY_TAG + ':\\s*', 'i'), '').trim()
  return `${REPLY_TAG}: ${t || 'new owner'}`
}

const esc = (v: string) => String(v || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c])
export type AnswerMeta = { action: 'created' | 'updated' | 'none'; ownerName: string; property: string; link: string; missing: string[]; filled: string[]; agreementAdded: boolean; salesFirst: string; note?: string
  /** the welcome email: drafted for Jon to approve (to whom, who will be copied), sent, already handled earlier, or failed (why) */
  intro?: { sent: boolean; drafted?: boolean; to?: string; cc?: string[]; already?: boolean; error?: string; held?: string[] }
  /** possible duplicates we stopped on: nothing was added, the salesperson is asked */
  dupes?: { ownerName: string; property: string; link: string; why: string }[] }
export function answerHtml(a: AnswerMeta): string {
  const P = 'margin:0 0 12px', L = 'margin:0 0 4px'
  const hi = `<p style="${P}">Hi ${esc(a.salesFirst || 'there')},</p>`
  let top = ''
  if (a.action === 'created') top = `<p style="${P}"><b>${esc(a.ownerName || 'The owner')}</b>${a.property ? ' (' + esc(a.property) + ')' : ''} is now in Owner onboarding.${a.agreementAdded ? ' The signed agreement is attached to it.' : ''}</p>`
  else if (a.action === 'updated') top = `<p style="${P}">Updated <b>${esc(a.ownerName || 'the owner')}</b>${a.property ? ' (' + esc(a.property) + ')' : ''} in Owner onboarding${a.filled.length ? ': ' + esc(a.filled.join(', ')) : ''}.${a.agreementAdded ? ' The signed agreement is attached to it.' : ''}</p>`
  else if (a.dupes?.length) top = `<p style="${P}"><b>This owner may already be in Owner onboarding</b>, so I did not add them again:</p><ul style="margin:0 0 12px;padding-left:20px">${a.dupes.map(d => `<li style="${L}">${d.link ? `<a href="${esc(d.link)}">${esc(d.ownerName || 'Owner')}</a>` : esc(d.ownerName || 'Owner')}${d.property ? ' (' + esc(d.property) + ')' : ''}: ${esc(d.why)}</li>`).join('')}</ul><p style="${P}"><b>Reply all with "same"</b> if it is that owner (I'll update it), or <b>"new"</b> if it is a different owner or property (I'll add it). Nothing goes to the owner until you answer.</p>`
  else top = `<p style="${P}">${esc(a.note || 'I could not find enough here to add an owner.')}</p>`
  const ask = a.dupes?.length ? '' : a.missing.length
    ? `<p style="${L}"><b>To finish setting them up, reply all with:</b></p><ul style="margin:0 0 12px;padding-left:20px">${a.missing.map(x => `<li style="${L}">${esc(x)}</li>`).join('')}</ul><p style="${P}">Keep this address on the reply and I'll add the details myself.</p>`
    : a.intro?.held?.length ? '' : `<p style="${P}">Everything we need is in.</p>`
  const intro = a.intro?.held?.length ? `<p style="${L}"><b>Before the welcome email is prepared, these need checking</b> (nothing was changed, and nothing went to the owner):</p><ul style="margin:0 0 12px;padding-left:20px">${a.intro.held.map(x => `<li style="${L}">${esc(x)}</li>`).join('')}</ul><p style="${P}">Reply all with the right details, or fix them on the owner's page. Jon has the same list.</p>`
    : a.intro?.drafted ? `<p style="${P}"><b>Welcome email drafted</b> to ${esc(a.intro.to || 'the owner')}, with their onboarding link${a.intro.cc?.length ? ' (copying ' + esc(a.intro.cc.join(', ')) + ')' : ''}. It waits for Jon to approve and send it.</p>`
    : a.intro?.sent ? `<p style="${P}"><b>Welcome email sent</b> to ${esc(a.intro.to || 'the owner')} from Jon, with their onboarding link${a.intro.cc?.length ? '. Copied: ' + esc(a.intro.cc.join(', ')) : ''}.</p>`
    : a.intro?.error ? `<p style="${P}">The welcome email to the owner could not be prepared (${esc(a.intro.error)}). It can be sent from the owner's page.</p>`
    : a.intro?.already || a.dupes?.length ? '' : a.action !== 'none' ? `<p style="${P}">Once we have the owner's name, email and the signed agreement, the welcome email is drafted for Jon to approve and send.</p>` : ''
  const link = a.link ? `<p style="${P}"><a href="${esc(a.link)}">Open the owner's onboarding page</a></p>` : ''
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1f2937">${hi}${top}${ask}${intro}${link}<p style="margin:16px 0 0;color:#6b7280;font-size:12px">${MARK} · jon+onboarding@stay-hospitality.com</p></div>`
}

export type Handled = { id: string; at: string; from: string; subject: string; line: string; code?: string; replied: boolean; error?: string }
export type OnboardState = { on: boolean; handled: Handled[]; threads: Record<string, string>; /** conversations waiting on "same owner or new?": the onboardings it may duplicate */ pending: Record<string, string[]>; lastRun: string | null; lastError: string | null; day: string; count: number }
/** ON from the start: Jon asked for it to work as soon as it ships (2026-12-08). */
export const EMPTY_ONBOARD_STATE: OnboardState = { on: true, handled: [], threads: {}, pending: {}, lastRun: null, lastError: null, day: '', count: 0 }
export function cleanOnboardState(v: any): OnboardState {
  const o = v && typeof v === 'object' ? v : {}
  return { on: o.on !== false, handled: Array.isArray(o.handled) ? o.handled.slice(0, 300) : [], threads: o.threads && typeof o.threads === 'object' ? o.threads : {}, pending: o.pending && typeof o.pending === 'object' ? o.pending : {}, lastRun: o.lastRun || null, lastError: o.lastError || null, day: String(o.day || ''), count: Number(o.count) || 0 }
}
export const firstName = (fromHeader: string, fallback = '') => (nameOf(fromHeader) || fallback).trim().split(/\s+/)[0] || ''
export { addressOf, nameOf, isTeam }

// NO DUPLICATE OWNERS (Jon, 2026-12-08: "owners should not be duplicated / should ask, should flag").
// Before an email adds an owner, every onboarding is checked for the same owner email, the same owner name or the
// same street address (an address alone only when the email names no owner: condo buildings have many owners). A sure match (same email, no clash of address) is simply updated. Anything else that looks
// like a match stops: nothing is added and the salesperson is asked "same" or "new" in the thread.
export type DupRow = { code: string; ownerName: string; property: string; address?: string; email?: string; emails?: string[]; archived?: boolean }
export type Dupe = { code: string; ownerName: string; property: string; why: string; sure: boolean }
const words = (v: string) => String(v || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
/** "101 SE 23rd Street, Fort Lauderdale" -> "101 se 23rd": the house number and the next two words */
export function streetKey(v: string): string {
  const dirs: Record<string, string> = { northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw', north: 'n', south: 's', east: 'e', west: 'w' }
  const m = /(\d{2,6})\s+([a-z0-9]+)(?:\s+([a-z0-9]+))?/.exec(words(v).replace(/\b(northeast|northwest|southeast|southwest|north|south|east|west)\b/g, d => dirs[d]).replace(/\b(street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|court|ct|terrace|ter|place|pl|lane|ln|way)\b/g, ''))
  return m ? [m[1], m[2], m[3] || ''].join(' ').trim() : ''
}
const nameKey = (v: string) => { const w = words(v).split(' ').filter(x => x.length > 1); return w.length >= 2 ? w[0] + ' ' + w[w.length - 1] : '' }
export function likelyDupes(rows: DupRow[], x: { owners: IntakeOwner[]; address: string; property: string }): Dupe[] {
  const mails = new Set(x.owners.map(o => o.email).filter(Boolean))
  const names = new Set(x.owners.map(o => nameKey(o.name)).filter(Boolean))
  const streets = new Set([streetKey(x.address), streetKey(x.property)].filter(Boolean))
  const out: Dupe[] = []
  for (const r of rows) {
    if (!r || r.archived) continue
    const rMails = [r.email || '', ...(r.emails || [])].map(e => String(e).toLowerCase()).filter(Boolean)
    const rStreets = [streetKey(r.address || ''), streetKey(r.property || '')].filter(Boolean)
    const sameMail = rMails.some(e => mails.has(e)), sameName = !!nameKey(r.ownerName) && names.has(nameKey(r.ownerName))
    const sameStreet = rStreets.some(k => streets.has(k)), clash = !!streets.size && !!rStreets.length && !sameStreet
    // The same building often has several owners (condos), so an address alone only stops an email that names no owner.
    if (!sameMail && !sameName && !(sameStreet && !mails.size && !names.size)) continue
    const why = [sameMail && 'same owner email', sameName && 'same owner name', sameStreet && 'same address', clash && 'but a different address'].filter(Boolean).join(', ')
    out.push({ code: r.code, ownerName: r.ownerName, property: r.property, why, sure: sameMail && !clash })
  }
  return out.sort((a, b) => Number(b.sure) - Number(a.sure)).slice(0, 5)
}
/** Which onboarding this email goes to: one already tied to the conversation, a sure match, a new one, or ask first. */
export function decideRecord(a: { threadCode: string; pending: string[]; answer: '' | 'same' | 'new'; dupes: Dupe[] }): { kind: 'use'; code: string } | { kind: 'create' } | { kind: 'ask'; dupes: Dupe[] } {
  if (a.threadCode) return { kind: 'use', code: a.threadCode }
  if (a.pending.length && a.answer === 'same') return { kind: 'use', code: a.pending[0] }
  if (a.pending.length && a.answer === 'new') return { kind: 'create' }
  const sure = a.dupes.filter(d => d.sure)
  if (sure.length === 1 && a.dupes.length === 1) return { kind: 'use', code: sure[0].code }
  if (a.dupes.length) return { kind: 'ask', dupes: a.dupes }
  return { kind: 'create' }
}
