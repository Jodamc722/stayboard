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
import { freeText, fillTokens, esDay } from '@/lib/brief-free-text-rules'
import { translateFreeText } from '@/lib/brief-free-text'
import { cleanText } from '@/lib/api-v1-text'
import { recapSection, recapTaskIds, dayBefore, unitNumbersOf, cutWords, type RecapRow } from './field-recap'
import { inHouseUntil, extensionAsks, recentReviewWalks, isDefaultCheckIn, shortDay, daysBefore, stripAccess, mergeCleansByUnit, firstNamesOnly, visibleNames, hideInRows, guestFirstOnly } from './field-run-rules'
import { getSetting } from '@/lib/app-settings'
import { briefHours } from '@/lib/expected-hours'
import { personMinFor, rowMinFor, unassignedMinFor, hm, foldedParts, chipMin } from '@/lib/expected-hours-rules'
import { nameMatches as samePerson } from '@/lib/person-name'
import { marketOf } from '@/lib/segments'
import { CLEAN_ORDER_KEY, readStore } from '@/lib/clean-order-rules'
import { guestTags, isGuestToKnow, type GuestFlag } from './guests'
import { ACCENTS, APP_URL, T, esc, masthead, headline, section, block, dayShape, footer, fit, pill, cleanTitle, unitShort, personName, crewNote, isOfficeLike, type Line, cleanOverview } from './ui'

export type FieldMarket = 'Miami' | 'Broward'
export type Built = { subject: string; html: string; words: number; counts: Record<string, number>
  /** For the 6:20 AM check only (lib/briefs/brief-gate-rules): the day and the units the brief calls unassigned. Never emailed. */
  gate?: { today: string; unassigned: { lid: string; unit: string }[] } }

const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const first = (n: string) => str(n).trim().split(/\s+/)[0] || ''
// A task deleted or cancelled in Breezeway is not pending either (12-23: a deleted review walk still showed, under a past name).
const isDone = (s: any) => /complet|finish|close|approv|done|delet|cancel/i.test(str(s))
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').trim().split(/\s+/).length
const money0 = (n: number) => '$' + Math.round(n).toLocaleString('en-US')

