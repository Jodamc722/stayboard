// BOTANICA DAILY PICKUP FOR PACER — the server half (reads, the link, the send). Numbers and HTML: lib/botanica-pacer-rules.
// Jon 2026-12-21: "send this to Pacer every morning with the link to the Botanica report"; card "Yes, daily at 7 AM from tomorrow".
//   Switch:   app_settings 'botanica_pacer_daily' {on, to, cc, from, linkCode, passcodeSentAt, lastSent}. Off = nothing is sent.
//   Fresh:    the Cloudbeds reservations sync must be under MAX_SYNC_AGE_MIN old, else no send and one note to the sender.
//   Link:     Pacer has its OWN 'botanica' share_links row (not the 'botanica-report' row other readers use), minted here
//             the first time, with a generated passcode that goes to Pacer ONCE in its own short email and is never stored
//             in clear, logged or returned. Revoke or rotate it in the link hub like any other link.
//   Once:     lastSent = the ET day already sent; a second run that day does nothing unless forced.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { sendGmail } from './gmail-send'
import { generatePasscode, newCode, getLink } from './share-links-server'
import { hintOf, linkUsable } from './share-links'
import { storablePasscode } from './passcode-gate'
import { loadStays, inScope, sellableRooms } from './garden/segments'
import {
  PACER_KEY, PACER_DEFAULT, MAX_SYNC_AGE_MIN, type PacerSettings, type Res, type BookStay,
  INSIGHTS_KEY, pickInsights, guestNameSet, newRows, cancelled, pickup, onTheBooks, periods, addDays, buildPacerEmail, esc,
} from './botanica-pacer-rules'

const etToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const RES_COLS = 'id,status,source,check_in,check_out,nights,room_revenue,total,room_names,booked_at,modified_at,guest_name'

/** Botanica-relevant reservation rows booked or changed since `from` (ET day; read a day wide on each side for the zone). */
async function readRecent(from: string): Promise<Res[]> {
  const db = supabaseAdmin(), lo = addDays(from, -1) + 'T00:00:00Z'
  const [a, b] = await Promise.all([
    db.from('garden_reservations').select(RES_COLS).gte('booked_at', lo).limit(5000),
    db.from('garden_reservations').select(RES_COLS).gte('modified_at', lo).ilike('status', '%cancel%').limit(5000),
  ])
  if (a.error || b.error) throw new Error('reservations read failed')
  const seen = new Map<string, Res>()
  for (const r of [...(a.data || []), ...(b.data || [])] as any[]) seen.set(String(r.id), r)
  return Array.from(seen.values())
}

async function syncAgeMin(): Promise<number | null> {
  const { data } = await supabaseAdmin().from('garden_sync_status').select('last_sync_at').eq('entity', 'reservations').maybeSingle()
  const t = Date.parse(String((data as any)?.last_sync_at || ''))
  return Number.isFinite(t) ? Math.round((Date.now() - t) / 60000) : null
}

export type PacerRun = { ok: boolean; sent?: boolean; skipped?: string; preview?: boolean; to?: string[]; cc?: string[]; subject?: string; html?: string; numbers?: any; linkReady?: boolean; error?: string }

