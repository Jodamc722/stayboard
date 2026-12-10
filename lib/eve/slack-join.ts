// Runner for lib/eve/slack-join-rules.ts: lists the workspace's channels (with creator and shared flags,
// which the cached directory does not carry) and joins the approved ones. Joining changes nothing else:
// slack-watch reads its own configured list, Eve answers only @-mentions outside her own room, and the
// vendor / CS room lists come from routing config, never from membership.
import 'server-only'
import { slackGet, slackApi } from '@/lib/slack'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { joinConfig, planJoins, approvedJoins, type ChannelInfo, type Plan, type JoinConfig } from './slack-join-rules'

export const JOIN_KEY = 'eve_slack_join'
const NAMES: Record<string, string> = { U01M7TQ8ACF: 'Laura English', U01N1ABRFG9: 'Eric E' }

export async function readJoinConfig(): Promise<JoinConfig> {
  return joinConfig(await getSettingFresh<any>(JOIN_KEY, null))
}

export async function listAllChannels(): Promise<{ ok: boolean; error?: string; channels: ChannelInfo[] }> {
  const out: ChannelInfo[] = []
  let cursor = ''
  for (let page = 0; page < 30; page++) {
    const params: Record<string, string> = { limit: '200', exclude_archived: 'true', types: 'public_channel,private_channel' }
    if (cursor) params.cursor = cursor
    const j = await slackGet('conversations.list', params)
    if (!j?.ok || !Array.isArray(j.channels)) return { ok: page > 0, error: j?.error || 'list_failed', channels: out }
    for (const c of j.channels) {
      if (!c?.id) continue
      out.push({
        id: String(c.id), name: String(c.name || ''), isPrivate: !!c.is_private, isMember: !!c.is_member,
        isArchived: !!c.is_archived, isShared: !!(c.is_shared || c.is_ext_shared || c.is_org_shared || c.is_pending_ext_shared),
        creator: c.creator ? String(c.creator) : undefined,
      })
    }
    cursor = j.response_metadata?.next_cursor || ''
    if (!cursor) break
  }
  return { ok: true, channels: out }
}

export async function joinPlan(): Promise<{ ok: boolean; error?: string; plan?: Plan; config: JoinConfig }> {
  const config = await readJoinConfig()
  const list = await listAllChannels()
  if (!list.ok) return { ok: false, error: list.error, config }
  return { ok: true, plan: planJoins(list.channels, config, NAMES), config }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** conversations.join is Slack tier 3 (~50/min): one every 1.3s, at most `max` per call. */
export async function runJoins(approvedIds: unknown, actor: string, max = 35) {
  const p = await joinPlan()
  if (!p.ok || !p.plan) return { ok: false, error: p.error || 'plan_failed', joined: [], failed: [], remaining: 0 }
  const todo = approvedJoins(p.plan, approvedIds)
  const joined: { id: string; name: string }[] = [], failed: { id: string; name: string; error: string }[] = []
  for (const c of todo.slice(0, max)) {
    const r = await slackApi('conversations.join', { channel: c.id })
    if (r?.ok) joined.push(c)
    else failed.push({ ...c, error: String(r?.error || 'failed') })
    if (r?.error === 'missing_scope') break
    await sleep(1300)
  }
  try {
    const prev = await getSettingFresh<any>(JOIN_KEY, null)
    const runs = Array.isArray(prev?.runs) ? prev.runs.slice(-19) : []
    runs.push({ at: new Date().toISOString(), by: actor, joined: joined.map(j => j.id), failed: failed.map(f => f.id + ':' + f.error) })
    await setSetting(JOIN_KEY, { ...p.config, ...(prev && typeof prev === 'object' ? prev : {}), runs }, actor)
  } catch { /* the log is best-effort; Slack membership is the truth */ }
  return { ok: true, joined, failed, remaining: Math.max(0, todo.length - joined.length - failed.length) }
}
