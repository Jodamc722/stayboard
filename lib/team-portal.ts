// THE TEAM PORTAL — the rest of one person's page (Jon, 2026-12-07): "a robust system / portal. We can
// upload their documents, see their training, see all their cleans completed, the inspections
// completed post their clean, all their tasks and KPIs, their schedule, hours worked based on
// Homebase. Should be smart."
//
// lib/team-member builds the onboarding, training, schedule, tasks and hours. This file adds:
//
//   DETAILS    who they are at work: title, agency, how they are employed, hire date, birthday, notes.
//              `fillDetails` reads the staff roster and Homebase and fills only what is EMPTY.
//   CLEANS     every departure clean they finished in the last 30 days, each with the inspection that
//              was done in that unit afterwards (within three days, before anyone cleaned it again), and
//              whether a guest was arriving that day (only then is finishing after 4 pm late).
//   KPIS       counted from those rows; nothing is estimated. Time in Breezeway is not used.
//   SIGNALS    plain sentences a manager can act on (late cleans, worked with no clock-in, misses that
//              repeat, training overdue, missing contact details). Managers only.
//   DOCUMENTS  files kept on a person in a private bucket. The person sees a file only when it is
//              marked shared, or when they uploaded it themselves.
import 'server-only'
import { roleOf } from './team-roles'
import { supabaseAdmin } from './supabase-admin'
import { nameMatches } from './person-name'
import { getStaff, getAgencies } from './staffing'
import { getEmployees } from './homebase'
import { getTimecards } from './homebase-labor'
import { listPeople, listAssignments } from './training'
import { isDepartureCleanName } from './breezeway'
import type { TaskRow } from './team-member'
import { getSetting } from './app-settings'
import { HISTORY_RULES } from './history'

const str = (v: any) => (v == null ? '' : String(v))
const clean = (v: any, n: number) => str(v).replace(/\s+/g, ' ').trim().slice(0, n)
const isMissing = (e: any) => !!e && /does not exist|schema cache|could not find/i.test(str(e.message))
export const DOC_BUCKET = 'team-docs'
const DOC_MAX = 25 * 1024 * 1024

// ---------------------------------------------------------------- a short server cache
// Jon, 2026-12-07: "Need faster loading." A person's page waited on Homebase (fourteen days of shifts, three
// weeks of punches) and on ninety days of Breezeway inspections every time a cold server answered. Those reads
// are the same for everyone, so they are kept: in this server's memory, and in the app_cache table so the next
// cold server starts from it. Anything older than its time limit is rebuilt. A failed build is never kept.
const _mem: Record<string, { at: number; v: any }> = {}
export async function cached<T>(key: string, ttlMs: number, build: () => Promise<T>): Promise<T> {
  const m = _mem[key]
  if (m && Date.now() - m.at < ttlMs) return m.v as T
  try {
    const { data } = await supabaseAdmin().from('app_cache').select('value,at').eq('key', key).maybeSingle()
    const at = data ? new Date(str((data as any).at)).getTime() : 0
    if (data && Date.now() - at < ttlMs) { _mem[key] = { at, v: (data as any).value }; return (data as any).value as T }
  } catch { /* no cache table yet: build */ }
  const v = await build()
  _mem[key] = { at: Date.now(), v }
  try {
    await supabaseAdmin().from('app_cache').upsert({ key, value: v as any, at: new Date().toISOString() }, { onConflict: 'key' })
    // Keys carry dates, so old ones pile up: now and then, drop anything two days old.
    if (Math.random() < 0.05) await supabaseAdmin().from('app_cache').delete().lt('at', new Date(Date.now() - 2 * 864e5).toISOString())
  } catch { /* memory only */ }
  return v
}

/** Homebase punches for the whole team, last Sunday week (or 13 days back, whichever is earlier) to today. One
 *  read shared by every person's page and the Team tab. */
export type Card = { name: string; date: string; hours: number; clockIn: string | null; clockOut: string | null; open: boolean }
export async function teamCards(today: string): Promise<Card[]> {
  const a = plusDays(sundayOf(today), -7), b = plusDays(today, -13)
  const from = a < b ? a : b
  return cached<Card[]>(`cards_${from}_${today}`, 10 * 60 * 1000, async () =>
    (await getTimecards(from, today)).map(c => ({ name: str(c.name), date: str(c.date), hours: Number(c.hours) || 0, clockIn: c.clockIn ?? null, clockOut: c.clockOut ?? null, open: !!c.open })))
}

