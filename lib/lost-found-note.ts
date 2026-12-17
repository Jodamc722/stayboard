// LOST & FOUND — THE SLACK NOTE WHEN A GUEST PAYS (Jon, 2026-12-17: "once they mark it complete it creates a Breezeway
// task assigned for the following Tuesday for them to deliver, with a Slack message and a line in the brief").
// One note per paid item, queued through agent_ops slack_post (the Eve bot, never Jon's account; how-to in
// coordination/slack-post-howto.md). It replies under the item's own Slack post when the item came from the
// lost-and-found channel, and ONLY there (Vic 12-17: thread reply only, under the item's own post); an item logged by
// hand gets no Slack note and is carried by the Monday/Tuesday brief line. No money, phone, email, address or link: the runner refuses those, and
// the Breezeway task holds the details. The task id rides as a done-check ref, so a delivery already done is not posted.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { readState } from './lost-found-slack'
import { paidNoteText, ownPost } from './lost-found-note-text'

const str = (v: any): string => typeof v === 'string' ? v : (v == null ? '' : String(v))

export async function paidSlackNote(item: any, task: { date: string; assignedTo: string[] }): Promise<{ queued: boolean; why: string }> {
  const own = ownPost(item)
  if (!own) return { queued: false, why: 'logged by hand, no Slack post to reply under; the Monday and Tuesday brief carries it' }
  const st = await readState()
  if (!st.channelId) return { queued: false, why: 'no lost-and-found Slack channel is set' }
  if (st.channelId !== own.channel) return { queued: false, why: 'its Slack post is not in the lost-and-found channel' }
  const n = paidNoteText({ item: str(item.item), unit: str(item.unit), guest: str(item.guest_name), date: task.date, people: task.assignedTo })
  const args: Record<string, any> = { channel: own.channel, thread_ts: own.ts, text: n.text, refs: [{ kind: 'bz_task', id: str(item.breezeway_task_id), lines: n.lines }] }
  const { error } = await supabaseAdmin().from('agent_ops').insert({ op: 'slack_post', dry: false, requested_by: 'lost-found', args })
  return error ? { queued: false, why: 'queue failed' } : { queued: true, why: '' }
}
