// BOTANICA CHECKOUTS & STAYOVERS → SLACK (Jon, 2026-12-16: "Create an automation that gets sent to the VR Botanica Slack
// chat sharing all of the checkouts for the property … Then delineate all of the active reservations that need a
// stayover clean"; "This should be built in Lighthouse and triggered from Lighthouse").
//
// Loads the day from the Cloudbeds mirror (garden_reservations, garden_rooms, the desk's notes in garden_messages), runs
// the pure rules (lib/garden/botanica-turnover-rules.ts — the hotel / Airbnb split and the stayover rule are written
// there), and posts ONE message through Lighthouse's own Slack path: the outbox (lib/slack-queue draft → sendOne), event
// 'botanica_turnover', group key 'botanica_turnover:<date>…', so it is recorded, respects the 7am–8pm posting window and
// the Slack rules' off switch, and posts once a day.
//
// THE SWITCH: app_settings garden_botanica_slack { on, time, channel }. Ships OFF (a missing row is off), 7:15 am ET,
// #vr-botanica. Changed on Garden Hotel → Users & admin → Settings → "Botanica Slack: checkouts & stayovers".
// Cron: /api/cron/botanica-turnover (vercel.json, every 15 minutes through the morning); posts on the first run at or
// after the set time. Preview and Send now: /api/garden/botanica-slack.
import 'server-only'
import { supabaseAdmin } from '../supabase-admin'
import { getSetting, setSetting } from '../app-settings'
import { todayET } from './sync'
import { getHotel } from './settings'
import { readNotes } from './notes-read'
import { turnoverModel, turnoverText, turnoverParts, lateCheckout, mergeSlackSettings, postDue, type BotanicaSlackSettings, type TurnoverModel, type TNotes } from './botanica-turnover-rules'

export const BOTANICA_SLACK_KEY = 'garden_botanica_slack'
export const EVENT = 'botanica_turnover'
const s = (v: any) => (v == null ? '' : String(v))
const LIVE = ['confirmed', 'not_confirmed', 'checked_in', 'checked_out']
/** The channels offered on the panel (lib/slack-rules CH.botanica; lib/garden/calendar-link's double-booking room). */
export const CHANNEL_CHOICES = [
  { id: 'C0B8VTD0BFC', label: '#vr-botanica' },
  { id: 'C0B1H079CF3', label: '#vr-botanica-garden' },
]

export async function botanicaSlackSettings(): Promise<BotanicaSlackSettings> {
  return mergeSlackSettings(await getSetting<any>(BOTANICA_SLACK_KEY, null).catch(() => null))
}
export async function saveBotanicaSlackSettings(patch: Partial<BotanicaSlackSettings>, by: string): Promise<BotanicaSlackSettings> {
  const next = mergeSlackSettings({ ...(await botanicaSlackSettings()), ...patch })
  const r = await setSetting(BOTANICA_SLACK_KEY, next, by)
  if (!r.ok) throw new Error(r.error || 'could not save')
  return next
}

/** The day's model and message, read-only. */
export async function loadTurnover(dateIn?: string): Promise<{ model: TurnoverModel; text: string; parts: { body: string; thread: string | null }; syncAt: string | null }> {
  const db = supabaseAdmin()
  const today = todayET(0)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(s(dateIn)) ? s(dateIn) : today
  const [roomsQ, resQ, hotel, syncQ] = await Promise.all([
    db.from('garden_rooms').select('id,name,dnd,refused_service,occupied,raw->>isVirtual').limit(1000),
    // Every live booking that touches the date: leaving today, or in last night and tonight.
    db.from('garden_reservations').select('id,guest_name,check_in,check_out,status,room_ids,source').in('status', LIVE).lt('check_in', date).gte('check_out', date).limit(3000),
    getHotel().catch(() => null),
    db.from('garden_sync_status').select('last_sync_at').eq('entity', 'reservations').maybeSingle(),
  ])
  if (roomsQ.error) throw new Error(roomsQ.error.message)
  if (resQ.error) throw new Error(resQ.error.message)
  const rooms = ((roomsQ.data || []) as any[]).map(r => ({ id: s(r.id), name: s(r.name), virtual: s(r.isVirtual) === 'true', dnd: !!r.dnd, refused: !!r.refused_service, occupied: r.occupied == null ? null : !!r.occupied }))
  const reservations = (resQ.data || []) as any[]
  // The desk's notes: a late checkout (and its time), "no housekeeping".
  const notes: TNotes = {}
  const ids = reservations.map(r => 'note:' + s(r.id))
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from('garden_messages').select('thread_id,body').in('thread_id', ids.slice(i, i + 200))
    const by: Record<string, string[]> = {}
    for (const m of ((data || []) as any[])) (by[s(m.thread_id).slice(5)] = by[s(m.thread_id).slice(5)] || []).push(s(m.body))
    for (const [id, bodies] of Object.entries(by)) notes[id] = { lco: lateCheckout(bodies), nohk: readNotes(bodies).tags.some(t => t.key === 'nohk') }
  }
  const model = turnoverModel({ date, live: date === today, reservations, rooms, notes, checkOutTime: hotel?.checkOutTime || '11:00' })
  return { model, text: turnoverText(model), parts: turnoverParts(model), syncAt: (syncQ.data as any)?.last_sync_at || null }
}

