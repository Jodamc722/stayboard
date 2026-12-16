// THE WEEKLY OWNER NOTE TO ACCOUNTING (Jon, 2026-12-16: "we need to send a weekly email to Bethany with any updates: any
// new ACH and W-9 imported, new owners, management fees, etc., in a simple, beautiful format").
//   · What it covers: the 7 days before the send. New owners added to onboarding (with the management fee sales signed
//     and the business model Guesty has on their listings), W-9s and ACH details received, W-9 / ACH details an owner
//     sent again (record.payoutChanges), homes that went live, and owners newly created in Guesty.
//   · NEVER A TAX ID OR AN ACCOUNT NUMBER: only the last four digits, as the handoff email already does. `mask` hides
//     even those (the sample file).
//   · An empty week still sends one short line ("No owner changes this week"), so Bethany knows it ran.
//   · Settings (app_settings 'oo_weekly_accounting'): off by default; To Bethany, Cc Jon; editable on the Owner
//     onboarding page. Sent once per week (sentWeek), Mondays at 8am Eastern (lib/owner-weekly-accounting-run).
// Pure: no I/O. The email shell is lib/email-layout (import-free). Tested by lib/__tests__/owner-weekly-accounting.test.mjs.
import { stayEmail, escHtml } from './email-layout'
import { homeWhere } from './owner-onboard-where'
import { modelPct, recordListingIds, recordOwnerEmails } from './owner-onboard-internal'

export const WEEKLY_KEY = 'oo_weekly_accounting'
export type WeeklySettings = { on: boolean; to: string[]; cc: string[]; sentWeek?: string; sentAt?: string; lastError?: string; lastTo?: string[] }
// Bethany's address is the accounting address everywhere in Lighthouse (lib/owner-onboard-mail OO_SETTINGS_DEFAULT.to,
// app/api/billing/export ACCOUNTING_TO); Jon is copied by default.
export const WEEKLY_DEFAULT: WeeklySettings = { on: false, to: ['bethany@stay-hospitality.com'], cc: ['jon@stay-hospitality.com'] }
const emails = (v: any) => (Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map((x: any) => String(x || '').trim().toLowerCase()).filter((x: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 10)
/** What is stored, cleaned. A missing list falls back to the default; an emptied Cc stays empty. */
export function cleanWeekly(v: any): WeeklySettings {
  const r = v && typeof v === 'object' ? v : {}
  const to = emails(r.to)
  return { on: r.on === true, to: to.length ? to : WEEKLY_DEFAULT.to.slice(), cc: r.cc == null ? WEEKLY_DEFAULT.cc.slice() : emails(r.cc),
    ...(typeof r.sentWeek === 'string' ? { sentWeek: r.sentWeek } : {}), ...(typeof r.sentAt === 'string' ? { sentAt: r.sentAt } : {}),
    ...(typeof r.lastError === 'string' && r.lastError ? { lastError: r.lastError.slice(0, 300) } : {}), ...(Array.isArray(r.lastTo) ? { lastTo: emails(r.lastTo) } : {}) }
}

const ET = 'America/New_York'
/** YYYY-MM-DD in Eastern time. */
export const etDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ET }).format(d)
/** The week a send belongs to: the Eastern date of that week's Monday. Once per week = once per this key. */
export function weekKey(now: Date): string {
  const day = etDay(now), dow = new Date(day + 'T12:00:00Z').getUTCDay()   // 0 Sunday … 6 Saturday
  const back = (dow + 6) % 7
  return new Date(Date.parse(day + 'T12:00:00Z') - back * 86_400_000).toISOString().slice(0, 10)
}
/** Monday, 8 o'clock Eastern: the scheduled hour. */
export function sendHour(now: Date): boolean {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: ET, weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(now)
  const wd = p.find(x => x.type === 'weekday')?.value, h = Number(p.find(x => x.type === 'hour')?.value)
  return wd === 'Mon' && h === 8
}
const short = (iso: string) => (iso ? new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: iso.length === 10 ? 'UTC' : ET }) : '')

