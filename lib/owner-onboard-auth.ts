// THE OWNER'S SIGN-IN TO THEIR ONBOARDING LINK (Jon, 2026-11-12: "we should have them add a password. The
// password and link should be sent to their email, magic link").
//   · The team emails the owner a link. Opening it signs them in and asks them to create a password.
//   · THE LINK ALWAYS WORKS (Jon, 2026-12-02: "the link should always work"). Until an owner has created their
//     password, every email to them carries the same setup link, which does not expire and can be opened again and
//     again; creating the password retires it. An owner WITH a password gets a one-time link (7 days), because by
//     then the portal holds their tax and bank details; when that one is spent or old, the page asks for their
//     password and never shows a dead end. An old link from before this rule emails its owner a fresh one.
//   · After that the link asks for the password, or emails a fresh link to the address on file (30 minutes).
//   · A link made with no owner email stays open by its code until an email or password is added.
// Passwords are stored as scrypt hashes; link tokens as SHA-256 hashes; the session is a signed, http-only cookie.
// Server-only.
import 'server-only'
import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import type { OORecord, OOAuth } from './owner-onboard'
import { gmOf } from './owner-onboard'
import type { RemindKind } from './owner-onboard-remind'
import { stayEmail, escHtml } from './email-layout'
import { readOOSettings, sendOnboardingMail } from './owner-onboard-mail'
import { homeWhere } from './owner-onboard-where'
import { onePerEmail } from './owner-onboard-remind'
import { supabaseAdmin } from './supabase-admin'

