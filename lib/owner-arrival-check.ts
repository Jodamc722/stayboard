// OWNER ARRIVAL FOLLOW-UP (Jon, 2026-10-17: "a follow up via Slack to ensure that our owner stays
// received all information the day of their arrival … reminder around 3:45pm before 4pm and in the
// morning of arrival day").
//
// Two posts on an owner's arrival day, to the ops channel:
//   MORNING (~8:15am)   every owner arriving today, what we can see they were sent, what is missing,
//                       and whether the unit is being turned — with a one-tap "Confirmed" link each.
//   AFTERNOON (~3:45pm) only the owners nobody has confirmed yet, so a quiet afternoon stays quiet.
//
// "What they were sent" is read from the Guesty conversation for that reservation — our side's
// messages in the last 10 days — looking for the four things an owner needs to walk in: access
// (door code / lock), wifi, parking / address, and check-in time. Owners are often messaged off
// Guesty (text, WhatsApp, a call), so a gap here is "not seen in Guesty", never "not sent" — which is
// exactly why each owner carries a Confirmed link: a person who knows taps it and the reminder stops.
// The door code itself is never read into the message (only whether one is on file).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { buildDaySheet } from './daysheet'
import { getSlackRules, EVE_CHANNELS } from './slack-rules'
import { draft, nowMinutesET } from './slack-queue'
import { mention } from './slack'
import { ownersText } from './eve/teammate-voice'
import { cleanStates, roomLines, stillHere } from './eve/still-open'
import { roomSays } from './eve/still-open-rules'
import { getSetting, setSetting } from './app-settings'
import { hmacHex } from './signing'

export const OWNER_OK_KEY = 'owner_arrival_ok'
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app'
const str = (v: any) => String(v ?? '').trim()
const etToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export type OwnerArrival = {
  reservationId: string; unit: string; owner: string; checkIn: string; checkInTime: string | null; nights: number | null
  sent: { access: boolean; wifi: boolean; parking: boolean; checkin: boolean }
  lastMessageAt: string | null; doorCodeOnFile: boolean
  clean: string                                  // "done" | "in progress" | "not started" | "no clean today"
  confirmed: { by: string; at: string } | null
}

const SIGNALS: Record<keyof OwnerArrival['sent'], RegExp> = {
  access: /\b(door|code|keypad|lock|access|entry|key ?box|lockbox|fob)\b/i,
  wifi: /\b(wi-?fi|network|wireless)\b/i,
  parking: /\b(parking|garage|valet|park|address|directions|located at)\b/i,
  checkin: /\b(check[- ]?in|arrival|arriving|welcome)\b/i,
}

export function confirmToken(reservationId: string): string { return hmacHex('owner-arrival', reservationId).slice(0, 24) }
export function confirmUrl(reservationId: string): string {
  return `${APP_URL}/api/owner-arrival/confirm?r=${encodeURIComponent(reservationId)}&t=${confirmToken(reservationId)}`
}

/** Today's owner arrivals with what was sent and whether a person confirmed. */
export async function ownerArrivalsToday(date = etToday()): Promise<OwnerArrival[]> {
  const sheet: any = await buildDaySheet(date, 'all')
  // A true owner stay: Guesty source says owner, or the guest is the owner on file. A 'manual' block
  // is a staff hold, not somebody arriving (the same cut the ops brief makes).
  const owners = ((sheet?.arrivals || []) as any[]).filter(a => a.ownerFlag === 'owner booking' || a.ownerFlag === 'name matches owner')
  if (!owners.length) return []
  const db = supabaseAdmin()
  const resIds = owners.map(a => str(a.reservationId)).filter(Boolean)
  const since = new Date(Date.now() - 10 * 86400_000).toISOString()
  const { data: convs } = await db.from('guesty_conversations').select('id,reservation_id').in('reservation_id', resIds).limit(200)
  const convOf: Record<string, string[]> = {}
  for (const c of ((convs || []) as any[])) (convOf[str(c.reservation_id)] = convOf[str(c.reservation_id)] || []).push(str(c.id))
  const convIds = Object.values(convOf).flat()
  const { data: msgs } = convIds.length
    ? await db.from('guesty_messages').select('conversation_id,body,sent_at,sender').in('conversation_id', convIds).eq('sender', 'host').gte('sent_at', since).limit(2000)
    : { data: [] as any[] }
  const byConv: Record<string, any[]> = {}
  for (const m of ((msgs || []) as any[])) (byConv[str(m.conversation_id)] = byConv[str(m.conversation_id)] || []).push(m)
  const ok = await getSetting<Record<string, { by: string; at: string }>>(OWNER_OK_KEY, {}).catch(() => ({} as Record<string, { by: string; at: string }>))

  return owners.map(a => {
    const rid = str(a.reservationId)
    const ms = (convOf[rid] || []).flatMap(id => byConv[id] || [])
    const text = ms.map(m => str(m.body)).join('\n')
    const last = ms.map(m => str(m.sent_at)).sort().pop() || null
    const ct = a.cleanToday
    const clean = !ct ? 'no clean today' : ct.status === 'done' ? 'done' : ct.status === 'in_progress' || /progress|started/i.test(str(ct.status)) ? 'in progress' : 'not started'
    return {
      reservationId: rid, unit: str(a.unit), owner: str(a.guest) || str(a.owner) || 'Owner', checkIn: str(a.checkIn),
      checkInTime: a.checkInTime || null, nights: a.nights ?? null,
      sent: { access: SIGNALS.access.test(text), wifi: SIGNALS.wifi.test(text), parking: SIGNALS.parking.test(text), checkin: SIGNALS.checkin.test(text) },
      lastMessageAt: last, doorCodeOnFile: !!a.doorCode, clean,
      confirmed: ok[rid] || null,
    }
  })
}