// ── the week, worked out ──
type Payout = { w9: { name: string; business: string; taxClass: string; tinType: string; tinHint: string }; ach: { bank: string; accountType: string; ownership?: string; accountHint: string }; sign: { at: string } }
export type WRec = {
  code: string; createdAt: string; archived?: boolean
  custom: { ownerName: string; ownerEmail?: string; paperworkOnly?: boolean }
  attach: { property: string; unitLabel: string; listingId?: string }
  home: any; more?: any[]; owners?: { email?: string }[]
  entities?: { id: string; name: string; guestyEmail?: string; payout?: Payout | null }[]
  payout?: Payout | null
  deal?: { fee?: number | null; liveDate?: string; llc?: string } | null
  steps: { key: string; status: string; date: string; note?: string }[]
  payoutChanges?: { at: string; entity: string; w9: boolean; ach: boolean }[]
}
export type WGOwner = { id: string; name: string; email: string; listingIds: string[]; createdAt: string }
export type WListing = { id: string; name: string; businessModel: string }
export type Weekly = {
  from: string; to: string
  newOwners: { owner: string; where: string; fee: string; guesty: string; warn: string; live: string; paperworkOnly: boolean; code: string }[]
  w9: { owner: string; entity: string; detail: string; at: string; code: string }[]
  ach: { owner: string; entity: string; detail: string; at: string; code: string }[]
  changed: { owner: string; entity: string; what: string; at: string; code: string }[]
  live: { owner: string; where: string; fee: string; at: string; auto: boolean; code: string }[]
  guesty: { name: string; listings: string; models: string; inLighthouse: boolean }[]
  total: number
}
const inWin = (iso: string | undefined, from: string, to: string) => !!iso && iso >= from && iso < to
const pct = (n: number | null | undefined) => (typeof n === 'number' ? String(n).replace(/\.0+$/, '') + '%' : '')
const TAX: Record<string, string> = { individual: 'Individual', llc: 'LLC', 'c-corp': 'C corp', 's-corp': 'S corp', partnership: 'Partnership', trust: 'Trust or estate', other: 'Other' }
const last4 = (hint: string, mask: boolean) => (mask ? '••••' : String(hint || '').replace(/\D/g, '').slice(-4) || '••••')
function payoutsOf(r: WRec): { name: string; payout: Payout | null }[] {
  const es = r.entities || []
  if (es.length < 2) return [{ name: es[0]?.name || r.deal?.llc || '', payout: r.payout || null }]
  return es.map((e, i) => ({ name: e.name, payout: (i === 0 ? r.payout : e.payout) || null }))
}
const whereOf = (r: WRec) => { try { return homeWhere(r as any).where || r.attach.property || '' } catch { return r.attach.property || '' } }
const modelsFor = (ids: string[], listings: WListing[]) => Array.from(new Set(ids.map(id => listings.find(l => l.id === id)?.businessModel || '').filter(Boolean)))

