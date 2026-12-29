// The DM half of the door-code nudge (rules and the why: lib/eve/code-nudge-rules.ts). Server only.
import 'server-only'
import { slackGet, postToChannel } from '@/lib/slack'
import { getSetting, getSettingFresh, setSetting } from '@/lib/app-settings'
import { recordRun } from '@/lib/automation-runs'
import { openDm } from './door-code-dm'
import { inNudgeRoom, isCodeRequest, looksLikeCodeReply, dmAllowed, DM_LINE, DEFAULT_NUDGE_ROOMS } from './code-nudge-rules'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
/** Switch: app_settings code_nudge = { on: true }. OFF until merged and turned on under Jon's card (Vic 12-23). */
export async function nudgeOn(): Promise<boolean> { const s = await getSetting<any>('code_nudge', {}); return !!(s && s.on === true) }
/** The rooms: app_settings code_nudge_channels (array of channel ids), else the ops-room defaults. */
export async function nudgeRooms(): Promise<string[]> {
  const v = await getSetting<any>('code_nudge_channels', null)
  return Array.isArray(v) && v.length ? v.map(String) : DEFAULT_NUDGE_ROOMS.map(r => r.id)
}

/** A person message in an ops room: if it looks like a posted code, DM its poster the reminder (once a day). Never throws. */
export async function maybeNudgeCodeReply(ev: any): Promise<void> {
  try {
    const channel = String(ev?.channel || ''), user = String(ev?.user || ''), text = String(ev?.text || '')
    if (!/^[UW][A-Z0-9]+$/.test(user) || ev.subtype || ev.bot_id || !/\d/.test(text)) return
    if (!(await nudgeOn()) || !inNudgeRoom(channel, await nudgeRooms())) return
    let parentIsRequest = false
    if (ev.thread_ts && String(ev.thread_ts) !== String(ev.ts)) {
      const t = await slackGet('conversations.replies', { channel, ts: String(ev.thread_ts), limit: '30' }).catch(() => null as any)
      const msgs: any[] = (t && t.ok && t.messages) || []
      const idx = msgs.findIndex(m => String(m.ts) === String(ev.ts))
      const before = (idx > 0 ? msgs.slice(0, idx) : msgs).slice(-3)
      parentIsRequest = before.some(m => isCodeRequest(String(m.text || '')))
    }
    if (!looksLikeCodeReply(text, parentIsRequest)) return
    const store = await getSettingFresh<any>('code_nudge_dm', null)
    const gate = dmAllowed(store, user, todayET())
    if (!gate.ok) { await recordRun({ name: 'code-nudge', ok: true, itemCount: 0, detail: { rule: 'dm', channel, ts: String(ev.ts || ''), user, outcome: 'already reminded today' } }); return }
    await setSetting('code_nudge_dm', gate.next, 'eve-code-nudge')
    const dm = await openDm(user)
    const r = dm.ok && dm.channel ? await postToChannel(dm.channel, DM_LINE, undefined, { unlabeled: true }) : { ok: false, error: dm.error }
    await recordRun({ name: 'code-nudge', ok: !!r.ok, itemCount: r.ok ? 1 : 0, detail: { rule: 'dm', channel, ts: String(ev.ts || ''), user }, error: r.ok ? null : 'DM failed: ' + String((r as any).error || 'unknown') })
  } catch (e: any) { console.error('[code-nudge]', String(e?.message || e).slice(0, 200)) }
}