const secret = () => process.env.VAULT_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.RESEND_API_KEY || 'stay-owner-onboarding'
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const cookieName = (code: string) => 'oj_' + code
// SEVERAL OWNERS, EACH WITH THEIR OWN ACCOUNT (Jon, 2026-11-13). An account is one owner on the link: the first owner
// ('p', kept in custom + auth) or one added later (owners[]). Each has its own invite, password and session; the
// session cookie names the account it belongs to, so removing an owner ends their access at once.
type Acct = { id: string; name: string; email: string; auth: OOAuth | null | undefined }
export function accounts(r: OORecord): Acct[] {
  return [{ id: 'p', name: r.custom.ownerName, email: r.custom.ownerEmail, auth: r.auth }, ...(r.owners || []).map(o => ({ id: o.id, name: o.name, email: o.email, auth: o.auth }))]
}
export const account = (r: OORecord, id: string) => accounts(r).find(a => a.id === id) || null
/** The account's sign-in record, created if it has none yet. */
function authOf(r: OORecord, id: string): OOAuth {
  const mk = (): OOAuth => ({ tokens: [], sent: [], ver: 1 })
  if (id === 'p') return (r.auth = r.auth || mk())
  const o = (r.owners || []).find(x => x.id === id)
  if (!o) throw new Error('No such owner on this link.')
  return (o.auth = o.auth || mk())
}
const sig = (r: OORecord, id: string) => crypto.createHmac('sha256', secret()).update(r.code + ':' + id + ':' + (r.auth?.ver || 1)).digest('hex')
const legacySig = (r: OORecord) => crypto.createHmac('sha256', secret()).update(r.code + ':' + (r.auth?.ver || 1)).digest('hex')
const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** Does this link need a sign-in at all? Only once an owner on it has an email or a password. */
export const isProtected = (r: OORecord) => accounts(r).some(a => !!(a.auth?.pass || a.email))
/** Which owner is signed in on this browser ('p' = the first), or null. An unprotected link is the first owner's. */
export function whoSignedIn(req: NextRequest, r: OORecord): string | null {
  if (!isProtected(r)) return 'p'
  const c = req.cookies.get(cookieName(r.code))?.value || ''
  if (!c) return null
  const dot = c.indexOf('.')
  if (dot < 0) return same(c, legacySig(r)) ? 'p' : null          // sessions from before owners had their own accounts
  const id = c.slice(0, dot)
  return account(r, id) && same(c.slice(dot + 1), sig(r, id)) ? id : null
}
export const signedIn = (req: NextRequest, r: OORecord): boolean => whoSignedIn(req, r) !== null
export function sessionCookie(r: OORecord, id = 'p') {
  return { name: cookieName(r.code), value: id + '.' + sig(r, id), httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/', maxAge: 60 * 60 * 24 * 60 }
}
export function clearedCookie(r: OORecord) { return { ...sessionCookie(r), value: '', maxAge: 0 } }
export function setPassword(r: OORecord, pw: string, id = 'p') {
  const a = authOf(r, id), salt = crypto.randomBytes(16).toString('hex')
  a.pass = { salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') }
  if (!a.activatedAt) a.activatedAt = new Date().toISOString()
  a.lastSeenAt = new Date().toISOString()
}
/** The owner just signed in. The caller saves the record. */
export function seen(r: OORecord, id = 'p') { authOf(r, id).lastSeenAt = new Date().toISOString() }
const passOk = (a: OOAuth | null | undefined, pw: string) => { const p = a?.pass; if (!p) return false; const h = crypto.scryptSync(pw, p.salt, 64), want = Buffer.from(p.hash, 'hex'); return h.length === want.length && crypto.timingSafeEqual(h, want) }
/** Whose password is this? With an email, only that owner's is tried; without one (a single-owner link), anyone's. */
export function matchPassword(r: OORecord, pw: string, email?: string): string | null {
  const e = String(email || '').trim().toLowerCase()
  for (const a of accounts(r)) { if (e && a.email.trim().toLowerCase() !== e) continue; if (passOk(a.auth, pw)) return a.id }
  return null
}
/** A new one-time link token for one owner; the caller saves the record. */
export function newToken(r: OORecord, minutes: number, id = 'p'): string {
  const a = authOf(r, id), t = crypto.randomBytes(24).toString('hex'), now = Date.now()
  a.tokens = [...a.tokens.filter(x => x.exp > now).slice(-4), { h: sha(t), exp: now + minutes * 60_000 }]
  return t
}
/** THE SETUP LINK: one key per owner that works for as long as they have no password. Never stored; it is derived
 *  from the server's secret, the link's code, the owner and the link's version, so it cannot be guessed. */
export const setupKey = (r: OORecord, id = 'p') => 's' + crypto.createHmac('sha256', secret()).update('setup:' + r.code + ':' + id + ':' + (r.auth?.ver || 1)).digest('hex').slice(0, 47)
/** Open a link: returns whose it was. A setup link opens every time until that owner has a password; a one-time
 *  token is spent. The caller saves the record. */
export function useToken(r: OORecord, t: string): string | null {
  if (!t) return null
  const h = sha(t), now = Date.now()
  for (const a of accounts(r)) { if (!a.auth?.pass && same(h, sha(setupKey(r, a.id)))) return a.id }
  for (const a of accounts(r)) {
    const i = a.auth ? a.auth.tokens.findIndex(x => x.h === h && x.exp > now) : -1
    if (i >= 0) { a.auth!.tokens.splice(i, 1); return a.id }
  }
  return null
}
/** No more than three emailed links an hour per owner. */
export function canSend(r: OORecord, id = 'p'): boolean {
  const a = authOf(r, id), now = Date.now()
  a.sent = a.sent.filter(t => now - t < 3_600_000)
  if (a.sent.length >= 3) return false
  a.sent.push(now); return true
}
/** One account per email address (lib/owner-onboard-remind): the loops that email owners use this. */
export const emailAccounts = (r: OORecord) => onePerEmail(accounts(r))

/** AT MOST ONE SIGN-IN EMAIL PER ADDRESS PER MINUTE, ACROSS EVERY SERVER (Jon, 2026-12-15). canSend's three-an-hour
 *  count lives on the record, so requests that arrive together all read it before any of them saves, and all pass
 *  (four clicks sent Dr. Challa eight emails). This claim is a row insert on a unique key, which the database lets
 *  only one request win. Fails closed: if the claim cannot be made, nothing is sent. */
export async function claimLinkSend(code: string, email: string): Promise<boolean> {
  const minute = Math.floor(Date.now() / 60_000)
  const key = `oo_send:${code}:${sha(String(email).trim().toLowerCase()).slice(0, 16)}:${minute}`
  try {
    const db = supabaseAdmin()
    const { error } = await db.from('app_settings').insert({ key, value: '1', updated_by: 'owner-signin-link', updated_at: new Date().toISOString() })
    if (error) return false
    // tidy: claims older than a day are no longer needed
    if (minute % 30 === 0) await db.from('app_settings').delete().like('key', 'oo_send:%').lt('updated_at', new Date(Date.now() - 86_400_000).toISOString())
    return true
  } catch { return false }
}
export const emailHint = (e: string) => { const [u, d] = String(e || '').split('@'); return u && d ? u.slice(0, 2) + '•••@' + d : '' }

// ── THE ORDER-LIST EMAIL, AS THE TEAM SEES IT BEFORE IT GOES. The subject and the message are editable; the greeting
// (each owner's own first name), the three steps, the button and the signature are fixed. ──
export const ORDER_EMAIL_STEPS = ['Review the list', 'Mark anything you already own, and we will take it off', 'Approve it for us to order, or choose to order the items yourself']
export function orderEmailDefaults(r: OORecord): { subject: string; message: string } {
  const w = homeWhere(r), home = w.ownerSubject
  return { subject: `Your order list is ready for review${home ? ' · ' + home : ''}`,
    message: `We have put together the list of items needed to get ${w.many ? 'your ' + w.ownerWhere : 'your home' + (home ? ' at ' + home : '')} guest-ready, based on what you told us is already there and our walk of the home. Each item shows how many are needed.\n\nWe can place the order for you as soon as you approve it, or you can order the items yourself and tick them off as they arrive. Linen is quoted separately and is not on this list.` }
}
/** The team's plain-text message as email paragraphs: a blank line starts a new one. */
const orderMessageHtml = (t: string) => String(t || '').slice(0, 4000).split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).slice(0, 12).map(p => escHtml(p).replace(/\n/g, '<br>'))
/** Who it goes to and what it says, for the desk's preview. */
export async function orderEmailPreview(r: OORecord) {
  const to = emailAccounts(r).filter(a => a.email)
  const cc = ((await readOOSettings().catch(() => null))?.teamCc || []).filter(e => !to.some(a => a.email.toLowerCase() === e))
  const gm = gmOf(r.custom.gm)
  return { to: to.map(a => ({ name: a.name, email: a.email })), cc, ...orderEmailDefaults(r), steps: ORDER_EMAIL_STEPS, button: 'Review my order list', note: 'Nothing is ordered until you approve the list.', from: gm.name }
}
const esc = (s: string) => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c])
export async function emailMagicLink(r: OORecord, origin: string, kind: 'invite' | 'signin' | 'order' | 'remind', id = 'p', remind?: { kind: RemindKind; n: number }, custom?: { subject?: string; message?: string }, mode?: { draft?: boolean }): Promise<{ ok: boolean; error?: string; draftId?: string }> {
  const who = account(r, id)
  const to = who?.email || ''
  if (!who || !to) return { ok: false, error: 'There is no email for this owner.' }
  // THE TEAM IS CC'D ON THE OWNER'S INVITE AND ORDER-LIST EMAILS (Jon, 2026-11-13: "the copy, I mean cc on the invite
  // emails to our team"), so the owner sees who is on their team and a reply-all reaches everyone. An email that
  // several people receive cannot carry a one-time sign-in button: whoever clicked it first would be signed in AS THE
  // OWNER and would use the link up. So the shared email's button opens the portal's sign-in page, and the owner's
  // private one-time link goes in a second email, sent to the owner alone.
  // ONE EMAIL PER STEP FOR THE OWNER (Jon, 2026-12-11: "why are we doubling up on the emails on owner portals"): once
  // the welcome has gone, it already carried the portal steps and the portal link and said a private sign-in email
  // follows. The invite then sends only that private sign-in email, not a second "your portal is ready" email.
  // DRAFT ONLY (agent op onboard_record_create, Jon 2026-12-14): the invite goes to the owner alone, with their own
  // setup link, into the sending mailbox's Gmail drafts for a person to read and send. Nothing is sent from here.
  const draft = !!mode?.draft && kind === 'invite'
  const welcomed = !draft && kind === 'invite' && !r.custom.paperworkOnly && !!r.intro
  const shared = !draft && ((kind === 'invite' && !welcomed) || kind === 'order')
  const cc = shared ? (await readOOSettings().catch(() => null))?.teamCc.filter(e => e !== to.toLowerCase()) || [] : []
  const needsPrivate = welcomed || (shared && (kind === 'invite' || !who.auth?.pass))
  // no password yet → their setup link, which always works; a password → a one-time link
  const setup = !who.auth?.pass
  const token = shared || welcomed ? '' : setup ? setupKey(r, id) : newToken(r, kind === 'signin' ? 30 : 60 * 24 * 7, id)
  const link = origin.replace(/\/$/, '') + '/join/' + r.code + (token ? '?k=' + token : '')
  const first = (who.name || '').split(' ')[0] || 'there'
  // one unit, or all of them (Jon, 2026-12-09: TVLTL's 9 units came out as "Surfside, Unit Surfside 1")
  // ONE PHONE NUMBER (oo_settings.phone, 2026-12-11): when it is set, every onboarding email gives it
  const ooPhone = (await readOOSettings().catch(() => null))?.phone || ''
  const w = homeWhere(r), gm = ooPhone ? { ...gmOf(r.custom.gm), phone: ooPhone } : gmOf(r.custom.gm), home = w.ownerSubject
  const paperOnly = !!r.custom.paperworkOnly
  // where the paperwork-only owner's homes are, said once: "Surfside" for 9 homes, "Surfside 1" for one
  const paperPlace = w.many ? w.place : w.where
  const site = origin.replace(/\/$/, '')
  const gmFirst = (gm.name || '').split(' ')[0] || 'our team'
  // "your home at Surfside 1" · "your homes at Surfside (9 units)"
  // to owners, homes (Hospitality): "for your 9 homes at Surfside" · "at Surfside 1"
  const at = w.many ? ' for your <b>' + escHtml(w.ownerWhere) + '</b>' : w.where ? ' at <b>' + escHtml(w.where) + '</b>' : ''
  const yours = w.many ? 'your <b>' + escHtml(w.ownerWhere) + '</b>' : 'your home' + at
  const noun = w.noun
  const copy: { eyebrow: string; heading: string; pre: string; paragraphs: string[]; list?: string[]; lead?: string[]; cta: string; after: string[]; note: string } = kind === 'order' ? {
    eyebrow: 'For your review', heading: 'Your order list is ready for review',
    pre: 'The items your home needs to be guest-ready, with quantities and prices.',
    // the message is the team's to edit before it goes (Jon, 2026-11-18: "should show preview of email. Also I should be able to edit")
    paragraphs: [`Hi ${escHtml(first)},`, ...orderMessageHtml(custom?.message || orderEmailDefaults(r).message)],
    list: ORDER_EMAIL_STEPS,
    cta: 'Review my order list', after: ['If you have any questions about an item, reply to this email.'],
    note: 'Nothing is ordered until you approve the list.',
  } : kind === 'remind' && remind ? remindCopy(remind, { first, at, yours, noun, paperOnly, gmPhone: gm.phone, portal: link + (link.includes('?') ? '&' : '?') + 'step=home', many: w.many }) : kind === 'invite' && paperOnly ? {
    // PAPERWORK ONLY (Jon, 2026-12-09): the owner is already with us; the portal asks for the W-9 and ACH and nothing else
    eyebrow: 'Owner portal', heading: 'Your W-9 and payout details',
    pre: 'Two short forms so we can pay you. About three minutes.',
    // Hospitality's wording (2026-12-09): a welcome first, the building said once
    paragraphs: [`Hi ${escHtml(first)},`, ...(paperPlace ? [`Welcome to Stay Hospitality. We’re glad to be caring for your ${w.many ? 'homes' : 'home'} at <b>${escHtml(paperPlace)}</b>.`] : ['Welcome to Stay Hospitality.']), `To set up payouts for your ${w.many ? escHtml(String(w.n)) + ' homes' : 'home'}, we need two things from you. It takes about three minutes in your owner portal:`],
    list: ['Your W-9 details', 'The bank account you want your payouts sent to'],
    cta: 'Send my W-9 and payout details', after: [`If you have a question, reply to this email${gm.phone ? ' or call ' + escHtml(gmFirst) + ' at ' + escHtml(gm.phone) : ''}.`],
    note: 'Your tax ID and bank details are encrypted the moment you send them, and we will never ask for them by email.',
  } : kind === 'invite' ? {
    // THE INVITE IS THE OWNER-PORTAL EMAIL, NOT THE WELCOME (Jon, 2026-11-16: "The send invite is separate, it's a
    // reminder / owner portal email vs an intro email"). The introduction comes from Nick or Jon (introEmail, on the
    // desk); this one only says the portal is ready, what it asks for, and how to get in.
    eyebrow: 'Owner portal', heading: 'Your owner portal is ready',
    pre: 'Set up your owner portal: about ten minutes, and it saves as you go.',
    paragraphs: [`Hi ${escHtml(first)},`, `${w.many ? 'Your owner portal' + at : 'Your owner portal for ' + yours} is ready. It is where we collect what we need to get the ${noun} guest-ready, and where you can follow every step.`, 'It takes about ten minutes and saves as you go:'],
    list: [w.many ? `Tell us about each of your ${w.ownerWhere.split(' ')[0]} homes` : 'Tell us about the home', w.many ? 'Confirm what’s already in each home, so we only order what’s missing' : 'Confirm what is already in it, so we only order what is missing', 'Send your W-9 and payout details securely'],
    lead: [`After that, the portal shows each step, from photography and your ${w.many ? 'listings' : 'listing'} to your onboarding call and going live.`],
    cta: 'Set up my owner portal', after: [`If you have a question, reply to this email${gm.phone ? ' or call ' + escHtml(gmFirst) + ' at ' + escHtml(gm.phone) : ''}.`],
    note: 'Your tax ID and bank details are encrypted the moment you send them, and we will never ask for them by email.',
  } : {
    eyebrow: 'Owner portal', heading: 'Sign in to your owner portal',
    pre: setup ? 'Your link to your owner portal.' : 'Your one-time sign-in link. It works for the next 30 minutes.',
    paragraphs: [`Hi ${escHtml(first)},`, setup ? 'Use the button below to open your owner portal and create your password.' : 'Use the button below to sign in to your owner portal. The link works once, for the next 30 minutes.'],
    cta: 'Sign in', after: [],
    note: 'Did not ask for this? You can safely ignore this email. Nobody can sign in without the link.',
  }
  const html = stayEmail({
    origin: site, preheader: copy.pre, eyebrow: copy.eyebrow, heading: copy.heading, paragraphs: copy.paragraphs, list: copy.list, lead: copy.lead,
    // the call reminders' buttons book the call (intro: the welcome's own link; ocall: the onboarding-call link); every other button opens the portal
    cta: { label: copy.cta, url: kind === 'remind' && remind?.kind === 'call' ? site + '/book/intro-call?o=' + r.code : kind === 'remind' && remind?.kind === 'ocall' ? site + '/book/onboarding-call?o=' + r.code : link },
    ctaNote: shared ? (needsPrivate ? `${kind === 'invite' && paperOnly ? 'Your private sign-in link is on its way in a separate email, for your security.' : 'For your security, your private sign-in link arrives in a separate email sent only to you.'} Use it the first time to create your password. After that, sign in any time to <a href="${escHtml(site)}/portal" style="color:#7A7B80">your owner portal</a> with your email and password.` : `Sign in with your email and password. If you have forgotten it, the sign-in page can email you a new link.`) : setup ? `This button opens your portal whenever you need it, until you create your password. After that, sign in any time to <a href="${escHtml(site)}/portal" style="color:#7A7B80">your owner portal</a> with your email and password.` : kind === 'remind' && remind?.kind === 'call' ? `The button opens a page with open times. Pick one and I will call you then.` : kind === 'remind' && remind?.kind === 'ocall' ? `The button opens a page with open times. Pick one and a calendar invitation arrives by email.` : kind === 'remind' ? `This button signs you in once and works for 7 days. After that, sign in any time to <a href="${escHtml(site)}/portal" style="color:#7A7B80">your owner portal</a> with your email and password.` : kind === 'signin' ? `You can also sign in any time to <a href="${escHtml(site)}/portal" style="color:#7A7B80">your owner portal</a> with your email and password.` : `This button signs you in once and works for 7 days. You will create a password on your first visit, and after that you can sign in any time to <a href="${escHtml(site)}/portal" style="color:#7A7B80">your owner portal</a>.`,
    note: copy.note, after: copy.after,
    sign: { name: gm.name, role: gm.role, phone: gm.phone, email: gm.email, photo: gm.photo ? (gm.photo.startsWith('/') ? site + gm.photo : gm.photo) : undefined },
  })
  if (draft) {
    const box = (await readOOSettings().catch(() => null))?.replyTo || ''
    if (!box) return { ok: false, error: 'No sending mailbox in the onboarding settings.' }
    const subject = paperOnly ? (w.many ? `Set up your payouts for your ${w.n} ${w.place ? w.place + ' ' : ''}homes · Stay Hospitality` : `Set up your payouts for your home${w.where ? ' at ' + w.where : ''} · Stay Hospitality`) : `Your Stay Hospitality owner portal is ready${home ? ' · ' + home : ''}`
    const { draftGmail } = await import('./gmail-send')
    const d = await draftGmail({ fromEmail: box, to: [to], subject, html })
    return d.ok ? { ok: true, draftId: d.draftId } : { ok: false, error: d.error }
  }
  const res = welcomed ? { ok: true as boolean, error: undefined as string | undefined } : await sendOnboardingMail({ to: [to], cc, subject: kind === 'remind' && remind ? REMIND_SUBJECT[remind.kind] + (home ? ' · ' + home : '') : kind === 'order' ? (String(custom?.subject || '').trim().slice(0, 200) || orderEmailDefaults(r).subject) : kind === 'invite' ? (paperOnly ? (w.many ? `Set up your payouts for your ${w.n} ${w.place ? w.place + ' ' : ''}homes · Stay Hospitality` : `Set up your payouts for your home${w.where ? ' at ' + w.where : ''} · Stay Hospitality`) : `Your Stay Hospitality owner portal is ready${home ? ' · ' + home : ''}`) : 'Your Stay Hospitality sign-in link', html })
  if (res.ok && kind === 'invite') authOf(r, id).invitedAt = new Date().toISOString()
  // the owner's own way in, to the owner alone
  if (res.ok && needsPrivate) {
    const t = setup ? setupKey(r, id) : newToken(r, 60 * 24 * 7, id)
    const mine = await sendOnboardingMail({ to: [to], subject: 'Your private sign-in link · Stay Hospitality owner portal', html: stayEmail({
      origin: site, preheader: 'Sent only to you. Use it to sign in and create your password.', eyebrow: 'Owner portal · private', heading: 'Your private sign-in link',
      paragraphs: [`Hi ${escHtml(first)},`, `This is your private link to your Stay Hospitality owner portal${at}. It is sent only to you. Use it to sign in${who.auth?.pass ? '' : ' and create your password'}.`],
      cta: { label: who.auth?.pass ? 'Sign in to my portal' : 'Set up my owner portal', url: site + '/join/' + r.code + '?k=' + t },
      ctaNote: setup ? `This button opens your portal whenever you need it, until you create your password. After that, sign in any time to <a href="${escHtml(site)}/portal" style="color:#7A7B80">your owner portal</a> with your email and password.` : `This button signs you in once and works for 7 days. You can also sign in any time to <a href="${escHtml(site)}/portal" style="color:#7A7B80">your owner portal</a> with your email and password.`,
      note: 'Please do not forward this email: the button signs in whoever clicks it.',
      // paperwork only (Hospitality, 2026-12-09): end on the way to ask
      after: kind === 'invite' && paperOnly ? ['Questions? Just reply to this email.'] : undefined,
      sign: { name: gm.name, role: gm.role, phone: gm.phone, email: gm.email, photo: gm.photo ? (gm.photo.startsWith('/') ? site + gm.photo : gm.photo) : undefined },
    }) })
    if (!mine.ok) return { ok: false, error: welcomed ? 'The owner’s private sign-in link did not send: ' + (mine.error || 'try “Send again”.') : 'The owner portal email went, but the owner’s private sign-in link did not: ' + (mine.error || 'try “Send again”.') }
  }
  return { ok: res.ok, error: res.error }
}

