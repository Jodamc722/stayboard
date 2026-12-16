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
import { APP_URL, T, esc, masthead, headline, section, block, footer, fit, pill, type Line } from './ui'
import { gardenModel, gardenSubject, mdy, type GRow, type GardenModel } from './garden-morning-rules'

const A = { bar: '#0A175F', soft: '#F3EADB', ink: '#142143' }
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

/** The email from a model. Exported for the preview render. */
export function renderGarden(model: GardenModel, syncAt: string | null = null): { subject: string; html: string } {
  const c = model.counts
  const n = (x: number, one: string, many: string) => `<b>${x}</b> ${x === 1 ? one : many}`
  // TWO LINES (Team Briefs, PR 254): counts, then the flags as coloured words.
  const counts = [n(c.arrivals, 'arrival', 'arrivals'), n(c.departures, 'departure', 'departures'), n(c.stayovers, 'stayover', 'stayovers')].join(' · ')
  const flags = [
    c.turns ? `<b style="${T.red}">${c.turns} same-day ${c.turns === 1 ? 'turn' : 'turns'}</b>` : '',
    c.noRoom ? `<b style="${T.red}">${c.noRoom} ${c.noRoom === 1 ? 'arrival' : 'arrivals'} with no room</b>` : `<span style="${T.green}">every arrival has a room</span>`,
    c.oos ? `<b style="${T.amber}">${c.oos} out of service</b>` : '',
  ].filter(Boolean).join(' · ')
  const head = counts + (flags ? `<br><span style="font-size:15px">${flags}</span>` : '')

  const fix: Line[] = model.fixFirst.map((f, i) => ({
    tone: f.kind === 'oos' || f.kind === 'vacant' ? 'amber' : 'red',
    html: `<span style="display:inline-block;min-width:18px;font-weight:700">${i + 1}</span> ${pill(f.kind === 'noroom' ? 'NO ROOM' : f.kind === 'double' ? 'DOUBLE BOOKED' : f.kind === 'vacant' ? 'CHECK ROOM' : 'OUT OF SERVICE', f.kind === 'oos' || f.kind === 'vacant' ? 'amber' : 'red')} ${f.room ? `<b>${esc(f.room)}</b> — ` : ''}${esc(f.fact)}`,
    sub: esc(f.next),
  }))

  // Turns by floor: same-day turns first, then checkouts.
  // Mia (12-11): "not out yet" is the silent default; chips only where the crew acts.
  const stateWord = (st: string) => st === 'todo' ? pill('OUT · clean now', 'green') : st === 'cleaning' ? pill('cleaning', 'amber') : st === 'inspect' ? pill('to inspect', 'amber') : ''
  const floorName = (a: string) => a === 'Other' ? 'OTHER' : 'FLOOR ' + a.toUpperCase()
  const turnRows = () => {
    const list = model.turns.filter(t => t.kind === 'turn')
    const areas = Array.from(new Set(list.map(t => t.area)))
    return areas.map(a => `<tr><td colspan="3" style="padding:8px 0 2px;font-size:11px;font-weight:700;letter-spacing:.08em;color:#6D7480">${esc(floorName(a))}</td></tr>` + list.filter(t => t.area === a).map(t => `<tr>
      <td style="padding:4px 6px 4px 0;font-size:13px;border-top:1px solid #E6E1D6;vertical-align:top;white-space:nowrap"><b>${esc(t.room)}</b></td>
      <td style="padding:4px 6px;font-size:12.5px;border-top:1px solid #E6E1D6;vertical-align:top">${esc(t.out || 'Guest')} out → ${esc(t.in || 'Guest')} in${t.party ? ` <span style="${T.muted}">· ${esc(t.party)}</span>` : ''}${t.who ? ` <span style="${T.muted}">· ${esc(t.who)}</span>` : ''}</td>
      <td style="padding:4px 0 4px 6px;font-size:12px;border-top:1px solid #E6E1D6;vertical-align:top;text-align:right;white-space:nowrap">${stateWord(t.state)}</td></tr>`).join('')).join('')
  }
  // Checkouts with no arrival: one line per floor, room numbers only (Mia, 12-11).
  const checkoutLines = () => {
    const list = model.turns.filter(t => t.kind === 'checkout')
    const areas = Array.from(new Set(list.map(t => t.area)))
    return areas.map(a => `<p style="margin:4px 0 0;font-size:12.5px"><span style="${T.muted}">${esc(a === 'Other' ? 'Other' : a)}</span> · ${list.filter(t => t.area === a).map(t => `<b>${esc(t.room)}</b>`).join(' · ')}</p>`).join('')
  }
  const turnsHtml = (c.turns ? `<p style="margin:4px 0 0;font-size:12.5px;${T.red}">Same-day turns · ${c.turns}</p><table width="100%" cellspacing="0" cellpadding="0">${turnRows()}</table>` : '')
    + (c.checkouts ? `<p style="margin:12px 0 0;font-size:12.5px;font-weight:700">Checkouts, no arrival · ${c.checkouts}</p>${checkoutLines()}` : '')
    + (c.virtualOut ? `<p style="margin:12px 0 0;font-size:12.5px"><b style="${T.amber}">Checkouts on a virtual room · ${c.virtualOut}</b> <span style="${T.muted}">— Cloudbeds doesn't say which room; find it before the crew goes up</span>${model.virtualOut.length ? ` · ${model.virtualOut.map(esc).join(', ')}` : ''}</p>` : '')
    + `<p style="margin:10px 0 0;font-size:12.5px;${T.muted}"><b>${c.stayovers}</b> ${c.stayovers === 1 ? 'stayover' : 'stayovers'} in house${c.stayoversSkipped ? ` · ${c.stayoversSkipped} of them skip service today (DND or no HK)` : ''}.</p>`

  const oosLines: Line[] = model.oos.map(o => ({ tone: 'none', html: `<b>${esc(o.room)}</b> · ${esc(o.reason)} · <span style="${T.muted}">${o.until === 'no end date' ? 'no end date' : 'until ' + esc(o.until)}</span>` }))
  // Held for a guest (Adam 12-12): not broken rooms, one line, no names. A note under the section, never a line in it,
  // so the section's count matches the header's "N out of service" (Bree 12-13: header 4, section 5).
  const heldNote = model.held.length ? `Held for a guest, not out of service · ${model.held.map(h => `${esc(h.room)} (until ${esc(h.until)})`).join(', ')}` : ''
  const tom = model.tomorrow
  const tomHtml = `<p style="margin:6px 0 0;font-size:13px"><b>${tom.arrivals}</b> ${tom.arrivals === 1 ? 'arrival' : 'arrivals'}${tom.rooms.length ? `: ${tom.rooms.map(esc).join(', ')}` : ''}${tom.more ? ` <span style="${T.muted}">+${tom.more} on the board</span>` : ''}</p>`

  const parts = [
    { html: masthead(A, 'Garden Hotel morning', 'Front desk and housekeeping', niceDay(model.date)) },
    { html: headline(A, head, [{ label: 'Garden board', href: `${APP_URL}/garden` }]) },
    { html: fix.length ? section('Fix first', fix, { cap: 10, accent: A }) : '', optional: true },
    { html: block('Turns today', turnsHtml, A, c.turns + c.checkouts + c.virtualOut) },
    { html: oosLines.length ? section('Out of service', oosLines, { cap: 12, accent: A, more: 'on the board', note: heldNote || undefined })
      : heldNote ? `<p style="margin:12px 0 0;font-size:12.5px;${T.muted}">${heldNote}</p>` : '', optional: true },
    { html: block(`Tomorrow · ${mdy(addDays(model.date, 1))}`, tomHtml, A) },
    { html: footer(`From Cloudbeds${syncAt ? `, synced ${esc(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(syncAt)))} ET` : ''}. Confirm access before entering any room.<br>Garden Hotel morning · every day at 7 · Lighthouse`) },
  ]
  const { html } = fit(parts, 80_000)
  return { subject: gardenSubject(model, niceDay(model.date)), html }
}

export async function buildGardenMorning(): Promise<{ subject: string; html: string; counts: { checkouts: number; arrivals: number } }> {
  const { model, syncAt } = await loadGardenModel()
  const r = renderGarden(model, syncAt)
  return { ...r, counts: { checkouts: model.counts.departures, arrivals: model.counts.arrivals } }
}
