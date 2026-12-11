// FIELD RUN — the field coordinator's morning (Jon, 2026-10-01, second pass: "should show cleans,
// who's assigned, same-day turns, inspections — VIP and big arrivals, bad-review inspections —
// pending not completed; top priorities clearly labeled and prioritized; it should be direction
// for the day").
//
// One market, in this order:
//   the day in numbers → TOP PRIORITIES (numbered, each with a label) → DEPARTURE CLEANS (every
//   one: unit · cleaner · guest lands · status) → INSPECTIONS PENDING (arrival, VIP / big arrival,
//   owner, bad review, quality — only the ones not done, with who holds them) → ARRIVALS (every one,
//   tagged VIP / BIG $ / OWNER / WALK-IN / EARLY, with the crew note) → OTHER WORK by person →
//   RUNNING THE DAY (the clock). Nothing the coordinator cannot act on before 4pm.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { gather, lowReviewInspections, niceDay } from '@/lib/ops-brief'
import { upcomingAutoInspections } from '@/lib/auto-inspections'
import { getNoService, skipsInspectionsIn } from '@/lib/no-service'
import { getShifts, nameMatches } from '@/lib/homebase'
import { translator, type BriefLang } from '@/lib/brief-lang'
import { cleanText } from '@/lib/api-v1-text'
import { getSetting } from '@/lib/app-settings'
import { CLEAN_RATES_KEY, resolveCleanRates, priceClean } from '@/lib/clean-rates'
import { recapSection, recapTaskIds, dayBefore, noCodes, type RecapRow } from './field-recap'
import { inputsOf, techOrder, cleanOrder, runNotesFor, type Stop } from './game-plan'
import { renderPlan, planSubject, pickDoFirst, doFirstUnits, runOf, doFirstIndex, short, clip, dropMasked, hourOf, type DoFirst, type OneLine, type CleanCard, type OtherCard, type PlanModel } from './game-plan-v2'
import { guestsToKnow, guestTags, isGuestToKnow, type GuestFlag } from './guests'
import { ACCENTS, APP_URL, T, esc, masthead, headline, section, block, dayShape, footer, fit, pill, cleanTitle, crewOf, unitShort, personName, crewNote, isOfficeLike, type Line, cleanOverview } from './ui'

export type FieldMarket = 'Miami' | 'Broward'
export type Built = { subject: string; html: string; words: number; counts: Record<string, number> }

const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const first = (n: string) => str(n).trim().split(/\s+/)[0] || ''
const isDone = (s: any) => /complet|finish|close|approv|done/i.test(str(s))
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').trim().split(/\s+/).length
const money0 = (n: number) => '$' + Math.round(n).toLocaleString('en-US')