// ---------------------------------------------------------------- one person, more than one spelling
// Breezeway says "shaany espinoza" where the roster says "Shaany Christian". The staff roster already keeps
// those: a retired row whose note reads "merged … into <name>". `isPerson` matches a raw name against a
// person's name AND their other spellings, so their cleans, hours and shifts are not counted as nobody's.
let _alias: { at: number; of: Record<string, string[]> } | null = null
export async function primeAliases(): Promise<void> {
  if (_alias && Date.now() - _alias.at < 10 * 60 * 1000) return
  const of: Record<string, string[]> = {}
  try {
    const { data } = await supabaseAdmin().from('staff').select('name,notes').eq('active', false).ilike('notes', '%merged%into%')
    for (const r of (data || []) as any[]) {
      const m = str(r.notes).match(/into\s+([A-Za-zÀ-ÿ' .-]+?)(?=\s+\d{4}|\s*\(|\s+-\s|$)/)
      const target = m ? m[1].replace(/\s+/g, ' ').trim().toLowerCase() : ''
      if (target && str(r.name).trim()) (of[target] = of[target] || []).push(str(r.name).replace(/\s+/g, ' ').trim())
    }
  } catch { /* no roster read: names match on their own */ }
  // THE NAME LINKS SET ON THE SCORECARD'S DATA CHECK (lib/team-scorecard, 2026-12-08): a Breezeway or
  // Homebase spelling linked to a person counts as theirs here too, so the portal, the Team tab and the
  // scorecard credit the same work to the same person.
  try {
    const db = supabaseAdmin()
    const [{ data: set }, { data: tp }] = await Promise.all([
      db.from('app_settings').select('value').eq('key', 'team_name_links').maybeSingle(),
      db.from('training_people').select('key,name'),
    ])
    let links: any = (set as any)?.value
    if (typeof links === 'string') { try { links = JSON.parse(links) } catch { links = null } }
    const nameOf: Record<string, string> = {}
    for (const r of (tp || []) as any[]) nameOf[str(r.key)] = str(r.name).replace(/\s+/g, ' ').trim().toLowerCase()
    if (links && typeof links === 'object') for (const raw of Object.keys(links)) {
      const target = nameOf[str(links[raw])]
      if (target) (of[target] = of[target] || []).push(raw)
    }
  } catch { /* no links: names match on their own */ }
  _alias = { at: Date.now(), of }
}
/** Forget the cached spellings (after a name is linked) so the next read picks the link up. */
export function resetAliases(): void { _alias = null }
export function isPerson(raw: string, name: string): boolean {
  if (nameMatches(raw, name)) return true
  const other = _alias?.of[str(name).replace(/\s+/g, ' ').trim().toLowerCase()]
  return !!other && other.some(a => a.toLowerCase() === str(raw).replace(/\s+/g, ' ').trim().toLowerCase() || nameMatches(raw, a))
}

// ---------------------------------------------------------------- who counts as an inspector
// Jon, 2026-12-07: "Inspections should be by manager / supervisor etc. No HK audits should show." A housekeeper
// checking a unit (their own or anyone's) is not an inspection here. The list is the supervisors and managers
// he has named, anyone the roster files under supervision, and anyone whose job title says supervisor or
// manager. To change it without code: app_settings key `team_inspectors` = ["Full Name", …].
const INSPECTORS_DEFAULT = ['Guillermo Hernandez', 'Maribel Alvarez', 'Yoslenis Rodriguez', 'Oscar Arciniegas', 'Ernesto Torres', 'Roberto Chiriboga', 'Gehron Regis', 'Jon McGill']
let _insp: { at: number; names: string[] } | null = null
export async function primeInspectors(): Promise<string[]> {
  if (_insp && Date.now() - _insp.at < 10 * 60 * 1000) return _insp.names
  await primeAliases()
  let names = INSPECTORS_DEFAULT.slice()
  try {
    const db = supabaseAdmin()
    const [{ data: set }, { data: st }, { data: tp }] = await Promise.all([
      db.from('app_settings').select('value').eq('key', 'team_inspectors').maybeSingle(),
      db.from('staff').select('name,dept,title,role').eq('active', true),
      db.from('training_people').select('name,title'),
    ])
    let custom: any = (set as any)?.value
    if (typeof custom === 'string') { try { custom = JSON.parse(custom) } catch { custom = null } }
    if (Array.isArray(custom) && custom.length) names = custom.map(str).filter(Boolean)
    else {
      const lead = /supervisor|manager|team head/i
      for (const r of (st || []) as any[]) if (str(r.dept) === 'supervision' || lead.test(str(r.title)) || lead.test(str(r.role))) names.push(str(r.name))
      for (const r of (tp || []) as any[]) if (lead.test(str(r.title))) names.push(str(r.name))
    }
  } catch { /* the named list stands */ }
  const seen: Record<string, boolean> = {}
  names = names.map(n => n.replace(/\s+/g, ' ').trim()).filter(n => n && !seen[n.toLowerCase()] && (seen[n.toLowerCase()] = true))
  _insp = { at: Date.now(), names }
  return names
}
export function isInspector(raw: string | null | undefined): boolean {
  const r = str(raw).trim()
  return !!r && !!_insp && _insp.names.some(n => isPerson(r, n))
}

// ---------------------------------------------------------------- details
export type Details = { title: string | null; agency: string | null; employmentType: string | null; hiredOn: string | null; birthday: string | null; slackId: string | null; notes: string | null }
const DETAIL_COLS = 'key,name,email,phone,market,lang,start_date,title,agency,employment_type,hired_on,birthday,slack_id,homebase_id,notes'
export async function detailsFor(key: string, manager: boolean): Promise<Details> {
  const blank: Details = { title: null, agency: null, employmentType: null, hiredOn: null, birthday: null, slackId: null, notes: null }
  try {
    const { data, error } = await supabaseAdmin().from('training_people').select(DETAIL_COLS).eq('key', key).maybeSingle()
    if (error || !data) return blank
    const r = data as any
    return { title: r.title ?? null, agency: r.agency ?? null, employmentType: r.employment_type ?? null, hiredOn: r.hired_on ?? null, birthday: r.birthday ?? null, slackId: r.slack_id ?? null, notes: manager ? (r.notes ?? null) : null }
  } catch { return blank }
}
const EMPLOYMENT = ['w2', 'agency', 'vendor', 'contractor']
/** A manager's edit of someone's details. Only the fields sent are touched; an empty string clears one. */
export async function saveDetails(key: string, patch: Record<string, any>, by: string): Promise<{ ok: boolean; error?: string }> {
  const p: Record<string, any> = {}
  const text = (k: string, col: string, n: number) => { if (patch[k] !== undefined) p[col] = clean(patch[k], n) || null }
  text('title', 'title', 80); text('agency', 'agency', 60); text('phone', 'phone', 40); text('notes', 'notes', 1200); text('market', 'market', 30)
  if (patch.email !== undefined) {
    const e = clean(patch.email, 160).toLowerCase()
    if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, error: 'That email does not look right.' }
    p.email = e || null
  }
  if (patch.employmentType !== undefined) p.employment_type = EMPLOYMENT.indexOf(str(patch.employmentType)) >= 0 ? str(patch.employmentType) : null
  for (const [k, col] of [['hiredOn', 'hired_on'], ['startDate', 'start_date']] as [string, string][]) {
    if (patch[k] === undefined) continue
    const v = str(patch[k])
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false, error: 'Dates are year-month-day.' }
    p[col] = v || null
  }
  if (patch.birthday !== undefined) {
    const v = str(patch.birthday).trim()
    if (v && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v)) return { ok: false, error: 'Birthday is month-day, like 03-14.' }
    p.birthday = v || null
  }
  if (patch.lang !== undefined) p.lang = patch.lang === 'es' ? 'es' : 'en'
  if (!Object.keys(p).length) return { ok: true }
  p.details_at = new Date().toISOString()
  const { error } = await supabaseAdmin().from('training_people').update(p).eq('key', key)
  if (error) return { ok: false, error: isMissing(error) ? 'Run migration 185 in Supabase first.' : error.message }
  try { await supabaseAdmin().from('team_activity').insert({ person_key: key, kind: 'details', detail: { fields: Object.keys(p).filter(k => k !== 'details_at') }, by }) } catch {}
  return { ok: true }
}

