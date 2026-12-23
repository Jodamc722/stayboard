// THE HANDOFF TO ACCOUNTING (Jon, 2026-11-12: "once they're done it'll automatically email from my email to
// Bethany with the unit number, the owner details, the contact stuff, and copy Bernadette… inform her to set up
// the Guesty accounts", "need to copy me", "the agreement can also be sent to Bethany once signed").
// Sent through the app's mail (Resend) with Jon as reply-to and copied. The W-9 and the bank details are NEVER in
// the email: it links to the onboarding page, where a signed-in teammate downloads the filled forms. The signed
// agreement goes as an attachment. Recipients are a setting (app_settings 'oo_settings'). Server-only.
import { noCodes } from '@/lib/briefs/field-recap'
import 'server-only'
import { getSettingFresh, setSetting } from './app-settings'
import { sendResendEmail, type MailAttachment } from './resend-send'
import { dedupeRecipients } from './mail-recipients'
import { sendGmail } from './gmail-send'
import { fileBytes } from './owner-onboard-files'
import type { OORecord, OOItem, OOHome } from './owner-onboard'
import { feeLabel, DEFAULT_FEE, liveLabel, entityPayouts, entityOfHome, unitsOf, unitName, unitWord } from './owner-onboard'
import { stayEmail, escHtml } from './email-layout'
import { homeWhere, unitPhrase } from './owner-onboard-where'
import { saveRecord, listRecords, readRecord } from './owner-onboard-server'
import { cleanText } from './api-v1-text'
import { INTRO_TEAM, newOwnerCc } from './onboard-mail-rules'

export const OO_SETTINGS = 'oo_settings'
/** teamCc (Jon, 2026-11-13: "add cc Bernadette, Bethany, Roberto and Karla to all onboarding emails"; "I mean cc on
 *  the invite emails"): cc'd on the owner's invite and order-list emails, the handoff and the linen quote. The owner's
 *  one-time sign-in link is never in a cc'd email (lib/owner-onboard-auth emailMagicLink). */
export type OOSettings = { to: string[]; cc: string[]; replyTo: string; vendorTo: string[]; vendorCc: string[]; teamCc: string[]; /** who is asked to walk a new unit and count what is there */ walkTo: string[]
  /** WHO IS COPIED ON THE OWNER'S WELCOME (Jon, 2026-12-11, via Sales: Jon chooses without code). The market's supervisor
   *  is added by the unit's area on top. Unset: the intro team plus teamCc, as the desk's Send has always copied. */
  welcomeCc: string[]
  /** ONE PHONE NUMBER ON EVERY ONBOARDING EMAIL (welcome, portal, sign-in, reminders; 2026-12-11). '' = each email keeps
   *  the signer's own number, as before. */
  phone: string }
