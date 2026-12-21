// THE WEEKLY MEETING — what is saved (rules and the reason for the page: lib/weekly-meeting-rules.ts).
//
//   weekly_meeting      the running lists every meeting shows: bills, standing topics, action items, things coming up.
//                       They carry from week to week by themselves.
//   wm:<id>             one meeting: its week, its sections, and the slides people added to each (Jon, 2026-12-21:
//                       "generate a new meeting and then… update and edit the slides or add slides")
//   wm_index            the list of meetings, newest week first
//
// Same shape as the owner onboardings (oo:<code> + oo_index): one app_settings row each, no migration. Last week's
// numbers are never saved; the page reads them from the boards that own them for the meeting's week.
// A save built on an older copy is refused, so two people editing never lose a line silently.
import 'server-only'
import { getSettingFresh, setSetting } from './app-settings'
import { supabaseAdmin } from './supabase-admin'
import {
  cleanDoc, cleanMeeting, newMeeting, mergeMeetingEdit, mergeDocEdit, indexRow, meetingWeek, isYmd,
  type MeetingDoc, type Meeting, type MeetingIndexRow,
} from './weekly-meeting-rules'

export const WEEKLY_MEETING_KEY = 'weekly_meeting'
export const WM_INDEX = 'wm_index'
const wmKey = (id: string) => 'wm:' + id
/** Who fills in each market update on the first meeting (Jon, 2026-12-21: "from Yoslenis and Guillermo… market
 *  updates where they get to fill in the data"). Their Lighthouse logins. Every later meeting copies the meeting
 *  before, so changing who edits a section on the page is the way to change this. */
const FIRST_EDITORS: Record<string, string[]> = {
  'Miami': ['rhyosenis575@gmail.com'],
  'Broward and Palm Beach': ['guillermo.stayhospitality@gmail.com'],
}

export async function loadMeeting(nowIso = new Date().toISOString()): Promise<MeetingDoc> {
  return cleanDoc(await getSettingFresh<any>(WEEKLY_MEETING_KEY, null), nowIso)
}

export type SaveResult = { ok: true; doc: MeetingDoc } | { ok: false; conflict: true; doc: MeetingDoc } | { ok: false; conflict?: false; error: string }

/** Save the running lists as `next`, which the browser built on revision `rev`. */
export async function saveMeeting(next: any, rev: number, who: { email: string; admin: boolean }, nowIso = new Date().toISOString()): Promise<SaveResult> {
  const cur = await loadMeeting(nowIso)
  if (cur.rev !== rev) return { ok: false, conflict: true, doc: cur }
  const asked = cleanDoc({ ...(next && typeof next === 'object' ? next : {}), topics: Array.isArray(next?.topics) ? next.topics : [] }, nowIso)
  const doc: MeetingDoc = { ...mergeDocEdit(cur, asked, who.admin), rev: cur.rev + 1, updatedAt: nowIso, updatedBy: who.email || null }
  const w = await setSetting(WEEKLY_MEETING_KEY, doc, who.email)
  return w.ok ? { ok: true, doc } : { ok: false, error: w.error || 'Could not save.' }
}

// ---- Meetings ----

export async function listMeetings(): Promise<MeetingIndexRow[]> {
  const idx = await getSettingFresh<any>(WM_INDEX, [])
  const rows = (Array.isArray(idx) ? idx : []).filter((r: any) => r && typeof r.id === 'string' && isYmd(r.from)) as MeetingIndexRow[]
  return rows.sort((a, b) => b.from.localeCompare(a.from) || String(b.createdAt).localeCompare(String(a.createdAt)))
}

export async function getMeeting(id: string, nowIso = new Date().toISOString()): Promise<Meeting | null> {
  const key = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)
  if (!key) return null
  return cleanMeeting(await getSettingFresh<any>(wmKey(key), null), nowIso)
}

async function putIndex(m: Meeting | null, dropId?: string): Promise<void> {
  const rows = (await listMeetings()).filter(r => r.id !== (m ? m.id : dropId))
  if (m) rows.push(indexRow(m))
  rows.sort((a, b) => b.from.localeCompare(a.from))
  await setSetting(WM_INDEX, rows.slice(0, 300))
}

/**
 * The meeting for the week that starts on `from` (default: the last full Sunday to Saturday). One meeting a week:
 * asking again for a week that has one opens it. A new one takes its sections from the newest meeting before it.
 */
export async function createMeeting(o: { from?: string; by: string; today: string }): Promise<{ ok: true; meeting: Meeting; existed: boolean } | { ok: false; error: string }> {
  const nowIso = new Date().toISOString()
  const from = isYmd(o.from) && new Date(o.from + 'T12:00:00Z').getUTCDay() === 0 ? String(o.from) : meetingWeek(o.today).from
  const idx = await listMeetings()
  const have = idx.find(r => r.from === from)
  if (have) { const m = await getMeeting(have.id, nowIso); if (m) return { ok: true, meeting: m, existed: true } }
  const prevRow = idx.find(r => r.from < from) || idx[0]
  const previous = prevRow ? await getMeeting(prevRow.id, nowIso) : null
  const id = 'w' + from.replace(/-/g, '')
  const m = newMeeting({ id, from, by: o.by, nowIso, previous, editorsByTitle: FIRST_EDITORS })
  const w = await setSetting(wmKey(id), m, o.by)
  if (!w.ok) return { ok: false, error: w.error || 'Could not create the meeting.' }
  await putIndex(m)
  return { ok: true, meeting: m, existed: false }
}

export type MeetingSave = { ok: true; meeting: Meeting } | { ok: false; conflict: true; meeting: Meeting } | { ok: false; conflict?: false; error: string; status?: number }

/** Save a meeting as `next`, built on revision `rev`, by `who` (lib/weekly-meeting-rules mergeMeetingEdit says what they may change). */
export async function saveMeetingDoc(id: string, next: any, rev: number, who: { email: string; admin: boolean }): Promise<MeetingSave> {
  const nowIso = new Date().toISOString()
  const cur = await getMeeting(id, nowIso)
  if (!cur) return { ok: false, error: 'That meeting no longer exists.', status: 404 }
  if (cur.rev !== rev) return { ok: false, conflict: true, meeting: cur }
  const asked = cleanMeeting({ ...(next && typeof next === 'object' ? next : {}), id: cur.id, from: cur.from }, nowIso)
  if (!asked) return { ok: false, error: 'Nothing to save.', status: 400 }
  const m: Meeting = { ...mergeMeetingEdit(cur, asked, who), rev: cur.rev + 1, updatedAt: nowIso, updatedBy: who.email || null }
  const w = await setSetting(wmKey(cur.id), m, who.email)
  if (!w.ok) return { ok: false, error: w.error || 'Could not save.' }
  await putIndex(m)
  return { ok: true, meeting: m }
}

export async function deleteMeeting(id: string): Promise<{ ok: boolean; error?: string }> {
  const m = await getMeeting(id)
  if (!m) return { ok: true }
  const { error } = await supabaseAdmin().from('app_settings').delete().eq('key', wmKey(m.id))
  if (error) return { ok: false, error: error.message }
  await putIndex(null, m.id)
  return { ok: true }
}
