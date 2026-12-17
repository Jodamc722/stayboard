// RED-ONLY PING (restart plan, Jon 2026-12-17: Dana's daily data check and Vic's daily automation audit become
// "alerts that ping only on red"). After the nightly self-audit, each NEWLY opened critical finding becomes one
// agent desk event (kind 'alert') on the owning agent's desk (lib/eve/cron-failures deskAgentFor), linking to
// /system-health. Nothing in Slack, nothing to Jon: the desk feed is where FYIs go (quiet plan 12-14). A finding
// that stays open does not ping again; it is still on /system-health.
// THE SWITCH: app_settings audit_red_ping { on, max }. Ships OFF.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSetting } from '@/lib/app-settings'
import { mergeRedPing, redPingEvents } from './cron-failures'
import { cleanText } from '@/lib/api-v1-text'
import { noCodes } from '@/lib/briefs/field-recap'

const scrub = (s: string) => noCodes(cleanText(s) ?? '')

export const RED_PING_KEY = 'audit_red_ping'
const APP = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')

export async function redPing(opened: any[], opts: { dry?: boolean } = {}): Promise<{ on: boolean; events: number; written: number; error?: string; preview?: any[] }> {
  const st = mergeRedPing(await getSetting<any>(RED_PING_KEY, null).catch(() => null))
  const events = redPingEvents(Array.isArray(opened) ? opened : [], st.max, APP() + '/system-health', scrub)
  if (opts.dry) return { on: st.on, events: events.length, written: 0, preview: events }
  if (!st.on || !events.length) return { on: st.on, events: events.length, written: 0 }
  const { error } = await supabaseAdmin().from('agent_desk_events').insert(events)
  return error ? { on: true, events: events.length, written: 0, error: String(error.message || error).slice(0, 200) } : { on: true, events: events.length, written: events.length }
}
