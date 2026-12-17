// TEAM NOTICES — THE NOTIFICATIONS HUB (Jon, 2026-12-17: "a notifications hub where we can push notifications so for
// example, if we need to retrain on walk-ins, I can push to everybody and it'll send them an email and let them know in
// their notifications. They need to complete the training.")
//
//   previewNotice   who it would reach (count + names), what blocks it, before anything is saved or sent
//   pushNotice      saves the notice, re-opens the linked lessons for each person (reason 'notice'), emails them
//   editNotice      fixes the text in place: one current version, never a second "correction" email (Tess rule 6)
//   noticesFor      a person's notices for their portal, newest first, with read + lessons done
//   markRead        the person opened it
//   noticeList      the manager's list: per notice, reached / emailed / read / done
//
// Rules (Tess, 2026-12-17): roles are the 7 role keys + market; reserved roles reach nobody. Only ACTIVE lessons that
// are not draft-only can be linked, and each needs Spanish. Field notices need English AND Spanish text. No codes,
// phone numbers, money or guest names in the text. Agency people only when the sender ticks it; inactive people never.
// Done = the linked lesson finished AND its quiz passed, never just "read". Tables: migration 244_team_notices.sql.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { ROLE_KEYS, roleOf, isReserved, type Role } from './team-roles'
import { listItems, type TrainingItem } from './training'
import { listModules } from './training-modules'
import { teamMail, pageUrl, siteOrigin, logActivity, ymdET } from './team-member'
import { stayEmail, escHtml } from './email-layout'
import { checkReply } from './reply-guard'
import { noCodes } from './briefs/field-recap'

export const NOTICE_MIGRATION = '244_team_notices.sql'
type Lang = 'en' | 'es'
export type Audience = { roles?: string[]; markets?: string[]; keys?: string[]; agency?: boolean; everyone?: boolean }
export type NoticeInput = { title: string; body: string; titleEs?: string | null; bodyEs?: string | null; itemIds?: string[]; dueOn?: string | null; audience: Audience }
export type Recipient = { key: string; name: string; email: string | null; lang: Lang; code: string; role: Role | null; market: string | null; invited: boolean }
type Two = { en: string; es: string | null }
export type PortalNotice = { id: string; title: Two; body: Two; at: string; dueOn: string | null; read: boolean; items: { id: string; title: Two; done: boolean }[] }

const plusDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const str = (v: any) => (v == null ? '' : String(v)).trim()
const isYmd = (v: any) => /^\d{4}-\d{2}-\d{2}$/.test(str(v))
const isMissing = (e: any) => /relation .* does not exist|could not find the table|schema cache/i.test(String(e?.message || e || ''))
const MONEY = /\$\s?\d|\b\d+\s?(dollars?|usd)\b/i
const PHONE = /(?:\+?\d[\s().-]?){10,}/

/** Guests staying now or soon (last 14 days to next 30): their full names may not go in a notice (Tess). */
async function guestNames(): Promise<string[] | null> {
  try {
    const now = Date.now(), day = 86400000
    const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
    const { data, error } = await supabaseAdmin().from('guesty_reservations').select('guest_name,status').gte('check_out', iso(now - 14 * day)).lte('check_in', iso(now + 30 * day)).limit(3000)
    if (error) return null
    const out = new Set<string>()
    for (const r of (data || []) as any[]) {
      if (/cancel/i.test(str(r.status))) continue
      const n = str(r.guest_name).replace(/\s+/g, ' ')
      if (n.split(' ').length >= 2 && n.length >= 5) out.add(n)
    }
    return Array.from(out)
  } catch { return null }
}
const hasName = (text: string, names: string[]) => names.find(n => new RegExp('(?<![\\p{L}])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', 'iu').test(text))

