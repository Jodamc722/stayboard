// THE WEEKLY MEETING — what the page keeps (rules and the reason for the page: lib/weekly-meeting-rules.ts).
// One saved page in app_settings 'weekly_meeting': the bills to go over, the standing topics and the action items.
// They carry from Monday to Monday by themselves; only the numbers are per week, and those are read live from the
// boards that own them. A save built on an older copy is refused, so two people editing never lose a line silently.
import 'server-only'
import { getSettingFresh, setSetting } from './app-settings'
import { cleanDoc, type MeetingDoc } from './weekly-meeting-rules'

export const WEEKLY_MEETING_KEY = 'weekly_meeting'

export async function loadMeeting(nowIso = new Date().toISOString()): Promise<MeetingDoc> {
  return cleanDoc(await getSettingFresh<any>(WEEKLY_MEETING_KEY, null), nowIso)
}

export type SaveResult = { ok: true; doc: MeetingDoc } | { ok: false; conflict: true; doc: MeetingDoc } | { ok: false; conflict?: false; error: string }

/** Save the page as `next`, which the browser built on revision `rev`. */
export async function saveMeeting(next: any, rev: number, by: string, nowIso = new Date().toISOString()): Promise<SaveResult> {
  const cur = await loadMeeting(nowIso)
  if (cur.rev !== rev) return { ok: false, conflict: true, doc: cur }
  const doc: MeetingDoc = { ...cleanDoc({ ...(next && typeof next === 'object' ? next : {}), topics: Array.isArray(next?.topics) ? next.topics : [] }, nowIso), rev: cur.rev + 1, updatedAt: nowIso, updatedBy: by || null }
  const w = await setSetting(WEEKLY_MEETING_KEY, doc, by)
  return w.ok ? { ok: true, doc } : { ok: false, error: w.error || 'Could not save.' }
}