const LABEL: Record<keyof OwnerArrival['sent'], string> = { access: 'the door code', wifi: 'the wifi', parking: 'the parking and address', checkin: 'the check-in time' }
/** slot: 'morning' sends every owner arriving today; 'afternoon' only the unconfirmed ones. */
export async function runOwnerArrivalCheck(slot: 'morning' | 'afternoon', opts: { preview?: boolean } = {}): Promise<any> {
  const rules = await getSlackRules()
  const rule = rules.events.owner_arrivals
  if (!rule || !rule.enabled) return { skipped: 'disabled in Slack rules' }
  // THE MORNING POST MOVED (Jon 2026-12-13, "Looks good" on the combined VR Ops morning check): owners arriving today
  // are now one section of Bree's 7:27 AM morning check, so this morning post is not sent. The 3:45 PM "not confirmed
  // yet" alert stays, and only speaks when someone is still unconfirmed. The preview still renders the morning list.
  if (slot === 'morning' && !opts.preview) return { skipped: 'the morning list is in the VR Ops morning check now' }
  const now = nowMinutesET()
  // The two windows Jon named: the morning of arrival, and just before 4pm. Each is scheduled at two
  // UTC hours (EDT / EST); these windows are narrow enough that only one of the pair lands inside.
  const inWindow = slot === 'morning' ? now >= 7 * 60 + 30 && now < 9 * 60 : now >= 15 * 60 + 30 && now < 16 * 60
  if (!inWindow && !opts.preview) return { skipped: `outside the ${slot} window` }
  const date = etToday()
  const all = await ownerArrivalsToday(date)
  if (!all.length) return { skipped: 'no owner arrivals today' }
  let list = slot === 'afternoon' ? all.filter(o => !o.confirmed) : all
  // AN OWNER ALREADY IN THE UNIT NEEDS NO REMINDER (Jon 12-27). The rooms say so hours before Lighthouse does.
  if (slot === 'afternoon' && list.length) {
    const lines = await roomLines([rules.opsChannel, EVE_CHANNELS.ccsJon].concat(rules.groups.flatMap(g => [g.housekeeping, g.maintenance]))).catch(() => [])
    list = list.filter(o => roomSays(lines, o.unit)?.signal !== 'guest_in')
    // The clean's state is Breezeway's answer now, not the copy's.
    const live = await cleanStates(list.map(o => o.reservationId), date).catch(() => ({} as Record<string, string>))
    list = list.map(o => (live[o.reservationId] ? { ...o, clean: live[o.reservationId] } : o))
  }
  if (!list.length) return { skipped: 'every owner arriving today is confirmed' }
  const channelId = rules.opsChannel || rules.defaultChannel || rules.firehose
  if (!channelId) return { skipped: 'no channel set' }

  // Tags are the people who can check, and only those who still work here (12-27: a manager who had left was tagged).
  const tags = await stillHere(rules.core)
  const body = ownersText({
    tags: tags.map(id => mention(id)),
    items: list.map(o => ({
      unit: o.unit, owner: o.owner, time: o.checkInTime, clean: o.clean, noCode: !o.doorCodeOnFile, confirmUrl: confirmUrl(o.reservationId),
      missing: (Object.keys(o.sent) as (keyof OwnerArrival['sent'])[]).filter(k => !o.sent[k]).map(k => LABEL[k]),
    })),
  })
  if (opts.preview) return { preview: body, owners: all }
  const res = await draft({
    eventKey: 'owner_arrivals',
    groupKey: `owner-arrivals:${date}:${slot}`,
    channelId, body,
    summary: `${list.length} owner arrival${list.length === 1 ? '' : 's'} today (${slot})`,
    audience: tags, itemCount: list.length,
  }, rules)
  return { slot, owners: list.length, ...res }
}

/** A person tapped Confirmed. */
export async function confirmOwnerArrival(reservationId: string, by: string): Promise<void> {
  const cur = await getSetting<Record<string, { by: string; at: string }>>(OWNER_OK_KEY, {}).catch(() => ({} as Record<string, { by: string; at: string }>))
  const cutoff = new Date(Date.now() - 14 * 86400_000).toISOString()
  const next: Record<string, { by: string; at: string }> = {}
  for (const [k, v] of Object.entries(cur)) if (v && String(v.at) > cutoff) next[k] = v
  next[reservationId] = { by, at: new Date().toISOString() }
  await setSetting(OWNER_OK_KEY, next, 'owner-arrival')
}