/** Builds the day's email (and sends it unless preview). force = an admin's "send now", past the hour and the once-a-day guard. */
export async function runBotanicaPacer(site: string, opts: { preview?: boolean; force?: boolean } = {}): Promise<PacerRun> {
  const cfg: PacerSettings = { ...PACER_DEFAULT, ...(await getSettingFresh<PacerSettings>(PACER_KEY, PACER_DEFAULT)) }
  const okAddr = (x: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)
  // cc Eric on every daily send (Jon 2026-12-21 21:25Z, "Cc Eric"). The passcode email goes to Pacer only.
  const to = (cfg.to || []).filter(okAddr), cc = (cfg.cc || []).filter(okAddr)
  const from = cfg.from || PACER_DEFAULT.from!
  const today = etToday(), yday = addDays(today, -1), weekFrom = addDays(yday, 6 * -1)
  if (!opts.preview) {
    if (!cfg.on) return { ok: true, skipped: 'The Pacer email is switched off.' }
    if (!to.length) return { ok: true, skipped: 'No Pacer recipients set.' }
    if (cfg.lastSent === today && !opts.force) return { ok: true, skipped: 'Already sent today.' }
  }

  // FRESH DATA OR NOTHING (Adam 12-21): a stale Cloudbeds read would show Pacer yesterday's pickup as nothing.
  const age = await syncAgeMin()
  if (age == null || age > MAX_SYNC_AGE_MIN) {
    const why = age == null ? 'the Cloudbeds sync time could not be read' : `the Cloudbeds sync is ${Math.round(age / 6) / 10} hours old`
    if (!opts.preview && cfg.on) await note(from, 'Botanica Pacer email held today', `The Botanica daily pickup email to Pacer did not go out this morning because ${why}. It will try again tomorrow at 7 AM, or an admin can send it from /api/cron/botanica-pacer?force=1 once the sync has caught up.`)
    return { ok: true, skipped: 'Held: ' + why + '.' }
  }

  // Pickup (bookings made) and cancellations.
  const rows = await readRecent(weekFrom)
  const yRows = newRows(rows, yday), yPick = pickup(rows, yday, yday), cxl = cancelled(rows, yday), week = pickup(rows, weekFrom, yday)

  // On the books, the same counting as the Botanica report: one hotel, sellable rooms, Botanica = Airbnb.
  const P = periods(today), end = P[P.length - 1].toExcl
  const { rooms, stays, partial } = await loadStays(today, end)
  const sellable = sellableRooms(rooms)
  const all: BookStay[] = stays.map(st => inScope(st, 'all')).filter(Boolean).map(st => ({ status: st!.status, checkIn: st!.checkIn, checkOut: st!.checkOut, nights: st!.nights, rent: st!.rent, parts: st!.parts }))
  const otb = P.map(p => ({ label: p.label, ...onTheBooks(all, sellable, p.from, p.toExcl) }))
  if (partial && !opts.preview) return { ok: true, skipped: 'Held: the on-the-books read was incomplete.' }

  // Pacer's own link (minted once; the passcode email goes first, before the first daily email).
  // Minted ONLY when no code is stored (Vic 12-21): a link revoked or expired in the hub stays off; the send holds
  // until an admin rotates on purpose (?rotate=1 clears the code, the next send mints a new one and its passcode).
  let code = cfg.linkCode || ''
  const live = code ? await getLink(code) : null
  const linkReady = !!(live && live.kind === 'botanica' && linkUsable(live))
  if (!opts.preview && code && !linkReady) {
    await note(from, 'Botanica Pacer email held today', 'The Botanica daily pickup email to Pacer did not go out because their report link was revoked or has expired in the link hub. To give them a new link and passcode, an admin POSTs /api/cron/botanica-pacer?rotate=1, then the next send mints it.')
    return { ok: true, skipped: 'Held: the Pacer report link is revoked or expired.' }
  }
  if (!opts.preview && !code) {
    const minted = await mintPacerLink(cfg, to, from, site)
    if (!minted.ok) return { ok: false, error: minted.error }
    code = minted.code
  }
  const link = site + '/report/botanica' + (code ? '?k=' + encodeURIComponent(code) : '')

  // Missing or stale = no block. An item naming any guest in the rows read here is dropped (Vic 12-21).
  const names = guestNameSet([...rows.map(r => (r as any).guest_name), ...stays.map(st => st.guest)])
  const insRow = await getSettingFresh<any>(INSIGHTS_KEY, null).catch(() => null)
  const insights = pickInsights(insRow, today, names)
  const mail = buildPacerEmail({ today, yday, site, link, greeting: cfg.greeting, insights, insightsBy: insRow?.by, yRows, yPick, cxl, week, weekFrom, otb })
  const numbers = { insights: insights.length, sellable, yesterday: yPick, newRows: yRows.length, cancellations: cxl, week, onTheBooks: otb, syncAgeMin: age }
  if (opts.preview) return { ok: true, preview: true, to, cc, subject: mail.subject, html: mail.html, numbers, linkReady }

  const r = await sendGmail({ fromEmail: from, to, cc, subject: mail.subject, html: mail.html, text: mail.text, source: 'botanica-pacer' })
  if (!(r as any)?.ok) return { ok: false, error: 'The Gmail send failed.' }
  await setSetting(PACER_KEY, { ...cfg, linkCode: code, lastSent: today }, 'botanica-pacer')
  return { ok: true, sent: true, to, cc, subject: mail.subject, numbers }
}