/** Fill what is EMPTY on everyone from the staff roster and Homebase. Never overwrites something a person typed. */
export async function fillDetails(by: string): Promise<{ ok: true; people: number; filled: Record<string, number>; homebase: string }> {
  const db = supabaseAdmin()
  const { data } = await db.from('training_people').select(DETAIL_COLS + ',onboarding')
  const people = (data || []) as any[]
  const [staff, agencies] = await Promise.all([getStaff(true).catch(() => []), getAgencies(true).catch(() => [])])
  let emps: Awaited<ReturnType<typeof getEmployees>> = []
  let homebase = 'read'
  try { emps = await getEmployees() } catch (e: any) { homebase = 'Homebase did not answer: ' + str(e?.message || e).slice(0, 100) }
  const agencyLabel = (k: string | null) => (k ? agencies.find(a => a.key === k)?.label || k : null)
  const filled: Record<string, number> = {}
  const bump = (k: string) => { filled[k] = (filled[k] || 0) + 1 }
  for (const r of people) {
    const name = str(r.name)
    const st = staff.find(s => s.active && s.name.toLowerCase() === name.toLowerCase()) || staff.find(s => s.active && nameMatches(s.name, name))
    // Homebase: an exact two-sided match only. A first name alone is not enough to copy contact details.
    const hb = emps.filter(e => e.active && nameMatches(e.name, name) && e.name.trim().split(/\s+/).length > 1)
    const e = hb.length === 1 ? hb[0] : null
    const p: Record<string, any> = {}
    const set = (col: string, v: any, label: string) => { if ((r[col] == null || r[col] === '') && v != null && v !== '') { p[col] = v; bump(label) } }
    if (st) {
      set('title', st.title || st.role, 'title')
      set('agency', agencyLabel(st.agency), 'agency')
      set('employment_type', st.employmentType && EMPLOYMENT.indexOf(st.employmentType) >= 0 ? st.employmentType : null, 'employment')
    }
    if (e) {
      set('email', e.email ? e.email.toLowerCase() : null, 'email')
      set('phone', e.phone, 'phone')
      set('hired_on', e.hiredOn, 'hire date')
      set('homebase_id', e.id, 'homebase link')
      if (!p.title) set('title', e.role, 'title')
      // On Homebase already: that app is set up. (Slack and Breezeway were ticked from their accounts when they were added.)
      const ob = r.onboarding && typeof r.onboarding === 'object' ? r.onboarding : {}
      if (!ob.apps?.homebase) { p.onboarding = { ...ob, apps: { ...(ob.apps || {}), homebase: new Date().toISOString() } }; bump('Homebase app') }
    }
    if (!Object.keys(p).length) continue
    p.details_at = new Date().toISOString()
    const { error } = await db.from('training_people').update(p).eq('key', r.key)
    if (!error) { try { await db.from('team_activity').insert({ person_key: r.key, kind: 'details', detail: { fields: Object.keys(p).filter(k => k !== 'details_at'), source: 'roster + homebase' }, by }) } catch {} }
  }
  return { ok: true, people: people.length, filled, homebase }
}

// ---------------------------------------------------------------- cleans + the inspection after each
export type CleanInspection = { taskId: string; at: string | null; inspector: string | null; score: number | null; passRate: number | null; misses: { en: string; es: string | null }[]; kind: string | null }
export type CleanRow = { id: string; date: string; unit: string; finishedAt: string | null; arrival: boolean; late: boolean; inspection: CleanInspection | null }
const ARRIVAL_HOUR = 16
const etHM = (iso: string) => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(iso)); const g = (t: string) => Number(p.find(x => x.type === t)?.value || 0); return (g('hour') % 24) * 60 + g('minute') }
const etDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso))

export async function cleansFor(tasks: TaskRow[], today: string, allow: string[] | null): Promise<CleanRow[]> {
  const mine = tasks.filter(t => t.clean && t.status === 'done' && t.date <= today).sort((a, b) => (b.finishedAt || b.date).localeCompare(a.finishedAt || a.date))
  if (!mine.length) return []
  const ids = Array.from(new Set(mine.map(t => t.listingId).filter(Boolean))) as string[]
  let insp: any[] = []
  if (ids.length) {
    try {
      const first = mine[mine.length - 1].date
      for (let i = 0; i < ids.length; i += 150) {
        const { data } = await supabaseAdmin().from('inspection_results').select('task_id,listing_id,finished_at,inspector,score,pass_rate,misses,kind').in('listing_id', ids.slice(i, i + 150)).gte('finished_at', first + 'T00:00:00Z').order('finished_at')
        insp = insp.concat((data || []) as any[])
      }
      await primeInspectors()
      insp = insp.filter(r => isInspector(r.inspector))
    } catch { /* inspections not synced: the cleans still list */ }
  }
  // Was a guest arriving in that unit the same day? Only then does 4 pm matter.
  const arriving: Record<string, boolean> = {}
  if (ids.length) {
    try {
      const first = mine[mine.length - 1].date
      for (let i = 0; i < ids.length; i += 150) {
        const { data } = await supabaseAdmin().from('guesty_reservations').select('listing_id,check_in').in('listing_id', ids.slice(i, i + 150)).eq('status', 'confirmed').gte('check_in', first).lte('check_in', today + 'T23:59:59')
        for (const r of (data || []) as any[]) arriving[str(r.listing_id) + '|' + str(r.check_in).slice(0, 10)] = true
      }
    } catch { /* no reservations read: nothing is called late */ }
  }
  // Each inspection belongs to the most recent clean in that unit before it, by anyone; here only OUR cleans are
  // known, so an inspection is given to our clean when it follows it within three days and no later clean of ours
  // in the same unit sits between them.
  const used: Record<string, boolean> = {}
  const asc = mine.slice().reverse()
  const found: Record<string, CleanInspection> = {}
  for (let i = 0; i < asc.length; i++) {
    const c = asc[i]
    const from = c.finishedAt || (c.date + 'T12:00:00Z')
    const next = asc.slice(i + 1).find(x => x.listingId === c.listingId)
    const until = new Date(new Date(from).getTime() + 3 * 864e5).toISOString()
    const hit = insp.find(r => !used[str(r.task_id)] && str(r.listing_id) === c.listingId && str(r.finished_at) > from && str(r.finished_at) <= until && (!next || str(r.finished_at) < (next.finishedAt || next.date + 'T12:00:00Z')))
    if (!hit) continue
    used[str(hit.task_id)] = true
    if (allow && allow.indexOf(str(hit.task_id)) < 0) continue
    found[c.id] = {
      taskId: str(hit.task_id), at: hit.finished_at ?? null, inspector: hit.inspector ?? null,
      score: hit.score == null ? null : Number(hit.score), passRate: hit.pass_rate == null ? null : Number(hit.pass_rate), kind: hit.kind ?? null,
      misses: (Array.isArray(hit.misses) ? hit.misses : []).map((m: any) => ({ en: clean(m?.item_en, 160), es: clean(m?.item_es, 160) || null })).filter((m: any) => m.en),
    }
  }
  return mine.map(t => {
    const arrival = !!t.listingId && !!arriving[t.listingId + '|' + t.date]
    return {
      id: t.id, date: t.date, unit: t.unit, finishedAt: t.finishedAt, arrival,
      // Late = a guest was arriving that day and the clean was finished after 4 pm (arrival time) or on a later day.
      late: arrival && !!t.finishedAt && (etDay(t.finishedAt) > t.date || etHM(t.finishedAt) > ARRIVAL_HOUR * 60),
      inspection: found[t.id] || null,
    }
  })
}

