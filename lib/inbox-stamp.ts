// THE INBOX VERSION STAMP (inbox plan, Phase 0, 2026-12-09). Every open /inbox re-read the whole inbox every 10
// seconds with instant mode on (loadInbox: ~10 queries) just to learn that nothing had changed. Now whatever changes
// the inbox bumps one app_settings row (the Guesty webhook, the guest-comms cron, a live pull that moved a thread,
// a thread mark, the phone webhook). The page's 10-second check reads that one row and asks for the full inbox
// only when it moved. The page still does a full read on its slower timer, so a change that no writer bumps
// shows within two minutes, as before.
import 'server-only'
import { getSettingFresh, setSetting } from './app-settings'

const KEY = 'inbox_stamp'

export async function bumpInbox(by: string): Promise<void> {
  try { await setSetting(KEY, `${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`, by) } catch { /* never in the way of the write it follows */ }
}
export async function readInboxStamp(): Promise<string> {
  return String(await getSettingFresh<string | null>(KEY, null).catch(() => null) || '')
}