// ── REMINDERS (lib/owner-onboard-remind): short, specific, and kinder each time. There is no last one (Jon,
//    2026-12-02), so none says it is; from the third on, each offers a call or a reply instead. ──
const REMIND_SUBJECT: Record<RemindKind, string> = { start: 'Reminder: set up your Stay Hospitality owner portal', home: 'Reminder: tell us about your home', supplies: 'Reminder: your supplies check', paperwork: 'Reminder: your W-9 and payout details', order: 'Reminder: your order list is waiting for approval', call: 'Reminder: finish your home details and schedule your call', ocall: 'Reminder: book your onboarding call' }
function remindCopy(m: { kind: RemindKind; n: number }, c: { first: string; at: string; yours?: string; noun?: string; paperOnly?: boolean; gmPhone?: string; portal?: string; many?: boolean }) {
  const noun = c.noun || 'home', yours = c.yours || 'your home' + c.at
  const hi = `Hi ${escHtml(c.first)},`
  const last = m.n >= 3 ? [`If now is not a good time, or something is holding you up, just reply${c.gmPhone ? ' or call me at ' + escHtml(c.gmPhone) : ''} and we will work around it.`] : ['If you have a question, reply to this email and it comes straight to me.']
  const by: Record<RemindKind, { heading: string; pre: string; paragraphs: string[]; list?: string[]; cta: string; note: string }> = {
    start: { heading: m.n === 1 ? 'Your owner portal is ready when you are' : 'Your owner portal is still waiting', pre: 'It takes about ten minutes and it is the first step to getting your home live.',
      paragraphs: [hi, c.paperOnly ? `A quick reminder that your owner portal${c.at} is ready. All we need now is your W-9 and payout details. It takes about three minutes.` : `A quick reminder that your owner portal${c.at} is ready. Setting it up takes about ten minutes, and it is the first step to getting your ${noun} live and earning.`], list: c.paperOnly ? ['Create your password', 'Send your W-9 and payout details securely'] : ['Create your password', `Tell us about the ${noun}`, 'Send your W-9 and payout details securely'], cta: c.paperOnly ? 'Send my W-9 and payout details' : 'Set up my owner portal',
      note: 'Your tax ID and bank details are encrypted the moment you send them, and we will never ask for them by email.' },
    home: { heading: 'Pick up where you left off', pre: 'A few details about the home and we can get moving.',
      paragraphs: [hi, `Thank you for setting up your portal. The next step is to tell us about ${yours}: its size, beds, kitchen and Wi-Fi. It takes a few minutes, and everything after it depends on it.`], cta: 'Tell us about my home',
      note: 'It saves as you go, so you can stop and come back any time.' },
    supplies: { heading: 'One quick step: what is already in the home', pre: 'Tap one answer and you are done; our team confirms the rest.',
      paragraphs: [hi, `We are ready to work out what ${yours} ${noun === 'homes' ? 'need' : 'needs'} before guests arrive. Please tell us what is already there. You do not need a perfect count: one tap for "fully stocked" or "nothing bought yet" is enough, and our team walks the home to confirm before anything is ordered.`], cta: 'Do my supplies check',
      note: 'Nothing is ordered without your approval.' },
    paperwork: { heading: 'We still need your W-9 and payout details', pre: 'So we can pay you. It takes about three minutes.',
      paragraphs: [hi, `We are nearly there. To set up payouts for ${yours} we still need two things from you. It takes about three minutes:`], list: ['Your W-9 details', 'The bank account you want your payouts sent to'], cta: c.paperOnly ? 'Send my W-9 and payout details' : 'Finish my paperwork',
      note: 'Your tax ID and bank details are encrypted the moment you send them, and only the last four digits are ever shown again. We will never ask for them by email.' },
    // THE INTRO CALL, DAILY (Jon, 2026-12-14): the welcome's two steps again. The button books the call; the portal
    // link (the owner's own, this email goes to them alone) is in the text.
    call: { heading: 'Two quick steps to get started', pre: 'Finish your home details and pick a time for a 15-minute call.',
      paragraphs: [hi, `A quick reminder of the two first steps for ${yours}:`], list: [`<b>Finish your home details:</b> ${c.many ? 'for each unit, ' : ''}the unit number, bedrooms, and how many beds of each size. It saves as you go.${c.portal ? ` <a href="${escHtml(c.portal)}" style="color:inherit">Open my home details</a>` : ''}`, '<b>Schedule your call:</b> pick a time for a 15-minute intro phone call, and I will call you then.'], cta: 'Schedule my call',
      note: 'Already booked or spoken with us? Just reply and we will stop these reminders.' },
    // THE ONBOARDING CALL, EVERY 36 HOURS (Jon, 2026-12-18): the booking-link email (lib/owner-onboard-callinvite) again,
    // until the call is booked. The button is the same onboarding-call booking link, carrying their code.
    ocall: { heading: c.many ? 'Your listings are ready. Book your onboarding call' : 'Your listing is ready. Book your onboarding call', pre: 'Pick a time for your onboarding call: the last step before going live.',
      paragraphs: [hi, `A quick reminder that the photos and ${c.many ? 'listings' : 'listing'} for ${yours} are ready. The last step is your onboarding call, where we walk through the ${c.many ? 'listings' : 'listing'} and the pricing strategy together.`], cta: 'Pick a time',
      note: 'Already booked or spoken with us? Just reply and we will stop these reminders.' },
    order: { heading: 'Your order list is waiting for your approval', pre: 'We place the order as soon as you approve it.',
      paragraphs: [hi, `Your order list${c.at} is ready, and we are holding the order until you have looked at it. Please review it, mark anything you already own, and approve it or tell us what to change.`], cta: 'Review and approve',
      note: 'Getting the home stocked is usually what decides the go-live date, so an early answer helps.' },
  }
  const x = by[m.kind]
  return { eyebrow: 'A quick reminder', heading: x.heading, pre: x.pre, paragraphs: x.paragraphs, list: x.list, lead: undefined as string[] | undefined, cta: x.cta, after: last, note: x.note }
}