// ---------------------------------------------------------------- KPIs + signals
export type Kpis = {
  cleans30: number; tasks30: number; turns: number; onTime: number | null; lateCleans: number
  inspected: number; inspScore: number | null; inspPass: number | null; missCount: number; topMisses: { en: string; es: string | null; n: number }[]
  hoursThisWeek: number | null; hoursLastWeek: number | null; hours14: number | null; daysWorked14: number | null; noClockDays: string[]
  trainingDone: number; trainingTotal: number; trainingLate: number
}
export type Signal = { tone: 'bad' | 'warn' | 'good' | 'info'; text: string }
export function kpisFor(inp: {
  tasks: TaskRow[]; cleans: CleanRow[]; today: string
  hours: { ok: boolean; days: { date: string; hours: number }[]; thisWeek: number; lastWeek: number; last14: number }
  training: { done: number; total: number; late: number }
}): Kpis {
  const { tasks, cleans, today, hours } = inp
  const done = tasks.filter(t => t.status === 'done' && t.date <= today)
  const timed = cleans.filter(c => c.finishedAt && c.arrival)
  const late = timed.filter(c => c.late).length
  const ins = cleans.map(c => c.inspection).filter(Boolean) as CleanInspection[]
  const scored = ins.filter(i => i.score != null), passed = ins.filter(i => i.passRate != null)
  const tally: Record<string, { en: string; es: string | null; n: number }> = {}
  for (const i of ins) for (const m of i.misses) { const k = m.en.toLowerCase(); tally[k] = tally[k] || { en: m.en, es: m.es, n: 0 }; tally[k].n++ }
  const d14 = new Date(today + 'T12:00:00Z'); d14.setUTCDate(d14.getUTCDate() - 13)
  const from14 = d14.toISOString().slice(0, 10)
  const worked: Record<string, number> = {}
  for (const d of hours.days) if (d.date >= from14 && d.date <= today) worked[d.date] = (worked[d.date] || 0) + d.hours
  const taskDays = Array.from(new Set(done.filter(t => t.date >= from14 && t.date < today).map(t => t.date)))
  return {
    cleans30: cleans.length, tasks30: done.length, turns: timed.length,
    onTime: timed.length ? (timed.length - late) / timed.length : null, lateCleans: late,
    inspected: ins.length,
    inspScore: scored.length ? Math.round(scored.reduce((s, i) => s + (i.score || 0), 0) / scored.length * 10) / 10 : null,
    inspPass: passed.length ? passed.reduce((s, i) => s + (i.passRate || 0), 0) / passed.length : null,
    missCount: ins.reduce((s, i) => s + i.misses.length, 0),
    topMisses: Object.keys(tally).map(k => tally[k]).sort((a, b) => b.n - a.n).slice(0, 4),
    hoursThisWeek: hours.ok ? hours.thisWeek : null, hoursLastWeek: hours.ok ? hours.lastWeek : null, hours14: hours.ok ? hours.last14 : null,
    daysWorked14: hours.ok ? Object.keys(worked).filter(d => worked[d] > 0).length : null,
    // Finished work on a day with no Homebase punch at all (the hours window starts last Sunday week).
    noClockDays: hours.ok ? taskDays.filter(d => !worked[d]).sort() : [],
    trainingDone: inp.training.done, trainingTotal: inp.training.total, trainingLate: inp.training.late,
  }
}
export function signalsFor(k: Kpis, who: { email: string | null; phone: string | null; invitedAt: string | null; track: string | null; hiredOn: string | null; title: string | null }, openIssues: number): Signal[] {
  const out: Signal[] = []
  if (openIssues) out.push({ tone: 'bad', text: `${openIssues} retraining open. They have not finished redoing it.` })
  if (k.lateCleans) out.push({ tone: k.lateCleans >= 3 ? 'bad' : 'warn', text: `${k.lateCleans} of ${k.turns} same-day turns (a guest arriving that day) finished after 4 pm in the last 30 days.` })
  if (k.noClockDays.length) out.push({ tone: 'warn', text: `Finished tasks on ${k.noClockDays.length} day${k.noClockDays.length === 1 ? '' : 's'} with no Homebase clock-in (${k.noClockDays.map(d => d.slice(5)).join(', ')}).` })
  const rep = k.topMisses.filter(m => m.n >= 2)
  if (rep.length) out.push({ tone: 'warn', text: `Missed more than once on inspection: ${rep.map(m => `${m.en} (${m.n})`).join('; ')}.` })
  if (k.inspPass != null && k.inspPass < 0.85 && k.inspected >= 2) out.push({ tone: 'warn', text: `Inspections after their cleans pass ${Math.round(k.inspPass * 100)}% of items.` })
  if (k.cleans30 >= 8 && !k.inspected) out.push({ tone: 'info', text: `${k.cleans30} cleans in 30 days and none was inspected afterwards.` })
  if (k.trainingLate) out.push({ tone: 'warn', text: `${k.trainingLate} training lesson${k.trainingLate === 1 ? ' is' : 's are'} past due.` })
  else if (k.trainingTotal && k.trainingDone === k.trainingTotal) out.push({ tone: 'good', text: 'All training and quizzes done.' })
  if (k.onTime === 1 && k.turns >= 5) out.push({ tone: 'good', text: `All ${k.turns} same-day turns were ready before 4 pm.` })
  if (k.inspPass != null && k.inspPass >= 0.95 && k.inspected >= 3) out.push({ tone: 'good', text: `Inspections after their cleans pass ${Math.round(k.inspPass * 100)}% of items.` })
  const gaps = [!who.email ? 'email' : null, !who.phone ? 'phone' : null, !who.title ? 'job title' : null, !who.hiredOn ? 'hire date' : null].filter(Boolean)
  if (gaps.length) out.push({ tone: 'info', text: `Missing on file: ${gaps.join(', ')}.` })
  if (who.track && !who.invitedAt) out.push({ tone: 'info', text: who.email ? 'Not invited yet. They have not been sent their portal.' : 'Not invited yet, and there is no email to send it to.' })
  return out
}

