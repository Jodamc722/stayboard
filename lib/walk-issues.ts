// THE OPEN ITEMS OF A PLACE, SERVER SIDE (rules and the reasons: lib/walk-issues-rules).
//
// One list per reporting program, kept in a setting (`walk_issues:<programId>`), with a public code
// for its live page (/walks/open/<code>). This file reads and writes the list, reads where each
// item's Breezeway task stands off the mirror, and holds THE WRITER: the one model call that turns a
// walk's flagged checklist lines into words an owner can read (AI task `walk-plain`). With no writer
// (no key, over budget, a failed call) every line falls back to its own words and is marked for a
// person to reword, so a letter is still drafted.
import 'server-only'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { anthropicMessages } from './anthropic-call'
import { textOf } from './anthropic-text'
import { modelPairFor } from './ai-models'
import {
  ISSUES_KEY, ISSUE_CODES_KEY, cleanList, listView, cleanPlain, fallbackPlain, plainBrief, writerPhoto, PLAIN_SYSTEM,
  WRITER_PHOTOS_PER_LINE, WRITER_PHOTOS_MAX, type IssueList, type ListView, type TaskLite, type Flagged, type Plain,
} from './walk-issues-rules'

const TASK = 'walk-plain'
const str = (v: unknown) => (v == null ? '' : String(v)).trim()
const APP = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')

/** The list, with its public code made on first read. */
export async function loadIssues(programId: string): Promise<IssueList> {
  const list = cleanList(await getSettingFresh<any>(ISSUES_KEY(programId), null), programId)
  if (list.code) return list
  list.code = randomBytes(8).toString('hex')
  await saveIssues(list, 'walk-issues')
  return list
}
export async function saveIssues(list: IssueList, by: string): Promise<{ ok: boolean; error?: string }> {
  const next = { ...list, updatedAt: new Date().toISOString() }
  const r = await setSetting(ISSUES_KEY(list.programId), next, by)
  if (!r.ok) return r
  const codes = await getSettingFresh<Record<string, string>>(ISSUE_CODES_KEY, {})
  if (list.code && (codes || {})[list.code] !== list.programId) await setSetting(ISSUE_CODES_KEY, { ...(codes || {}), [list.code]: list.programId }, by)
  return { ok: true }
}
export const issuesLink = (code: string) => APP() + '/walks/open/' + code

/** Which program a public code opens. null = no such list. */
export async function programForIssueCode(code: string): Promise<string | null> {
  const c = str(code).toLowerCase()
  if (!/^[0-9a-f]{12,32}$/.test(c)) return null
  const codes = await getSettingFresh<Record<string, string>>(ISSUE_CODES_KEY, {})
  return str((codes || {})[c]) || null
}

/** Where the tasks stand, off the mirror. */
export async function taskStates(ids: string[]): Promise<TaskLite[]> {
  const list = Array.from(new Set(ids.map(str).filter(x => /^\d+$/.test(x))))
  if (!list.length) return []
  const { data } = await supabaseAdmin().from('breezeway_tasks_sync').select('id,status,scheduled_date,finished_at').in('id', list).limit(500)
  return ((data || []) as any[]).map(t => ({ id: str(t.id), status: str(t.status), scheduledDate: t.scheduled_date || null, finishedAt: t.finished_at || null }))
}

export const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

/** The list as a reader sees it now. */
export async function issuesView(programId: string): Promise<{ list: IssueList; view: ListView; link: string }> {
  const list = await loadIssues(programId)
  const tasks = await taskStates(list.items.map(i => i.taskId)).catch(() => [] as TaskLite[])
  return { list, view: listView(list, tasks, todayET()), link: issuesLink(list.code) }
}

/**
 * THE WRITER. One call for the whole walk: the flagged lines, the walker's notes, two photos a line,
 * what is already open, and the facts about the place. `by` says who wrote: 'ai', or 'own words'
 * when the lines had to speak for themselves (and why).
 */
export async function writePlain(a: { programName: string; place: string; date: string; facts: string; flagged: Flagged[]; open: { id: string; title: string; detail: string }[] }): Promise<{ plain: Plain[]; by: 'ai' | 'own words'; why?: string }> {
  const own = (why: string) => ({ plain: a.flagged.map(fallbackPlain), by: 'own words' as const, why })
  if (!a.flagged.length) return { plain: [], by: 'ai' }
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return own('AI is not configured')
  const content: any[] = [{ type: 'text', text: plainBrief(a) }]
  let photos = 0
  for (const f of a.flagged) {
    const mine = f.photos.slice(0, WRITER_PHOTOS_PER_LINE).filter(() => photos < WRITER_PHOTOS_MAX)
    if (!mine.length) continue
    content.push({ type: 'text', text: `Photos for line ${f.n}:` })
    for (const u of mine) { if (photos >= WRITER_PHOTOS_MAX) break; content.push({ type: 'image', source: { type: 'url', url: writerPhoto(u) } }); photos++ }
  }
  try {
    const { model, fallback } = await modelPairFor(TASK)
    // A walk is filed inside a sixty-second webhook: a writer that has not answered in forty is not
    // waited for. The lines go out in their own words and "Write the letter again" brings the writer back.
    const call = anthropicMessages(key, { model, max_tokens: 2000, system: PLAIN_SYSTEM, messages: [{ role: 'user', content }] }, fallback, TASK)
    const r = await Promise.race([call, new Promise<null>(res => setTimeout(() => res(null), 40_000))])
    if (!r) return own('the writer took too long')
    if (!r.ok) return own(String(r.data?.error?.message || `the writer did not answer (${r.status})`).slice(0, 160))
    const t = textOf(r.data)
    const json = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1))
    return { plain: cleanPlain(json, a.flagged, a.open.map(o => o.id)), by: 'ai' }
  } catch (e: any) { return own('the writer\'s answer could not be read: ' + String(e?.message || e).slice(0, 100)) }
}