export async function buildFieldRun(market: FieldMarket, lang: BriefLang = 'en'): Promise<Built> {
  const { t, pick } = translator(lang)
  const A = ACCENTS.field
  const d = await gather(market)
  const sheet: any = d.sheet || {}
  const today = d.today

  const [shiftsRes, autoRes, reviewRes, linkRes] = await Promise.all([
    getShifts(today, 'America/New_York').catch(() => [] as any[]),
    upcomingAutoInspections(2).catch(() => [] as any[]),
    lowReviewInspections().catch(() => [] as any[]),
    Promise.resolve(supabaseAdmin().from('share_links').select('code,passcode_hint,scope,created_at').eq('kind', 'scheduler').is('revoked_at', null).order('created_at', { ascending: false }).limit(50)).then(r => (r.data || []) as any[]).catch(() => [] as any[]),
  ])
  // YESTERDAY, WHAT NEEDS FOLLOW-UP (Jon, 2026-12-10): the supervisor recap the Recap agent writes each night.
  // Items whose Breezeway task closed overnight drop off. No row → no section.
  const recapRow = await Promise.resolve(supabaseAdmin().from('field_run_recaps').select('followups,done,coming,note').eq('market', market).eq('day', dayBefore(today)).maybeSingle()).then(r => (r.data || null) as RecapRow | null).catch(() => null)
  // GAME PLAN INPUTS (migration 205): the agents' sections for today. Optional: none → built from the board alone.
  // Clean-labor KPI (Jon 12-11 "KPI hours per person"): the P&L labor cost of each clean ÷ pay per hour (lib/clean-rates),
  // the same KPI the labor report and the scheduler read. Owner-cleaned and outsourced buildings carry no crew hours.
  const [kpiListings, kpiSaved] = await Promise.all([
    Promise.resolve(supabaseAdmin().from('guesty_listings').select('id,nickname,title,building,bedrooms').limit(1000)).then(r => (r.data || []) as any[], () => [] as any[]), // one row per listing
    getSetting<any>(CLEAN_RATES_KEY, null).catch(() => null),
  ])
  const kpiRates = resolveCleanRates(kpiSaved)
  const kpiListing: Record<string, any> = {}
  for (const l of kpiListings) kpiListing[str(l.id)] = l
  // Only REV cleans count (Jon 12-11 "scheduling is based on rev", lib/rev-clean): owner stays, $0 and unlinked cleans are 0 h.
  const kpiHoursOf = (c: { lid: string; unit: string; rev?: boolean }): number => {
    if (c.rev !== true) return 0
    const l = kpiListing[str(c.lid)], beds = l && l.bedrooms != null ? Number(l.bedrooms) : NaN
    const pc = priceClean(kpiRates, { building: l?.building, name: l ? str(l.nickname || l.title || c.unit) : str(c.unit), bedrooms: Number.isFinite(beds) ? beds : null, market })
    return pc.source === 'none' || pc.outsourced || pc.ownerCleans ? 0 : pc.hours
  }
  const inputRows = await Promise.resolve(supabaseAdmin().from('field_run_inputs').select('section,agent,items').eq('market', market).eq('day', today).limit(40)).then(r => (r.data || []) as any[]).catch(() => [] as any[])
  const inputs = inputsOf(inputRows, (x: string) => noCodes(String(cleanText(x) ?? '')))
  const recapIds = recapTaskIds(recapRow)
  const recapStatus: Record<string, string> = {}
  if (recapIds.length) {
    const st = await Promise.resolve(supabaseAdmin().from('breezeway_tasks_sync').select('id,status').in('id', recapIds)).then(r => (r.data || []) as any[]).catch(() => [] as any[])
    for (const x of st) recapStatus[str(x.id)] = str(x.status)
  }
  const recap = recapSection(recapRow, recapStatus, esc, 6, cleanText)
  const recapHtml = recap ? block(pick('Yesterday — what needs follow-up', 'Ayer — pendientes'),
    (recap.lines.length ? recap.lines.map(l => `<p style="margin:6px 0 0;font-size:13px;line-height:1.45">${l.html}</p>`).join('') : `<p style="margin:6px 0 0;font-size:13px"><span style="${T.green}">${pick('Nothing left open from yesterday.', 'Nada pendiente de ayer.')}</span></p>`)
    + (recap.extra ? `<p style="margin:6px 0 0;font-size:12px;${T.muted}">+${recap.extra} ${pick('more on the board', 'más en el tablero')}</p>` : '')
    + (recap.closedOvernight ? `<p style="margin:6px 0 0;font-size:12px;${T.muted}">${recap.closedOvernight} ${pick('closed overnight', 'cerrados anoche')}</p>` : '')
    + (recap.doneLine ? `<p style="margin:8px 0 0;font-size:12.5px"><b>${pick('Done', 'Hecho')}:</b> ${recap.doneLine}</p>` : '')
    + (recap.comingLine ? `<p style="margin:6px 0 0;font-size:12.5px"><b>${pick('Coming up', 'Próximo')}:</b> ${recap.comingLine}</p>` : '')
    + (recap.note ? `<p style="margin:6px 0 0;font-size:12px;${T.muted}">${recap.note}</p>` : ''), A, recap.lines.length + recap.extra) : ''

  // No-inspection buildings (Jon, 2026-11-06: "We do not need to do any inspections or welcome calls
  // for any Botanica units.") — a VIP landing there is still listed, never with "walk it".
  const noSvc = await getNoService().catch(() => null)
  const onShift = new Set<string>()
  for (const s of shiftsRes as any[]) if (!s.open && s.startAt) onShift.add(str(s.name))
  const shiftOf = (n: string) => Array.from(onShift).some(x => nameMatches(x, n))
  const sched = (linkRes as any[]).find(r => str(r.scope?.market) === market)
  const schedUrl = sched?.code ? `${APP_URL}/scheduler/${sched.code}` : null
  const schedHint = sched?.passcode_hint ? '…' + str(sched.passcode_hint).replace(/•/g, '') : null

  // ---- the facts -----------------------------------------------------------------------------
  type Clean = { unit: string; lid: string; assignee: string; lead: string; state: string; sameDayArrival: boolean; rev?: boolean }
  type Other = { unit: string; lid: string; assignee: string; lead: string; task: string; dept: string; state: string; late?: number }
  const cleans = d.cleans as Clean[]
  const other = d.hkOther as Other[]
  const arrivals: any[] = (sheet.arrivals || []).slice().sort((a: any, b: any) => str(a.checkInTime).localeCompare(str(b.checkInTime)) || str(a.unit).localeCompare(str(b.unit)))
  const departures: any[] = sheet.departures || []
  const ownerStays: any[] = sheet.ownerStays || []
  // Glitches are not market-scoped by the day sheet; keep the ones on a unit this market's sheet knows.
  const marketLids = new Set<string>()
  for (const rows of [sheet.work, sheet.arrivals, sheet.departures, sheet.vacants, sheet.ownerStays]) for (const r of (Array.isArray(rows) ? rows : [])) if (r?.listingId) marketLids.add(str(r.listingId))
  for (const c of d.cleans as any[]) marketLids.add(str(c.lid))
  for (const o of d.hkOther as any[]) marketLids.add(str(o.lid))
  const glitches: any[] = (sheet.glitches || []).filter((g: any) => !/done|resolved|closed/i.test(str(g.status)) && (!g.listingId || marketLids.has(str(g.listingId))))
  const exceptions: any[] = (sheet.exceptions || []).filter((e: any) => e.severity === 'high')
  const unassigned = cleans.filter(c => /UNASSIGNED/.test(c.assignee))
  const sameDay = cleans.filter(c => c.sameDayArrival && c.state !== 'done')
  const walkIns = arrivals.filter(a => a.bookedToday || a.bookedAfterSync)
  const flags: Record<string, GuestFlag> = (d as any).todayFlags || {}
  const office = new Set((d.officeNames || []) as string[])
  const isOffice = (n: string) => isOfficeLike(n) || Array.from(office).some(o => nameMatches(o, n))
  const deptMap: Record<string, string> = d.deptOfPerson || {}
  const dept = (n: string) => str(deptMap[n] || deptMap[Object.keys(deptMap).find(k => nameMatches(k, n)) || ''] || 'housekeeping')
  const isTech = (n: string) => /maint/.test(dept(n))
  const arrivalByLid: Record<string, any> = {}
  for (const a of arrivals) arrivalByLid[str(a.listingId)] = a
  // A welcome-call log is not a crew instruction: it stays on the reservation, off the Field Run.
  const noteOf = (lid: string) => { const raw = str((d.arrivalNotes || {})[lid]); return /welcome call by talkroute/i.test(raw) ? '' : crewNote(raw) }
  const timeOf = (lid: string) => str(arrivalByLid[lid]?.checkInTime || '4:00 PM')
  // SIGNAL (Jon, 2026-11-20): a guest to know is a priority booking by the one rule (lib/signal.ts).
  const isVip = (lid: string) => isGuestToKnow(flags[lid]) || str(arrivalByLid[lid]?.ownerFlag) === 'owner booking'
  const vipWhy = (lid: string) => guestTags({ ...(flags[lid] || {}), owner: !!flags[lid]?.owner || str(arrivalByLid[lid]?.ownerFlag) === 'owner booking' }, pick)

  // Inspections pending: Lighthouse's arrival inspections (window: today + tomorrow), bad-review
  // walks, and any inspection/unit-check task on today's board — only the ones NOT done.
  const autoInsp = (autoRes as any[]).filter(i => str(i.market) === market && !isDone(i.status))
  // A bad-review walk already carried by an arrival inspection (same unit, review reason) is one item, not two.
  const reviewInsp = (reviewRes as any[]).filter(i => i.market === market && !isDone(i.status))
    .filter(i => !autoInsp.some(a => str(a.unit_name) === i.unit_name && /review|★/i.test(str(a.reason))))
  const boardInsp = other.filter(o => o.dept !== 'maintenance' && /^(inspec|unit check|quality|walk-?through)|inspecci[oó]n de llegada|arrival inspection|post clean inspection/i.test(o.task.trim()) && o.state !== 'done')
  const inspLines: Line[] = []
  const seenInsp = new Set<string>()
  for (const i of autoInsp) {
    const lid = str(i.listing_id); seenInsp.add(lid + '|arrival')
    const reason = str(i.reason)
    const kind = /owner/i.test(reason) ? pill('OWNER', 'blue') : /big|vip|long/i.test(reason) ? pill(pick('VIP ARRIVAL', 'LLEGADA VIP'), 'amber') : /review|★/i.test(reason) ? pill(pick('BAD REVIEW', 'MALA RESEÑA'), 'red') : pill(pick('ARRIVAL', 'LLEGADA'), 'blue')
    inspLines.push({ tone: str(i.check_in) <= today ? 'red' : 'amber', html: `${kind} <b>${esc(unitShort(str(i.unit_name)))}</b> · ${esc(reason)} · ${esc(first(i.guest_name))} ${t('lands')} ${str(i.check_in) <= today ? esc(timeOf(lid)) : esc(niceDay(str(i.check_in)))}`, sub: (i.assignees?.length ? `${t('With')} ${i.assignees.map(first).map(esc).join(', ')}` : `<span style="${T.red}">${t('Not assigned — pick it up.')}</span>`) + (/progress|start/i.test(str(i.status)) ? ` · ${t('in progress')}` : ` · ${pick('open', 'pendiente')}`) })
  }
  for (const i of reviewInsp) {
    inspLines.push({ tone: i.check_in <= today ? 'red' : 'amber', html: `${pill(pick('BAD REVIEW', 'MALA RESEÑA'), 'red')} <b>${esc(unitShort(i.unit_name))}</b> · ${esc(i.reason)} · ${i.check_in <= today ? pick('unit is empty — walk it today', 'la unidad está vacía — revísala hoy') : pick('on the checkout', 'en la salida') + ' ' + esc(niceDay(i.check_in))}`, sub: (i.assignees?.length ? `${t('With')} ${i.assignees.map(first).map(esc).join(', ')}` : `<span style="${T.red}">${t('Not assigned — pick it up.')}</span>`) + ` · ${pick('open', 'pendiente')}` })
  }
  for (const o of boardInsp) {
    if (seenInsp.has(o.lid + '|arrival') && /llegada|arrival/i.test(o.task)) continue
    inspLines.push({ tone: 'none', html: `${pill(pick('INSPECTION', 'INSPECCIÓN'), 'grey')} <b>${esc(unitShort(o.unit))}</b> · ${esc(cleanTitle(o.task, lang))}`, sub: `${/UNASSIGNED/.test(o.assignee) ? `<span style="${T.red}">${t('Not assigned — pick it up.')}</span>` : t('With') + ' ' + esc(personName(first(o.lead || o.assignee)))}${o.state === 'running' ? ' · ' + t('in progress') : ''}` })
  }

  // What is due TODAY (Team Briefs audit 2026-12-10: "17 inspections pending", mostly old bad-review walks; nobody acts on 17).
  const inspToday = autoInsp.filter(i => str(i.check_in) <= today).length + boardInsp.length
  // ---- TOP PRIORITIES — numbered, labeled, in the order the day breaks -------------------------
  const prio: Line[] = []
  const P = (label: string, tone: 'red' | 'amber' | 'blue' | 'grey', html: string, sub?: string, lineTone: Line['tone'] = 'none') => prio.push({ tone: lineTone, html: `${pill(label, tone)} ${html}`, sub })
  for (const c of unassigned) P(pick('UNASSIGNED', 'SIN ASIGNAR'), 'red', `<b>${esc(unitShort(c.unit))}</b> — ${t('clean has no one assigned')}${c.sameDayArrival ? ` · ${pick('guest lands', 'el huésped llega')} ${esc(timeOf(c.lid))}` : ''}`, pick('Assign it before the crew leaves the lot.', 'Asígnala antes de que el equipo salga.'), 'red')
  if (sameDay.length) {
    const byCleaner: Record<string, string[]> = {}
    for (const c of sameDay) (byCleaner[personName(first(c.lead || c.assignee)) || '—'] = byCleaner[personName(first(c.lead || c.assignee)) || '—'] || []).push(unitShort(c.unit))
    P(pick('SAME-DAY TURNS', 'MISMO DÍA'), 'red', `<b>${sameDay.length}</b> ${pick('guests land in units being cleaned today — these doors first, done by', 'huéspedes llegan a unidades que se limpian hoy — estas puertas primero, listas antes de')} ${esc(timeOf(sameDay[0].lid))}`, Object.keys(byCleaner).map(n => `<b>${esc(n)}</b>: ${byCleaner[n].map(esc).join(', ')}`).join(' · '), 'red')
  }
  // A booking made today is not a priority by itself (Jon, 2026-11-19: "walk-ins, that's not really
  // needed"); a big one shows under the guests to know.
  const ALREADY = /nobody assigned|booked today|walk-?in|same-?day turn|clean not started/i
  // One exception per unit, labeled by what it is — a checkout with no clean booked is not a guest
  // in the unit, and a unit already named above (walk-in) is not named again.
  const seenExc = new Set<string>()
  const excLabel = (e: any): string => {
    const k = (str(e.kind) + ' ' + str(e.detail)).toLowerCase()
    if (/nothing .*clean|no clean|book a clean/.test(k)) return pick('NO CLEAN BOOKED', 'SIN LIMPIEZA')
    if (/straight back|books back|rebook|staying on|extend/.test(k)) return pick('STAYING ON', 'SE QUEDA')
    if (/in house|occupied|in the unit|guest is in/.test(k)) return pick('GUEST IN UNIT', 'HUÉSPED DENTRO')
    return pick('CHECK', 'REVISAR')
  }
  // Work booked while a guest is inside is ONE line naming the units — the instruction is the same
  // for all of them (message the guest first) and seven copies of it buried the rest of the list.
  const inHouse: string[] = []
  for (const e of exceptions) {
    if (ALREADY.test(str(e.kind) + ' ' + str(e.detail))) continue
    if (seenExc.has(str(e.unit))) continue
    seenExc.add(str(e.unit))
    if (excLabel(e) === pick('GUEST IN UNIT', 'HUÉSPED DENTRO')) { inHouse.push(unitShort(str(e.unit))); continue }
    P(excLabel(e), 'amber', `<b>${esc(unitShort(str(e.unit)))}</b> — ${esc(str(e.detail))}`, esc(str(e.action)), 'amber')
  }
  if (inHouse.length) P(pick('GUEST IN UNIT', 'HUÉSPED DENTRO'), 'amber', `<b>${inHouse.length}</b> ${pick('units have work booked while a guest is inside', 'unidades tienen trabajo con el huésped dentro')} — ${inHouse.map(esc).join(', ')}`, t('Call or message the guest before anyone enters.'), 'amber')
  for (const g of glitches.slice(0, 3)) P(pick('OPEN ISSUE', 'PROBLEMA ABIERTO'), 'amber', `<b>${esc(unitShort(str(g.unit)))}</b> — ${t('open guest issue')}${str(g.created_at) ? ` ${pick('since', 'desde')} ${esc(str(g.created_at).slice(5, 10))}` : ''}`, esc(cleanOverview(g.overview)), 'amber')
  // RUNNING LATE (Jon, 2026-11-19: "if one of the exterior checks is running late, should mention
  // it"): a recurring program still open and already rolled forward at least a day.
  const lateWork = other.filter(o => (o.late || 0) > 0 && o.state !== 'done').sort((x, y) => (y.late || 0) - (x.late || 0))
  for (const o of lateWork.slice(0, 4)) P(pick('RUNNING LATE', 'ATRASADO'), 'red', `<b>${esc(unitShort(o.unit))}</b> — ${esc(cleanTitle(o.task, lang))} · ${o.late} ${o.late === 1 ? pick('day late', 'día de atraso') : pick('days late', 'días de atraso')}`, /UNASSIGNED/.test(o.assignee) ? t('Not assigned — pick it up.') : `${t('With')} ${esc(personName(first(o.lead || o.assignee)))}.`, 'amber')
  // VIPs, owners and inspections have their own sections below; the priorities are what is broken.
  const inspSub = (lid: string, unit: string) => {
    const insp = autoInsp.find(i => str(i.listing_id) === lid)
    if (insp) return `${pick('Pre-arrival inspection', 'Inspección previa')}: ${insp.assignees?.length ? esc(insp.assignees.map(first).join(', ')) : `<span style="${T.red}">${pick('not assigned', 'sin asignar')}</span>`} · ${/progress|start/i.test(str(insp.status)) ? t('in progress') : pick('open', 'pendiente')}`
    return (noSvc && skipsInspectionsIn(noSvc, unit)) ? '' : pick('Walk it before 3pm — no inspection is on the board.', 'Revísala antes de las 3pm — no hay inspección en el tablero.')
  }
  const guests = guestsToKnow({ arrivals, flags, ownerStays, forward: ((d as any).forward || []) as any[], today, pick, niceDay, subFor: inspSub })
  const prioNumbered: Line[] = prio.map((l, i) => ({ ...l, html: `<span style="display:inline-block;min-width:18px;font-weight:700;color:${A.ink}">${i + 1}</span> ${l.html}` }))

  // ---- DEPARTURE CLEANS — BY CLEANER (Jon, 2026-10-05: "organize by cleaner so that it's just
  // easier to visually see"). The flat unit list made the coordinator find each person's doors by
  // scanning the second column. Now: the unassigned doors first, in red, because they are nobody's;
  // then one block per cleaner — her name, her shift state, her count — and her run numbered in the
  // order to work it: same-day turns first (with the arrival time that sets the deadline), then the
  // rest. The row order IS the instruction. ------------------------------------------------------
  const stateOf = (c: Clean) => c.state === 'done' ? pill(t('done'), 'green') : c.state === 'running' ? pill(t('in progress'), 'amber') : `<span style="${T.faint}">${pick('scheduled', 'programada')}</span>`
  const ownerOf = (c: Clean) => /UNASSIGNED/.test(c.assignee) ? '' : personName(first(c.lead || c.assignee.split(',')[0].trim()))
  const othersOn = (c: Clean, me: string) => c.assignee.split(',').map(x => x.trim()).filter(x => x && !/UNASSIGNED/.test(x) && !nameMatches(x, me)).map(personName)
  const cleanRow = (c: Clean, n: number | null, me: string) => {
    const note = noteOf(c.lid)
    const extra = me ? othersOn(c, me) : []
    return `<tr>
      <td style="padding:5px 4px 5px 0;font-size:12px;border-top:1px solid #F1EFEA;vertical-align:top;width:22px;text-align:center">${n != null ? `<span style="display:inline-block;min-width:18px;padding:1px 4px;border-radius:9px;color:${c.sameDayArrival ? '#B42318' : '#9A9BA0'};font-weight:700;font-size:11px">${n}</span>` : ''}</td>
      <td style="padding:5px 6px;font-size:13px;border-top:1px solid #F1EFEA;vertical-align:top"><b>${esc(unitShort(c.unit))}</b>${extra.length ? ` <span style="${T.muted};font-size:11.5px">· ${pick('with', 'con')} ${esc(extra.join(', '))}</span>` : ''}${me ? crewOf(c.assignee.split(',').map(x => x.trim()), c.lead) : ''}${note ? `<div style="font-size:11.5px;color:#6F5527">📝 ${esc(note)}</div>` : ''}</td>
      <td style="padding:5px 6px;font-size:12px;border-top:1px solid #F1EFEA;vertical-align:top;white-space:nowrap">${c.sameDayArrival ? pill(`${pick('lands', 'llega')} ${timeOf(c.lid)}`, 'red') + (isVip(c.lid) ? ' ' + vipWhy(c.lid) : '') : `<span style="${T.faint}">—</span>`}</td>
      <td style="padding:5px 0 5px 6px;font-size:12px;border-top:1px solid #F1EFEA;vertical-align:top;text-align:right;white-space:nowrap">${stateOf(c)}</td>
    </tr>`
  }
  const runOrder = (a: Clean, b: Clean) => (b.sameDayArrival ? 1 : 0) - (a.sameDayArrival ? 1 : 0) || (a.state === 'done' ? 1 : 0) - (b.state === 'done' ? 1 : 0) || a.unit.localeCompare(b.unit)
  const cleansByPerson: Record<string, Clean[]> = {}
  for (const c of cleans) { const n = ownerOf(c); if (n) (cleansByPerson[n] = cleansByPerson[n] || []).push(c) }
  const personOrder = Object.keys(cleansByPerson).sort((a, b) => {
    const ha = cleansByPerson[a].some(c => c.sameDayArrival && c.state !== 'done') ? 0 : 1
    const hb = cleansByPerson[b].some(c => c.sameDayArrival && c.state !== 'done') ? 0 : 1
    return ha - hb || cleansByPerson[b].length - cleansByPerson[a].length || a.localeCompare(b)
  })
  const personHead = (n: string, list: Clean[]) => {
    const doneN = list.filter(c => c.state === 'done').length
    const hot = list.filter(c => c.sameDayArrival && c.state !== 'done').length
    const sched = onShift.size && !shiftOf(n) && !isTech(n) && !/superv|inspect/.test(dept(n)) && !isOffice(n) ? ` · <span style="${T.amber}">${pick('not on the schedule — confirm', 'no está en el horario — confirmar')}</span>` : ''
    return `<tr><td colspan="4" style="padding:10px 0 4px;font-size:13.5px;border-top:2px solid #E7E4DD"><b>${esc(n)}</b> <span style="${T.muted};font-size:12px">· ${list.length} ${list.length === 1 ? t('clean') : t('cleans')}${hot ? ` · <span style="${T.red}">${hot} ${pick('same-day', 'mismo día')}</span>` : ''}${doneN ? ` · ${doneN} ${t('done')}` : ''}${sched}</span></td></tr>`
  }
  const unassignedRows = unassigned.length
    ? `<tr><td colspan="4" style="padding:6px 0 4px;font-size:13.5px"><b style="${T.red}">${t('NO ONE ASSIGNED')}</b> <span style="${T.muted};font-size:12px">· ${unassigned.length} — ${pick('nobody’s list; assign before 10am', 'sin dueño; asignar antes de las 10')}</span></td></tr>` + unassigned.slice().sort(runOrder).map(c => cleanRow(c, null, '')).join('')
    : ''
  const personRows = personOrder.map(n => personHead(n, cleansByPerson[n]) + cleansByPerson[n].slice().sort(runOrder).map((c, i) => cleanRow(c, i + 1, n)).join('')).join('')
  const th = (x: string, right = false) => `<th style="padding:4px 6px 4px 0;font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#9ca3af;text-align:${right ? 'right' : 'left'}">${x}</th>`
  const cleansTable = cleans.length
    ? `<table width="100%" cellspacing="0" cellpadding="0"><tr>${th('#')}${th(pick('Unit', 'Unidad'))}${th(pick('Guest lands', 'Llega'))}${th(pick('Status', 'Estado'), true)}</tr>${unassignedRows}${personRows}</table>`
    : `<p style="margin:6px 0 0;font-size:13px;color:#6b7280">${t('Nothing on the board today.')}</p>`

  // ---- ARRIVALS — every one, tagged ---------------------------------------------------------------
  const cleanLids = new Set(cleans.map(c => c.lid))
  const arrRows = arrivals.map(a => {
    const lid = str(a.listingId)
    const note = noteOf(lid)
    const early = /early|temprano|\b(8|9|10|11)\s*am\b|\b12\s*pm\b/i.test(note)
    const tags = [vipWhy(lid), (a.bookedToday || a.bookedAfterSync) ? pill(t('WALK-IN'), 'red') : '', early ? pill(pick('EARLY', 'TEMPRANO'), 'amber') : '', cleanLids.has(lid) ? pill(pick('CLEAN TODAY', 'LIMPIEZA HOY'), 'grey') : ''].filter(Boolean).join(' ')
    return `<tr>
      <td style="padding:4px 6px 4px 0;font-size:13px;border-top:1px solid #F1EFEA;vertical-align:top"><b>${esc(unitShort(str(a.unit)))}</b> ${tags}${note ? `<div style="font-size:11.5px;color:#6F5527">📝 ${esc(note)}</div>` : ''}</td>
      <td style="padding:4px 0 4px 6px;font-size:12.5px;border-top:1px solid #F1EFEA;vertical-align:top;text-align:right;white-space:nowrap">${esc(str(a.checkInTime || '4:00 PM'))} · ${esc(first(a.guest))}${a.nights ? ` · ${a.nights}n` : ''}</td>
    </tr>`
  })
  const arrivalsTable = arrivals.length ? `<table width="100%" cellspacing="0" cellpadding="0">${arrRows.join('')}</table>` : `<p style="margin:6px 0 0;font-size:13px;color:#6b7280">${pick('No arrivals today.', 'Sin llegadas hoy.')}</p>`

  // ---- OTHER WORK by person (strips, restocks, vendor visits) — not cleans, not inspections ------
  const byPerson: Record<string, Other[]> = {}
  for (const o of other) {
    if (/UNASSIGNED/.test(o.assignee) || o.state === 'done') continue
    if (boardInsp.includes(o)) continue
    const n = personName(o.lead || o.assignee)
    if (isOffice(n) || isTech(n)) continue
    ;(byPerson[n] = byPerson[n] || []).push(o)
  }
  const otherBlocks = Object.keys(byPerson).filter(n => /superv|inspect/.test(dept(n))).sort().map(n => `<p style="margin:8px 0 2px;font-size:13px"><b>${esc(n)}</b> <span style="${T.muted};font-size:12px">· ${byPerson[n].length} ${byPerson[n].length === 1 ? pick('job', 'trabajo') : pick('jobs', 'trabajos')}${onShift.size && !shiftOf(n) && !/superv|inspect/.test(dept(n)) ? ` · <span style="${T.amber}">${pick('not on the schedule — confirm', 'no está en el horario — confirmar')}</span>` : ''}</span></p>` +
    `<table cellspacing="0" cellpadding="0" style="margin-left:4px">${byPerson[n].slice(0, 5).map(o => `<tr><td style="width:14px;padding:1px 0;font-size:12px;color:#cbd5e1;vertical-align:top">•</td><td style="padding:1px 0;font-size:12.5px;line-height:1.45;color:#374151">${esc(unitShort(o.unit))} · ${esc(cleanTitle(o.task, lang))}${o.state === 'running' ? ' ' + pill(t('in progress'), 'amber') : ''}</td></tr>`).join('')}${byPerson[n].length > 5 ? `<tr><td></td><td style="font-size:11.5px;color:#9ca3af">+${byPerson[n].length - 5} ${t('more on the board')}</td></tr>` : ''}</table>`)

  // ---- RUNNING THE DAY — the clock, from the facts ----------------------------------------------
  const outTimes = departures.map((x: any) => str(x.checkOutTime)).filter(Boolean).sort()
  const firstOut = outTimes[0] || '10:00 AM'
  const supervisor = Object.keys(deptMap).find(n => /superv/.test(deptMap[n]) && (cleans.some(c => nameMatches(c.lead, n)) || other.some(o => nameMatches(o.lead, n)))) || ''
  const cleanerNames = Array.from(new Set(cleans.filter(c => !/UNASSIGNED/.test(c.assignee)).map(c => personName(first(c.lead || c.assignee)))))
  const notOnSched = cleanerNames.filter(n => onShift.size && !shiftOf(n) && !isTech(n) && !/superv|inspect/.test(dept(n)) && !isOffice(n))
  const vipArr = arrivals.filter(a => isVip(str(a.listingId)))
  const steps: { at: string; do: string }[] = [
    { at: '8:00', do: [
      unassigned.length ? `<b>${pick('Assign', 'Asignar')} ${unassigned.map(c => esc(unitShort(c.unit))).join(', ')}</b>.` : `${pick('Every clean has a name', 'Cada limpieza tiene nombre')}.`,
      notOnSched.length ? ` ${pick('Confirm', 'Confirmar')} ${notOnSched.map(esc).join(', ')} ${pick('are coming — not on the Homebase schedule.', 'vienen — no están en el horario.')}` : '',
      ` ${pick('Brief the crew: same-day turns first, in the order above.', 'Informar al equipo: primero los del mismo día, en el orden de arriba.')}`,
    ].join('') },
    { at: firstOut.replace(/\s*([AP])M/i, (_m, p) => p.toLowerCase() + 'm'), do: `${departures.length} ${pick('checkouts', 'salidas')} — ${pick('strips and linen into the same-day units first; call any guest still inside at', 'sábanas y ropa primero a las unidades del mismo día; llamar a cualquier huésped que siga dentro a las')} ${esc(firstOut)}.` },
    ...(sameDay.length ? [{ at: pick('by 1:30', 'antes 1:30'), do: `${pick('Same-day turns finished', 'Cambios del mismo día terminados')} (${sameDay.length}) ${pick('so there is time to inspect before the guest lands', 'para poder inspeccionar antes de que llegue el huésped')}.` }] : []),
    { at: '2:00', do: `${supervisor ? esc(first(supervisor)) + ' ' : ''}${pick('inspects every same-day turn', 'inspecciona cada cambio del mismo día')}${inspToday ? ` · ${pick('clears today’s inspections', 'cierra las inspecciones de hoy')} (${inspToday})` : ''}${vipArr.length ? ` · ${pick('VIP units walked personally', 'las unidades VIP revisadas en persona')}: ${vipArr.map(a => esc(unitShort(str(a.unit)))).join(', ')}` : ''}.` },
    { at: '3:30', do: `${pick('Arrival check', 'Revisión de llegadas')}: ${arrivals.length} ${pick('arriving', 'llegan')}${walkIns.length ? ` · ${walkIns.length} ${pick('walk-in', 'de último minuto')}` : ''} — ${pick('doors, codes, AC on, welcome note', 'puertas, códigos, AC encendido, nota de bienvenida')}.` },
    { at: '4:00', do: pick('Doors open. Anything not ready → Karla before the guest calls us. Close every clean in Breezeway before you leave.', 'Abren las puertas. Lo que no esté listo → Karla antes de que el huésped nos llame. Cerrar cada limpieza en Breezeway antes de irse.') },
  ]

  // ---- assemble ------------------------------------------------------------------------------
  const head = [
    `<b>${cleans.length}</b> ${cleans.length === 1 ? t('clean') : t('cleans')}`,
    sameDay.length ? `<b style="${T.red}">${sameDay.length} ${pick('same-day', 'mismo día')}</b>` : '',
    unassigned.length ? `<b style="${T.red}">${unassigned.length} ${pick('unassigned', 'sin asignar')}</b>` : `<span style="${T.green}">${pick('all assigned', 'todas asignadas')}</span>`,
    `<b>${arrivals.length}</b> ${pick('in', 'entran')} · <b>${departures.length}</b> ${pick('out', 'salen')}`,
    vipArr.length ? `<b style="${T.amber}">${vipArr.length} VIP</b>` : '',
    inspToday ? `<b>${inspToday}</b> ${pick('inspections today', 'inspecciones hoy')}` : '',
    glitches.length ? `${glitches.length} ${pick('open issue', 'problema abierto')}${glitches.length === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' · ')
  const links = [{ label: pick('Live board', 'Tablero en vivo'), href: `${APP_URL}/day?market=${encodeURIComponent(market)}` }]
  if (schedUrl) links.push({ label: pick('Team schedule', 'Horario del equipo') + (schedHint ? ` (${pick('passcode ends', 'clave termina')} ${schedHint})` : ''), href: schedUrl })

  // CLEANER (Jon, 2026-11-19: the same clean-up as the Ops morning): top priorities, then the cleans by
  // cleaner. Inspections, the hour-by-hour, arrivals and other work stay on the board.
  // Same day, second pass: guests to know, inspections and supervisor tasks are back, short. The
  // hour-by-hour, the full arrivals list and the maintenance board stay on the live board.
  void arrivalsTable; void walkIns; void cleansTable; void otherBlocks; void steps; void recapHtml; void prioNumbered; void head; void links
  // ==== MORNING PLAN, Option A "Command card" (Jon picked it 2026-12-10 9:20 PM ET; the 239 layout was "not useful,
  // hard to see"). Same data, phone-first layout: lib/briefs/game-plan-v2 (rules + render), spec and template in
  // /mnt/project-files/team-briefs/ (game-plan-v2-spec.md FINAL, redesign/options/broward-option-A-command-card.html).
  const rd = (x: any) => dropMasked(noCodes(String(cleanText(str(x)) ?? '')))
  const arrLids = new Set<string>(arrivals.map(a => str(a.listingId)))
  const vacantLids = new Set<string>(((sheet.vacants || []) as any[]).map(v => str(v.listingId)))
  const glitchLids = new Set<string>(glitches.map(g => str(g.listingId)).filter(Boolean))
  const maintOpen = other.filter(o => o.dept === 'maintenance' && o.state !== 'done')
  const maintLids = new Set<string>(maintOpen.map(o => o.lid))
  const units = (xs: string[], n = 2) => xs.slice(0, n).join(' + ') + (xs.length > n ? ` +${xs.length - n}` : '')
  const YOU = pick('You', 'Tú')

  // ---- DO FIRST: 239's ranking (cleans with no one, then the agents' items, then what is broken), 3 at most ----
  const arrTag = (lid: string) => { const h = hourOf(timeOf(lid)); return `GUEST ARRIVES ${h} · LLEGA ${h}` }
  const SAFE = /safety|seguridad|⚠|leak|fuga|lock|cerradura|fire|fuego|gas|smoke|humo|electric/i
  const cands: DoFirst[] = []
  if (unassigned.length) {
    const u = unassigned.slice().sort((a, b) => (b.sameDayArrival ? 1 : 0) - (a.sameDayArrival ? 1 : 0)).map(c => unitShort(c.unit))
    cands.push({ unit: units(u), tag: 'NO CLEANER · SIN ASIGNAR', action: unassigned.length === 1 ? pick('Give this clean a cleaner.', 'Asignar esta limpieza.') : pick(`Give ${unassigned.length} cleans a cleaner.`, `Asignar ${unassigned.length} limpiezas.`), who: YOU, time: '8:00 AM', tone: unassigned.some(c => c.sameDayArrival) ? 'red' : 'amber' })
  }
  for (const x of inputs.decide) {
    const lab = str(x.label)
    const safety = SAFE.test(lab + ' ' + x.text)
    const owner = /owner|vip|propiet|dueñ/i.test(lab + ' ' + x.text)
    cands.push({ unit: x.unit || short(lab || pick('Today', 'Hoy'), 3), tag: safety ? '⚠️ SAFETY · SEGURIDAD' : owner ? 'OWNER · DUEÑO' : 'TODAY · HOY', action: clip(rd(x.text)), who: x.person, time: x.when, fix: safety, tone: safety || /risk|riesgo/i.test(lab) ? 'red' : owner ? 'blue' : 'amber' })
  }
  for (const e of exceptions) {
    if (ALREADY.test(str(e.kind) + ' ' + str(e.detail))) continue
    const lab = excLabel(e)
    if (lab === pick('GUEST IN UNIT', 'HUÉSPED DENTRO')) continue
    const noClean = lab === pick('NO CLEAN BOOKED', 'SIN LIMPIEZA')
    cands.push({ unit: unitShort(str(e.unit)), tag: noClean ? 'NO CLEAN BOOKED · SIN LIMPIEZA' : 'CHECK · REVISAR', action: noClean ? pick('Book a clean before the guest arrives.', 'Programar limpieza antes del huésped.') : clip(rd(e.action || e.detail)), tone: noClean ? 'red' : 'amber' })
  }
  if (inHouse.length) cands.push({ unit: units(inHouse), tag: 'GUEST INSIDE · HUÉSPED DENTRO', action: pick('Message the guest before anyone enters.', 'Avisar al huésped antes de entrar.'), tone: 'amber' })
  for (const o of lateWork.slice(0, 4)) cands.push({ unit: unitShort(o.unit), tag: arrLids.has(o.lid) ? arrTag(o.lid) : 'LATE · ATRASADO', action: `${clip(rd(cleanTitle(o.task, lang)), 70)} · ${o.late} ${o.late === 1 ? pick('day late', 'día tarde') : pick('days late', 'días tarde')}`, who: /UNASSIGNED/.test(o.assignee) ? YOU : personName(first(o.lead || o.assignee)), tone: arrLids.has(o.lid) ? 'red' : 'amber' })
  // Guests in house with an open problem fold in here (239's own section is gone): arrivals today first.
  for (const g of glitches.slice().sort((a, b) => (arrLids.has(str(b.listingId)) ? 1 : 0) - (arrLids.has(str(a.listingId)) ? 1 : 0))) {
    const lid = str(g.listingId)
    const safety = SAFE.test(str(g.overview))
    const tech = maintOpen.find(o => o.lid === lid && !/UNASSIGNED/.test(o.assignee))
    cands.push({ unit: unitShort(str(g.unit)), tag: safety ? '⚠️ SAFETY · SEGURIDAD' : arrLids.has(lid) ? arrTag(lid) : 'GUEST ISSUE · PROBLEMA', action: clip(rd(cleanOverview(g.overview))) || pick('Fix the open guest issue.', 'Resolver el problema del huésped.'), fix: true, who: tech ? personName(first(tech.lead || tech.assignee)) : undefined, time: arrLids.has(lid) ? pick('before', 'antes de') + ' ' + hourOf(timeOf(lid)) : undefined, tone: safety || arrLids.has(lid) || !vacantLids.has(lid) ? 'red' : 'amber' })
  }
  for (const a of vipArr) {
    const lid = str(a.listingId)
    const insp = autoInsp.find(i => str(i.listing_id) === lid)
    const owner = str(a.ownerFlag) === 'owner booking'
    cands.push({ unit: unitShort(str(a.unit)), tag: owner ? 'OWNER · DUEÑO' : 'VIP', action: owner ? pick('Check before owner arrives.', 'Revisar antes del propietario.') : pick('Check before VIP guest arrives.', 'Revisar antes del huésped VIP.'), who: insp?.assignees?.length ? personName(first(insp.assignees[0])) : YOU, time: hourOf(timeOf(lid)), tone: 'blue' })
  }
  // Safety first, then arrivals at risk, then the rest, keeping 239's order inside each.
  const rankDo = (d: DoFirst) => /SAFETY/.test(d.tag) ? 0 : d.tone === 'red' ? 1 : d.tone === 'blue' ? 2 : 3
  // Red is for Safety only (Mia 12-11): arrivals at risk keep their rank but show amber, like "No cleaner".
  const doFirst = pickDoFirst(cands.map((c, i) => ({ c, i })).sort((a, b) => rankDo(a.c) - rankDo(b.c) || a.i - b.i).map(x => x.c), 3)
    .map(d => ({ ...d, tone: (/SAFETY/.test(d.tag) ? 'red' : d.tone === 'red' ? 'amber' : d.tone) as DoFirst['tone'] }))
  const firstUnits = doFirstUnits(doFirst)
  const firstIdx = doFirstIndex(doFirst)

  // ---- FROM YESTERDAY: the supervisor recap's open follow-ups not already in DO FIRST ----
  const yesterday: OneLine[] = []
  for (const x of ((recapRow?.followups || []) as any[])) {
    if (!x || typeof x.text !== 'string') continue
    const st = x.bw_task_id != null ? recapStatus[str(x.bw_task_id).trim()] : ''
    if (st && /complet|finish|close|done|cancel/i.test(st)) continue
    const u = rd(x.unit).slice(0, 40)
    if (u && firstUnits.has(u.toLowerCase())) continue
    yesterday.push({ lead: u || pick('Team', 'Equipo'), text: short(rd(x.text), 9), who: rd(x.who || x.person).slice(0, 30) || undefined })
    if (yesterday.length >= 5) break
  }

  // ---- CLEANS: a numbered table per cleaner, ⚡ first; MAINTENANCE & OTHERS: one run line per person ----
  const notes = inputs.run
  const used = new Set<any>()
  const noteFor = (n: string, fallback = '') => { const ns = runNotesFor(n, notes); ns.forEach(x => used.add(x)); return ns[0] ? short((ns[0].unit ? ns[0].unit + ': ' : '') + ns[0].text, 10) : fallback }
  const CAP = 40 // no practical cap: rows past the ⚡ ones fold into one line (Mia 12-11)
  const cleanCards: CleanCard[] = []
  // "Mirian + Beatriz" is 2 people (2 shifts); "Palm Beach · Leana, Diana, Opal Works" is 3.
  const peopleIn = (name: string) => { const nm = name.includes(' · ') ? name.split(' · ').slice(1).join(' · ') : name; return Math.max(1, nm.split(/\s*(?:\+|,|&|\by\b|\band\b)\s*/i).filter(x => x.trim()).length) }
  const cleanCard = (name: string, list: Clean[], note = '', flag = false) => {
    const rows = cleanOrder(list.map(c => ({ unit: unitShort(c.unit), hot: c.sameDayArrival && c.state !== 'done', done: c.state === 'done', lid: c.lid } as Stop & { lid: string }))).filter(s => !s.done)
      .map(s => ({ unit: s.unit, hot: !!s.hot, time: s.hot ? timeOf((s as any).lid) : undefined }))
    if (!rows.length) return
    const hours = Math.round(list.reduce((a, c) => a + kpiHoursOf(c), 0) * 100) / 100
    const people = flag ? 0 : peopleIn(name)
    cleanCards.push({ name, rows: rows.slice(0, CAP), more: Math.max(0, rows.length - CAP), note: noteFor(name, note) || undefined, flag: flag || undefined, hours, cap: people ? people * kpiRates.shiftHours : undefined })
  }
  if (unassigned.length) cleanCard(pick('No cleaner yet · Sin asignar', 'Sin asignar · No cleaner yet'), unassigned, '', true)
  for (const n of personOrder) {
    const off = onShift.size && !shiftOf(n) && !isTech(n) && !/superv|inspect/.test(dept(n)) && !isOffice(n) ? pick('Not on the schedule: confirm.', 'No está en el horario: confirmar.') : ''
    cleanCard(n, cleansByPerson[n], off)
  }
  const others: OtherCard[] = []
  const addOther = (name: string, role: string, stops: { unit: string; what?: string }[], note = '', flag = false) => { const r = runOf(stops, firstUnits, 5, firstIdx); others.push({ name, role, stops: r.stops, more: r.more, note: noteFor(name, note) || undefined, flag: flag || undefined }) }
  // strips, runners and other housekeeping work (people with no cleans)
  for (const n of Object.keys(byPerson).filter(n => !/superv|inspect/.test(dept(n)) && !cleansByPerson[n]).sort()) {
    const jobs = byPerson[n]
    addOther(n, jobs.some(o => /strip|linen|s[aá]bana|runner|laundry|lavander/i.test(o.task)) ? 'Strip beds / Quitar sábanas' : 'Tasks / Tareas', jobs.map(o => ({ unit: unitShort(o.unit) })))
  }
  // maintenance, in the order the guest feels it
  const techBy: Record<string, Stop[]> = {}
  const techNone: Stop[] = []
  for (const o of maintOpen) {
    const stop: Stop = { unit: unitShort(o.unit), what: (w => /^[A-Z][a-z]/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w)(clip(rd(cleanTitle(o.task, lang)), 40)), guestIn: !vacantLids.has(o.lid), arrivalToday: arrLids.has(o.lid), late: o.late || 0, guestReported: !!(o as any).guestReported, hot: arrLids.has(o.lid) }
    if (/UNASSIGNED/.test(o.assignee)) { techNone.push(stop); continue }
    const n = personName(first(o.lead || o.assignee))
    ;(techBy[n] = techBy[n] || []).push(stop)
  }
  for (const n of Object.keys(techBy).sort()) addOther(n, 'Maintenance / Mantenimiento', techOrder(techBy[n]))
  if (techNone.length) addOther(pick('No tech yet', 'Sin técnico'), 'Maintenance / Mantenimiento', techOrder(techNone), '', true)
  // supervisors and inspectors: today's arrival checks and their board jobs
  const inspBy: Record<string, { unit: string; what?: string }[]> = {}
  for (const i of autoInsp.filter(i => str(i.check_in) <= today)) for (const n of (i.assignees?.length ? i.assignees : [])) (inspBy[personName(first(n))] = inspBy[personName(first(n))] || []).push({ unit: unitShort(str(i.unit_name)) })
  for (const n of Object.keys(byPerson).filter(n => /superv|inspect/.test(dept(n)))) for (const o of byPerson[n]) (inspBy[n] = inspBy[n] || []).push({ unit: unitShort(o.unit) })
  for (const n of Object.keys(inspBy).sort()) addOther(n, /superv/.test(dept(n)) ? 'Supervisor / Supervisión' : 'Check before guest / Revisar', inspBy[n])
  // agent notes for someone with no stops on the board (the market manager's own errands): "You / Tú" last
  const loose = notes.filter(x => !used.has(x))
  const looseBy: Record<string, typeof loose> = {}
  for (const x of loose) (looseBy[x.person || YOU] = looseBy[x.person || YOU] || []).push(x)
  for (const who of Object.keys(looseBy)) {
    const xs = looseBy[who]
    const r = runOf(xs.map(x => ({ unit: x.unit || short(x.text, 4) })), firstUnits, 5, firstIdx)
    others.push({ name: who, role: 'You / Tú', stops: r.stops, more: r.more })
  }

  // ---- COMING UP: 3 lines, "Day · action" ----
  // Always lead with the day (Mia 12-11); the unit goes in the text.
  const soon = pick('Soon', 'Pronto')
  const coming: OneLine[] = inputs.week.slice(0, 3).map(x => ({ lead: x.when || soon, text: short((x.unit ? x.unit + ': ' : '') + x.text, 9), who: x.person }))
  for (const x of ((recapRow?.coming || []) as any[])) { if (coming.length >= 3) break; if (x && typeof x.text === 'string') { const u = rd(x.unit).slice(0, 40); coming.push({ lead: soon, text: short((u ? u + ': ' : '') + rd(x.text), 9) }) } }

  // ---- tiles, day, subject, render ----
  const fixLids = new Set<string>(Array.from(arrLids).filter(l => maintLids.has(l) || glitchLids.has(l)))
  // "fix today" agrees with DO FIRST (Mia 12-11): arrival units with a repair or guest issue, plus every fix in DO FIRST, by unit.
  const fixUnits = new Set<string>(doFirstUnits(doFirst.filter(d => d.fix)))
  for (const o of maintOpen) if (fixLids.has(o.lid)) fixUnits.add(unitShort(o.unit).toLowerCase())
  for (const g of glitches) if (fixLids.has(str(g.listingId))) fixUnits.add(unitShort(str(g.unit)).toLowerCase())
  const dt = new Date(today + 'T12:00:00Z')
  const ES_D = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'], ES_M = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
  const EN_D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], EN_M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const wd = dt.getUTCDay(), dd = dt.getUTCDate(), mm = dt.getUTCMonth()
  const model: PlanModel = {
    market, dayEs: `${ES_D[wd]} ${dd} ${ES_M[mm]}`, dayEn: `${EN_D[wd]} ${EN_M[mm]} ${dd}`,
    kpi: (() => {
      // TEAM KPI (Jon 12-11): planned hours vs the team working today. The team is today's Homebase housekeeping shifts
      // for this market's people when Homebase has them, else the distinct cleaners on today's Breezeway cleans.
      const hours = Math.round(cleans.reduce((a, c) => a + kpiHoursOf(c), 0) * 10) / 10
      const unassignedHours = Math.round(unassigned.reduce((a, c) => a + kpiHoursOf(c), 0) * 10) / 10
      if (!(hours > 0)) return undefined
      const bwCleaners = new Set<string>()
      for (const c of cleans) if (c.rev === true && !/UNASSIGNED/.test(c.assignee)) for (const n of str(c.assignee).split(/\s*,\s*/)) if (n.trim()) bwCleaners.add(personName(first(n.trim())).toLowerCase())
      const roster = Object.keys(deptMap).filter(n => /housekeep|clean/i.test(dept(n)))
      const hbNames = new Set<string>()
      for (const sh of shiftsRes as any[]) {
        if (sh.open || !sh.startAt) continue
        if (!/housekeep|clean|limpie|turnover/i.test(str(sh.department) + ' ' + str(sh.role))) continue
        if (roster.some(r => nameMatches(str(sh.name), r)) || Array.from(bwCleaners).some(b => nameMatches(str(sh.name), b))) hbNames.add(str(sh.name).toLowerCase())
      }
      // Context only: non-rev cleans plus strips, inspections, laundry and maintenance on today's board.
      const otherTracked = cleans.filter(c => c.rev !== true).length + other.length
      const fromHb = hbNames.size > 0
      const people = fromHb ? hbNames.size : bwCleaners.size
      if (!people) return { hours, people: 0, unassignedHours: unassignedHours || undefined, otherTracked, shiftHours: kpiRates.shiftHours, source: pick('No cleaners scheduled or assigned yet.', 'Sin limpiadores programados ni asignados.') }
      return { hours, people, unassignedHours: unassignedHours || undefined, otherTracked, shiftHours: kpiRates.shiftHours,
        source: fromHb ? pick('Team = today\'s Homebase housekeeping shifts. Hours = P&L clean KPI ÷ $' + kpiRates.payPerHour + '/h, rev cleans only.', 'Equipo = turnos de hoy en Homebase.') : pick('Team = cleaners on today\'s Breezeway cleans (no Homebase shifts). Hours = P&L clean KPI ÷ $' + kpiRates.payPerHour + '/h, rev cleans only.', 'Equipo = limpiadores en Breezeway hoy (sin turnos en Homebase).') }
    })(),
    lang, tiles: { fixToday: fixUnits.size, hot: sameDay.length, cleans: cleans.length, unassigned: unassigned.length },
    doFirst, cleans: cleanCards, others, yesterday, coming, preheader: doFirst[0] ? `${doFirst[0].unit}: ${doFirst[0].action}${doFirst[0].who ? ` (${doFirst[0].who}${doFirst[0].time ? ', ' + doFirst[0].time : ''})` : ''}` : undefined, boardUrl: `${APP_URL}/day?market=${encodeURIComponent(market)}`,
  }
  const html = renderPlan(model, esc)
  const subject = planSubject(model, lang === 'es' ? `${ES_D[wd].slice(0, 3)} ${dd}` : `${EN_D[wd]} ${dd}`)
  return { subject, html, words: words(html), counts: { cleans: cleans.length, sameDay: sameDay.length, unassigned: unassigned.length, arrivals: arrivals.length, departures: departures.length, priorities: doFirst.length, inspections: inspToday, vip: vipArr.length, fixToday: fixUnits.size } }
}