/** Things that stop a notice from going out. Empty = it may go. */
export function noticeProblems(inp: NoticeInput, items: TrainingItem[], draftOnly: Set<string>, field: boolean, guests: string[] | null = []): string[] {
  const out: string[] = []
  // Fails closed: if the guest list could not be read, nothing goes out (Tess).
  if (guests == null) out.push("Couldn't check guest names, try again.")
  if (!str(inp.title)) out.push('Give it a title.')
  if (field && (!str(inp.titleEs) || (str(inp.body) && !str(inp.bodyEs)))) out.push('Field teams need the Spanish title and message too.')
  const text = [inp.title, inp.body, inp.titleEs, inp.bodyEs].map(str).join('\n')
  if (checkReply(text).some(w => w.key === 'door_code') || noCodes(text) !== text) out.push('It looks like it has a door code. Codes never go in a notice.')
  if (PHONE.test(text)) out.push('Take the phone number out.')
  if (MONEY.test(text)) out.push('Take the money amount out.')
  if (guests && hasName(text, guests)) out.push('It names a guest. Guest names never go in a notice.')
  for (const id of inp.itemIds || []) {
    const it = items.find(i => i.id === id)
    if (!it) { out.push('One of the lessons no longer exists.'); continue }
    if (it.status !== 'active') out.push(`“${it.title.en}” is archived.`)
    else if (draftOnly.has(id)) out.push(`“${it.title.en}” is only in a draft course, not live yet.`)
    else if (!it.title.es) out.push(`“${it.title.en}” has no Spanish version yet.`)
  }
  return out
}

/** Everyone the audience reaches: active, role/market match, agency only when ticked, never a reserved role. */
export async function recipients(a: Audience): Promise<Recipient[]> {
  const { data, error } = await supabaseAdmin().from('training_people').select('*')
  if (error) throw new Error(error.message)
  const roles = (a.roles || []).filter(r => (ROLE_KEYS as string[]).indexOf(r) >= 0)
  const markets = (a.markets || []).map(m => m.toLowerCase())
  const keys = new Set((a.keys || []).map(str))
  // A blank form reaches nobody: the whole team only when the sender ticks "everyone" (Vic).
  if (!keys.size && !roles.length && !markets.length && !a.everyone) return []
  const out: Recipient[] = []
  for (const r of (data || []) as any[]) {
    if (r.active === false) continue
    const role = roleOf(r.role_track)
    if (role && isReserved(role)) continue
    if (keys.size) { if (!keys.has(str(r.key))) continue }
    else {
      if (roles.length && (!role || roles.indexOf(role) < 0)) continue
      if (markets.length && markets.indexOf(str(r.market).toLowerCase()) < 0) continue
    }
    if (!a.agency && (str(r.agency) || str(r.employment_type) === 'agency')) continue
    out.push({ key: str(r.key), name: str(r.name), email: r.email ? str(r.email) : null, lang: r.lang === 'es' ? 'es' : 'en', code: str(r.code), role, market: r.market ?? null, invited: !!r.invited_at })
  }
  return out.sort((x, y) => x.name.localeCompare(y.name))
}

async function context(): Promise<{ items: TrainingItem[]; draftOnly: Set<string>; guests: string[] | null }> {
  const [items, mods, guests] = await Promise.all([listItems(true), listModules(true), guestNames()])
  const live = new Set<string>(), draft = new Set<string>()
  for (const m of mods) for (const id of m.itemIds || []) (m.status === 'draft' ? draft : live).add(id)
  return { items, draftOnly: new Set(Array.from(draft).filter(id => !live.has(id))), guests }
}
const isField = (ps: Recipient[]) => ps.some(p => p.role !== 'ccs' && p.role !== 'ccs_manager')

export async function previewNotice(inp: NoticeInput): Promise<{ ok: true; people: { key: string; name: string; role: string | null; market: string | null; email: boolean }[]; problems: string[]; noEmail: string[] } | { ok: false; error: string }> {
  try {
    const [ps, ctx] = await Promise.all([recipients(inp.audience || {}), context()])
    const problems = noticeProblems(inp, ctx.items, ctx.draftOnly, isField(ps), ctx.guests)
    if (!ps.length) problems.unshift('Nobody matches. Pick a role, a market, or tick everyone.')
    problems.push(...await sendLimits(inp, ps.map(p => p.key)))
    return { ok: true, people: ps.map(p => ({ key: p.key, name: p.name, role: p.role, market: p.market, email: !!p.email && p.invited })), problems, noEmail: ps.filter(p => !p.email || !p.invited).map(p => p.name) }
  } catch (e: any) { return { ok: false, error: String(e?.message || e) } }
}