/** One internal note to the sender (a held send). Best effort. */
async function note(from: string, subject: string, body: string) {
  await sendGmail({ fromEmail: from, to: [from], subject, source: 'botanica-pacer', text: body,
    html: `<p style="font-family:Arial,sans-serif;font-size:15px;">${esc(body)}</p>` }).catch(() => undefined)
}

/** ROTATE (admin only): forget the stored link code so the next send mints a new link and emails its new passcode.
 *  The old row is revoked here, so the old passcode stops working at once. */
export async function rotatePacerLink(): Promise<{ ok: boolean; revoked: boolean }> {
  const cfg: PacerSettings = { ...PACER_DEFAULT, ...(await getSettingFresh<PacerSettings>(PACER_KEY, PACER_DEFAULT)) }
  let revoked = false
  if (cfg.linkCode) {
    const { error } = await supabaseAdmin().from('share_links').update({ revoked_at: new Date().toISOString() }).eq('code', cfg.linkCode).eq('kind', 'botanica').is('revoked_at', null)
    revoked = !error
    if (!revoked) return { ok: false, revoked }  // keep the code: never mint a second live link beside the old one
  }
  const { linkCode, passcodeSentAt, ...rest } = cfg
  const r = await setSetting(PACER_KEY, rest, 'botanica-pacer-rotate')
  return { ok: r.ok, revoked }
}

/** Mint Pacer's own Botanica link and send its passcode, once, in a short email of its own. */
async function mintPacerLink(cfg: PacerSettings, to: string[], from: string, site: string): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
  const db = supabaseAdmin(), pw = generatePasscode(10), code = newCode(), now = new Date().toISOString()
  const title = 'Botanica report — Pacer'
  const { error } = await db.from('share_links').insert({
    code, kind: 'botanica', title, label: title, audience: 'partner', scope: { showMoney: true },
    passcode_hash: storablePasscode(pw), passcode_hint: hintOf(pw), open: false, expires_at: null,
    notes: 'Pacer daily pickup email (lib/botanica-pacer). Rotate or revoke here.', created_by: 'botanica-pacer', updated_at: now,
  })
  if (error) return { ok: false, error: 'Could not create the Pacer report link.' }
  const link = site + '/report/botanica?k=' + code
  const FONT = 'font-family:Arial,Helvetica,sans-serif;'
  const html = `<div style="${FONT}font-size:15px;line-height:1.6;color:#142143;max-width:560px;">`
    + `<p>${esc(cfg.greeting || 'Hello,')}</p><p>Here is your access to the Botanica report that the daily pickup email links to.</p>`
    + `<p><a href="${esc(link)}" style="color:#0A175F;font-weight:bold;">Open the Botanica report</a></p>`
    + `<p>Passcode: <strong style="font-family:Consolas,Menlo,monospace;font-size:17px;letter-spacing:1px;">${esc(pw)}</strong></p>`
    + '<p>This passcode is for your team only. Let me know if you need it changed.</p><p>Thanks,<br>Jon McGill</p></div>'
  const r = await sendGmail({ fromEmail: from, to, subject: 'Your access to the Botanica report', html, source: 'botanica-pacer',
    text: `${cfg.greeting || 'Hello,'}\n\nHere is your access to the Botanica report.\n\n${link}\nPasscode: ${pw}\n\nThis passcode is for your team only.\n\nThanks,\nJon McGill` })
  if (!(r as any)?.ok) {
    await db.from('share_links').update({ revoked_at: now }).eq('code', code)
    return { ok: false, error: 'The passcode email failed, so the new link was turned off again.' }
  }
  await setSetting(PACER_KEY, { ...cfg, linkCode: code, passcodeSentAt: now }, 'botanica-pacer')
  return { ok: true, code }
}
