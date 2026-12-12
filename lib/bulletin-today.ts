// THE BULLETIN REVAMP (Jon approved 2026-12-09; spec /mnt/project-files/bulletin/bulletin-revamp-spec.md).
// Pure rules behind the Today band, the pop-up board and /bulletin/tv, so the test pins each one:
//   · deleted Breezeway tasks never count as due or done (29% of tasks over 30 days were deleted)
//   · maintenance closed in under 2 minutes never counts as a win (24% were closed that fast)
//   · praise by first name; problems go to a role, never a person; no "failed / missed / overdue"
//   · guest first name only, nothing personal from the review text
//   · no $ amounts anywhere on the board
// The route (app/api/command/bulletin/today) reads the rows; this file only decides.

export type Lang = 'en' | 'es'
export type Bi = { en: string; es: string }

export type TaskRow = {
  id?: string
  kind: 'clean' | 'inspection' | 'maintenance' | 'other'
  status?: string | null
  listing?: string | null
  started_at?: string | null
  finished_at?: string | null
  total_minutes?: number | null
  assignees?: { id?: number | string | null; name?: string | null }[] | null
}

export const isDeleted = (t: { status?: string | null }) => /^deleted$/i.test(String(t.status || '').trim())
export const isDone = (t: { status?: string | null; finished_at?: string | null }) =>
  !isDeleted(t) && (!!t.finished_at || /finish|complete|approved|closed/i.test(String(t.status || '')))

/** A maintenance task opened and shut inside two minutes is housekeeping of the task list, not a repair. */
export function isQuickClose(t: TaskRow): boolean {
  if (t.total_minutes != null && Number.isFinite(Number(t.total_minutes)) && Number(t.total_minutes) < 2 && Number(t.total_minutes) >= 0) return true
  if (t.started_at && t.finished_at) {
    const ms = Date.parse(t.finished_at) - Date.parse(t.started_at)
    if (Number.isFinite(ms) && ms >= 0 && ms < 120_000) return true
  }
  return false
}

/** Today's cleans: due = scheduled and not deleted; done = finished. */
export function cleansToday(tasks: TaskRow[]): { done: number; due: number } {
  let due = 0, done = 0
  for (const t of tasks) {
    if (t.kind !== 'clean' || isDeleted(t)) continue
    due++
    if (isDone(t)) done++
  }
  return { done, due }
}

// ── TODAY BY BUILDING ───────────────────────────────────────────────────────────────────────────
export type UnitDay = { listing: string; building: string; arrival: boolean; departure: boolean }
export type BuildingDay = { building: string; label: string; checkIns: number; checkOuts: number; cleansDone: number; cleansDue: number; inspectionsLeft: number; sameDayTurns: number }