/** Same notice in the last 10 minutes (double click / retry), and at most 2 notices per person per day (Vic, quiet plan). */
async function sendLimits(inp: NoticeInput, keys: string[]): Promise<string[]> {
  const out: string[] = []
  try {
    const db = supabaseAdmin()
    const { data: recent } = await db.from('team_notices').select('id,title').gte('created_at', new Date(Date.now() - 10 * 60000).toISOString())
    if (((recent || []) as any[]).some(r => str(r.title).toLowerCase() === str(inp.title).toLowerCase())) out.push('This notice just went out. Check the Sent list before sending it again.')
    if (keys.length) {
      const dayStart = new Date(Date.now() - 24 * 3600000).toISOString()
      const { data: today } = await db.from('team_notices').select('id').gte('created_at', dayStart)
      const ids = ((today || []) as any[]).map(r => str(r.id))
      if (ids.length) {
        const { data: got } = await db.from('team_notice_people').select('person_key').in('notice_id', ids).in('person_key', keys)
        const n = new Map<string, number>(); for (const r of (got || []) as any[]) n.set(str(r.person_key), (n.get(str(r.person_key)) || 0) + 1)
        const full = Array.from(n.values()).filter(v => v >= 2).length
        if (full) out.push(`${full} of them already got 2 notices in the last 24 hours. Wait, or narrow who it goes to.`)
      }
    }
  } catch { /* before migration 244: nothing to compare */ }
  return out
}

const EM = {
  en: { eyebrow: 'Team notice', open: 'Open my page', lessons: 'To do', by: (n: string) => `Sent by ${n} via Lighthouse.`, due: (d: string) => `Please finish by ${d}.` },
  es: { eyebrow: 'Aviso al equipo', open: 'Abrir mi página', lessons: 'Por hacer', by: (n: string) => `Enviado por ${n} desde Lighthouse.`, due: (d: string) => `Por favor termina antes del ${d}.` },
}
const dayLabel = (ymd: string, lang: Lang) => new Date(ymd + 'T12:00:00').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric' })

export async function pushNotice(inp: NoticeInput, by: string): Promise<{ ok: true; id: string; people: number; emailed: number; reopened: number; noEmail: string[]; emailErrors: number } | { ok: false; error: string }> {
  const pv = await previewNotice(inp)
  if (!pv.ok) return pv
  if (pv.problems.length) return { ok: false, error: pv.problems.join(' ') }
  const ps = await recipients(inp.audience || {})
  const { items } = await context()
  const linked = items.filter(i => (inp.itemIds || []).indexOf(i.id) >= 0)
  // A retrain needs a few days: due in 3 days unless the sender picks a date (Tess).
  const dueOn = isYmd(inp.dueOn) ? str(inp.dueOn) : (linked.length ? plusDays(ymdET(), 3) : null)
  const db = supabaseAdmin()
  const { data: n, error } = await db.from('team_notices').insert({
    title: str(inp.title).slice(0, 160), body: str(inp.body).slice(0, 4000), title_es: str(inp.titleEs) || null, body_es: str(inp.bodyEs) || null,
    item_ids: linked.map(i => i.id), due_on: dueOn, audience: inp.audience || {}, people: ps.length, created_by: by,
  }).select('id').single()
  if (error || !n) return { ok: false, error: isMissing(error) ? `Run migration ${NOTICE_MIGRATION} in Supabase first.` : (error?.message || 'could not save it') }
  const id = str((n as any).id)
  const now = new Date().toISOString()
  let emailed = 0, reopened = 0, emailErrors = 0
  for (const p of ps) {
    // The linked lessons become required again for this person: same as a retraining, reason 'notice'.
    for (const it of linked) {
      const { data: have } = await db.from('training_assignments').select('id,round').eq('item_id', it.id).eq('person_key', p.key).maybeSingle()
      const r = have
        ? await db.from('training_assignments').update({ completed_at: null, completed_lang: null, completed_via: null, assigned_at: now, assigned_by: by, due_on: dueOn, reason: 'notice', round: (Number((have as any).round) || 1) + 1 }).eq('id', (have as any).id)
        : await db.from('training_assignments').insert({ item_id: it.id, person_key: p.key, assigned_by: by, assigned_at: now, due_on: dueOn, reason: 'notice' })
      if (!r.error) reopened++
    }
    // Nobody hears from us before their invite (Jon, 2026-12-02): it still shows on their page.
    let emailedAt: string | null = null, emailError: string | null = null
    if (p.email && p.invited) {
      const r = await sendNotice(p, inp, linked, dueOn, by)
      if (r.ok) { emailed++; emailedAt = new Date().toISOString() } else { emailErrors++; emailError = r.error || 'not sent' }
    } else emailError = p.email ? 'not invited yet' : 'no email on file'
    await db.from('team_notice_people').upsert({ notice_id: id, person_key: p.key, emailed_at: emailedAt, email_error: emailError })
    await logActivity(p.key, 'notice', { noticeId: id, items: linked.length }, by)
  }
  await db.from('team_notices').update({ emailed }).eq('id', id)
  return { ok: true, id, people: ps.length, emailed, reopened, noEmail: pv.noEmail, emailErrors }
}