// ROBERTO OFF (Jon, 2026-12-18: "Remove Roberto today and Karla the 28th"): the market supervisors walk new units.
export const OO_SETTINGS_DEFAULT: OOSettings = { phone: '', welcomeCc: INTRO_TEAM.slice(), to: ['bethany@stay-hospitality.com'], cc: ['bernadette@stay-hospitality.com', 'jon@stay-hospitality.com'], replyTo: 'jon@stay-hospitality.com', walkTo: ['guillermo.stayhospitality@gmail.com', 'rhyosenis575@gmail.com', 'karla@stay-hospitality.com'], teamCc: ['bernadette@stay-hospitality.com', 'bethany@stay-hospitality.com', 'karla@stay-hospitality.com'], vendorTo: [], vendorCc: ['jon@stay-hospitality.com'] }
const emails = (v: any) => (Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map((x: any) => String(x || '').trim().toLowerCase()).filter((x: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 10)
/** Until Jon sets the list: exactly who the welcome has copied so far (the intro team plus the team on every email). */
const welcomeDefault = (team: string[]) => Array.from(new Set([...INTRO_TEAM, ...team].map(x => x.toLowerCase())))
export async function readOOSettings(): Promise<OOSettings> {
  const r: any = await getSettingFresh<any>(OO_SETTINGS, null)
  if (!r) return { ...OO_SETTINGS_DEFAULT, welcomeCc: welcomeDefault(OO_SETTINGS_DEFAULT.teamCc) }
  return { to: emails(r.to).length ? emails(r.to) : OO_SETTINGS_DEFAULT.to, cc: emails(r.cc), replyTo: emails([r.replyTo])[0] || OO_SETTINGS_DEFAULT.replyTo, teamCc: r.teamCc == null ? OO_SETTINGS_DEFAULT.teamCc : emails(r.teamCc), walkTo: r.walkTo == null ? OO_SETTINGS_DEFAULT.walkTo : emails(r.walkTo), vendorTo: emails(r.vendorTo), vendorCc: r.vendorCc == null ? OO_SETTINGS_DEFAULT.vendorCc : emails(r.vendorCc), welcomeCc: r.welcomeCc == null ? welcomeDefault(r.teamCc == null ? OO_SETTINGS_DEFAULT.teamCc : emails(r.teamCc)) : emails(r.welcomeCc), phone: cleanPhone(r.phone) }
}
/** A phone number as typed, trimmed: digits, spaces, ( ) - + . only, at most 30 characters. */
export const cleanPhone = (v: unknown) => String(v ?? '').replace(/[^\d\s()+.\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30)
/** A save that leaves out phone or welcomeCc keeps what is stored (Cole's PR 263 audit): only the desk form sends every field. */
export async function saveOOSettings(v: any, by: string | null) { const prev: any = (await getSettingFresh<any>(OO_SETTINGS, null)) || {}; const s = { to: emails(v?.to), cc: emails(v?.cc), replyTo: emails([v?.replyTo])[0] || '', vendorTo: emails(v?.vendorTo), vendorCc: emails(v?.vendorCc), teamCc: emails(v?.teamCc), walkTo: emails(v?.walkTo), ...(v?.welcomeCc != null ? { welcomeCc: emails(v.welcomeCc) } : prev.welcomeCc != null ? { welcomeCc: emails(prev.welcomeCc) } : {}), ...(v?.phone != null ? { phone: cleanPhone(v.phone) } : prev.phone != null ? { phone: cleanPhone(prev.phone) } : {}) }; await setSetting(OO_SETTINGS, s, by); return readOOSettings() }

const esc = (s: string) => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c])
/** ONE WAY OUT FOR EVERY ONBOARDING EMAIL: from the connected Google mailbox first (the handoff always went this way),
 *  then the app's own sender. The owner's invite used only the app's sender, which is not set up on production
 *  ("RESEND_API_KEY not set", found sending Jon a test on 2026-11-13), so no invite could ever go out. */
export async function sendOnboardingMail(m0: { to: string[]; cc?: string[]; subject: string; html: string; attachments?: MailAttachment[] }): Promise<{ ok: boolean; error?: string }> {
  const m = { ...m0, ...dedupeRecipients(m0.to, m0.cc || []) }
  const s = await readOOSettings()
  let gErr = ''
  if (s.replyTo) {
    const g: { ok: boolean; error?: string } = await sendGmail({ fromEmail: s.replyTo, to: m.to, cc: m.cc, subject: m.subject, html: m.html, ...(m.attachments?.length ? { attachments: m.attachments.map(x => ({ filename: x.filename, content: x.content, contentType: x.contentType || 'application/octet-stream' })) as any } : {}), source: 'owner-onboarding', inboxCopy: true }).catch((e: any) => ({ ok: false, error: String(e?.message || e) }))
    if (g.ok) return { ok: true }
    gErr = g.error || ''
  }
  const res = await sendResendEmail({ to: m.to, cc: m.cc, replyTo: s.replyTo, subject: m.subject, html: m.html, ...(m.attachments?.length ? { attachments: m.attachments } : {}) })
  return res.ok ? { ok: true } : { ok: false, error: gErr ? `Could not send from ${s.replyTo} (${gErr.slice(0, 140)}), and the backup sender is not set up.` : res.error }
}

/** `cc` plus the team copied on everything, without repeats and without anyone already in `to`. */
export const withTeam = (cc: string[], team: string[], to: string[]) => Array.from(new Set([...cc, ...team])).filter(e => !to.includes(e)).slice(0, 14)
const homeLine = (h: OOHome) => [h.bedrooms === 0 ? 'Studio' : h.bedrooms + ' bed', h.bathrooms + ' bath', h.sqft ? h.sqft + ' SF' : '', 'sleeps ' + h.guests].filter(Boolean).join(' · ')
/** One row per unit: its size, and its Guesty listing when one is attached. */
function unitRows(r: OORecord): [string, string][] {
  const w = homeWhere(r)
  return unitsOf(r).slice(0, 30).map((u, i) => [w.labels[i] || 'Unit ' + (i + 1), [homeLine(u), u.address && u.address !== r.home?.address ? u.address : ''].filter(Boolean).join(' · ')] as [string, string])
}

export const MISSING = 'Missing'
/** THE FACTS EVERY NEW-OWNER EMAIL CARRIES (Jon, 2026-12-09: "make sure we get address, units numbers, number of units,
 *  phone number, email of owner, owner llc if its llc, contract attached, management agreement, live date, etc"). A blank
 *  one says "Missing", so the team chases it instead of the row quietly dropping out. */
export function keyRows(r: OORecord): [string, string][] {
  const w = homeWhere(r), d = r.deal || ({} as any)
  const ents = (r.entities || []).map(e => e.name).filter(Boolean)
  const units = w.many ? (w.labels.length ? w.labels.join(', ') : w.range) : (r.attach.unitLabel || r.home?.unit || '')
  return [
    ['Owner', r.custom.ownerName || MISSING],
    ['Owner LLC', d.llc || (ents.length ? ents.join(', ') : 'None entered (owner is a person)')],
    ['Owner email', r.custom.ownerEmail || MISSING],
    ['Owner phone', r.custom.ownerPhone || MISSING],
    ...otherOwners(r).map((o, i) => ['Owner ' + (i + 2), [o.name || 'name Missing', o.email || 'email Missing', o.phone || 'phone Missing'].filter(Boolean).join(' · ')] as [string, string]),
    ['Property', r.attach.property || MISSING],
    ['Address', r.home?.address || d.address || MISSING],
    ['Number of units', w.n ? String(w.n) : MISSING],
    [w.many ? 'Unit numbers' : 'Unit number', units || MISSING],
    ['Management fee', feeLabel(d.fee) || MISSING],
    ['Live date', d.liveDate ? liveLabel(d.liveDate, new Date(0)) : d.liveTbd ? 'Not known yet' : MISSING],
    ['Management agreement', r.agreement ? 'Attached: ' + r.agreement.name : MISSING + ' (not uploaded yet)'],
    ['Special terms', specialTerms(d)],
  ]
}
const norm = (v: any) => String(v || '').trim().toLowerCase()
const digits = (v: any) => String(v || '').replace(/\D/g, '').slice(-10)
/** Second and later owners: never a repeat of Owner 1 or of each other, never an empty row (Cole 12-21: Gale 2008's
 *  email showed Owner 1 again as "Owner 2"). A repeat = the same name, or (with no name of its own) nothing but Owner 1's
 *  email/phone, or the same email AND phone. Couples who share one email or one phone but have their own names stay (Vic). */
export function otherOwners(r: Pick<OORecord, 'custom' | 'owners'>): { name?: string; email?: string; phone?: string }[] {
  const key = (n: string, e: string, p: string) => ({ n, e, p: p.length >= 7 ? p : '' })
  const seen = [key(norm(r.custom?.ownerName), norm(r.custom?.ownerEmail), digits(r.custom?.ownerPhone))]
  const same = (a: ReturnType<typeof key>, b: ReturnType<typeof key>) =>
    (a.n && a.n === b.n) ||
    (!a.n && (!a.e || a.e === b.e) && (!a.p || a.p === b.p) && !!(a.e || a.p)) ||
    (a.e && a.p && a.e === b.e && a.p === b.p)
  const out: { name?: string; email?: string; phone?: string }[] = []
  for (const o of (r.owners || []) as any[]) {
    const k = key(norm(o?.name), norm(o?.email), digits(o?.phone))
    if (!k.n && !k.e && !k.p) continue
    if (seen.some(s => same(k, s))) continue
    seen.push(k)
    out.push(o)
  }
  return out
}
/** The agreement's special terms. A fee other than the standard one needs its exhibit condition: when none was entered,
 *  say so, so the reader knows why the fee differs (Cole 12-21: 12% fee, "None entered"). */
export function specialTerms(d: { fee?: number | null; terms?: string | null }): string {
  const t = d.terms ? String(cleanText(d.terms) || '').trim() : ''
  if (t) return t
  if (typeof d.fee === 'number' && d.fee !== DEFAULT_FEE) return MISSING + `: fee is ${feeLabel(d.fee)}, not ${feeLabel(DEFAULT_FEE)}; add the exhibit condition`
  return 'None entered'
}
/** The signed agreement as an email attachment, when there is one and it can be read. */
async function agreementFile(r: OORecord): Promise<MailAttachment[]> {
  if (!r.agreement) return []
  const b = await fileBytes(r.agreement.path).catch(() => null)
  return b ? [{ filename: r.agreement.name, content: b, contentType: /\.pdf$/i.test(r.agreement.name) ? 'application/pdf' : undefined }] : []
}

/** ONE DAILY EMAIL, NOT ONE PER OWNER (Jon, 2026-12-18: "instead of every time a new owner is added ... it should just
 *  send one email daily to our team about all the new owners that have been added. Because they're already copied in the
 *  welcome email"). Adding an owner no longer sends anything: the record waits, unstamped, for the evening digest
 *  (sendNewOwnerDigest, cron /api/cron/new-owner-digest), which stamps newOwnerNoteAt on every owner it lists.
 *  Kept with the same signature so every place that adds an owner stays as it was. */
export async function noteOnce(r: OORecord, _send?: () => Promise<{ ok: boolean; error?: string }>): Promise<{ ok: boolean; error?: string }> {
  return { ok: false, error: r.newOwnerNoteAt ? 'already' : 'daily' }
}

/** Owners counted from when the per-owner note stopped being the rule; older ones were each told already. */
const NOTE_SINCE = '2026-12-10T00:00:00Z'
const DIGEST_TO_MAX = 20

/** Owners not yet in a digest: active, added since NOTE_SINCE, at least 15 minutes ago (so a record still being typed,
 *  or waiting for its agreement upload, goes in tomorrow's rather than half-made). Oldest first. */
async function digestOwners(now = Date.now()): Promise<OORecord[]> {
  const out: OORecord[] = []
  for (const row of await listRecords().catch(() => [])) {
    if ((row as any).archived) continue
    const r = await readRecord(row.code).catch(() => null)
    if (!r || r.newOwnerNoteAt || r.createdAt < NOTE_SINCE || now - Date.parse(r.createdAt) < 15 * 60000) continue
    out.push(r)
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** THE DAILY NEW-OWNER EMAIL. To: the handoff list (Settings: To). Copied: everyone the per-owner note copied, for every
 *  owner in it (team list, salespeople, Eric, each area's supervisor), once each. One row per owner: name, home, units,
 *  live date, onboarding type, added by, details still Missing, and a link into Lighthouse. No fee, no owner email or
 *  phone, no agreement attached: the details and the signed agreement are behind the link. Nothing goes when nobody new
 *  was added. preview = what would go, nothing sent or stamped. */
export async function sendNewOwnerDigest(origin: string, opts: { preview?: boolean } = {}): Promise<{ ok: boolean; error?: string; owners: number; to: string[]; cc: string[]; preview?: { subject: string; owners: string[] } }> {
  const rs = await digestOwners()
  const s = await readOOSettings()
  const to = s.to
  if (!rs.length) return { ok: true, owners: 0, to, cc: [] }
  if (!to.length) return { ok: false, error: 'No handoff address in the onboarding settings.', owners: rs.length, to, cc: [] }
  const base = origin.replace(/\/$/, '')
  const cc = Array.from(new Set(rs.flatMap(r => { const w = homeWhere(r); return newOwnerCc([r.home?.address, r.deal?.address, w.where].filter(Boolean).join(' '), to, s.replyTo, s.teamCc) }))).slice(0, DIGEST_TO_MAX)
  const rows = rs.map(r => {
    const w = homeWhere(r), d = r.deal || ({} as any)
    const missing = keyRows(r).filter(([, v]) => v.startsWith(MISSING)).length
    const live = d.liveDate ? liveLabel(d.liveDate, new Date(0)) : d.liveTbd ? 'Not known yet' : 'Missing'
    return [
      `<a href="${escHtml(base + '/owner-onboarding/' + r.code)}" style="color:#0A175F;font-weight:600">${escHtml(r.custom.ownerName || 'New owner')}</a>`,
      escHtml(w.where || r.attach.property || r.home?.address || 'Home not entered'),
      escHtml(String(w.n || 1)),
      escHtml(live),
      escHtml(r.custom.paperworkOnly ? 'Paperwork only' : 'Full'),
      escHtml(String(r.custom.sales?.name || r.createdBy || 'the team').split('@')[0]),
      missing ? escHtml(missing + ' missing') : 'All in',
    ]
  })
  const n = rs.length
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date())
  const subject = `New owners added: ${n} · ${day}`
  if (opts.preview) return { ok: true, owners: n, to, cc, preview: { subject, owners: rs.map(r => r.custom.ownerName || r.code) } }
  const html = stayEmail({
    origin, preheader: `${n} new ${n === 1 ? 'owner was' : 'owners were'} added to owner onboarding.`,
    eyebrow: 'Owner onboarding · daily', heading: n === 1 ? 'New owner added' : `${n} new owners added`,
    paragraphs: ['Hi team,', `${n === 1 ? 'This owner was' : 'These owners were'} added to owner onboarding since the last update. Open one for the full details and the signed agreement. The setup handoff, with the W-9 and ACH, still follows for each owner once they send them.`],
    table: { head: ['Owner', 'Home', 'Units', 'Live', 'Onboarding', 'Added by', 'Details'], rows, alignRight: [2] },
    cta: { label: 'Open owner onboarding', url: base + '/owner-onboarding' },
    footer: 'Sent by Lighthouse for Stay Hospitality · Owner onboarding · once a day',
  })
  const res = await sendOnboardingMail({ to, cc, subject, html })
  if (res.ok) {
    const at = new Date().toISOString()
    for (const r of rs) { r.newOwnerNoteAt = at; await saveRecord(r, null).catch(() => null) }
  }
  return { ok: res.ok, error: res.error, owners: n, to, cc }
}

/** A NEW OWNER IN ONBOARDING (Jon, 2026-12-09: "send Bethany a notification anytime a new owner is added to lighthouse
 *  onboarding"). Goes to the handoff list (Settings: To, Bethany by default) alone, the moment a link is made, by hand
 *  or from a salesperson's email. Every key fact (keyRows), the agreement attached; never bank details. */
export async function sendNewOwnerNote(r: OORecord, origin: string, by: string): Promise<{ ok: boolean; error?: string; to: string[]; cc?: string[] }> {
  const s = await readOOSettings()
  const to = s.to
  if (!to.length) return { ok: false, error: 'No handoff address in the onboarding settings.', to }
  const w = homeWhere(r)
  const link = origin.replace(/\/$/, '') + '/owner-onboarding/' + r.code
  const owner = r.custom.ownerName || 'A new owner'
  const cc = newOwnerCc([r.home?.address, r.deal?.address, w.where].filter(Boolean).join(' '), to, s.replyTo, s.teamCc).slice(0, 14)
  const toName = cc.length ? 'team' : (to[0] || '').split('@')[0].replace(/^./, c => c.toUpperCase())
  // only true blanks count: a co-owner's missing phone is in the row, "Not known yet" is a decision (Hospitality)
  const missing = keyRows(r).filter(([, v]) => v.startsWith(MISSING)).length
  const seller = r.custom.sales?.name || by || 'the salesperson'
  const rows: [string, string][] = [
    ...keyRows(r),
    ['Onboarding', r.custom.paperworkOnly ? 'Paperwork only: W-9 and ACH, no onboarding emails' : 'Full onboarding'],
    ['Added by', by],
  ]
  const html = stayEmail({
    origin, preheader: `${owner} was just added to owner onboarding${w.where ? ' for ' + w.where : ''}.`,
    eyebrow: 'Owner onboarding · new owner', heading: 'New owner added',
    paragraphs: [`Hi ${escHtml(toName)},`, `<b>${escHtml(owner)}</b> was just added to owner onboarding${w.where ? ' for <b>' + escHtml(w.where) + '</b>' : ''}. ${cc.length ? 'The setup handoff, with the W-9 and ACH, follows' : 'You will get the setup handoff, with the W-9 and ACH,'} once the owner sends them.`, ...(missing ? [`<b>${missing === 1 ? '1 detail is' : missing + ' details are'} marked Missing below.</b> Please get ${missing === 1 ? 'it' : 'them'} from ${escHtml(seller)} before setup.`] : [])],
    details: { title: 'The owner and the deal', rows: rows.filter(([, v]) => String(v || '').trim()) },
    cta: { label: 'Open the owner in Lighthouse', url: link },
    footer: 'Sent by Lighthouse for Stay Hospitality · Owner onboarding',
  })
  // The signed agreement (fees, terms) goes only to company mailboxes; anyone copied at an outside address gets the same
  // note without the file (Security, PR 363). It is in Lighthouse behind the button either way.
  const inside = (e: string) => /@stay-hospitality\.com$/i.test(e)
  const subject = `New owner added: ${owner}${w.subject ? ' · ' + w.subject : ''}`
  const files = await agreementFile(r)
  const outside = files.length ? cc.filter(e => !inside(e)) : []
  const res = await sendOnboardingMail({ to, cc: cc.filter(e => !outside.includes(e)), subject, html, attachments: files })
  if (res.ok && outside.length) await sendOnboardingMail({ to: outside, subject, html }).catch(() => null)
  return { ok: res.ok, error: res.error, to, cc }
}

export async function sendHandoff(r: OORecord, origin: string): Promise<{ ok: boolean; error?: string; to: string[]; cc: string[] }> {
  const s0 = await readOOSettings()
  const s = { ...s0, cc: withTeam(s0.cc, s0.teamCc, s0.to) }
  // every unit, not only the first (Jon, 2026-12-09: TVLTL's 9 Surfside units came through as one)
  const w = homeWhere(r)
  // paperwork only: the owner is already in Guesty, so the ask is the payouts and the W-9 alone
  const paper = !!r.custom.paperworkOnly
  const unit = w.many ? w.range : (r.attach.unitLabel || r.home?.unit || '')
  const where = w.where || r.home?.address || 'a new home'
  const h = r.home
  const link = origin.replace(/\/$/, '') + '/owner-onboarding/' + r.code
  const rows: [string, string][] = [
    ...keyRows(r),
    ...(w.many ? unitRows(r) : [['Home', h ? homeLine(h) : ''] as [string, string]]),
    // SEVERAL LLCs: each is its own owner in Guesty, with its own email, homes, W-9 and ACH
    ...((r.entities || []).length >= 2 ? entityPayouts(r).map((e, i) => ['LLC ' + (i + 1) + ': ' + e.name, [
      'Guesty owner email ' + e.guestyEmail,
      'units ' + (unitsOf(r).map((u, j) => ({ u, j })).filter(x => (entityOfHome(r, x.u)?.id || '') === e.id).map(x => x.u.unit || String(x.j + 1)).join(', ') || 'none yet'),
      e.payout ? 'W-9 ' + (e.payout.w9.tinType === 'ein' ? 'EIN' : 'SSN') + ' ending ' + e.payout.w9.tinHint.slice(-4) + ', ACH ' + e.payout.ach.bank + ' ending ' + e.payout.ach.accountHint.slice(-4) : 'W-9 and ACH not sent yet',
    ].join(' · ')] as [string, string]) : []),
    ...((r.entities || []).length >= 2 ? [] : [
    ['W-9', r.payout ? 'Received (' + (r.payout.w9.business || r.payout.w9.name) + ', ' + (r.payout.w9.tinType === 'ein' ? 'EIN' : 'SSN') + ' ending ' + r.payout.w9.tinHint.slice(-4) + ')' : 'Not yet'],
    ['ACH', r.payout ? 'Received (' + r.payout.ach.bank + ' ' + (r.payout.ach.ownership ? r.payout.ach.ownership + ' ' : '') + r.payout.ach.accountType + ' ending ' + r.payout.ach.accountHint.slice(-4) + ')' : 'Not yet'],
    ] as [string, string][]),
  ]
  const toName = (s.to[0] || '').split('@')[0].replace(/^./, c => c.toUpperCase())
  const html = stayEmail({
    origin, preheader: paper ? `${r.custom.ownerName || 'The owner'} sent the W-9 and ACH for ${where}.` : `${r.custom.ownerName || 'A new owner'} has completed onboarding for ${where} and is ready for setup.`,
    eyebrow: paper ? 'Owner paperwork · action needed' : 'New owner · action needed', heading: paper ? 'W-9 and ACH received' : 'New owner ready for setup',
    paragraphs: [`Hi ${escHtml(toName)},`, paper ? `<b>${escHtml(r.custom.ownerName || 'The owner')}</b> has sent the W-9 and ACH for <b>${escHtml(where)}</b>. Please:` : `<b>${escHtml(r.custom.ownerName || 'A new owner')}</b> has completed onboarding for <b>${escHtml(where)}</b> and is ready to be set up. Please:`],
    list: paper ? ['Set up the owner’s payouts from the ACH authorization', 'File the W-9'] : (r.entities || []).length >= 2 ? ['Create one owner in Guesty for each LLC, with the LLC’s own email, and attach its units', 'Set up each LLC’s payouts from its own ACH authorization', 'File each LLC’s W-9'] : [w.many ? `Create the owner and all ${w.n || ''} units in Guesty`.replace('all  ', 'all ') : 'Create the owner and the unit in Guesty', 'Set up the owner’s payouts from the ACH authorization', 'File the W-9'], ordered: true,
    lead: ['Everything you need is below. Please let me know once it is done, or if anything is missing.'],
    details: { title: 'Owner and home', rows },
    cta: { label: 'Open the onboarding in Lighthouse', url: link },
    ctaNote: 'Sign in to download the filled W-9 and ACH authorization.',
    note: '<b>For security, the W-9 and bank details are not attached.</b> They are kept encrypted in Lighthouse and filled into the forms only when someone with full access downloads them.' + (r.agreement ? ' The signed management agreement is attached.' : ''),
    sign: { name: 'Jon McGill', role: 'General Manager', email: s.replyTo || undefined },
    footer: 'Sent by Lighthouse for Stay Hospitality · Owner onboarding',
  })
  const attachments = await agreementFile(r)
  // FROM JON'S OWN MAILBOX when it is connected (Google, gmail.send); otherwise the app's sender with reply-to.
  const subject = paper ? `W-9 and ACH received: ${r.custom.ownerName || 'owner'} · ${w.subject || where}` : `New owner ready for setup: ${r.custom.ownerName || 'owner'} · ${w.subject || where}`
  if (s.replyTo) {
    const g = await sendGmail({ fromEmail: s.replyTo, to: s.to, cc: s.cc, subject, html, attachments: attachments.map(a => ({ filename: a.filename, content: a.content, contentType: a.contentType || 'application/octet-stream' })) as any, source: 'owner-onboarding', inboxCopy: true }).catch(() => ({ ok: false }))
    if (g.ok) return { ok: true, to: s.to, cc: s.cc }
  }
  const res = await sendResendEmail({ ...dedupeRecipients(s.to, s.cc), replyTo: s.replyTo, subject, html, attachments })
  return { ok: res.ok, error: res.error, to: s.to, cc: s.cc }
}

/** THE LINEN ORDER TO THE VENDOR (Jon, 2026-11-13: "when the linen quote is approved, we should be able to send
 *  a quote to our vendor, cc myself and Roberto"): quantities per unit and in all, from Jon's mailbox when connected. */
export async function sendLinenToVendor(r: OORecord, items: OOItem[]): Promise<{ ok: boolean; error?: string; to: string[]; cc: string[] }> {
  const s0 = await readOOSettings()
  const s = { ...s0, vendorCc: withTeam(s0.vendorCc, s0.teamCc, s0.vendorTo) }
  if (!s.vendorTo.length) return { ok: false, error: 'Add the linen vendor’s email first (Owner onboarding → Handoff and vendor emails).', to: [], cc: s.vendorCc }
  const linen = items.filter(i => i.linen)
  if (!linen.length) return { ok: false, error: 'There is no linen to order: fill in the home first, or everything at par is already in the unit.', to: s.vendorTo, cc: s.vendorCc }
  const units = Array.from(new Set(linen.map(i => i.unit))).sort((a, b) => a - b)
  const label = (u: number) => linen.find(i => i.unit === u)?.unitLabel || 'Unit ' + (u + 1)
  const keys = Array.from(new Set(linen.map(i => i.name + '|' + (i.size || ''))))
  const qty = (k: string, u: number) => linen.filter(i => i.unit === u && i.name + '|' + (i.size || '') === k).reduce((a, i) => a + i.qty, 0)
  const where = [r.attach.property, r.home?.address].filter(Boolean).join(' · ')
  const origin = process.env.NEXT_PUBLIC_SITE_URL || 'https://lighthouse-stay.vercel.app'
  const multi = units.length > 1
  const total = linen.reduce((a, i) => a + i.qty, 0)
  const html = stayEmail({
    origin, preheader: `Linen quote request for ${where || 'a new home'}: ${total} pieces.`,
    eyebrow: 'Quote request', heading: 'Linen quote request',
    paragraphs: ['Hello,', `We are setting up ${multi ? units.length + ' new vacation rental units' : 'a new vacation rental home'} at <b>${escHtml(where || 'a new property')}</b> and would like a quote for the linen below. The quantities are the full amount needed${multi ? ', shown for each unit and in total' : ''}.`],
    table: { head: ['Item', 'Size', ...(multi ? units.map(u => escHtml(label(u))) : []), 'Total'], alignRight: [...(multi ? units.map((_, i) => i + 2) : []), (multi ? units.length : 0) + 2],
      rows: [...keys.map(k => { const [n, z] = k.split('|'); const per = units.map(u => qty(k, u)); return [escHtml(n), escHtml(z), ...(multi ? per.map(q => (q ? String(q) : '')) : []), String(per.reduce((a, b) => a + b, 0))] }), ['<b>Total pieces</b>', '', ...(multi ? units.map(() => '') : []), String(total)]] },
    note: r.linen?.note ? escHtml(r.linen.note).replace(/\n/g, '<br>') : undefined,
    after: ['Please reply with unit pricing, availability and lead time. If an item is unavailable, we welcome a comparable alternative.', 'Thank you. We look forward to hearing from you.'],
    sign: { name: 'Jon McGill', role: 'General Manager', email: s.replyTo || undefined },
  })
  const subject = `Quote request: linen for ${where || 'a new home'}`
  if (s.replyTo) { const g = await sendGmail({ fromEmail: s.replyTo, to: s.vendorTo, cc: s.vendorCc, subject, html, source: 'owner-onboarding', inboxCopy: true }).catch(() => ({ ok: false })); if (g.ok) return { ok: true, to: s.vendorTo, cc: s.vendorCc } }
  const res = await sendResendEmail({ to: s.vendorTo, cc: s.vendorCc, replyTo: s.replyTo, subject, html })
  return { ok: res.ok, error: res.error, to: s.vendorTo, cc: s.vendorCc }
}

/** THE WALKTHROUGH REQUEST (Jon, 2026-11-13: "create an email to do the walkthrough with a link for marking yes or no so
 *  we can get the actual count"). To whoever walks units; the link opens the count sheet on a phone, no login. */
export async function sendWalkRequest(r: OORecord, origin: string, to: string[], by: string): Promise<{ ok: boolean; error?: string; to: string[] }> {
  const s = await readOOSettings()
  const list = emails(to).length ? emails(to) : s.walkTo
  if (!list.length) return { ok: false, error: 'Add who walks the unit first (Owner onboarding → Handoff and vendor emails).', to: [] }
  if (!r.walk?.key) return { ok: false, error: 'The walkthrough link is not ready.', to: list }
  const site = origin.replace(/\/$/, '')
  const units = [r.home, ...(r.more || [])].filter(Boolean) as NonNullable<OORecord['home']>[]
  const where = [r.attach.property, units.length === 1 ? unitPhrase(r.attach.unitLabel || units[0].unit) : units.length + ' units'].filter(Boolean).join(' · ') || 'a new home'
  const said = r.stock === 'full' ? 'The owner says the home is <b>fully stocked</b>.' : r.stock === 'none' ? 'The owner says <b>nothing has been bought yet</b>.' : 'The owner has ticked what they believe is there.'
  const html = stayEmail({
    origin: site, preheader: `Please walk ${where} and count what is there, so we order only what is missing.`,
    eyebrow: 'Walkthrough needed', heading: `Walk ${where} and count the inventory`,
    paragraphs: ['Hello,', `We are onboarding <b>${escHtml(where)}</b>${r.custom.ownerName ? ' for ' + escHtml(r.custom.ownerName) : ''}. ${said} Before we order anything, please walk the unit and record what is actually there.`],
    list: ['Open the count sheet on your phone (no sign-in needed)', 'For each item, enter how many are there, or tap Yes or No for single items', 'Tap Finish when you are done; it saves as you go'], ordered: true,
    cta: { label: 'Start the walkthrough', url: `${site}/inv/${r.walk.key}` },
    details: { title: 'The home', rows: [['Property', r.attach.property], ...units.map((h, i) => [units.length > 1 ? unitName(h, i) : 'Address', [units.length > 1 ? '' : unitWord(h.unit), h.address, h.access ? 'Access: ' + noCodes(h.access) : ''].filter(Boolean).join(' · ')] as [string, string])] },
    sign: { name: by.split('@')[0].replace(/^./, c => c.toUpperCase()) || 'Stay Hospitality', email: by || undefined }, footer: 'Sent by Lighthouse for Stay Hospitality · Owner onboarding',
  })
  const res = await sendOnboardingMail({ to: list, subject: `Walkthrough needed: ${where}`, html })
  return { ok: res.ok, error: res.error, to: list }
}

/** NEW OWNERS THIS WEEK, FOR BETHANY (Jon, 2026-12-23: "send 1 weekly email with all new owners"). Every owner added to
 *  owner onboarding in the last 7 days, one row each, to Bethany alone. Her other onboarding emails are blocked
 *  (lib/mail-block-rules); this subject and the W-9/ACH handoff are the ones let through. Monday with the weekly update. */
export const WEEKLY_OWNERS_TO = ['bethany@stay-hospitality.com']
export async function sendWeeklyNewOwners(origin: string, opts: { preview?: boolean } = {}): Promise<{ ok: boolean; error?: string; owners: number; subject?: string }> {
  const since = Date.now() - 7 * 86400000
  const rs: OORecord[] = []
  for (const row of await listRecords().catch(() => [])) {
    if ((row as any).archived) continue
    const r = await readRecord(row.code).catch(() => null)
    if (r && Date.parse(r.createdAt) >= since) rs.push(r)
  }
  rs.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  if (!rs.length) return { ok: true, owners: 0 }
  const base = origin.replace(/\/$/, '')
  const rows = rs.map(r => {
    const w = homeWhere(r), d = r.deal || ({} as any)
    const live = d.liveDate ? liveLabel(d.liveDate, new Date(0)) : d.liveTbd ? 'Not known yet' : 'Missing'
    const added = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(new Date(r.createdAt))
    return [
      `<a href="${escHtml(base + '/owner-onboarding/' + r.code)}" style="color:#0A175F;font-weight:600">${escHtml(r.custom.ownerName || 'New owner')}</a>`,
      escHtml(w.where || r.attach.property || r.home?.address || 'Home not entered'),
      escHtml(String(w.n || 1)), escHtml(added), escHtml(live),
      r.payout || (r.entities || []).some((e: any) => e && e.payout) ? 'Received' : 'Not yet',
    ]
  })
  const n = rs.length
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date())
  const subject = `New owners this week: ${n} · ${day}`
  if (opts.preview) return { ok: true, owners: n, subject }
  const html = stayEmail({
    origin, preheader: `${n} new ${n === 1 ? 'owner' : 'owners'} added to owner onboarding this week.`,
    eyebrow: 'Owner onboarding · weekly', heading: n === 1 ? '1 new owner this week' : `${n} new owners this week`,
    paragraphs: ['Hi Bethany,', `${n === 1 ? 'This owner was' : 'These owners were'} added to owner onboarding in the last 7 days. You will still get the setup email for each one as soon as their W-9 and ACH are in.`],
    table: { head: ['Owner', 'Home', 'Units', 'Added', 'Live', 'W-9 / ACH'], rows, alignRight: [2] },
    cta: { label: 'Open owner onboarding', url: base + '/owner-onboarding' },
    footer: 'Sent by Lighthouse for Stay Hospitality · Owner onboarding · once a week',
  })
  const res = await sendOnboardingMail({ to: WEEKLY_OWNERS_TO, subject, html })
  return { ok: res.ok, error: res.error, owners: n, subject }
}