// ---------------------------------------------------------------- documents
export const DOC_KINDS = ['id', 'agreement', 'tax', 'certification', 'agency', 'writeup', 'other'] as const
export type DocRow = { id: string; kind: string; title: string; mime: string | null; size: number | null; shared: boolean; bySelf: boolean; expiresOn: string | null; uploadedBy: string | null; createdAt: string; url: string | null }
async function ensureDocBucket(): Promise<void> {
  const sb = supabaseAdmin()
  const { data } = await sb.storage.getBucket(DOC_BUCKET)
  if (data) return
  const { error } = await sb.storage.createBucket(DOC_BUCKET, { public: false, fileSizeLimit: DOC_MAX })
  if (error && !/already exists/i.test(error.message || '')) throw new Error('storage bucket: ' + error.message)
}
export async function docsFor(key: string, manager: boolean): Promise<DocRow[]> {
  try {
    const db = supabaseAdmin()
    const q = db.from('team_documents').select('*').eq('person_key', key).is('removed_at', null).order('created_at', { ascending: false }).limit(100)
    const { data, error } = await q
    if (error) return []
    let rows = (data || []) as any[]
    if (!manager) rows = rows.filter(r => r.shared === true || r.by_self === true)
    const urls: Record<string, string> = {}
    if (rows.length) {
      const { data: signed } = await db.storage.from(DOC_BUCKET).createSignedUrls(rows.map(r => str(r.path)), 15 * 60)
      for (const s of (signed || []) as any[]) if (s?.path && s?.signedUrl) urls[s.path] = s.signedUrl
    }
    return rows.map(r => ({ id: str(r.id), kind: str(r.kind), title: str(r.title), mime: r.mime ?? null, size: r.size_bytes == null ? null : Number(r.size_bytes), shared: r.shared === true, bySelf: r.by_self === true, expiresOn: r.expires_on ?? null, uploadedBy: r.uploaded_by ?? null, createdAt: str(r.created_at), url: urls[str(r.path)] || null }))
  } catch { return [] }
}
const OK_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'heic', 'webp', 'doc', 'docx']
export async function signDocUpload(key: string, filename: string): Promise<{ ok: true; path: string; signedUrl: string; token: string } | { ok: false; error: string }> {
  const ext = (str(filename).match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase()
  if (OK_EXT.indexOf(ext) < 0) return { ok: false, error: 'PDF, photo or Word files only.' }
  try {
    await ensureDocBucket()
    const path = `${key.replace(/[^a-z0-9-]+/gi, '_')}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${ext}`
    const { data, error } = await supabaseAdmin().storage.from(DOC_BUCKET).createSignedUploadUrl(path)
    if (error || !data) return { ok: false, error: error?.message || 'could not start the upload' }
    return { ok: true, path, signedUrl: (data as any).signedUrl, token: (data as any).token }
  } catch (e: any) { return { ok: false, error: str(e?.message || e) } }
}
export async function addDoc(key: string, inp: { path: string; title: string; kind?: string; shared?: boolean; expiresOn?: string | null; mime?: string | null; size?: number | null }, by: string, bySelf: boolean): Promise<{ ok: boolean; error?: string }> {
  const path = str(inp.path)
  if (path.indexOf(key.replace(/[^a-z0-9-]+/gi, '_') + '/') !== 0) return { ok: false, error: 'That file does not belong to this person.' }
  const title = clean(inp.title, 120)
  if (!title) return { ok: false, error: 'Give the file a name.' }
  const size = Number(inp.size) || null
  if (size && size > DOC_MAX) return { ok: false, error: 'Files up to 25 MB.' }
  const kind = (DOC_KINDS as readonly string[]).indexOf(str(inp.kind)) >= 0 ? str(inp.kind) : 'other'
  const expires = /^\d{4}-\d{2}-\d{2}$/.test(str(inp.expiresOn)) ? str(inp.expiresOn) : null
  const { error } = await supabaseAdmin().from('team_documents').insert({ person_key: key, kind, title, path, mime: clean(inp.mime, 80) || null, size_bytes: size, shared: bySelf ? true : inp.shared === true, expires_on: expires, uploaded_by: by, by_self: bySelf })
  if (error) return { ok: false, error: isMissing(error) ? 'Run migration 185 in Supabase first.' : error.message }
  try { await supabaseAdmin().from('team_activity').insert({ person_key: key, kind: 'document', detail: { title, kind, bySelf }, by: bySelf ? null : by }) } catch {}
  return { ok: true }
}
export async function setDocShared(key: string, id: string, shared: boolean): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabaseAdmin().from('team_documents').update({ shared }).eq('id', id).eq('person_key', key)
  return error ? { ok: false, error: error.message } : { ok: true }
}
/** Taken off the list, never erased: the file stays in storage and the row keeps who removed it. */
export async function removeDoc(key: string, id: string, by: string): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabaseAdmin().from('team_documents').update({ removed_at: new Date().toISOString(), removed_by: by }).eq('id', id).eq('person_key', key)
  return error ? { ok: false, error: error.message } : { ok: true }
}

// ---------------------------------------------------------------- every inspection report
// Jon, 2026-12-07: "also show every inspections report". Every finished Breezeway inspection in the last 90 days,
// two ways for one person: the inspections done in a unit AFTER THEIR CLEAN (the last departure clean in that
// unit, within three days before the inspection, was theirs) and the inspections THEY DID. Each row opens the
// Breezeway report. Scores come from inspection_results where that inspection was read.
export type ReportRow = { id: string; at: string; unit: string; name: string; inspector: string | null; cleaner: string | null; cleanAt: string | null; score: number | null; passRate: number | null; misses: number | null; url: string | null }
type Loaded = { at: number; insp: any[]; cleans: Record<string, { at: string; who: string[] }[]>; scores: Record<string, any>; units: Record<string, string> }
const who = (t: any): string[] => {
  const a = (Array.isArray(t.assignees) ? t.assignees : []).map((x: any) => str(x && typeof x === 'object' ? x.name : x).trim()).filter(Boolean)
  const f = str(t.finished_by_name).trim()
  return f && a.indexOf(f) < 0 ? [f].concat(a) : a
}
async function page(build: (a: number, b: number) => any, max = 8): Promise<any[]> {
  let out: any[] = []
  for (let i = 0; i < max; i++) {
    const { data, error } = await build(i * 1000, i * 1000 + 999)
    if (error || !data || !data.length) break
    out = out.concat(data)
    if (data.length < 1000) break
  }
  return out
}
async function loadReports(): Promise<Loaded> {
  await primeInspectors()
  return cached<Loaded>('reports90', 15 * 60 * 1000, buildReports)
}
async function buildReports(): Promise<Loaded> {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 90 * 864e5).toISOString(), sinceClean = new Date(Date.now() - 93 * 864e5).toISOString()
  const [insp0, hk] = await Promise.all([
    page((a, b) => db.from('breezeway_tasks_sync').select('id,name,reference_property_id,finished_at,assignees,finished_by_name,report_url').eq('type_department', 'inspection').gte('finished_at', since).order('finished_at', { ascending: false }).order('id').range(a, b)),
    page((a, b) => db.from('breezeway_tasks_sync').select('id,name,reference_property_id,finished_at,assignees,finished_by_name').eq('type_department', 'housekeeping').gte('finished_at', sinceClean).order('finished_at').order('id').range(a, b)),
  ])
  // Kept small: only what the pages read (who, when, where, the report link).
  const insp = insp0.filter(t => who(t).some(isInspector)).map(t => ({ id: str(t.id), name: clean(t.name, 90), reference_property_id: t.reference_property_id, finished_at: t.finished_at, assignees: who(t), report_url: t.report_url || null }))
  const cleans: Loaded['cleans'] = {}
  for (const t of hk) {
    if (!isDepartureCleanName(t.name) || !t.reference_property_id) continue
    const k = str(t.reference_property_id); (cleans[k] = cleans[k] || []).push({ at: str(t.finished_at), who: who(t) })
  }
  const scores: Record<string, any> = {}
  try { const { data } = await db.from('inspection_results').select('task_id,score,pass_rate,misses').gte('finished_at', since).limit(2000); for (const r of (data || []) as any[]) scores[str(r.task_id)] = { score: r.score, pass_rate: r.pass_rate, misses: Array.isArray(r.misses) ? r.misses.length : null } } catch {}
  const units: Record<string, string> = {}
  const ids = Array.from(new Set(insp.map(t => str(t.reference_property_id)).filter(Boolean)))
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await db.from('guesty_listings').select('id,nickname,title').in('id', ids.slice(i, i + 300))
    for (const l of (data || []) as any[]) units[str(l.id)] = str(l.nickname || l.title)
  }
  return { at: Date.now(), insp, cleans, scores, units }
}
export async function inspectionReportsFor(name: string, allow: string[] | null): Promise<{ ofTheirCleans: ReportRow[]; theyDid: ReportRow[] }> {
  await primeAliases()
  const L = await loadReports()
  const ofTheirCleans: ReportRow[] = [], theyDid: ReportRow[] = []
  for (const t of L.insp) {
    const at = str(t.finished_at), k = str(t.reference_property_id)
    const floor = new Date(new Date(at).getTime() - 3 * 864e5).toISOString()
    const list = L.cleans[k] || []
    let prior: { at: string; who: string[] } | null = null
    for (let i = list.length - 1; i >= 0; i--) { if (list[i].at < at) { prior = list[i].at >= floor ? list[i] : null; break } }
    const insps = who(t)
    const sc = L.scores[str(t.id)]
    const row: ReportRow = {
      id: str(t.id), at, unit: L.units[k] || '', name: clean(t.name, 90), inspector: insps.find(isInspector) || insps[0] || null,
      cleaner: prior ? prior.who[0] || null : null, cleanAt: prior ? prior.at : null,
      score: sc && sc.score != null ? Number(sc.score) : null, passRate: sc && sc.pass_rate != null ? Number(sc.pass_rate) : null, misses: sc && sc.misses != null ? Number(sc.misses) : null,
      url: t.report_url ? str(t.report_url) : null,
    }
    const did = insps.some(n => isInspector(n) && isPerson(n, name))
    if (did) theyDid.push(row)
    // An inspection of their own clean that they did themselves is listed once, under what they did.
    else if (prior && prior.who.some(n => isPerson(n, name)) && (!allow || allow.indexOf(row.id) >= 0)) ofTheirCleans.push(row)
  }
  return { ofTheirCleans: ofTheirCleans.slice(0, 200), theyDid: theyDid.slice(0, 200) }
}