/** English first, then Spanish, in one message (Tess rule 3), in the person's language order. */
async function sendNotice(p: Recipient, inp: NoticeInput, items: TrainingItem[], dueOn: string | null, by: string): Promise<{ ok: boolean; error?: string }> {
  const order: Lang[] = p.lang === 'es' ? ['es', 'en'] : ['en', 'es']
  const text = (l: Lang) => ({ title: l === 'es' ? str(inp.titleEs) || str(inp.title) : str(inp.title), body: l === 'es' ? str(inp.bodyEs) || str(inp.body) : str(inp.body) })
  const first = text(order[0]), second = text(order[1])
  const paragraphs = [first.body, dueOn && items.length ? EM[order[0]].due(dayLabel(dueOn, order[0])) : '', second.title !== first.title || second.body !== first.body ? `— ${second.title}${second.body ? ': ' + second.body : ''}` : '', EM[order[0]].by(by)].filter(Boolean).map(escHtml)
  const html = stayEmail({
    origin: siteOrigin(), preheader: first.body || first.title, eyebrow: EM[order[0]].eyebrow, heading: escHtml(first.title), paragraphs,
    list: items.map(i => escHtml(order[0] === 'es' && i.title.es ? i.title.es : i.title.en)),
    cta: { label: EM[order[0]].open, url: pageUrl(p.code) },
  })
  return teamMail([p.email!], first.title.replace(/[\r\n]+/g, ' ').slice(0, 160), html)
}

/** Fix the words in place. Nobody is emailed again (Tess rule 6). */
export async function editNotice(id: string, patch: { title?: string; body?: string; titleEs?: string | null; bodyEs?: string | null }): Promise<{ ok: boolean; error?: string }> {
  const cur = await supabaseAdmin().from('team_notices').select('*').eq('id', id).maybeSingle()
  if (cur.error || !cur.data) return { ok: false, error: cur.error?.message || 'Not found.' }
  const r: any = cur.data
  const next = { title: patch.title ?? r.title, body: patch.body ?? r.body, titleEs: patch.titleEs ?? r.title_es, bodyEs: patch.bodyEs ?? r.body_es }
  // Field or office comes from who it actually went to, never from whether Spanish is still filled in (Tess).
  const { data: sent } = await supabaseAdmin().from('team_notice_people').select('person_key').eq('notice_id', id)
  const sentKeys = ((sent || []) as any[]).map(x => str(x.person_key))
  const ps = sentKeys.length ? await recipients({ keys: sentKeys, agency: true }) : await recipients(r.audience || {})
  const probs = noticeProblems({ ...next, audience: {} }, [], new Set(), ps.length ? isField(ps) : true, await guestNames()).filter(p => !/lesson/i.test(p))
  if (probs.length) return { ok: false, error: probs.join(' ') }
  const { error } = await supabaseAdmin().from('team_notices').update({ title: str(next.title), body: str(next.body), title_es: str(next.titleEs) || null, body_es: str(next.bodyEs) || null }).eq('id', id)
  return error ? { ok: false, error: error.message } : { ok: true }
}

/** Done = assignment finished and, when the lesson has a quiz, the quiz passed (Tess rule 7). */
async function doneMap(keys: string[], itemIds: string[]): Promise<Map<string, boolean>> {
  const m = new Map<string, boolean>()
  if (!keys.length || !itemIds.length) return m
  const db = supabaseAdmin()
  const [{ data }, { data: qz }, { data: tries }] = await Promise.all([
    db.from('training_assignments').select('item_id,person_key,completed_at,assigned_at').in('person_key', keys).in('item_id', itemIds),
    db.from('training_quizzes').select('item_id').in('item_id', itemIds),
    db.from('training_quiz_attempts').select('item_id,person_key,passed,at').in('person_key', keys).in('item_id', itemIds).eq('passed', true),
  ])
  const hasQuiz = new Set(((qz || []) as any[]).map(r => str(r.item_id)))
  for (const r of (data || []) as any[]) {
    let ok = !!r.completed_at
    // A pass only counts for this round: the notice re-opened the lesson at assigned_at.
    if (ok && hasQuiz.has(str(r.item_id))) ok = ((tries || []) as any[]).some(x => str(x.item_id) === str(r.item_id) && str(x.person_key) === str(r.person_key) && str(x.at) >= str(r.assigned_at))
    m.set(`${r.person_key}|${r.item_id}`, ok)
  }
  return m
}