/** Today's posts of this message in the outbox (sent, or approved and waiting for the 7am window). */
export async function postsToday(date: string): Promise<{ id: string; status: string; sent_at: string | null; created_at: string; channel_id: string | null; error: string | null }[]> {
  const { data } = await supabaseAdmin().from('slack_outbox').select('id,status,sent_at,created_at,channel_id,error').like('group_key', `${EVENT}:${date}%`).order('created_at', { ascending: false }).limit(10)
  return ((data || []) as any[]).map(r => ({ id: s(r.id), status: s(r.status), sent_at: r.sent_at || null, created_at: s(r.created_at), channel_id: r.channel_id || null, error: r.error || null }))
}

const nowMinET = () => { const m = /(\d{1,2}):(\d{2})/.exec(new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour12: false, hour: '2-digit', minute: '2-digit' })); return m ? (Number(m[1]) % 24) * 60 + Number(m[2]) : 0 }
const STALE_MIN = 180

/** Post through the outbox. `manual` = the panel's Send now (any time inside the posting window, needs no switch). */
async function post(model: TurnoverModel, parts: { body: string; thread: string | null }, channel: string, groupKey: string): Promise<{ ok: boolean; action?: string; id?: string; reason?: string }> {
  const { draft } = await import('../slack-queue')
  const r = await draft({ eventKey: 'botanica_turnover', groupKey, channelId: channel, building: 'Botanica', body: parts.body, threadBody: parts.thread, summary: `Botanica · ${model.counts.checkouts} checkouts (${model.counts.hotel} hotel, ${model.counts.airbnb} Airbnb) · ${model.counts.stayovers} stayovers`, itemCount: Math.max(1, model.counts.checkouts + model.counts.stayovers) })
  return r.ok ? { ok: true, action: r.action, id: r.id } : { ok: false, reason: r.reason }
}

/** The cron pass: post today's message once, at or after the set time, when switched on. */
export async function botanicaTurnoverPass(): Promise<{ ok: boolean; posted: boolean; reason: string; counts?: TurnoverModel['counts'] }> {
  const st = await botanicaSlackSettings()
  const date = todayET(0)
  if (!st.on) return { ok: true, posted: false, reason: 'switched off' }
  const already = (await postsToday(date)).some(p => p.status === 'sent' || p.status === 'approved')
  const due = postDue({ on: st.on, time: st.time, nowMin: nowMinET(), alreadyToday: already })
  if (!due.due) return { ok: true, posted: false, reason: due.why }
  const { model, parts, syncAt } = await loadTurnover(date)
  // A stale mirror would post yesterday's picture: hold, and say why (the next pass tries again).
  if (!syncAt || Date.now() - Date.parse(syncAt) > STALE_MIN * 60_000) return { ok: true, posted: false, reason: `Cloudbeds reservations last synced ${syncAt || 'never'}: not posting a stale list`, counts: model.counts }
  const r = await post(model, parts, st.channel, `${EVENT}:${date}`)
  return { ok: r.ok, posted: r.ok, reason: r.ok ? `posted (${r.action})` : `not posted: ${r.reason}`, counts: model.counts }
}

/** The panel's Send now. Refuses a second post the same day unless `again`. */
export async function botanicaTurnoverSendNow(opts: { again?: boolean; by: string }): Promise<{ ok: boolean; reason: string; text?: string }> {
  const st = await botanicaSlackSettings()
  const date = todayET(0)
  const prior = (await postsToday(date)).filter(p => p.status === 'sent' || p.status === 'approved')
  if (prior.length && !opts.again) return { ok: false, reason: 'Today\'s message has already gone (or is waiting for 7 am). Use Send again to post a fresh copy.' }
  const { model, text, parts } = await loadTurnover(date)
  const stamp = new Date().toISOString().slice(11, 16).replace(':', '')
  const r = await post(model, parts, st.channel, `${EVENT}:${date}:now:${stamp}`)
  return r.ok ? { ok: true, reason: r.action === 'queued' ? 'Queued: it posts at 7 am ET (nothing posts overnight).' : 'Posted.', text } : { ok: false, reason: r.reason || 'not posted', text }
}