// ---------------------------------------------------------------- the manager view: the whole team at once
// Jon, 2026-12-07: "there should be a manager view on the team page where the portals live, where you can
// filter by team member, etc." One read for everyone: the same counts as a person's page (departure cleans,
// ready by 4 pm on same-day turns, inspections after their cleans, hours from Homebase, training), plus the
// last 30 days of inspection reports with who cleaned and who inspected, so the page can filter by person.
export type OverviewPerson = {
  key: string; name: string; code: string; market: string | null; track: string | null; title: string | null; agency: string | null
  hasEmail: boolean; invited: boolean; onboarded: boolean; inspector: boolean
  cleans30: number; turns: number; late: number; onTime: number | null
  inspected30: number; inspPass: number | null; misses30: number; did30: number
  hoursThisWeek: number | null; hoursLastWeek: number | null
  trainingDone: number; trainingTotal: number; trainingLate: number
  lastClean: string | null
  photoUrl: string | null; birthday: string | null; hiredOn: string | null; about: Record<string, string>
}
export type OverviewReport = ReportRow & { cleanerKey: string | null; inspectorKey: string | null }
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const plusDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const sundayOf = (d: string) => plusDays(d, -new Date(d + 'T12:00:00Z').getUTCDay())
export async function teamOverview(): Promise<{ ok: true; today: string; hoursOk: boolean; people: OverviewPerson[]; reports: OverviewReport[] }> {
  const db = supabaseAdmin()
  const today = ymd(new Date()), from30 = plusDays(today, -30), sun = sundayOf(today)
  await primeAliases()
  const [L, people, assignments, tpRes] = await Promise.all([
    loadReports(), listPeople(), listAssignments().catch(() => []),
    db.from('training_people').select('*'),
  ])
  const tp: Record<string, any> = {}
  for (const r of (tpRes.data || []) as any[]) tp[str(r.key)] = r
  const team = people.filter(p => tp[p.key]?.role_track && tp[p.key]?.active !== false)
  // One spelling per person: every name Breezeway or Homebase uses is matched to a team member once.
  const memo: Record<string, string | null> = {}
  const keyOf = (raw: string): string | null => {
    const k = raw.toLowerCase().replace(/\s+/g, ' ').trim()
    if (!k) return null
    if (memo[k] !== undefined) return memo[k]
    const exact = team.find(p => p.name.toLowerCase() === k) || team.find(p => isPerson(raw, p.name))
    return (memo[k] = exact ? exact.key : null)
  }
  // Same-day arrivals in the last 30 days: only those cleans have a 4 pm deadline.
  const arriving: Record<string, boolean> = {}
  for (const r of await page((a, b) => db.from('guesty_reservations').select('listing_id,check_in').eq('status', 'confirmed').gte('check_in', from30).lte('check_in', today + 'T23:59:59').order('check_in').order('id').range(a, b), 10)) arriving[str(r.listing_id) + '|' + str(r.check_in).slice(0, 10)] = true

  const acc: Record<string, OverviewPerson & { passSum: number; passN: number }> = {}
  for (const p of team) {
    const r = tp[p.key] || {}
    acc[p.key] = {
      key: p.key, name: p.name, code: p.code, market: p.market, track: roleOf(r.role_track), title: r.title ?? null, agency: r.agency ?? null,
      hasEmail: !!p.email, invited: !!r.invited_at, onboarded: !!r.onboarded_at, inspector: isInspector(p.name),
      cleans30: 0, turns: 0, late: 0, onTime: null, inspected30: 0, inspPass: null, misses30: 0, did30: 0,
      hoursThisWeek: null, hoursLastWeek: null, trainingDone: 0, trainingTotal: 0, trainingLate: 0, lastClean: null, passSum: 0, passN: 0,
      photoUrl: null, birthday: r.birthday ?? null, hiredOn: r.hired_on ?? null, about: answersOf(r.about),
    }
  }
  const photos = await signPhotos(team.map(p => str(tp[p.key]?.photo_path)).filter(Boolean))
  for (const p of team) { const pp = str(tp[p.key]?.photo_path); if (pp && photos[pp] && !photoOff(tp[p.key]?.about)) acc[p.key].photoUrl = photos[pp] }
  const since30 = new Date(Date.now() - 30 * 864e5).toISOString()
  for (const listing of Object.keys(L.cleans)) {
    for (const c of L.cleans[listing]) {
      if (c.at < since30) continue
      const d = etDay(c.at)
      const arrival = !!arriving[listing + '|' + d]
      const keys = Array.from(new Set(c.who.map(keyOf).filter(Boolean))) as string[]
      for (const k of keys) {
        const a = acc[k]; if (!a) continue
        a.cleans30++
        if (!a.lastClean || d > a.lastClean) a.lastClean = d
        if (arrival) { a.turns++; if (etHM(c.at) > ARRIVAL_HOUR * 60) a.late++ }
      }
    }
  }
  const reports: OverviewReport[] = []
  for (const t of L.insp) {
    const at = str(t.finished_at)
    if (at < since30) continue
    const k = str(t.reference_property_id)
    const floor = new Date(new Date(at).getTime() - 3 * 864e5).toISOString()
    const list = L.cleans[k] || []
    let prior: { at: string; who: string[] } | null = null
    for (let i = list.length - 1; i >= 0; i--) { if (list[i].at < at) { prior = list[i].at >= floor ? list[i] : null; break } }
    const insps = who(t)
    const sc = L.scores[str(t.id)]
    const inspectorKey = insps.filter(isInspector).map(keyOf).find(Boolean) || null
    const cleanerKey = prior ? (prior.who.map(keyOf).find(Boolean) || null) : null
    const passRate = sc && sc.pass_rate != null ? Number(sc.pass_rate) : null
    const misses = sc && sc.misses != null ? Number(sc.misses) : null
    reports.push({
      id: str(t.id), at, unit: L.units[k] || '', name: clean(t.name, 90), inspector: insps.find(isInspector) || insps[0] || null, cleaner: prior ? prior.who[0] || null : null, cleanAt: prior ? prior.at : null,
      score: sc && sc.score != null ? Number(sc.score) : null, passRate, misses, url: t.report_url ? str(t.report_url) : null, cleanerKey, inspectorKey,
    })
    if (inspectorKey && acc[inspectorKey]) acc[inspectorKey].did30++
    if (cleanerKey && cleanerKey !== inspectorKey && acc[cleanerKey]) {
      const a = acc[cleanerKey]; a.inspected30++
      if (passRate != null) { a.passSum += passRate; a.passN++ }
      if (misses) a.misses30 += misses
    }
  }
  let hoursOk = true
  try {
    const cards = (await teamCards(today)).filter(c => c.date >= plusDays(sun, -7))
    for (const k of Object.keys(acc)) { acc[k].hoursThisWeek = 0; acc[k].hoursLastWeek = 0 }
    for (const c of cards) {
      const k = keyOf(str(c.name)); if (!k || !acc[k]) continue
      if (str(c.date) >= sun) acc[k].hoursThisWeek = (acc[k].hoursThisWeek || 0) + (c.hours || 0)
      else acc[k].hoursLastWeek = (acc[k].hoursLastWeek || 0) + (c.hours || 0)
    }
  } catch { hoursOk = false }
  for (const a of assignments as any[]) {
    const x = acc[str(a.personKey)]; if (!x) continue
    x.trainingTotal++
    if (a.completedAt) x.trainingDone++
    else if (a.dueOn && str(a.dueOn) < today) x.trainingLate++
  }
  const out = Object.keys(acc).map(k => {
    const { passSum, passN, ...a } = acc[k]
    a.onTime = a.turns ? (a.turns - a.late) / a.turns : null
    a.inspPass = passN ? passSum / passN : null
    if (a.hoursThisWeek != null) a.hoursThisWeek = Math.round(a.hoursThisWeek * 10) / 10
    if (a.hoursLastWeek != null) a.hoursLastWeek = Math.round(a.hoursLastWeek * 10) / 10
    return a as OverviewPerson
  }).sort((a, b) => a.name.localeCompare(b.name))
  return { ok: true, today, hoursOk, people: out, reports }
}