export const BUILDING_LABEL: Record<string, string> = {
  '17west': '17 West', 'park-towers': 'Park Towers', 'district-225': 'District 225', '7071-sw': '7071 SW', unassigned: 'Other',
}
export const buildingLabel = (b: string) => BUILDING_LABEL[b] || (b ? b.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Other')

export function byBuilding(units: UnitDay[], tasks: TaskRow[]): BuildingDay[] {
  const where: Record<string, string> = {}
  const m: Record<string, BuildingDay> = {}
  const row = (b: string) => (m[b] ||= { building: b, label: buildingLabel(b), checkIns: 0, checkOuts: 0, cleansDone: 0, cleansDue: 0, inspectionsLeft: 0, sameDayTurns: 0 })
  for (const u of units) {
    const b = u.building || 'unassigned'
    where[u.listing] = b
    const r = row(b)
    if (u.arrival) r.checkIns++
    if (u.departure) r.checkOuts++
    if (u.arrival && u.departure) r.sameDayTurns++
  }
  for (const t of tasks) {
    if (isDeleted(t)) continue
    const b = (t.listing && where[t.listing]) || 'unassigned'
    if (t.kind === 'clean') { const r = row(b); r.cleansDue++; if (isDone(t)) r.cleansDone++ }
    else if (t.kind === 'inspection' && !isDone(t)) row(b).inspectionsLeft++
  }
  return Object.values(m)
    .filter(r => r.checkIns || r.checkOuts || r.cleansDue || r.inspectionsLeft)
    .sort((a, b) => (a.building === 'unassigned' ? 1 : 0) - (b.building === 'unassigned' ? 1 : 0) || (b.checkIns + b.checkOuts + b.cleansDue) - (a.checkIns + a.checkOuts + a.cleansDue) || a.label.localeCompare(b.label))
}

// ── WINS THIS WEEK ──────────────────────────────────────────────────────────────────────────────
export type Win = { key: string; label: Bi; now: number; prev: number }
export function winsOf(input: { fiveNow: number | null; fivePrev: number | null; cleansNow: TaskRow[]; cleansPrev: TaskRow[]; fixedNow: number; fixedPrev: number; maintNow: TaskRow[]; maintPrev: TaskRow[] }): Win[] {
  const turned = (ts: TaskRow[]) => ts.filter(t => t.kind === 'clean' && isDone(t)).length
  const repairs = (ts: TaskRow[]) => ts.filter(t => t.kind === 'maintenance' && isDone(t) && !isQuickClose(t)).length
  // 5★ only while reviews are flowing (reviewsLive); Guesty stopped delivering them mid-Nov 2026.
  const five: Win[] = input.fiveNow == null ? [] : [{ key: 'five', label: { en: '5★ reviews', es: 'Reseñas 5★' }, now: input.fiveNow, prev: input.fivePrev || 0 }]
  return [
    ...five,
    { key: 'cleans', label: { en: 'Cleans turned', es: 'Limpiezas hechas' }, now: turned(input.cleansNow), prev: turned(input.cleansPrev) },
    { key: 'fixed', label: { en: 'Guest issues fixed', es: 'Problemas resueltos' }, now: input.fixedNow, prev: input.fixedPrev },
    { key: 'repairs', label: { en: 'Repairs done', es: 'Reparaciones hechas' }, now: repairs(input.maintNow), prev: repairs(input.maintPrev) },
  ]
}

// ── PEOPLE: matching names, top of the week ─────────────────────────────────────────────────────
export type StaffRow = { name: string; agency?: string | null; active?: boolean | null }
const COMPANY = /\b(works|services|cleaning|llc|inc|team|group)\b/i
const AGENCY_LABEL: Record<string, string> = { atlantic: 'Atlantic', opal: 'Opal', citybest: 'City Best' }
export const agencyLabel = (a: string) => AGENCY_LABEL[a.toLowerCase()] || a.replace(/\b\w/g, c => c.toUpperCase())
export const firstName = (n: string) => String(n || '').trim().split(/\s+/)[0] || ''

/** First name → the one person it can mean, or null when two active people share it. */
export function firstNameIndex(staff: StaffRow[]): Record<string, StaffRow | null> {
  const idx: Record<string, StaffRow | null> = {}
  for (const s of staff) {
    if (s.active === false || !s.name || COMPANY.test(s.name)) continue
    const f = firstName(s.name).toLowerCase()
    if (f.length < 3) continue
    idx[f] = f in idx ? null : s
  }
  return idx
}

export type Credit = { who: string; agency?: string }
/** Who a guest's words name: in-house people by first name, agency people as their team. Ambiguous names are skipped. */
export function namedIn(text: string, idx: Record<string, StaffRow | null>): Credit[] {
  const out: Credit[] = []
  const seen = new Set<string>()
  const words = String(text || '').match(/[A-Za-zÀ-ÖØ-öø-ÿ]+/g) || []
  for (const w of words) {
    if (!/^[A-ZÀ-ÖØ-Þ]/.test(w)) continue               // a name in a review is capitalised
    const s = idx[w.toLowerCase()]
    if (!s) continue
    const c: Credit = s.agency ? { who: agencyLabel(s.agency) + ' team', agency: s.agency } : { who: firstName(s.name) }
    if (seen.has(c.who)) continue
    seen.add(c.who); out.push(c)
  }
  return out
}

/** The week's most cleans, first names only, max 3. Agency cleaners roll up into their team. */
export function topCleaners(tasks: TaskRow[], staff: StaffRow[], max = 3): { who: string; n: number }[] {
  const agencyOf: Record<string, string> = {}
  for (const s of staff) if (s.name && s.agency) agencyOf[s.name.trim().toLowerCase()] = s.agency
  const by: Record<string, number> = {}
  for (const t of tasks) {
    if (t.kind !== 'clean' || !isDone(t)) continue
    for (const p of t.assignees || []) {
      const n = String(p?.name || '').trim()
      if (!n || COMPANY.test(n)) continue
      const ag = agencyOf[n.toLowerCase()]
      const who = ag ? agencyLabel(ag) + ' team' : firstName(n)
      by[who] = (by[who] || 0) + 1
    }
  }
  return Object.entries(by).map(([who, n]) => ({ who, n })).sort((a, b) => b.n - a.n || a.who.localeCompare(b.who)).slice(0, max)
}

// ── GUEST LOVE ──────────────────────────────────────────────────────────────────────────────────
/** A review quote safe for a wall: no emails, phones, links or codes; one or two sentences. */
export function cleanQuote(text: string, max = 220): string {
  let t = String(text || '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '')
    .replace(/https?:\/\/\S+|www\.\S+/gi, '')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '')
    .replace(/\b(code|pin|password|wifi)\b[^.!?]*/gi, '')
    .replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '))
  return (end > 60 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…').trim()
}
export const guestFirst = (n: string) => { const f = firstName(n).replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'-]/g, ''); return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : 'A guest' }

// ── NEEDS A HAND ────────────────────────────────────────────────────────────────────────────────
// Team-level only: a unit and a fact, then a role and a time. No person, no blame words, age as a fact.
export type Hand = { key: string; text: Bi }
const BLAME = /\b(fail|failed|missed|overdue|late|behind|forgot|nobody|no one)\b/i
export const blameFree = (s: string) => !BLAME.test(s)

export function needsAHand(input: {
  arrivalsNotClean: { unit: string; checkIn?: string }[]
  inspectionsLeft: number
  oldIssues: { unit: string; days: number }[]
}, max = 3): Hand[] {
  const out: Hand[] = []
  for (const a of input.arrivalsNotClean.slice(0, 2)) {
    const by = a.checkIn || '4 PM'
    out.push({ key: 'arr:' + a.unit, text: { en: `${a.unit}: guest arrives today, clean not finished yet. Housekeeping to finish by ${by}.`, es: `${a.unit}: llega un huésped hoy, la limpieza aún no está lista. Limpieza debe terminar antes de las ${by}.` } })
  }
  const old = input.oldIssues.slice().sort((a, b) => b.days - a.days)[0]
  if (old && old.days >= 2) out.push({ key: 'iss:' + old.unit, text: { en: `${old.unit}: guest issue open ${old.days} days. Ops to update the guest by 5 PM.`, es: `${old.unit}: problema del huésped abierto hace ${old.days} días. Operaciones debe avisar al huésped antes de las 5 PM.` } })
  if (input.inspectionsLeft > 0) out.push({ key: 'insp', text: { en: `Inspections: ${input.inspectionsLeft} left today. Inspectors to finish by 3 PM.`, es: `Inspecciones: quedan ${input.inspectionsLeft} hoy. Los inspectores deben terminar antes de las 3 PM.` } })
  return out.filter(h => blameFree(h.text.en)).slice(0, max)
}

// ── PEOPLE AND POSTS ────────────────────────────────────────────────────────────────────────────
export type Person = { name: string; hired_on?: string | null; birthday?: string | null; active?: boolean | null; photo?: string | null }
const ymdUTC = (ymd: string) => Date.parse(ymd.slice(0, 10) + 'T12:00:00Z')
/** Staff go by first name (Hospitality, 12-10); the last initial is added only when two active people share it. */
export function displayNames(people: Person[]): (full: string) => string {
  const count: Record<string, number> = {}
  for (const p of people) if (p.active !== false && p.name) { const f = firstName(p.name).toLowerCase(); count[f] = (count[f] || 0) + 1 }
  return (full: string) => {
    const parts = String(full || '').trim().split(/\s+/)
    const f = parts[0] || ''
    return (count[f.toLowerCase()] || 0) > 1 && parts.length > 1 ? f + ' ' + parts[parts.length - 1][0].toUpperCase() + '.' : f
  }
}
export function newHires(people: Person[], today: string, days = 14): { name: string; since: string }[] {
  const t = ymdUTC(today)
  const show = displayNames(people)
  return people.filter(p => p.active !== false && p.hired_on && t - ymdUTC(p.hired_on) >= 0 && t - ymdUTC(p.hired_on) <= days * 86400000)
    .map(p => ({ name: show(p.name), since: String(p.hired_on).slice(0, 10) }))
}
/** Opt-in birthdays only (set on the person's record). Month and day; the year is never read. */
export function birthdaysSoon(people: Person[], today: string, days = 6): { name: string; md: string; inDays: number }[] {
  const out: { name: string; md: string; inDays: number }[] = []
  const show = displayNames(people)
  const y = Number(today.slice(0, 4))
  for (const p of people) {
    if (p.active === false || !p.birthday) continue
    const m = String(p.birthday).match(/(\d{1,2})[-/](\d{1,2})$/) || String(p.birthday).match(/^\d{4}-(\d{2})-(\d{2})/)
    if (!m) continue
    const mm = Number(m[1]), dd = Number(m[2])
    if (!(mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31)) continue
    for (const yr of [y, y + 1]) {
      const diff = Math.round((Date.UTC(yr, mm - 1, dd, 12) - ymdUTC(today)) / 86400000)
      if (diff >= 0 && diff <= days) { out.push({ name: show(p.name), md: String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0'), inDays: diff }); break }
    }
  }
  return out.sort((a, b) => a.inDays - b.inDays)
}

/** Everyone with a birthday this calendar month (day and month only, never a year), in day order (v2, 12-11). */
export function birthdaysMonth(people: Person[], today: string): { name: string; md: string; day: number; today: boolean }[] {
  const out: { name: string; md: string; day: number; today: boolean }[] = []
  const show = displayNames(people)
  const mNow = Number(today.slice(5, 7)), dNow = Number(today.slice(8, 10))
  for (const p of people) {
    if (p.active === false || !p.birthday) continue
    const m = String(p.birthday).match(/(\d{1,2})[-/](\d{1,2})$/) || String(p.birthday).match(/^\d{4}-(\d{2})-(\d{2})/)
    if (!m) continue
    const mm = Number(m[1]), dd = Number(m[2])
    if (mm !== mNow || !(dd >= 1 && dd <= 31)) continue
    out.push({ name: show(p.name), md: String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0'), day: dd, today: dd === dNow })
  }
  return out.sort((a, b) => a.day - b.day || a.name.localeCompare(b.name))
}

export const TIPS: Bi[] = [
  { en: 'Greet every guest by name when you can. It is the first thing they remember.', es: 'Saluda a cada huésped por su nombre cuando puedas. Es lo primero que recuerdan.' },
  { en: 'Before you leave a unit, stand at the door and look at it like a guest walking in.', es: 'Antes de salir de una unidad, párate en la puerta y mírala como un huésped que entra.' },
  { en: 'See something broken? Snap a photo and report it, even if it is small.', es: '¿Ves algo roto? Toma una foto y repórtalo, aunque sea pequeño.' },
  { en: 'Towels folded the same way in every unit tell guests we care about details.', es: 'Toallas dobladas igual en cada unidad le dicen al huésped que cuidamos los detalles.' },
  { en: 'Check the AC remote, the TV remote and the Wi-Fi card in every turn.', es: 'Revisa el control del aire, el control de la TV y la tarjeta del Wi-Fi en cada limpieza.' },
  { en: 'A guest who complains is giving us a chance to fix it. Thank them.', es: 'Un huésped que se queja nos da la oportunidad de arreglarlo. Dale las gracias.' },
  { en: 'Fresh air matters: open a window while you clean, then close it before you lock up.', es: 'El aire fresco importa: abre una ventana mientras limpias y ciérrala antes de cerrar con llave.' },
  { en: 'Restock before you run out. Tell your lead when supplies get low.', es: 'Repón antes de que se acabe. Avisa a tu líder cuando queden pocos suministros.' },
  { en: 'Hair in the shower is the top thing guests notice. Check the drain and the corners.', es: 'El pelo en la ducha es lo primero que notan los huéspedes. Revisa el desagüe y las esquinas.' },
  { en: 'Lock every door and window when you finish, and test the front door code.', es: 'Cierra todas las puertas y ventanas al terminar, y prueba el código de la puerta.' },
  { en: 'Help a teammate with a heavy day; the guest only sees the unit.', es: 'Ayuda a un compañero con un día pesado; el huésped solo ve la unidad.' },
  { en: 'Mark your task started and finished in Breezeway so the team knows where things stand.', es: 'Marca tu tarea como iniciada y terminada en Breezeway para que el equipo sepa cómo va todo.' },
  { en: 'Smile on the phone. Guests can hear it.', es: 'Sonríe al hablar por teléfono. Los huéspedes lo notan.' },
  { en: 'Leave the unit the way you would want to find it on your own vacation.', es: 'Deja la unidad como te gustaría encontrarla en tus propias vacaciones.' },
]
export function tipFor(today: string): Bi {
  const n = Math.floor(ymdUTC(today) / 86400000)
  return TIPS[((n % TIPS.length) + TIPS.length) % TIPS.length]
}

// ── FRESHNESS ───────────────────────────────────────────────────────────────────────────────────
export type Fresh = { source: string; at: string | null }
/** The oldest source decides the chip: fresh under 45 minutes, otherwise it says so. */
export function freshness(sources: Fresh[], nowMs = Date.now()): { at: string | null; stale: boolean; oldest: string | null } {
  const known = sources.filter(s => s.at && Number.isFinite(Date.parse(s.at)))
  if (!known.length) return { at: null, stale: true, oldest: null }
  const o = known.reduce((a, b) => Date.parse(a.at!) <= Date.parse(b.at!) ? a : b)
  return { at: o.at, stale: nowMs - Date.parse(o.at!) > 45 * 60_000, oldest: o.source }
}

export const greeting = (hourET: number): Bi =>
  hourET < 12 ? { en: 'Good morning, team', es: 'Buenos días, equipo' }
    : hourET < 18 ? { en: 'Good afternoon, team', es: 'Buenas tardes, equipo' }
      : { en: 'Good evening, team', es: 'Buenas noches, equipo' }

/** The band's change line for 5★: "+3 vs last week" / "same as last week". */
export function changeText(now: number, prev: number, lang: Lang = 'en'): string {
  const d = now - prev
  if (!d) return lang === 'es' ? 'igual que la semana pasada' : 'same as last week'
  return (d > 0 ? '+' : '−') + Math.abs(d) + (lang === 'es' ? ' vs semana pasada' : ' vs last week')
}

// ── REVIEWS ARE GATED ON FRESHNESS (Data, 2026-12-10) ───────────────────────────────────────────
// Guesty stopped delivering channel reviews mid-November (2 the week of Dec 7, no Vrbo since Nov 22) while
// checkouts held steady. No review NUMBER shows unless the newest review is under 3 days old.
export function reviewsLive(newestIso: string | null | undefined, nowMs = Date.now()): boolean {
  const t = Date.parse(String(newestIso || ''))
  return Number.isFinite(t) && nowMs - t < 3 * 86400000
}

// ── GUEST THREADS ANSWERED TODAY (the band's third number while reviews are paused) ──────────────
export const AUTOMATED_RESPONDERS = ['hook', 'auto pilot', 'stayboardv2', 'check-in readiness command']
export function answeredToday(rows: { last_guest_at?: string | null; last_host_at?: string | null; last_responder?: string | null; awaiting?: boolean | null }[], dayStartMs: number): number {
  let n = 0
  for (const r of rows) {
    const g = Date.parse(String(r.last_guest_at || '')), h = Date.parse(String(r.last_host_at || ''))
    if (!Number.isFinite(g) || !Number.isFinite(h) || g < dayStartMs || h < g || r.awaiting) continue
    if (AUTOMATED_RESPONDERS.includes(String(r.last_responder || '').trim().toLowerCase())) continue
    n++
  }
  return n
}

/** Midnight in New York for an ET day, as epoch ms (handles EST and EDT). */
export function etStartMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  for (const h of [5, 4]) {
    const t = Date.UTC(y, m - 1, d, h)
    try { if (Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date(t))) === 0) return t } catch { /* no Intl */ }
  }
  return Date.UTC(y, m - 1, d, 5)
}