export async function noticesFor(personKey: string): Promise<PortalNotice[]> {
  try {
    const db = supabaseAdmin()
    const { data: rows, error } = await db.from('team_notice_people').select('notice_id,read_at').eq('person_key', personKey)
    if (error || !rows?.length) return []
    const ids = (rows as any[]).map(r => str(r.notice_id))
    const { data: ns } = await db.from('team_notices').select('*').in('id', ids).is('archived_at', null).order('created_at', { ascending: false }).limit(30)
    const allItems = Array.from(new Set(((ns || []) as any[]).flatMap(n => n.item_ids || [])))
    const [items, done] = await Promise.all([allItems.length ? listItems(true) : Promise.resolve([] as TrainingItem[]), doneMap([personKey], allItems)])
    const readOf = new Map((rows as any[]).map(r => [str(r.notice_id), r.read_at]))
    return ((ns || []) as any[]).map(n => ({
      id: str(n.id), at: str(n.created_at), dueOn: n.due_on ?? null, read: !!readOf.get(str(n.id)),
      title: { en: str(n.title), es: n.title_es ? str(n.title_es) : null }, body: { en: str(n.body), es: n.body_es ? str(n.body_es) : null },
      items: ((n.item_ids || []) as string[]).map(id => { const it = items.find(i => i.id === id); return { id, title: { en: it?.title.en || '', es: it?.title.es || null }, done: !!done.get(`${personKey}|${id}`) } }),
    }))
  } catch { return [] }
}

export async function markRead(noticeId: string, personKey: string): Promise<{ ok: boolean }> {
  const { error } = await supabaseAdmin().from('team_notice_people').update({ read_at: new Date().toISOString() }).eq('notice_id', noticeId).eq('person_key', personKey).is('read_at', null)
  return { ok: !error }
}

export type NoticeRow = { id: string; title: string; titleEs: string | null; body: string; bodyEs: string | null; at: string; by: string | null; dueOn: string | null; items: { id: string; title: string }[]; people: number; emailed: number; read: number; done: number; open: { name: string; read: boolean; done: boolean; email: string | null }[] }

export async function noticeList(): Promise<{ ok: true; migrated: boolean; notices: NoticeRow[] }> {
  const db = supabaseAdmin()
  const { data: ns, error } = await db.from('team_notices').select('*').is('archived_at', null).order('created_at', { ascending: false }).limit(50)
  if (error) return { ok: true, migrated: !isMissing(error), notices: [] }
  const ids = ((ns || []) as any[]).map(n => str(n.id))
  const [{ data: rows }, { data: ppl }, items] = await Promise.all([
    ids.length ? db.from('team_notice_people').select('*').in('notice_id', ids) : Promise.resolve({ data: [] as any[] }),
    db.from('training_people').select('key,name'),
    listItems(true),
  ])
  const nameOf = new Map(((ppl || []) as any[]).map(p => [str(p.key), str(p.name)]))
  const allItems = Array.from(new Set(((ns || []) as any[]).flatMap(n => n.item_ids || [])))
  const keys = Array.from(new Set(((rows || []) as any[]).map(r => str(r.person_key))))
  const done = await doneMap(keys, allItems)
  const notices = ((ns || []) as any[]).map(n => {
    const mine = ((rows || []) as any[]).filter(r => str(r.notice_id) === str(n.id))
    const itemIds: string[] = n.item_ids || []
    const per = mine.map(r => ({ name: nameOf.get(str(r.person_key)) || str(r.person_key), read: !!r.read_at, done: itemIds.length ? itemIds.every(i => done.get(`${str(r.person_key)}|${i}`)) : !!r.read_at, email: r.email_error ? str(r.email_error) : null }))
    return {
      id: str(n.id), title: str(n.title), titleEs: n.title_es ?? null, body: str(n.body), bodyEs: n.body_es ?? null, at: str(n.created_at), by: n.created_by ?? null, dueOn: n.due_on ?? null,
      items: itemIds.map(id => ({ id, title: items.find(i => i.id === id)?.title.en || id })),
      people: mine.length, emailed: mine.filter(r => r.emailed_at).length, read: per.filter(p => p.read).length, done: per.filter(p => p.done).length,
      open: per.filter(p => !p.done).sort((a, b) => a.name.localeCompare(b.name)),
    }
  })
  return { ok: true, migrated: true, notices }
}