// ---------------------------------------------------------------- about me + photo
// Jon, 2026-12-07: "add a questionnaire, like favorite snacks, birthday, hire date, allow to add a photo, we can
// use this info." The person answers on their own portal; a manager can fill it in for them. Short answers
// only. The birthday (month-day) and start date live in their own columns so the Team tab can use them.
export const ABOUT_KEYS = ['nickname', 'snack', 'drink', 'candy', 'food', 'shirt', 'hobbies', 'recognize', 'funFact'] as const
export type About = { photoUrl: string | null; answers: Record<string, string>; at: string | null; hidden: boolean; blocked: boolean; setupAt: string | null }
// PHOTO HIDING + FIRST SIGN-IN (Jon, 2026-12-17: "give me the ability to hide a photo"; "when they sign up for the
// first time ... go through who they are, adding a profile photo"). Kept as flags in the same about JSON (no
// migration): _hide = the person turned their photo off; _block = a manager hid it (only a manager can undo);
// _setup = when they finished the first sign-in steps. Hidden or blocked photos show as initials to everyone else.
const FLAG_KEYS = ['_hide', '_block', '_setup'] as const
function flagsOf(raw: any): Record<string, string> {
  const out: Record<string, string> = {}
  if (raw && typeof raw === 'object') for (const k of FLAG_KEYS) { const v = clean((raw as any)[k], 40); if (v) out[k] = v }
  return out
}
/** Hidden by the person (_hide) or a manager (_block): every reader of staff photos uses this. */
export const photoOff = (raw: any) => { const f = flagsOf(raw); return !!(f._hide || f._block) }
const SHIRTS = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL']
function answersOf(raw: any): Record<string, string> {
  const out: Record<string, string> = {}
  if (raw && typeof raw === 'object') for (const k of ABOUT_KEYS) { const v = clean((raw as any)[k], 160); if (v) out[k] = v }
  return out
}
async function signPhotos(paths: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  if (!paths.length) return out
  try {
    const { data } = await supabaseAdmin().storage.from(DOC_BUCKET).createSignedUrls(paths, 6 * 60 * 60)
    for (const s of (data || []) as any[]) if (s?.path && s?.signedUrl) out[s.path] = s.signedUrl
  } catch { /* no photos: initials show */ }
  return out
}
/** viewer 'self': they see their own photo while they have it switched off (so they know what is there), not one a
 *  manager hid. viewer 'manager': sees it either way (to decide whether to show it again). */
export async function aboutFor(key: string, viewer: 'self' | 'manager' = 'manager'): Promise<About> {
  const none: About = { photoUrl: null, answers: {}, at: null, hidden: false, blocked: false, setupAt: null }
  try {
    const { data, error } = await supabaseAdmin().from('training_people').select('photo_path,about,about_at').eq('key', key).maybeSingle()
    if (error || !data) return none
    const r = data as any
    const f = flagsOf(r.about)
    const path = viewer === 'self' && f._block ? '' : str(r.photo_path)
    return { photoUrl: path ? (await signPhotos([path]))[path] || null : null, answers: answersOf(r.about), at: r.about_at ?? null, hidden: !!f._hide, blocked: !!f._block, setupAt: f._setup || null }
  } catch { return none }
}
/** Show or hide a photo. bySelf flips the person's own switch; a manager's hide (block) only a manager can lift. */
export async function setPhotoHidden(key: string, hide: boolean, by: string, bySelf: boolean): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('training_people').select('about').eq('key', key).maybeSingle()
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'That person is not on file.' }
  const about: Record<string, string> = { ...answersOf((data as any).about), ...flagsOf((data as any).about) }
  const k = bySelf ? '_hide' : '_block'
  if (hide) about[k] = '1'; else delete about[k]
  const { error: e2 } = await db.from('training_people').update({ about }).eq('key', key)
  if (e2) return { ok: false, error: e2.message }
  try { await db.from('team_activity').insert({ person_key: key, kind: 'photo', detail: { bySelf, hidden: hide }, by: bySelf ? null : by }) } catch {}
  return { ok: true }
}
/** First sign-in steps done (or skipped): stamp once, so the setup screens do not show again. */
export async function markSetupDone(key: string): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('training_people').select('about').eq('key', key).maybeSingle()
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'That person is not on file.' }
  const flags = flagsOf((data as any).about)
  if (flags._setup) return { ok: true }
  const about: Record<string, string> = { ...answersOf((data as any).about), ...flags, _setup: new Date().toISOString() }
  const { error: e2 } = await db.from('training_people').update({ about }).eq('key', key)
  return e2 ? { ok: false, error: e2.message } : { ok: true }
}
/** Save the questionnaire. Only the answers sent are touched; an empty answer clears one. From the person's own
 *  page the start date is taken only when none is on file (a manager's date is not overwritten). */