export async function buildFieldRun(market: FieldMarket, lang: BriefLang = 'en', opts: { hours?: boolean } = {}): Promise<Built> {
  const { t, pick } = translator(lang)
  // FREE TEXT (Bree 2026-12-18): English lines written by agents or rules go through tx() and are translated in one call
  // at the end for a Spanish brief (lib/brief-free-text-rules). Day names follow the brief's language.
  const { tx, list: freeList } = freeText(lang)
  const day = (ymd: string) => lang === 'es' ? esDay(ymd) : niceDay(ymd)
  const sday = (ymd: string) => lang === 'es' ? esDay(ymd, false) : shortDay(ymd)
  const A = ACCENTS.field
  const d = await gather(market)
  const sheet: any = d.sheet || {}
  const today = d.today

  const [shiftsRes, autoRes, reviewRes, linkRes] = await Promise.all([
    getShifts(today, 'America/New_York').catch(() => [] as any[]),
    upcomingAutoInspections(2).catch(() => [] as any[]),
    lowReviewInspections(15).catch(() => [] as any[]),
    Promise.resolve(supabaseAdmin().from('share_links').select('code,passcode_hint,scope,created_at').eq('kind', 'scheduler').is('revoked_at', null).order('created_at', { ascending: false }).limit(50)).then(r => (r.data || []) as any[]).catch(() => [] as any[]),
  ])
  // YESTERDAY, WHAT NEEDS FOLLOW-UP (Jon, 2026-12-10): the supervisor recap the Recap agent writes each night.
  // Items whose Breezeway task closed overnight drop off. No row → no section.
  const recapRow = await Promise.resolve(supabaseAdmin().from('field_run_recaps').select('followups,done,coming,note').eq('market', market).eq('day', dayBefore(today)).maybeSingle()).then(r => (r.data || null) as RecapRow | null).catch(() => null)
  const recapIds = recapTaskIds(recapRow)
  const recapStatus: Record<string, string> = {}
  if (recapIds.length) {
    const st = await Promise.resolve(supabaseAdmin().from('breezeway_tasks_sync').select('id,status').in('id', recapIds)).then(r => (r.data || []) as any[]).catch(() => [] as any[])
    for (const x of st) recapStatus[str(x.id)] = str(x.status)
  }
  // This market's own unit numbers survive the redactor in the recap (review 2026-12-11, fix 1B).
  const marketUnits = recapRow ? await Promise.resolve(supabaseAdmin().from('guesty_listings').select('nickname,building,address_city').limit(1000)).then(r => unitNumbersOf(((r.data || []) as any[]).filter(l => marketOf(l.building, l.address_city, l.nickname) === market).map(l => str(l.nickname)))).catch(() => null) : null
  const recap = recapSection(recapRow, recapStatus, esc, 6, cleanText, marketUnits)
  const recapHtml = recap ? block(pick('Yesterday — what needs follow-up', 'Ayer — pendientes'),
    (recap.lines.length || recap.extra ? recap.lines.map(l => `<p style="margin:6px 0 0;font-size:13px;line-height:1.45">${tx(l.html)}</p>`).join('') : `<p style="margin:6px 0 0;font-size:13px"><span style="${T.green}">${pick('Nothing left open from yesterday.', 'Nada pendiente de ayer.')}</span></p>`)
    + (recap.extra ? `<p style="margin:6px 0 0;font-size:12px;${T.muted}">+${recap.extra} ${pick('more on the board', 'más en el tablero')}</p>` : '')
    + (recap.closedOvernight ? `<p style="margin:6px 0 0;font-size:12px;${T.muted}">${recap.closedOvernight} ${pick('closed overnight', 'cerrados anoche')}</p>` : '')
    + (recap.doneLine ? `<p style="margin:8px 0 0;font-size:12.5px"><b>${pick('Done', 'Hecho')}:</b> ${tx(recap.doneLine)}</p>` : '')
    + (recap.comingLine ? `<p style="margin:6px 0 0;font-size:12.5px"><b>${pick('Coming up', 'Próximo')}:</b> ${tx(recap.comingLine)}</p>` : '')
    + (recap.note ? `<p style="margin:6px 0 0;font-size:12px;${T.muted}">${tx(recap.note)}</p>` : ''), A, recap.lines.length + recap.extra, true) : ''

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
  type Clean = { unit: string; lid: string; assignee: string; lead: string; state: string; sameDayArrival: boolean }
  type Other = { unit: string; lid: string; assignee: string; lead: string; task: string; dept: string; state: string; late?: number }
  // PEOPLE A BRIEF NEVER NAMES (Bree/Vic 12-13): app_settings brief_hide_people = { names: [...] }, matched on first +
  // last. Filtered once here, at the source, for every clean and task row; inspections and escalations through shown().
  // A task that only they hold reads "With Office", never "Not assigned".
  const hiddenPeople: string[] = await getSetting<any>('brief_hide_people', null).then(v => (Array.isArray(v?.names) ? v.names.map(str).filter(Boolean) : [])).catch(() => [])
  const officeWord = pick('Office', 'Oficina')
  const shown = (a: any): string[] => { const l = (Array.isArray(a) ? a : []).map(str).filter(Boolean); const v = visibleNames(l, hiddenPeople); return l.length && !v.length ? [officeWord] : v }
  // One row per unit: two live cleans on one listing are one clean, "· with" the second person (Bree 12-13).
  const cleans = mergeCleansByUnit(hideInRows(d.cleans as Clean[], hiddenPeople, officeWord))
  const other = hideInRows(d.hkOther as Other[], hiddenPeople, officeWord)
  const arrivals: any[] = (sheet.arrivals || []).slice().sort((a: any, b: any) => str(a.checkInTime).localeCompare(str(b.checkInTime)) || str(a.unit).localeCompare(str(b.unit)))
  const departures: any[] = sheet.departures || []
  const ownerStays: any[] = sheet.ownerStays || []
  // Glitches are not market-scoped by the day sheet; keep the ones on a unit this market's sheet knows.
  const marketLids = new Set<string>()
  for (const rows of [sheet.work, sheet.arrivals, sheet.departures, sheet.vacants, sheet.ownerStays]) for (const r of (Array.isArray(rows) ? rows : [])) if (r?.listingId) marketLids.add(str(r.listingId))
  for (const c of d.cleans as any[]) marketLids.add(str(c.lid))
  for (const o of d.hkOther as any[]) marketLids.add(str(o.lid))
  const glitches: any[] = (sheet.glitches || []).filter((g: any) => !/done|resolved|closed/i.test(str(g.status)) && (!g.listingId || marketLids.has(str(g.listingId))))
  // First names only on staff lines: the day sheet writes the guest's full name into detail and action.
  // Every guest name the sheet holds, from every list (Vic 12-23: mid-stay and extension guests too), then firstNamesOnly as a net.
  const guestNames: string[] = []
  for (const rows of Object.values(sheet || {})) for (const r of (Array.isArray(rows) ? rows : [])) for (const k of ['guest', 'guestName', 'guest_name']) if (r && typeof r === 'object' && str((r as any)[k])) guestNames.push(str((r as any)[k]))
  const firstOnly = (t: string) => firstNamesOnly(guestFirstOnly(t, guestNames))
  const exceptions: any[] = (sheet.exceptions || []).filter((e: any) => e.severity === 'high')
    .map((e: any) => ({ ...e, detail: firstOnly(str(e.detail)), action: firstOnly(str(e.action)) }))
  const unassigned = cleans.filter(c => /UNASSIGNED/.test(c.assignee))
  // GUEST STILL IN HOUSE and EXTENSION? (Field Run review 2026-12-11). The live stays on today's clean units: one
  // that runs past today means the clean is not a turnover to push (Arya 1012/2, guest to Dec 20); a guest
  // checking out today who asked to stay longer gets an "extension?" tag (Rustic 14, 17W 401).
  const cleanLidList = Array.from(new Set(cleans.map(c => str(c.lid)).filter(Boolean)))
  const stays: any[] = cleanLidList.length ? await Promise.resolve(supabaseAdmin().from('guesty_reservations').select('id,listing_id,check_in,check_out,status,updated:raw->>lastUpdatedAt').in('listing_id', cleanLidList).lte('check_in', today).gte('check_out', today).limit(500)).then(r => (r.data || []) as any[]).catch(() => [] as any[]) : []
  const stayUntil = inHouseUntil(stays, today)
  const departingRes: Record<string, string> = {}
  for (const r of stays) if (str(r.check_out).slice(0, 10) === today && /^(confirmed|checked_in)$/i.test(str(r.status))) departingRes[str(r.id)] = str(r.listing_id)
  const resUpdated: Record<string, string> = {}
  for (const r of stays) if (r.updated) resUpdated[str(r.id)] = str(r.updated)
  const extensionLids = new Set<string>()
  if (Object.keys(departingRes).length) {
    const convs: any[] = await Promise.resolve(supabaseAdmin().from('guesty_conversations').select('id,reservation_id').in('reservation_id', Object.keys(departingRes))).then(r => (r.data || []) as any[]).catch(() => [] as any[])
    const resOfConv: Record<string, string> = {}
    for (const c of convs) resOfConv[str(c.id)] = str(c.reservation_id)
    const since = daysBefore(today, 3) + 'T00:00:00Z'
    const msgs: any[] = convs.length ? await Promise.resolve(supabaseAdmin().from('guesty_messages').select('conversation_id,sender,body,sent_at,is_automated').in('conversation_id', Object.keys(resOfConv)).gte('sent_at', since).limit(1000)).then(r => (r.data || []) as any[]).catch(() => [] as any[]) : []
    const asks = extensionAsks(Object.keys(departingRes), msgs.map(m => ({ ...m, reservation_id: resOfConv[str(m.conversation_id)] || '' })), since, resUpdated)
    asks.forEach(id => { if (departingRes[id]) extensionLids.add(departingRes[id]) })
  }
  for (const lid of Array.from(extensionLids)) if (!cleanLidList.includes(lid)) extensionLids.delete(lid)
  const toAssign = unassigned.filter(c => !stayUntil[str(c.lid)])
  const toConfirm = unassigned.filter(c => !!stayUntil[str(c.lid)])
  const inHouseNote = (lid: string) => `${pick('guest in house to', 'huésped hasta el')} ${esc(sday(stayUntil[lid]))}`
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
  // Mia (PR 253): access details stay on the board; the note is one short line, cut at a word.
  const noteOf = (lid: string) => { const raw = str((d.arrivalNotes || {})[lid]); return /welcome call by talkroute/i.test(raw) ? '' : cutWords(firstNamesOnly(stripAccess(crewNote(raw))), 90) }
  const timeOf = (lid: string) => str(arrivalByLid[lid]?.checkInTime || '4:00 PM')
  // "4 PM check-in" is said once in the headline; a row names a time only when it is not the default.
  const landsAt = (lid: string) => isDefaultCheckIn(timeOf(lid)) ? pick('today', 'hoy') : esc(timeOf(lid))
  // SIGNAL (Jon, 2026-11-20): a guest to know is a priority booking by the one rule (lib/signal.ts).
  const isVip = (lid: string) => isGuestToKnow(flags[lid]) || str(arrivalByLid[lid]?.ownerFlag) === 'owner booking'
  const vipWhy = (lid: string) => guestTags({ ...(flags[lid] || {}), owner: !!flags[lid]?.owner || str(arrivalByLid[lid]?.ownerFlag) === 'owner booking' }, pick)

  // Inspections pending: Lighthouse's arrival inspections (window: today + tomorrow), bad-review
  // walks, and any inspection/unit-check task on today's board — only the ones NOT done.
  for (const i of [...(autoRes as any[]), ...(reviewRes as any[])]) if (Array.isArray(i?.assignees)) i.assignees = shown(i.assignees)
  const autoInsp = (autoRes as any[]).filter(i => str(i.market) === market && !isDone(i.status))
  // A bad-review walk already carried by an arrival inspection (same unit, review reason) is one item, not two.
  // Only reviews from the last 14 days, newest first, at most 5 (review 2026-12-11: a 10-08 review was padding the list).
  const reviewInsp = recentReviewWalks((reviewRes as any[]).filter(i => i.market === market && !isDone(i.status))
    .filter(i => !autoInsp.some(a => str(a.unit_name) === i.unit_name && /review|★/i.test(str(a.reason)))), today, 14, 5)
  const boardInsp = other.filter(o => o.dept !== 'maintenance' && /^(inspec|unit check|quality|walk-?through)|inspecci[oó]n de llegada|arrival inspection|post clean inspection/i.test(o.task.trim()) && o.state !== 'done')
  // INSPECTIONS ONLY, TODAY vs UPCOMING (Jon 2026-12-23: "really all we want is to know what units need to be checked or
  // inspected ... today and then let's keep upcoming ones as well but make it clear that those are in the future").
  // Each line carries its date; today's go in "Check or inspect — today", the rest (dated, calm) in "Upcoming".
  // No guest status words (VIP / big / owner): an arrival inspection is just ARRIVAL.
  const inspDated: (Line & { when: string })[] = []
  const seenInsp = new Set<string>()
  const assigned = (a: any[] | undefined) => a?.length ? `${t('With')} ${a.map(first).map(esc).join(', ')}` : `<span style="${T.red}">${t('Not assigned — pick it up.')}</span>`
  // One unit, one day, one line: a review walk and an arrival inspection on the same unit share it (both pills).
  const autoKey = (i: any) => str(i.listing_id) + '|' + (str(i.check_in).slice(0, 10) <= today ? today : str(i.check_in).slice(0, 10))
  const autoReviewPill = new Map<string, string>()
  for (const i of autoInsp) if (/review|★/i.test(str(i.reason)) && autoInsp.some(a => a !== i && autoKey(a) === autoKey(i) && !/review|★/i.test(str(a.reason)))) autoReviewPill.set(autoKey(i), str(i.reason))
  for (const i of autoInsp) {
    if (autoReviewPill.has(autoKey(i)) && /review|★/i.test(str(i.reason))) { seenInsp.add(str(i.listing_id) + '|review'); continue }
    const lid = str(i.listing_id)
    const reason = str(i.reason)
    const isReview = /review|★/i.test(reason)
    seenInsp.add(lid + (isReview ? '|review' : '|arrival'))
    const when = str(i.check_in).slice(0, 10) <= today ? today : str(i.check_in).slice(0, 10)
    // Upcoming lines are calm: grey pills, no red.
    const alsoReview = autoReviewPill.get(autoKey(i))
    const kind = isReview ? pill(pick('BAD REVIEW', 'MALA RESEÑA'), when === today ? 'red' : 'grey') : pill(pick('ARRIVAL', 'LLEGADA'), when === today ? 'blue' : 'grey')
      + (alsoReview ? ' ' + pill(pick('BAD REVIEW', 'MALA RESEÑA'), when === today ? 'red' : 'grey') : '')
    inspDated.push({ when, tone: when === today ? 'red' : 'none', html: `${kind} <b>${esc(unitShort(str(i.unit_name)))}</b>${isReview ? ' · ' + tx(esc(reason)) : alsoReview ? ' · ' + tx(esc(alsoReview)) : ''} · ${when === today ? `${pick('guest lands', 'el huésped llega')} ${landsAt(lid)}` : pick('walk it before the guest lands', 'revísala antes de que llegue el huésped')}`, sub: assigned(i.assignees) + (/progress|start/i.test(str(i.status)) ? ` · ${t('in progress')}` : ` · ${pick('open', 'pendiente')}`) })
  }
  for (const i of reviewInsp) {
    seenInsp.add(i.unit_name + '|reviewUnit')
    const when = i.check_in <= today ? today : i.check_in
    inspDated.push({ when, tone: when === today ? 'red' : 'none', html: `${pill(pick('BAD REVIEW', 'MALA RESEÑA'), when === today ? 'red' : 'grey')} <b>${esc(unitShort(i.unit_name))}</b> · ${tx(esc(i.reason))} · ${when === today ? (arrivals.some(a => str(a.unit) === i.unit_name) ? pick('guest lands today — walk it after the clean', 'el huésped llega hoy — revísala después de la limpieza') : pick('unit is empty — walk it today', 'la unidad está vacía — revísala hoy')) : pick('walk it on the checkout', 'revísala en la salida')}`, sub: assigned(i.assignees) + ` · ${pick('open', 'pendiente')}` })
  }
  for (const o of boardInsp) {
    if (seenInsp.has(o.lid + '|arrival') && /llegada|arrival/i.test(o.task)) continue
    if ((seenInsp.has(o.lid + '|review') || seenInsp.has(o.unit + '|reviewUnit')) && /^quality|rese[nñ]a|review/i.test(o.task.trim())) continue
    inspDated.push({ when: today, tone: 'none', html: `${pill(pick('INSPECTION', 'INSPECCIÓN'), 'grey')} <b>${esc(unitShort(o.unit))}</b> · ${esc(cleanTitle(o.task, lang))}`, sub: `${/UNASSIGNED/.test(o.assignee) ? `<span style="${T.red}">${t('Not assigned — pick it up.')}</span>` : t('With') + ' ' + esc(personName(first(shown([o.lead || o.assignee.split(',')[0].trim()])[0] || '')))}${o.state === 'running' ? ' · ' + t('in progress') : ''}` })
  }
  // CHECK (kept from the old guests section): a priority arrival at risk today with no inspection on the board.
  for (const a of arrivals) {
    const lid = str(a.listingId), f = flags[lid]
    if (!f?.atRisk || autoInsp.some(i => str(i.listing_id) === lid) || seenInsp.has(lid + '|check')) continue
    if (noSvc && skipsInspectionsIn(noSvc, str(a.unit))) continue
    if (boardInsp.some(o => o.lid === lid)) continue
    seenInsp.add(lid + '|check')
    inspDated.push({ when: today, tone: 'red', html: `${pill(pick('CHECK', 'REVISAR'), 'red')} <b>${esc(unitShort(str(a.unit)))}</b> · ${tx(esc(str(f.risk || '')))} · ${pick('guest lands', 'el huésped llega')} ${landsAt(lid)} · ${pick('walk it before 3pm', 'revísala antes de las 3pm')}`, sub: `<span style="${T.red}">${t('Not assigned — pick it up.')}</span>` })
  }
  const inspLines: Line[] = inspDated.filter(l => l.when === today).map(({ when: _w, ...l }) => l)
  const inspAhead: Line[] = inspDated.filter(l => l.when > today).sort((x, y) => x.when.localeCompare(y.when))
    .map(({ when, ...l }) => ({ ...l, html: `<b>${esc(day(when))}</b> · ${l.html}` }))

  // What is due TODAY (Team Briefs audit 2026-12-10: "17 inspections pending", mostly old bad-review walks; nobody acts on 17).
  // ONE NUMBER (review 2026-12-11: the headline said 4, the section said 10). The headline counts the section.
  const inspToday = inspLines.length
  // ---- TOP PRIORITIES — numbered, labeled, in the order the day breaks -------------------------
  const prio: Line[] = []
  const P = (label: string, tone: 'red' | 'amber' | 'blue' | 'grey', html: string, sub?: string, lineTone: Line['tone'] = 'none') => prio.push({ tone: lineTone, html: `${pill(label, tone)} ${html}`, sub })
  // One deadline, 7:45 AM (Jon 2026-12-11 7:17 PM ET: unassigned cleans must be covered by 7:45 AM; was 10 AM).
  for (const c of toAssign) P(pick('UNASSIGNED', 'SIN ASIGNAR'), 'red', `<b>${esc(unitShort(c.unit))}</b> — ${t('clean has no one assigned')}${c.sameDayArrival ? ` · ${pick('guest lands', 'el huésped llega')} ${landsAt(c.lid)}` : ''}`, pick('Assign it before 7:45 AM.', 'Asígnala antes de las 7:45 AM.'), 'red')
  for (const c of toConfirm) P(pick('GUEST IN UNIT', 'HUÉSPED DENTRO'), 'amber', `<b>${esc(unitShort(c.unit))}</b> — ${pick('clean on the board, no one assigned', 'limpieza en el tablero, sin asignar')} · ${inHouseNote(str(c.lid))}`, pick('Confirm with the guest before assigning.', 'Confirmar con el huésped antes de asignar.'), 'amber')
  if (sameDay.length) {
    const byCleaner: Record<string, string[]> = {}
    // An unassigned turn reads "No one yet", not "—" (review 2026-12-11).
    const who = (c: Clean) => /UNASSIGNED/.test(c.assignee) ? pick('No one yet', 'Nadie aún') : (personName(first(c.lead || c.assignee)) || pick('No one yet', 'Nadie aún'))
    for (const c of sameDay) (byCleaner[who(c)] = byCleaner[who(c)] || []).push(unitShort(c.unit))
    P(pick('SAME-DAY TURNS', 'MISMO DÍA'), 'red', `<b>${sameDay.length}</b> ${pick('guests land in units being cleaned today — these doors first, done by', 'huéspedes llegan a unidades que se limpian hoy — estas puertas primero, listas antes de')} ${isDefaultCheckIn(timeOf(sameDay[0].lid)) ? '4 PM' : esc(timeOf(sameDay[0].lid))}`, Object.keys(byCleaner).map(n => `<b>${esc(n)}</b>: ${byCleaner[n].map(esc).join(', ')}`).join(' · '), 'red')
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
    if (toConfirm.some(c => unitShort(c.unit) === unitShort(str(e.unit)))) continue // already its own line above
    if (excLabel(e) === pick('GUEST IN UNIT', 'HUÉSPED DENTRO')) { inHouse.push(unitShort(str(e.unit))); continue }
    P(excLabel(e), 'amber', `<b>${esc(unitShort(str(e.unit)))}</b> — ${tx(esc(str(e.detail)))}`, tx(esc(str(e.action))), 'amber')
  }
  if (inHouse.length) P(pick('GUEST IN UNIT', 'HUÉSPED DENTRO'), 'amber', `<b>${inHouse.length}</b> ${pick('units have work booked while a guest is inside', 'unidades tienen trabajo con el huésped dentro')} — ${inHouse.map(esc).join(', ')}`, t('Call or message the guest before anyone enters.'), 'amber')
  for (const g of glitches.slice(0, 3)) P(pick('OPEN ISSUE', 'PROBLEMA ABIERTO'), 'amber', `<b>${esc(unitShort(str(g.unit)))}</b> — ${t('open guest issue')}${str(g.created_at) ? ` ${pick('since', 'desde')} ${esc(str(g.created_at).slice(5, 10))}` : ''}`, tx(esc(cleanOverview(g.overview))), 'amber')
  // RUNNING LATE (Jon, 2026-11-19: "if one of the exterior checks is running late, should mention
  // it"): a recurring program still open and already rolled forward at least a day.
  const lateWork = other.filter(o => (o.late || 0) > 0 && o.state !== 'done').sort((x, y) => (y.late || 0) - (x.late || 0))
  for (const o of lateWork.slice(0, 4)) P(pick('RUNNING LATE', 'ATRASADO'), 'red', `<b>${esc(unitShort(o.unit))}</b> — ${esc(cleanTitle(o.task, lang))} · ${o.late} ${o.late === 1 ? pick('day late', 'día de atraso') : pick('days late', 'días de atraso')}`, /UNASSIGNED/.test(o.assignee) ? t('Not assigned — pick it up.') : `${t('With')} ${esc(personName(first(o.lead || o.assignee)))}.`, 'amber')
  // DECIDE BEFORE THE HUDDLE (Jon 2026-12-11, Gus's task-process audit): a repair the trip sweep stopped moving (moved
  // twice, or past its type's deadline — lib/task-types) needs an owner and a date, not another move. Four at most; the
  // rest are one line with the link. Mondays add last week's deleted planned and guest-reported work.
  try {
    const { maintenanceLists } = await import('@/lib/maintenance-lists')
    const ml = await maintenanceLists({ today })
    const mine = ml.escalations.filter(e => e.market === market).map(e => ({ ...e, assignees: shown(e.assignees) }))
    for (const e of mine.slice(0, 4)) P(pick('DECIDE', 'DECIDIR'), 'red', `<b>${esc(unitShort(e.unit))}</b> — ${esc(cleanTitle(e.name, lang))} · ${tx(esc(e.why))}`, pick('Owner + date needed before the 8:00 huddle.', 'Responsable + fecha antes de la reunión de las 8:00.') + (e.assignees.length ? ` ${t('With')} ${esc(e.assignees.slice(0, 3).map((a: any) => personName(first(a))).join(' + '))}.` : ''), 'red')
    if (mine.length > 4) P(pick('DECIDE', 'DECIDIR'), 'red', `<b>+${mine.length - 4}</b> ${pick('overdue repairs', 'reparaciones atrasadas')} — <a href="${APP_URL}/maintenance#decide" style="color:inherit">${pick('see them on Maintenance', 'verlas en Mantenimiento')}</a>`, undefined, 'red')
    const dow = new Date(today + 'T12:00:00Z').getUTCDay()
    const del = ml.deleted.filter(x => x.market === market)
    if (dow === 1 && del.length) P(pick('THIS WEEK', 'ESTA SEMANA'), 'grey', `<b>${del.length}</b> ${pick('planned or guest-reported tasks were deleted last week', 'tareas planificadas o reportadas por huéspedes se borraron la semana pasada')} — <a href="${APP_URL}/maintenance#deleted" style="color:inherit">${pick('review', 'revisar')}</a>`, pick('Cancel with a reason instead of deleting.', 'Cancelar con un motivo en vez de borrar.'))
  } catch { /* the brief never fails over this list */ }
  // LOST & FOUND DELIVERIES (Jon 2026-12-17: paid → Breezeway task for Tuesday + "a line in the brief"). Monday and
  // Tuesday only, paid and not shipped yet; lib/lost-found-rules briefDeliveries. Item words and unit only, no money.
  try {
    const { briefDeliveries } = await import('@/lib/lost-found-rules')
    const { safeItem } = await import('@/lib/lost-found-note-text')
    const { data: lf } = await supabaseAdmin().from('lost_found_items').select('id,item,unit,market,status,shipping_paid,sent_at,history').eq('shipping_paid', true).is('sent_at', null).limit(200)
    const due = briefDeliveries(((lf || []) as any[]).filter(x => str(x.market) === market || (market === 'Broward' && str(x.market) === 'North')), today)
    if (due.length) P(pick('LOST & FOUND', 'OBJETOS PERDIDOS'), 'blue', `<b>${due.length}</b> ${due.length === 1 ? pick('paid package to ship by Tuesday', 'paquete pagado para enviar el martes') : pick('paid packages to ship by Tuesday', 'paquetes pagados para enviar el martes')} — ${due.slice(0, 4).map(x => esc(unitShort(str(x.unit))) + ' · ' + esc(safeItem(str(x.item)))).join(', ')}`, pick('The delivery task is in Breezeway; add the tracking number in Lighthouse.', 'La tarea de entrega está en Breezeway; agrega el número de rastreo en Lighthouse.'))
  } catch { /* the brief never fails over this line */ }
  const prioNumbered: Line[] = prio.map((l, i) => ({ ...l, html: `<span style="display:inline-block;min-width:18px;font-weight:700;color:${A.ink}">${i + 1}</span> ${l.html}` }))

  // ---- DEPARTURE CLEANS — BY CLEANER (Jon, 2026-10-05: "organize by cleaner so that it's just
  // easier to visually see"). The flat unit list made the coordinator find each person's doors by
  // scanning the second column. Now: the unassigned doors first, in red, because they are nobody's;
  // then one block per cleaner — her name, her shift state, her count — and her run numbered in the
  // order to work it: same-day turns first (with the arrival time that sets the deadline), then the
  // rest. The row order IS the instruction. ------------------------------------------------------
  // EXPECTED HOURS (Jon 12-30: "total hours allocated, and next to the housekeeper ... expected hours worked"; Bree's
  // spec). Behind ops_brief.show_expected_hours (default off). Time only, from Eric's DRR minutes + the allowance.
  const ehOn = opts.hours === true || await getSetting<any>('ops_brief', {}).then(v => v?.show_expected_hours === true).catch(() => false)
  const eh = ehOn ? await briefHours(today, market).catch(() => null) : null
  const cleansFirst = await getSetting<any>('ops_brief', {}).then(v => v?.cleans_first === true).catch(() => false)
  const ehNot = (n: string) => !!eh && eh.all.skip.some(x => samePerson(x, n))
  const ehDup = new Set(eh ? eh.all.dups.map(x => x.listingId) : [])
  const ehEst = new Set(eh ? eh.all.estimated.map(x => x.listingId) : [])
  const ehSame = new Set(eh ? eh.all.estimated.filter(x => (x as any).sameSize).map(x => x.listingId) : [])
  // Bree 12-31: a lock-off part folded into its combined clean (Arya 1002-1 under 1002 Full) shows no time of its own and
  // leaves the person's clean count, so the strip, the rows and the chip all count the turn once.
  const ehFold = eh ? foldedParts(eh.all.dups, [...eh.all.people.flatMap(p => p.cleans), ...eh.all.unassigned.cleans]) : new Map<string, string>()
  const folded = (c: Clean) => ehFold.has(str(c.lid))
  const ehRow = (c: Clean) => {
    if (!eh) return ''
    const into = ehFold.get(str(c.lid))
    if (into) return ` <span style="${T.muted};font-size:11.5px">· ${pick('duplicate task, counted in', 'tarea duplicada, contada en')} ${esc(unitShort(into))}</span>`
    const m = rowMinFor(str(c.lid), c.assignee.split(','), eh.all.unitMin, eh.all.allow, ehNot)
    // Bree 12-30: a unit with no DRR time says so; a second live departure clean on the unit is counted once and named.
    return ` <span style="${T.muted};font-size:11.5px">· ${m == null ? pick('no time set', 'sin tiempo asignado') : hm(m) + (ehEst.has(str(c.lid)) ? ' ' + (ehSame.has(str(c.lid)) ? pick('est. (same-size units)', 'est. (unidades del mismo tamaño)') : pick('est. (sides added)', 'est. (suma de las partes)')) : '')}${ehDup.has(str(c.lid)) ? ' · ' + pick('duplicate task', 'tarea duplicada') : ''}</span>`
  }
  const stateOf = (c: Clean) => c.state === 'done' ? pill(t('done'), 'green') : c.state === 'running' ? pill(t('in progress'), 'amber') : `<span style="${T.faint}">${pick('scheduled', 'programada')}</span>`
  const ownerOf = (c: Clean) => /UNASSIGNED/.test(c.assignee) ? '' : personName(first(c.lead || c.assignee.split(',')[0].trim()))
  const othersOn = (c: Clean, me: string) => c.assignee.split(',').map(x => x.trim()).filter(x => x && !/UNASSIGNED/.test(x) && !nameMatches(x, me)).map(personName)
  const cleanRow = (c: Clean, n: number | null, me: string) => {
    const note = noteOf(c.lid)
    const extra = me ? othersOn(c, me) : []
    return `<tr>
      <td style="padding:5px 4px 5px 0;font-size:12px;border-top:1px solid #E6E1D6;vertical-align:top;width:22px;text-align:center">${n != null ? `<span style="display:inline-block;min-width:18px;padding:1px 4px;border-radius:9px;color:${c.sameDayArrival ? '#B42318' : '#6D7480'};font-weight:700;font-size:11px">${n}</span>` : ''}</td>
      <td style="padding:5px 6px;font-size:13px;border-top:1px solid #E6E1D6;vertical-align:top"><b>${esc(unitShort(c.unit))}</b>${ehRow(c)}${extensionLids.has(str(c.lid)) ? ' ' + pill(pick('EXTENSION?', '¿EXTENSIÓN?'), 'amber') : ''}${stayUntil[str(c.lid)] ? ` <span style="${T.amber};font-size:11.5px">· ${inHouseNote(str(c.lid))}</span>` : ''}${extra.length ? ` <span style="${T.muted};font-size:11.5px">· ${pick('with', 'con')} ${esc(extra.join(', '))}</span>` : ''}</td>
      <td style="padding:5px 6px;font-size:12px;border-top:1px solid #E6E1D6;vertical-align:top;white-space:nowrap">${c.sameDayArrival ? pill(isDefaultCheckIn(timeOf(c.lid)) ? pick('lands today', 'llega hoy') : `${pick('lands', 'llega')} ${timeOf(c.lid)}`, 'red')  : `<span style="${T.faint}">—</span>`}</td>
      <td style="padding:5px 0 5px 6px;font-size:12px;border-top:1px solid #E6E1D6;vertical-align:top;text-align:right;white-space:nowrap">${stateOf(c)}</td>
    </tr>${note ? `<tr><td></td><td colspan="3" style="padding:0 0 6px 6px;font-size:11.5px;line-height:1.4;color:#0A175F">📝 ${esc(note)}</td></tr>` : ''}`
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
    const ehMin = eh ? chipMin(personMinFor(n, eh.all.people)) : null
    const ehOff = !!eh && ehMin == null && ehNot(n)
    const nList = list.filter(c => !folded(c)).length
    // Navy strip, white name, the count on a sand chip (Mia's navy spec, 2026-12-11). A same-day count sits on a red chip.
    const chip = (bg: string, fg: string, x: string) => `<span style="display:inline-block;padding:1px 7px;border-radius:9px;background:${bg};color:${fg};font-size:11px;font-weight:700">${x}</span>`
    return `<tr><td colspan="4" style="padding:10px 0 2px"><table width="100%" cellspacing="0" cellpadding="0"><tr><td bgcolor="#0A175F" style="background:#0A175F;border-radius:6px;padding:7px 10px;font-size:13.5px;color:#fff"><b>${esc(n)}</b> ${chip('#F3EADB', '#142143', `${nList} ${nList === 1 ? t('clean') : t('cleans')}`)}${hot ? ' ' + chip('#FEE4E2', '#B42318', `${hot} ${pick('same-day', 'mismo día')}`) : ''}${ehMin != null ? ' ' + chip('#F3EADB', '#142143', `${hm(ehMin)} ${pick('expected', 'esperadas')}`) : ehOff ? ' ' + chip('#E6E1D6', '#142143', pick('supervisor, not in the total', 'supervisor, no suma al total')) : ''}${doneN || sched ? `<span style="font-size:12px;color:#C9CFE6">${doneN ? ` · ${doneN} ${t('done')}` : ''}${sched.replace(/<span style="[^"]*">/, '<span style="color:#FEC84B;font-weight:700">')}</span>` : ''}</td></tr></table></td></tr>`
  }
  const unassignedRows = toAssign.length
    ? `<tr><td colspan="4" style="padding:6px 0 4px;font-size:13.5px"><b style="${T.red}">${t('NO ONE ASSIGNED')}</b> <span style="${T.muted};font-size:12px">· ${toAssign.length} — ${pick('nobody’s list; assign before 7:45 AM', 'sin dueño; asignar antes de las 7:45 AM')}${eh ? ` · ${pick('about', 'aprox.')} ${hm(unassignedMinFor(toAssign.filter(c => !folded(c)).map(c => str(c.lid)), eh.all.unitMin, eh.all.allow))}` : ''}</span></td></tr>` + toAssign.slice().sort(runOrder).map(c => cleanRow(c, null, '')).join('')
    : ''
  // A clean on a unit whose guest stays past today is its own group, so the headline and this table agree (review 2026-12-11).
  const confirmRows = toConfirm.length
    ? `<tr><td colspan="4" style="padding:6px 0 4px;font-size:13.5px"><b style="${T.amber}">${pick('TO CONFIRM, GUEST IN HOUSE', 'POR CONFIRMAR, HUÉSPED DENTRO')}</b> <span style="${T.muted};font-size:12px">· ${toConfirm.length} — ${pick('confirm with the guest before assigning', 'confirmar con el huésped antes de asignar')}</span></td></tr>` + toConfirm.slice().sort(runOrder).map(c => cleanRow(c, null, '')).join('')
    : ''
  // A SET ORDER (Jon 12-30, /schedule/clean-order; Hazel: brief first): when a supervisor set this cleaner's order for
  // today, her run is numbered in that order, with a small "order set" chip. No order set = the run as before.
  const setOrders = await getSetting<any>(CLEAN_ORDER_KEY, null).then(v => readStore(v)[today] || {}).catch(() => ({} as Record<string, { ids: string[] }>))
  const orderMarkets = market === 'Broward' ? ['Broward', 'North'] : [market]
  const orderFor = (list: Clean[]): string[] | null => {
    for (const [k, e] of Object.entries(setOrders)) {
      const [mk, who] = [k.split('|')[0], k.split('|').slice(1).join('|')]
      if (!orderMarkets.includes(mk)) continue
      if (list.some(c => samePerson(str(c.lead || c.assignee.split(',')[0]).trim(), who))) return e.ids
    }
    return null
  }
  const runFor = (list: Clean[]): { rows: Clean[]; set: boolean } => {
    const ids = orderFor(list)
    if (!ids) return { rows: list.slice().sort(runOrder), set: false }
    const pos = new Map(ids.map((id, i) => [id, i]))
    const known = list.filter(c => pos.has(str(c.lid))).sort((a, b) => (pos.get(str(a.lid)) as number) - (pos.get(str(b.lid)) as number))
    return { rows: [...known, ...list.filter(c => !pos.has(str(c.lid))).sort(runOrder)], set: true }
  }
  const setChip = `<span style="display:inline-block;margin-left:4px;padding:1px 7px;border-radius:9px;background:#F3EADB;color:#142143;font-size:11px;font-weight:700">${pick('order set', 'orden fijado')}</span>`
  const personRows = personOrder.map(n => { const r = runFor(cleansByPerson[n]); return personHead(n, cleansByPerson[n]).replace('</b> ', r.set ? '</b>' + setChip + ' ' : '</b> ') + r.rows.map((c, i) => cleanRow(c, i + 1, n)).join('') }).join('')
  const th = (x: string, right = false) => `<th style="padding:4px 6px 4px 0;font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6D7480;text-align:${right ? 'right' : 'left'}">${x}</th>`
  const ehTotal = eh && (eh.totals.expectedMin > 0 || eh.totals.noTime > 0) ? `<p style="margin:4px 0 6px;font-size:12.5px;color:#0A175F"><b>${pick('Total hours allocated', 'Horas asignadas')}: ${hm(eh.totals.expectedMin)}</b>${eh.totals.noTime ? ` + ${eh.totals.noTime} ${eh.totals.noTime === 1 ? pick('clean with no time', 'limpieza sin tiempo') : pick('cleans with no time', 'limpiezas sin tiempo')}` : ''} · ${eh.totals.people === 0 ? pick('nobody assigned yet', 'nadie asignado aún') : `${eh.totals.people} ${eh.totals.people === 1 ? pick('housekeeper', 'persona de limpieza') : pick('housekeepers', 'personas de limpieza')}`}</p>` : ''
  // Staffing line (Hazel 12-30): the day's turns against field cleaners on shift, time only, same switch.
  // One line per market (Hazel 12-30): the Broward run shows North on its own line, never summed into Broward.
  const ehStaff = eh && eh.staffing && eh.staffing.length ? `<p style="margin:0 0 6px;font-size:12.5px;color:#0A175F">${eh.staffing.map(x => (eh.staffing!.length > 1 ? `<b>${esc(x.market)}</b> · ` : '') + esc(pick(x.line.en, x.line.es))).join('<br>')}</p>` : ''
  const cleansTable = cleans.length
    ? ehTotal + ehStaff + `<table width="100%" cellspacing="0" cellpadding="0"><tr>${th('#')}${th(pick('Unit', 'Unidad'))}${th(pick('Guest lands', 'Llega'))}${th(pick('Status', 'Estado'), true)}</tr>${unassignedRows}${confirmRows}${personRows}</table>`
    : `<p style="margin:6px 0 0;font-size:13px;color:#6D7480">${t('Nothing on the board today.')}</p>`

  // ---- ARRIVALS — every one, tagged ---------------------------------------------------------------
  const cleanLids = new Set(cleans.map(c => c.lid))
  const arrRows = arrivals.map(a => {
    const lid = str(a.listingId)
    const note = noteOf(lid)
    const early = /early|temprano|\b(8|9|10|11)\s*am\b|\b12\s*pm\b/i.test(note)
    const tags = [vipWhy(lid), (a.bookedToday || a.bookedAfterSync) ? pill(t('WALK-IN'), 'red') : '', early ? pill(pick('EARLY', 'TEMPRANO'), 'amber') : '', cleanLids.has(lid) ? pill(pick('CLEAN TODAY', 'LIMPIEZA HOY'), 'grey') : ''].filter(Boolean).join(' ')
    return `<tr>
      <td style="padding:4px 6px 4px 0;font-size:13px;border-top:1px solid #E6E1D6;vertical-align:top"><b>${esc(unitShort(str(a.unit)))}</b> ${tags}${note ? `<div style="font-size:11.5px;color:#0A175F">📝 ${esc(note)}</div>` : ''}</td>
      <td style="padding:4px 0 4px 6px;font-size:12.5px;border-top:1px solid #E6E1D6;vertical-align:top;text-align:right;white-space:nowrap">${esc(str(a.checkInTime || '4:00 PM'))} · ${esc(first(a.guest))}${a.nights ? ` · ${a.nights}n` : ''}</td>
    </tr>`
  })
  const arrivalsTable = arrivals.length ? `<table width="100%" cellspacing="0" cellpadding="0">${arrRows.join('')}</table>` : `<p style="margin:6px 0 0;font-size:13px;color:#6D7480">${pick('No arrivals today.', 'Sin llegadas hoy.')}</p>`

  // ---- OTHER WORK by person (strips, restocks, vendor visits) — not cleans, not inspections ------
  const byPerson: Record<string, Other[]> = {}
  for (const o of other) {
    if (/UNASSIGNED/.test(o.assignee) || o.state === 'done') continue
    if (boardInsp.includes(o)) continue
    const n = personName(o.lead || o.assignee)
    // A supervisor on the office list (Miami's has open tasks) still gets her block (review 2026-12-11).
    if ((isOffice(n) && !/superv/.test(dept(n))) || isTech(n)) continue
    ;(byPerson[n] = byPerson[n] || []).push(o)
  }
  const otherBlocks = Object.keys(byPerson).filter(n => /superv|inspect/.test(dept(n))).sort().map(n => `<p style="margin:8px 0 2px;font-size:13px"><b>${esc(n)}</b> <span style="${T.muted};font-size:12px">· ${byPerson[n].length} ${byPerson[n].length === 1 ? pick('job', 'trabajo') : pick('jobs', 'trabajos')}${onShift.size && !shiftOf(n) && !/superv|inspect/.test(dept(n)) ? ` · <span style="${T.amber}">${pick('not on the schedule — confirm', 'no está en el horario — confirmar')}</span>` : ''}</span></p>` +
    `<table cellspacing="0" cellpadding="0" style="margin-left:4px">${byPerson[n].slice(0, 5).map(o => `<tr><td style="width:14px;padding:1px 0;font-size:12px;color:#E6E1D6;vertical-align:top">•</td><td style="padding:1px 0;font-size:12.5px;line-height:1.45;color:#142143">${esc(unitShort(o.unit))} · ${esc(cleanTitle(o.task, lang))}${o.state === 'running' ? ' ' + pill(t('in progress'), 'amber') : ''}</td></tr>`).join('')}${byPerson[n].length > 5 ? `<tr><td></td><td style="font-size:11.5px;color:#6D7480">+${byPerson[n].length - 5} ${t('more on the board')}</td></tr>` : ''}</table>`)

  // ---- RUNNING THE DAY — the clock, from the facts ----------------------------------------------
  const outTimes = departures.map((x: any) => str(x.checkOutTime)).filter(Boolean).sort()
  const firstOut = outTimes[0] || '10:00 AM'
  const supervisor = Object.keys(deptMap).filter(n => visibleNames([n], hiddenPeople).length).find(n => /superv/.test(deptMap[n]) && (cleans.some(c => nameMatches(c.lead, n)) || other.some(o => nameMatches(o.lead, n)))) || ''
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
    { at: '2:00', do: `${supervisor ? esc(first(supervisor)) + ' ' : ''}${pick('inspects every same-day turn', 'inspecciona cada cambio del mismo día')}${inspToday ? ` · ${pick('clears today’s inspections', 'cierra las inspecciones de hoy')} (${inspToday})` : ''}.` },
    { at: '3:30', do: `${pick('Arrival check', 'Revisión de llegadas')}: ${arrivals.length} ${pick('arriving', 'llegan')}${walkIns.length ? ` · ${walkIns.length} ${pick('walk-in', 'de último minuto')}` : ''} — ${pick('doors, codes, AC on, welcome note', 'puertas, códigos, AC encendido, nota de bienvenida')}.` },
    { at: '4:00', do: pick('Doors open. Anything not ready → Karla before the guest calls us. Close every clean in Breezeway before you leave.', 'Abren las puertas. Lo que no esté listo → Karla antes de que el huésped nos llame. Cerrar cada limpieza en Breezeway antes de irse.') },
  ]

  // ---- assemble ------------------------------------------------------------------------------
  // TWO LINES (Mia, PR 253): counts first, then the flags as coloured words.
  const counts = [
    `<b>${cleans.length}</b> ${cleans.length === 1 ? t('clean') : t('cleans')}`,
    `<b>${arrivals.length}</b> ${pick('in', 'entran')}`,
    `<b>${departures.length}</b> ${pick('out', 'salen')}`,
    `<b>${inspToday}</b> ${inspToday === 1 ? pick('inspection', 'inspección') : pick('inspections', 'inspecciones')}`,
  ].join(' · ')
  const flagLine = [
    sameDay.length ? `<b style="${T.red}">${sameDay.length} ${pick('same-day', 'mismo día')}</b>` : '',
    toAssign.length ? `<b style="${T.red}">${toAssign.length} ${pick('unassigned', 'sin asignar')}</b>` : `<span style="${T.green}">${pick('all assigned', 'todas asignadas')}</span>`,
    toConfirm.length ? `<b style="${T.amber}">${toConfirm.length} ${pick('to confirm', 'por confirmar')}</b>` : '',
    extensionLids.size ? `<b style="${T.amber}">${extensionLids.size} ${pick('EXTENSION?', '¿EXTENSIÓN?')}</b>` : '',
    glitches.length ? `<span style="${T.amber}">${glitches.length} ${pick('open issue', 'problema abierto')}${glitches.length === 1 ? '' : 's'}</span>` : '',
  ].filter(Boolean).join(' · ')
  const head = counts + (flagLine ? `<br><span style="font-size:15px">${flagLine}</span>` : '')
  const links = [{ label: pick('Live board', 'Tablero en vivo'), href: `${APP_URL}/day?market=${encodeURIComponent(market)}` }]
  if (schedUrl) links.push({ label: pick('Team schedule', 'Horario del equipo') + (schedHint ? ` (${pick('passcode ends', 'clave termina')} ${schedHint})` : ''), href: schedUrl })

  // CLEANER (Jon, 2026-11-19: the same clean-up as the Ops morning): top priorities, then the cleans by
  // cleaner. Inspections, the hour-by-hour, arrivals and other work stay on the board.
  // Same day, second pass: guests to know, inspections and supervisor tasks are back, short. The
  // hour-by-hour, the full arrivals list and the maintenance board stay on the live board.
  // FALLBACK (Team Briefs, 2026-12-11): Jon found the Game Plan layout hard to read, so this restores the
  // Field Run body as it was before #239 while v2 is redesigned. Kept from #239: the market filter on guest
  // issues (lib/glitch-market), today's-only inspection count in the headline, the 4 PM line to Karla (in the clock, which this layout leaves to the board), and the
  // yesterday recap. The agents' field_run_inputs are not shown in this layout.
  void steps; void arrivalsTable; void walkIns
  const prioPart = { html: prioNumbered.length ? section(pick('Top priorities — in order', 'Prioridades — en orden'), prioNumbered, { cap: 8, accent: A, more: pick('on the board', 'en el tablero'), moreWord: pick('more', 'más') }) : block(pick('Top priorities', 'Prioridades'), `<p style="margin:6px 0 0;font-size:13px"><span style="${T.green}">${t('Nothing on fire.')}</span> <span style="${T.muted}">${pick('Run the list, keep 4pm in sight.', 'Siga la lista, con las 4pm en mente.')}</span></p>`, A) }
  const cleansPart = { html: block(pick('Departure cleans — by cleaner, same-day turns first', 'Limpiezas de salida — por persona, primero los del mismo día'), cleansTable, A, cleans.length) }
  const parts = [
    { html: masthead(A, pick('Field Run', 'Ruta del día') + ' — ' + market, pick('Field coordinator', 'Coordinador de campo'), day(today)) },
    { html: headline(A, head, links) },
    { html: recapHtml, optional: true },
    // SECTION ORDER (Jon 12-30 21:14Z: "I think the current order is fine. We can always revamp that later."): Top priorities
    // stay first, also with expected hours on. Cleans-first is its own switch, ops_brief.cleans_first, default off.
    ...(cleansFirst ? [cleansPart, prioPart] : [prioPart, cleansPart]),
    { html: inspLines.length ? section(pick('Check or inspect — today', 'Revisar o inspeccionar — hoy'), inspLines, { cap: 8, accent: A, more: pick('on the board', 'en el tablero'), moreWord: pick('more', 'más') }) : '', optional: true },
    { html: inspAhead.length ? section(pick('Upcoming inspections — not today', 'Próximas inspecciones — no son hoy'), inspAhead, { cap: 6, accent: A, more: pick('on the board', 'en el tablero'), moreWord: pick('more', 'más') }) : '', optional: true },
    { html: otherBlocks.length ? block(pick('Supervisor tasks', 'Tareas de supervisión'), otherBlocks.join(''), A) : '', optional: true },
    // SCORECARDS (Jon, 2026-11-20): a link in the footer only. The Field Runs were just cut down at his request, so nothing else is added.
    { html: footer(pick('All arrivals and the maintenance board are on the live board. Confirm access before entering any unit.', 'Todas las llegadas y el mantenimiento están en el tablero en vivo. Confirme acceso antes de entrar a una unidad.') + `<br><a href="${APP_URL}/scoreboard?team=housekeeping" style="color:#6D7480">${pick('Scorecards', 'Marcadores')}</a><br>` + pick('Field Run · every morning at 7', 'Ruta del día · cada mañana a las 7')) },
  ]
  if (freeList.length) {
    const out = await translateFreeText(freeList)
    for (const p of parts) p.html = fillTokens(p.html, freeList, out)
  }
  const { html } = fit(parts, 80_000)
  // PLAIN SUBJECTS (Jon, 2026-11-05): the brief, the market, the day, two numbers.
  const subject = `${pick('Field Run', 'Ruta del día')} · ${market} · ${day(today)} · ${cleans.length} ${cleans.length === 1 ? t('clean') : t('cleans')} · ${toAssign.length} ${pick('unassigned', 'sin asignar')}`
  return { subject, html, words: words(html), gate: { today, unassigned: toAssign.map(c => ({ lid: str(c.lid), unit: unitShort(c.unit) })) }, counts: { cleans: cleans.length, sameDay: sameDay.length, unassigned: toAssign.length, toConfirm: toConfirm.length, extension: extensionLids.size, arrivals: arrivals.length, departures: departures.length, priorities: prio.length, inspections: inspToday, vip: vipArr.length } }
}
