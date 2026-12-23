// GARDEN HOTEL MORNING (Jon, 2026-12-11: "kill the Botanica one, re-create the Garden one from Cloudbeds").
// Replaces the Botanica vendor brief, which read the Guesty day sheet: Botanica is done in Guesty and its guests
// live only in Cloudbeds now (Guesty showed 0 arrivals on 12-11, Cloudbeds 46). Scope: the whole Garden Hotel,
// all 155 rooms. Format: /mnt/project-files/team-briefs/garden-morning-brief-format.md. Rules (pure, tested):
// lib/briefs/garden-morning-rules.ts. Sent through the existing 'botanica' vendor slot (recipients, sent stamp
// and ?preview=botanica unchanged; ?preview=garden also works), so no setting changes to ship it.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { hkPlan } from '@/lib/garden/hk-plan'
import { linkSettings } from '@/lib/garden/calendar-link'
import { APP_URL } from './ui'
import { gardenMailHtml } from './garden-mail'
import { paceModel, monthSpan, type Pace, type PaceBooked } from './garden-pace'
import { gardenModel, gardenSubject, mdy, type GRow, type GardenModel } from './garden-morning-rules'

const s = (v: any) => (v == null ? '' : String(v))
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const niceDay = (ymd: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(ymd + 'T12:00:00Z'))
const toRow = (r: any): GRow => ({ room: s(r.room), roomId: s(r.roomId), area: s(r.area), type: r.type, state: s(r.state), out: r.out ? { name: s(r.out.name), people: s(r.out.people) } : null, in: r.in ? { name: s(r.in.name), people: s(r.in.people) } : null, assignedTo: r.assignedTo || null })

export async function loadGardenModel(): Promise<{ model: GardenModel; syncAt: string | null }> {
  const db = supabaseAdmin()
  const plan = await hkPlan()
  const today = plan.today
  const tomorrow = addDays(today, 1)
  const [planTom, roomsQ, virtQ, resQ, outQ, stayQ, blocksQ, audit] = await Promise.all([
    hkPlan(tomorrow),
    db.from('garden_rooms').select('id,name,status,blocked').or('raw->>isVirtual.is.null,raw->>isVirtual.eq.false').limit(1000),
    db.from('garden_rooms').select('id,name').eq('raw->>isVirtual', 'true').limit(1000),
    db.from('garden_reservations').select('id,guest_name,check_in,check_out,status,room_ids,adults,children,source').gte('check_in', today).lte('check_in', tomorrow).limit(2000),
    db.from('garden_reservations').select('id,guest_name,check_in,check_out,status,room_ids,adults,children,source').eq('check_out', today).lt('check_in', today).limit(2000),
    db.from('garden_reservations').select('id,guest_name,check_in,check_out,status,room_ids,adults,children,source').lt('check_in', today).gt('check_out', today).eq('status', 'checked_in').limit(2000),
    Promise.resolve(db.from('garden_room_blocks').select('room_ids,kind,reason,start_date,end_date').lte('start_date', today)).then(r => (r.data || []) as any[], () => [] as any[]),
    linkSettings().then(x => x.audit).catch(() => null),
  ])
  const rooms = (roomsQ.data || []) as any[]
  const roomName: Record<string, string> = {}
  for (const r of rooms) roomName[s(r.id)] = s(r.name)
  const model = gardenModel({
    today, tomorrow,
    rows: plan.rows.map(toRow), tomorrowRows: planTom.rows.map(toRow),
    reservations: [...((resQ.data || []) as any[]), ...((outQ.data || []) as any[]), ...((stayQ.data || []) as any[])], blocks: blocksQ, roomName, physical: new Set(rooms.map(r => s(r.id))),
    virtualName: Object.fromEntries(((virtQ.data || []) as any[]).map(v => [s(v.id), s(v.name)])),
    extraOos: rooms.filter(r => r.blocked || (r.status && r.status !== 'active')).map(r => s(r.id)),
    doubles: (audit?.items || []).filter(i => i.kind === 'double').map(i => ({ room: i.room, from: i.from, to: i.to, kind: i.kind })),
    stayoverSkipped: plan.summary.stayover.skip,
    vacantCheckedIn: plan.vacantCheckedIn,
  })
  return { model, syncAt: plan.syncAt }
}

/** The email from a model. The look is lib/briefs/garden-mail.ts (2026-12-23). */
export function renderGarden(model: GardenModel, syncAt: string | null = null, pace: Pace | null = null): { subject: string; html: string } {
  const html = gardenMailHtml(model, {
    dayLabel: niceDay(model.date), tomorrowLabel: mdy(addDays(model.date, 1)),
    synced: syncAt ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(syncAt)) : undefined,
    boardUrl: `${APP_URL}/garden`, leafUrl: `${APP_URL}/garden-leaf-white.png`, pace,
  })
  return { subject: gardenSubject(model, niceDay(model.date)), html }
}

/** Revenue and pace from the nightly report's own reader. null when a read was cut short or failed: no figure beats a wrong one. */
export async function loadGardenPace(): Promise<Pace | null> {
  try {
    const [{ gardenNightly }, { loadBooked, narrow }, { channelName }] = await Promise.all([import('@/lib/garden/nightly'), import('@/lib/garden/segments'), import('@/lib/garden/revenue')])
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const [nightly, week] = await Promise.all([gardenNightly({ from: monthSpan(today, -1).from, to: monthSpan(today, 1).to }), loadBooked(addDays(today, -7), today)])
    if (nightly.partial || week.partial) return null
    const booked: PaceBooked[] = (['garden', 'botanica'] as const).flatMap(side => narrow({ rooms: [], stays: week.stays }, side, null, channelName).stays.map(x => ({ side, status: x.status, checkIn: x.checkIn, checkOut: x.checkOut, nights: x.nights, total: x.total })))
    return paceModel({ today, days: nightly.days as any, booked })
  } catch { return null }
}

/** `htmlWithRevenue` is the same email with Revenue and pace at the end, for the people allowed to see it. A slow
 *  read gives up after a minute, so the hotel's email is never held back by it. */
export async function buildGardenMorning(opts: { revenue?: boolean } = {}): Promise<{ subject: string; html: string; htmlWithRevenue?: string; counts: { checkouts: number; arrivals: number } }> {
  const [{ model, syncAt }, pace] = await Promise.all([loadGardenModel(), opts.revenue ? Promise.race([loadGardenPace(), new Promise<null>(r => setTimeout(() => r(null), 60_000))]) : Promise.resolve(null)])
  const r = renderGarden(model, syncAt)
  return { ...r, ...(pace ? { htmlWithRevenue: renderGarden(model, syncAt, pace).html } : {}), counts: { checkouts: model.counts.departures, arrivals: model.counts.arrivals } }
}
