// LOST & FOUND — THE SLACK NOTE WHEN A GUEST PAYS (Jon, 2026-12-17: "once they mark it complete it creates a Breezeway
// task assigned for the following Tuesday for them to deliver, with a Slack message and a line in the brief").
// One note per paid item, queued through agent_ops slack_post (the Eve bot, never Jon's account; how-to in
// coordination/slack-post-howto.md). It replies under the item's own Slack post when the item came from the
// lost-and-found channel (thread replies are not held by quiet hours or the daily cap); otherwise a top-level post
// in that channel, outside 8 PM to 7 AM ET. No money, phone, email, address or link: the runner refuses those, and
// the Breezeway task holds the details. The task id rides as a done-check ref, so a delivery already done is not posted.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { readState } from './lost-found-slack'
import { paidNoteText } from './lost-found-note-text'

const str = (v: any): string => typeof v === 'string' ? v : (v == null ? '' : String(v))

export async function paidSlackNote(item: any, task: { date: string; assignedTo: string[] }): Promise<{ queued: boolean; why: string }> {
  const st = await readState()
  if (!st.channelId) return { queued: false, why: 'no lost-and-found Slack channel set' }
  const ts = str(item.slack_ts)
  const threadTs = /^\d{9,11}\.\d{1,8}$/.test(ts) ? ts : ''
  if (!threadTs) {
    const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date()))
    if (h >= 20 || h < 7) return { queued: false, why: 'quiet hours (8 PM to 7 AM); the Monday and Tuesday brief carries it' }
  }
  const n = paidNoteText({ item: str(item.item), unit: str(item.unit), guest: str(item.guest_name), date: task.date, people: task.assignedTo })
  const args: Record<string, any> = { channel: st.channelId, text: n.text, refs: [{ kind: 'bz_task', id: str(item.breezeway_task_id), lines: n.lines }] }
  if (threadTs) args.thread_ts = threadTs
  const { error } = await supabaseAdmin().from('agent_ops').insert({ op: 'slack_post', dry: false, requested_by: 'lost-found', args })
  return error ? { queued: false, why: 'queue failed' } : { queued: true, why: '' }
}