/** The week, from the records and the synced Guesty data. [from, to) are ISO times. */
export function buildWeekly(o: { records: WRec[]; guestyOwners: WGOwner[]; listings: WListing[]; from: string; to: string; mask?: boolean }): Weekly {
  const { from, to } = o, mask = !!o.mask
  const fromDay = etDay(new Date(from)), toDay = etDay(new Date(to))
  const recs = o.records.filter(r => r && r.code && !r.archived)
  const w: Weekly = { from, to, newOwners: [], w9: [], ach: [], changed: [], live: [], guesty: [], total: 0 }
  for (const r of recs) {
    const owner = r.custom.ownerName || 'Owner'
    const ids = recordListingIds(r)
    const models = modelsFor(ids, o.listings)
    const fee = pct(r.deal?.fee)
    if (inWin(r.createdAt, from, to)) {
      const off = typeof r.deal?.fee === 'number' ? models.filter(m => { const p = modelPct(m); return p != null && p !== r.deal!.fee }) : []
      w.newOwners.push({ owner, where: whereOf(r), fee, guesty: models.join(', '), warn: off.length ? `Deal says ${fee}, Guesty says ${off.join(', ')}` : '', live: r.deal?.liveDate || '', paperworkOnly: !!r.custom.paperworkOnly, code: r.code })
    }
    const changes = (r.payoutChanges || []).filter(c => inWin(c.at, from, to))
    for (const c of changes) w.changed.push({ owner, entity: c.entity, what: [c.w9 ? 'W-9' : '', c.ach ? 'ACH / bank details' : ''].filter(Boolean).join(' and ') + ' updated', at: c.at, code: r.code })
    for (const e of payoutsOf(r)) {
      const p = e.payout
      if (!p || !inWin(p.sign?.at, from, to) || changes.some(c => c.at === p.sign.at)) continue
      const ent = e.name && e.name !== owner ? e.name : ''
      w.w9.push({ owner, entity: ent, detail: [p.w9.business || p.w9.name, TAX[p.w9.taxClass] || '', (p.w9.tinType === 'ein' ? 'EIN' : 'SSN') + ' ending ' + last4(p.w9.tinHint, mask)].filter(Boolean).join(' · '), at: p.sign.at, code: r.code })
      w.ach.push({ owner, entity: ent, detail: [p.ach.bank, [p.ach.ownership, p.ach.accountType].filter(Boolean).join(' '), 'account ending ' + last4(p.ach.accountHint, mask)].filter(Boolean).join(' · '), at: p.sign.at, code: r.code })
    }
    const lv = r.steps.find(s => s.key === 'live')
    if (lv?.status === 'done' && lv.date && lv.date.slice(0, 10) >= fromDay && lv.date.slice(0, 10) < toDay) w.live.push({ owner, where: whereOf(r), fee: [fee, models.join(', ')].filter(Boolean).join(' · Guesty: '), at: lv.date.slice(0, 10), auto: /^Auto:/.test(lv.note || ''), code: r.code })
  }
  const known = new Set(recs.flatMap(r => recordOwnerEmails(r)))
  for (const g of o.guestyOwners) {
    if (!inWin(g.createdAt, from, to)) continue
    const ms = modelsFor(g.listingIds, o.listings)
    w.guesty.push({ name: g.name || 'Owner', listings: g.listingIds.length + (g.listingIds.length === 1 ? ' listing' : ' listings'), models: ms.join(', '), inLighthouse: known.has(String(g.email || '').toLowerCase()) })
  }
  w.newOwners.sort((a, b) => a.owner.localeCompare(b.owner))
  for (const k of ['w9', 'ach', 'changed', 'live'] as const) (w[k] as { at: string }[]).sort((a, b) => a.at.localeCompare(b.at))
  w.total = w.newOwners.length + w.w9.length + w.ach.length + w.changed.length + w.live.length + w.guesty.length
  return w
}