export async function saveAbout(key: string, inp: { answers?: Record<string, any>; birthday?: string; hiredOn?: string }, by: string, bySelf: boolean): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('training_people').select('about,hired_on').eq('key', key).maybeSingle()
  if (error) return { ok: false, error: isMissing(error) ? 'Run migration 186 in Supabase first.' : error.message }
  if (!data) return { ok: false, error: 'That person is not on file.' }
  const about: Record<string, string> = answersOf((data as any).about)
  const keep = flagsOf((data as any).about)
  const a = inp.answers && typeof inp.answers === 'object' ? inp.answers : {}
  for (const k of ABOUT_KEYS) {
    if (a[k] === undefined) continue
    let v = clean(a[k], 160)
    if (k === 'shirt') v = SHIRTS.indexOf(v.toUpperCase()) >= 0 ? v.toUpperCase() : ''
    if (v) about[k] = v; else delete about[k]
  }
  const p: Record<string, any> = { about: { ...about, ...keep }, about_at: new Date().toISOString() }
  if (inp.birthday !== undefined) {
    const v = str(inp.birthday).trim()
    if (v && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v)) return { ok: false, error: 'Birthday is a month and a day.' }
    p.birthday = v || null
  }
  if (inp.hiredOn !== undefined) {
    const v = str(inp.hiredOn).trim()
    if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v > new Date(Date.now() + 864e5).toISOString().slice(0, 10) || v < '1990-01-01')) return { ok: false, error: 'That start date does not look right.' }
    if (!bySelf || !(data as any).hired_on) p.hired_on = v || ((data as any).hired_on ?? null)
  }
  const { error: e2 } = await db.from('training_people').update(p).eq('key', key)
  if (e2) return { ok: false, error: isMissing(e2) ? 'Run migration 186 in Supabase first.' : e2.message }
  try { await db.from('team_activity').insert({ person_key: key, kind: 'about', detail: { bySelf }, by: bySelf ? null : by }) } catch {}
  return { ok: true }
}
const keyDir = (key: string) => key.replace(/[^a-z0-9-]+/gi, '_')
export async function signPhotoUpload(key: string): Promise<{ ok: true; path: string; signedUrl: string; token: string } | { ok: false; error: string }> {
  try {
    await ensureDocBucket()
    const path = `${keyDir(key)}/photo-${Date.now().toString(36)}.jpg`
    const { data, error } = await supabaseAdmin().storage.from(DOC_BUCKET).createSignedUploadUrl(path)
    if (error || !data) return { ok: false, error: error?.message || 'could not start the upload' }
    return { ok: true, path, signedUrl: (data as any).signedUrl, token: (data as any).token }
  } catch (e: any) { return { ok: false, error: str(e?.message || e) } }
}
export async function setPhoto(key: string, path: string, by: string, bySelf: boolean): Promise<{ ok: boolean; error?: string }> {
  const v = str(path)
  if (v && v.indexOf(keyDir(key) + '/photo-') !== 0) return { ok: false, error: 'That photo does not belong to this person.' }
  const { error } = await supabaseAdmin().from('training_people').update({ photo_path: v || null }).eq('key', key)
  if (error) return { ok: false, error: isMissing(error) ? 'Run migration 186 in Supabase first.' : error.message }
  try { await supabaseAdmin().from('team_activity').insert({ person_key: key, kind: 'photo', detail: { bySelf, removed: !v }, by: bySelf ? null : by }) } catch {}
  return { ok: true }
}

// ---------------------------------------------------------------- their story + the team's year
// Jon, 2026-12-07: "have overall stats on homepage, like history. Make it super cool." Counted in the database
// from every finished Breezeway task with their name on it (any spelling on file): departure cleans and tasks,
// all time and this year, and the first day they show up. "With us since" is the hire date when there is one.
export type Story = { year: number; cleansAll: number; cleansYear: number; tasksAll: number; tasksYear: number; since: string | null; sinceIsHire: boolean; firstTask: string | null }
export async function storyFor(name: string, hiredOn: string | null): Promise<Story | null> {
  const year = Number(ymd(new Date()).slice(0, 4))
  try {
    const rows = await cached<any[]>(`counts_${year}`, 3 * 60 * 60 * 1000, async () => {
      let out: any[] = []
      for (let i = 0; i < 5; i++) {
        const { data, error } = await supabaseAdmin().rpc('team_person_counts', { p_year: year }).range(i * 1000, i * 1000 + 999)
        if (error) throw new Error(error.message)
        out = out.concat(data || [])
        if (!data || data.length < 1000) break
      }
      return out
    })
    const st: Story = { year, cleansAll: 0, cleansYear: 0, tasksAll: 0, tasksYear: 0, since: hiredOn, sinceIsHire: !!hiredOn, firstTask: null }
    for (const r of rows) {
      if (!isPerson(str(r.who), name)) continue
      st.cleansAll += Number(r.cleans_all) || 0; st.cleansYear += Number(r.cleans_year) || 0
      st.tasksAll += Number(r.tasks_all) || 0; st.tasksYear += Number(r.tasks_year) || 0
      const f = r.first_day ? str(r.first_day).slice(0, 10) : null
      if (f && (!st.firstTask || f < st.firstTask)) st.firstTask = f
    }
    if (!st.since) st.since = st.firstTask
    return st
  } catch { return null }
}
/** The whole team's year, from the History page's saved numbers. Read only: this never recounts the year. */
export type CompanyYear = { year: number; stays: number | null; nights: number | null; cleans: number | null; tasks: number | null; reviews: number | null }
export async function companyYear(): Promise<CompanyYear | null> {
  const year = Number(ymd(new Date()).slice(0, 4))
  try {
    const h: any = await getSetting<any>(`history_year_${year}_r${HISTORY_RULES}`, null)
    if (!h || !h.ok) return null
    const n = (v: any) => (typeof v === 'number' && isFinite(v) ? v : null)
    return { year, stays: n(h.guests?.stays), nights: n(h.guests?.nights), cleans: n(h.work?.departureCleans), tasks: n(h.work?.total), reviews: n(h.reviews?.total) }
  } catch { return null }
}