const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many)
/** The email: subject and HTML, in the Lighthouse email shell. */
export function weeklyEmail(w: Weekly, origin: string, toName = 'Bethany'): { subject: string; html: string; empty: boolean } {
  const site = origin.replace(/\/$/, '')
  const range = `${short(w.from)} – ${short(new Date(Date.parse(w.to) - 1).toISOString())}`
  const link = (code: string) => `${site}/owner-onboarding/${code}`
  const who = (owner: string, ent: string, code: string) => `<a href="${escHtml(link(code))}" style="color:inherit;text-decoration:none">${escHtml(owner)}</a>${ent ? ' <span style="font-weight:400">· ' + escHtml(ent) + '</span>' : ''}`
  if (!w.total) return {
    empty: true, subject: `Owner update, week of ${range}: no changes`,
    html: stayEmail({ origin: site, preheader: 'No owner changes this week.', eyebrow: 'Owner accounting · ' + range, heading: 'No changes this week',
      paragraphs: [`Hi ${escHtml(toName)},`, 'No new owners, W-9s, ACH details or go-lives in the past seven days. Nothing to set up.'],
      footer: 'Sent by Lighthouse for Stay Hospitality · Weekly owner update' }),
  }
  const sum = [w.newOwners.length ? plural(w.newOwners.length, 'new owner') : '', w.w9.length ? plural(w.w9.length, 'W-9') : '', w.ach.length ? plural(w.ach.length, 'ACH form') : '', w.changed.length ? plural(w.changed.length, 'change') + ' to payout details' : '', w.live.length ? plural(w.live.length, 'home') + ' live' : ''].filter(Boolean)
  const html = stayEmail({
    origin: site, preheader: (sum.join(', ') || 'Owner changes this week') + '.',
    eyebrow: 'Owner accounting · ' + range, heading: 'Weekly owner update',
    paragraphs: [`Hi ${escHtml(toName)},`, `Here is what changed with owners in the past seven days${sum.length ? ': <b>' + escHtml(sum.join(', ')) + '</b>' : ''}.`],
    sections: [
      { title: 'New owners', count: w.newOwners.length, rows: w.newOwners.map(x => ({ main: who(x.owner, '', x.code) + (x.where ? ' <span style="font-weight:400">· ' + escHtml(x.where) + '</span>' : ''),
        sub: [`Management fee ${escHtml(x.fee || 'not entered')}`, x.guesty ? 'Guesty: ' + escHtml(x.guesty) : 'Guesty: no business model yet', x.live ? 'Live ' + escHtml(short(x.live)) : '', x.paperworkOnly ? 'Paperwork only (already in Guesty)' : ''].filter(Boolean).join(' · ') + (x.warn ? `<br><b style="color:#B42318">Check the fee: ${escHtml(x.warn)}</b>` : '') })) },
      { title: 'W-9s received', count: w.w9.length, rows: w.w9.map(x => ({ main: who(x.owner, x.entity, x.code), sub: escHtml(x.detail) + ' · ' + escHtml(short(x.at)) })) },
      { title: 'ACH / payout details received', count: w.ach.length, rows: w.ach.map(x => ({ main: who(x.owner, x.entity, x.code), sub: escHtml(x.detail) + ' · ' + escHtml(short(x.at)) })) },
      { title: 'Changes to payout or W-9 details', count: w.changed.length, rows: w.changed.map(x => ({ main: who(x.owner, x.entity, x.code), sub: escHtml(x.what) + ' · ' + escHtml(short(x.at)) })) },
      { title: 'Went live', count: w.live.length, rows: w.live.map(x => ({ main: who(x.owner, '', x.code) + (x.where ? ' <span style="font-weight:400">· ' + escHtml(x.where) + '</span>' : ''), sub: [x.fee ? 'Fee ' + escHtml(x.fee) : '', 'Live ' + escHtml(short(x.at)) + (x.auto ? ' (taking guests for two weeks)' : '')].filter(Boolean).join(' · ') })) },
      { title: 'New owners in Guesty', count: w.guesty.length, rows: w.guesty.map(x => ({ main: escHtml(x.name), sub: [escHtml(x.listings), x.models ? 'Business model: ' + escHtml(x.models) : 'No business model yet', x.inLighthouse ? '' : 'Not in Lighthouse onboarding'].filter(Boolean).join(' · ') })) },
    ],
    cta: { label: 'Open owner onboarding', url: site + '/owner-onboarding' },
    ctaNote: 'Sign in to download the filled W-9 and ACH forms.',
    note: '<b>Tax IDs and bank numbers are never emailed.</b> Only the last four digits are shown; the full forms stay encrypted in Lighthouse.',
    footer: 'Sent by Lighthouse for Stay Hospitality · Weekly owner update',
  })
  return { empty: false, subject: `Owner update, week of ${range}: ${sum.join(', ')}`, html }
}
