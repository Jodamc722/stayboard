// AGENT MODE — the switch and the fence.
//
// Jon, 2026-09-18: "How do we make Eve agentic? Need a turn-on button for agent mode and an off
// button as well. Also need to set parameters for her."
//
// WHAT THIS IS. Every path where Eve does something OUTSIDE her own notebook — posts in Slack, pings
// Telegram, releases a door code, files a task — asks this file first. One master switch (OFF means
// she observes and drafts and nothing leaves the app), then one autonomy RUNG per kind of action:
//
//   0 observe   — she notes it in her log and does nothing
//   1 draft     — she writes it down (eve_actions kind 'draft') for a person to pick up
//   2 propose   — she files it for approval and asks (Telegram / Slack); a person taps yes
//   3 act       — she does it inside the fence, and it is reversible
//   4 act+report — she does it and only reports the exceptions
//
// Some rungs are welded shut. Money, anything a guest experiences directly, door codes, writes into
// Guesty and calendar blocks never go above 2 — the UI cannot raise them and this file clamps them
// even if the stored JSON says otherwise. "Money and anything a guest can't un-experience stay at
// rung 2."
//
// WHEN SHE IS NOT ALLOWED, SHE STEPS DOWN A RUNG rather than failing: an act becomes a proposal, a
// proposal becomes a draft, a draft becomes a log line. The caller reads `mode` and does the
// smaller thing. Every decision — allowed or not — is one row in eve_agent_log, so "why didn't she
// post that" is a query, not a debate.
//
// QUIET HOURS DEFER, THEY DO NOT PROPOSE (2026-09-21). For three mornings the Slack watch ran at
// 5:22am ET, inside quiet hours, and each digest and "affects a guest today" post was turned into a
// PROPOSAL — and the proposal's own notification was gated by the telegram_ask rung, which was 0.
// Five posts sat in "waiting on a yes" that nobody was ever told about. Nothing reached Slack for
// three days. So now: an act inside quiet hours is DEFERRED — stored with `deferUntil` = the end of
// quiet hours and carried out then, no yes required, by flushDeferred() (called every 30 minutes
// from /api/sentiment/scan and from the eve-ask cron). And the notification for a proposal is the
// approval channel itself: it goes to the approvers whenever agent mode is on, whatever the
// telegram_ask rung says; in quiet hours it is deferred to the morning, never dropped.
//
// THE KILL PATH. `enabled:false` must stop everything within one request, so the setting is read
// FRESH here (app_settings has a 60s cache; this bypasses it on purpose). A stale "on" for a minute
// after Jon hits OFF is the one latency this design refuses to have.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { isSuperadmin } from '@/lib/access'
import { setSetting } from '@/lib/app-settings'
import { todayET, pageRows } from './ctx'
// THE RULES THEMSELVES live in ./agent-rules — a file with no imports, so each one is tested with
// plain values (lib/eve/__tests__/agent-rules.test.mjs). This file reads the switch, the counters and
// the ledger, asks those rules, and does the talking. Everything this file used to export from here
// is still exported from here.
import {
  ACTION_LIMITS, clampRung, modeOf, tierOf, mayApprove, etOffsetMinutes, inQuietHours, inPostWindow, nextPostWindowOpen, POST_WINDOW_ET,
  quietHoursEnd, countersFor, bumpCounters, effectiveAiCap, gateStart, gateMoney, gateNeedsCounters, gateNeedsSpend, gateBudgets, gateQuiet,
  normalizePeople, personRuleOf, mayAsk, countsAsRequest, etDayStart, lower,
  type ActionType, type Rung, type Mode, type AgentCounters, type PeopleRules,
} from './agent-rules'
export { DESK_ACTIONS, tierOf, mayApprove, mayAsk, personRuleOf, PERSON_ACTIONS, PERSON_GROUPS, modeOf, inQuietHours, quietHoursEnd, nextPostWindowOpen, effectiveAiCap, NEEDS_HUMAN, ACTION_LIMITS } from './agent-rules'
export type { ActionType, Rung, Mode, Tier, AgentCounters, PersonRule, PeopleRules } from './agent-rules'

export const AGENT_KEY = 'eve_agent'
export const AGENT_COUNTERS_KEY = 'eve_agent_counters'
export const OWNER = 'jon@stay-hospitality.com'

// ---- The action inventory ------------------------------------------------------------------------

// ActionType, Rung and Mode are defined in ./agent-rules (re-exported above).

/** The wiring for a recommended, safe day-one setup — the "Recommended setup" button. */
export const RECOMMENDED_RUNGS: Partial<Record<ActionType, Rung>> = {
  slack_post: 3, telegram_ask: 2, email_draft: 2, recommendation: 1, memory_rule: 1, task_note: 2, task_create: 2,
}
export function recommendedRungs(): Record<ActionType, Rung> {
  const out: any = {}
  for (const a of ACTIONS) out[a.key] = RECOMMENDED_RUNGS[a.key] ?? Math.min(2, a.cap)
  return out
}

export type ActionDef = {
  key: ActionType
  label: string
  what: string
  /** Default rung when agent mode is switched on. From ./agent-rules ACTION_LIMITS. */
  def: Rung
  /** Hard ceiling. The UI shows a lock above it and this file clamps to it. From ./agent-rules ACTION_LIMITS. */
  cap: Rung
  /** Where in the code this gate is enforced — shown in the UI so nobody has to guess. */
  wiredAt: string[]
}

export const ACTIONS: ActionDef[] = [
  { key: 'slack_post', label: 'Post in Slack', what: 'Nudges in a thread, the urgent-today post, the morning roll-up in #vr-eve, door-code approval posts.', ...ACTION_LIMITS.slack_post,
    wiredAt: ['lib/eve/slack-watch.ts (nudge)', 'lib/eve/on-watch.ts', 'lib/eve/ccs-desk.ts (handoff, escalation)', 'lib/eve/morning.ts', 'lib/eve/approvals.ts postDoorCodeApproval'] },
  { key: 'telegram_ask', label: 'Ask on Telegram', what: 'The morning ask (findings, questions), proposals waiting on a yes, approved questions to Ralphbot.', ...ACTION_LIMITS.telegram_ask,
    wiredAt: ['lib/eve/ask.ts deliverOne', 'lib/eve/ralph.ts sendApproved', 'lib/eve/agent-mode.ts proposeAction'] },
  { key: 'email_draft', label: 'Draft an email', what: 'A Gmail draft in a connected mailbox. Nobody receives it until a person sends it.', ...ACTION_LIMITS.email_draft, wiredAt: ['lib/eve/executors.ts email_draft', 'lib/eve/watches.ts channel_broken, stock_low'] },
  { key: 'email_send', label: 'Send an email', what: 'An email leaving the company. Permanently propose-only, and the executor is not enabled.', ...ACTION_LIMITS.email_send, wiredAt: [] },
  { key: 'guest_reply_draft', label: 'Draft a guest reply', what: 'A reply saved on the thread (/inbox) and in Command Center → Decide with Send / Discard. Not sent.', ...ACTION_LIMITS.guest_reply_draft, wiredAt: ['lib/eve/executors.ts guest_reply_draft', 'lib/eve/watches.ts guest_unanswered_1h, bad_review_in'] },
  { key: 'guest_reply_send', label: 'Message a guest', what: 'A message the guest actually receives (Guesty send-message). Permanently propose-only: only a Send button or a Telegram yes runs it.', ...ACTION_LIMITS.guest_reply_send, wiredAt: ['lib/eve/executors.ts guest_reply_send', 'app/api/eve/guest-drafts send'] },
  // PILOT ONE (Jon, 2026-10-10): "ok to send simple guest messages like work completed, requests
  // permission to enter … never sends code without approval". A NOTICE is a fixed template rendered
  // from the glitch/task — "the AC issue has been taken care of", "our maintenance team would like to
  // stop by today" — never model text, never a number that could be a code (lib/eve/guest-notices.ts
  // refuses the send otherwise). Free-form replies stay guest_reply_send, welded at propose.
  { key: 'guest_notice_send', label: 'Send a simple guest notice', what: 'A templated note the guest receives — work completed, permission to enter. No free text, no codes. Pilot buildings act; elsewhere it is proposed.', ...ACTION_LIMITS.guest_notice_send, wiredAt: ['lib/eve/executors.ts guest_notice_send', 'lib/eve/on-watch.ts D/F fixed, G entry request'] },
  // THE ONE STANDING EXEMPTION — PREVENTATIVE MAINTENANCE ON "AUTO" (documented 2026-11-10). A cadence
  // set to auto on Users & admin → Settings → Cadences creates its Breezeway task by calling the
  // task_create executor directly (lib/pm-recurrence.ts), without asking this fence: it runs whatever
  // the rung below says and whether agent mode is on or off. That is deliberate. Those tasks are
  // governed by their own switch (the cadence's mode — "suggest" cadences DO come through
  // agentAllowed) and their own daily cap (pm-recurrence capLeftToday), and each one is still written
  // to eve_agent_log and counted in today's actions. To stop them, set the cadence to suggest or off;
  // the agent switch does not.
  { key: 'task_create', label: 'Create a task', what: 'A new Breezeway task.', ...ACTION_LIMITS.task_create, wiredAt: ['lib/eve/executors.ts task_create', 'lib/eve/core.ts propose_action', 'lib/eve/watches.ts big_arrival_uninspected, bad_review_in, glitch_overdue'] },
  { key: 'task_assign', label: 'Assign a task', what: 'Put a task on somebody\'s board.', ...ACTION_LIMITS.task_assign, wiredAt: ['lib/eve/executors.ts task_assign', 'lib/eve/watches.ts clean_late'] },
  { key: 'task_note', label: 'Note on a task', what: 'A comment on an existing Breezeway task.', ...ACTION_LIMITS.task_note, wiredAt: ['lib/eve/executors.ts task_note', 'lib/eve/watches.ts no_show_risk'] },
  { key: 'task_cancel', label: 'Cancel a task', what: 'Cancel a Breezeway task (never a departure clean — those belong to the scheduler). Permanently propose-only: a person says yes to every cancellation.', ...ACTION_LIMITS.task_cancel, wiredAt: ['lib/eve/executors.ts task_cancel'] },
  { key: 'door_code_release', label: 'Release a door code', what: 'Hand a code to a person. Permanently propose-only; a person set to Direct is their own approver.', ...ACTION_LIMITS.door_code_release,
    wiredAt: ['lib/eve/core.ts door_code_check'] },
  { key: 'guesty_write', label: 'Write to Guesty', what: 'Reservation notes, custom fields. Permanently propose-only.', ...ACTION_LIMITS.guesty_write, wiredAt: ['lib/eve/executors.ts guesty_write'] },
  // SWITCHED OFF FOR GOOD (Jon, 2026-09-23: "make sure calendar blocks are not possible"). Cap 0: no
  // setting can raise it, propose_action refuses it, and the executor refuses it even with a yes.
  { key: 'calendar_block', label: 'Block a calendar', what: 'Switched off: Eve never blocks or unblocks a calendar. A person does it on the Schedule page.', ...ACTION_LIMITS.calendar_block, wiredAt: ['lib/eve/executors.ts calendar_block (refuses)'] },
  { key: 'recommendation', label: 'Log a recommendation', what: 'Her ledger — graded later, changes nothing until accepted.', ...ACTION_LIMITS.recommendation,
    wiredAt: ['lib/eve/core.ts recommend', 'lib/eve/review.ts plans'] },
  { key: 'memory_rule', label: 'Write a memory', what: 'Her own notebook. At 0 she stops learning on her own; Jon can still teach her.', ...ACTION_LIMITS.memory_rule,
    wiredAt: ['lib/eve/core.ts remember', 'lib/eve/slack-watch.ts facts', 'lib/eve/run.ts auto-capture'] },
]
export const ACTION_KEYS = ACTIONS.map(a => a.key)

// TWO TIERS OF YES — DESK_ACTIONS, tierOf and mayApprove are in ./agent-rules (re-exported above).

export const RUNG_MEANING: Record<Rung, string> = {
  0: 'Observe — she notes it and does nothing.',
  1: 'Draft — she writes it down for a person to pick up.',
  2: 'Propose — she files it and asks; a person taps yes.',
  3: 'Act — she does it inside the fence; it can be undone.',
  4: 'Act and report — she does it and only tells you about exceptions.',
}

/** What the effective rung means for a person: the column next to each action in the panel. */
export type Stance = 'Observes' | 'Drafts only' | 'Needs your approval' | 'Acts on her own'
export function stanceOf(action: ActionType, rung: Rung, enabled: boolean): Stance {
  const def = ACTIONS.find(a => a.key === action)
  const r = clampRung(rung, def ? def.cap : 2)
  const internal = !!def && def.cap <= 1
  if (!enabled && !internal) return r >= 1 ? 'Drafts only' : 'Observes'
  if (r >= 3) return 'Acts on her own'
  if (r === 2) return 'Needs your approval'
  if (r === 1) return 'Drafts only'
  return 'Observes'
}

// ---- Settings ------------------------------------------------------------------------------------

export type AgentSettings = {
  enabled: boolean
  rungs: Record<ActionType, Rung>
  budgets: { asksPerDay: number; actionsPerDay: number; aiUsdPerDay: number; moneyCeilingUsd: number }
  quietHours: { start: string; end: string; tz: string }
  approvers: string[]
  /** Desk-tier asks (tasks, guest drafts and sends — no money) may be approved by any team member. Default on. */
  deskApprovals: boolean
  channels: { telegram: boolean; slack: boolean; email: boolean }
  /**
   * PILOT ONE (Jon, 2026-10-10: "turn on agentic mode to actually do things but keep a small test —
   * Rustic only"). Inside the pilot buildings the listed actions ACT (rung 4) instead of asking; every
   * other building keeps the rungs above. Budgets, quiet hours, the said-registry and the room caps
   * still apply to a pilot act, and each one is tagged "Pilot One" on the agent log.
   */
  pilot: { name: string; enabled: boolean; mode: 'off' | 'sandbox' | 'live'; buildings: string[]; acts: ActionType[] }
  /**
   * PILOT TWO — the scheduler (Jon, 2026-10-10): cleans and field tasks assigned by importance and team
   * member (lib/eve/pilot-two.ts). Owns task_assign. Sandbox writes the whole plan down; live assigns in
   * the pilot buildings. Cleans go live only with assignCleans on AND the shadow scheduler ready.
   */
  pilotTwo: { name: string; mode: 'off' | 'sandbox' | 'live'; buildings: string[]; assignTasks: boolean; assignCleans: boolean }
  /**
   * TEAM LIMITS (Jon, 2026-12-12: "how do I set limitations on certain activities by certain team members
   * with the agents?"). Keyed by login email: what each person may ASK her for, what they may APPROVE,
   * and how many requests a day. Nobody listed = today's behaviour. The rules are ./agent-rules mayAsk /
   * mayApprove; applyPersonLimit below and requestDoorCode enforce the asking side.
   */
  people: PeopleRules
  updatedBy?: string | null
  updatedAt?: string | null
}
export const PILOT_DEFAULT: AgentSettings['pilot'] = { name: 'Pilot One', enabled: false, mode: 'off', buildings: ['Rustic'], acts: ['task_note', 'task_create', 'guest_notice_send'] }
/** Actions a pilot may ever make act: never money, Guesty writes, door codes, cancellations or free-form guest replies. */
export const PILOT_ALLOWED: ActionType[] = ['task_note', 'task_create', 'guest_notice_send', 'slack_post', 'email_draft', 'guest_reply_draft']
export const PILOT_TWO_DEFAULT: AgentSettings['pilotTwo'] = { name: 'Pilot Two', mode: 'off', buildings: ['Rustic'], assignTasks: true, assignCleans: false }

// aiUsdPerDay IS A CEILING ON HER OWN TASKS, NOT A SEPARATE ALLOWANCE (2026-11-10). Every AI call in the
// app stops at the app-wide daily cap first (Settings → AI models, lib/ai-budget — $9 by default), so a
// 15 here could never be reached. The number that is enforced is the smaller of the two (aiCapToday →
// ./agent-rules effectiveAiCap): past it she stops acting on her own and proposes instead. To make this
// field bite on its own, set it BELOW the app-wide daily total; 0 switches it off.
const DEFAULT_BUDGETS = { asksPerDay: 6, actionsPerDay: 40, aiUsdPerDay: 15, moneyCeilingUsd: 0 }
const DEFAULT_QUIET = { start: '22:00', end: '07:00', tz: 'America/New_York' }

export function defaultRungs(): Record<ActionType, Rung> {
  const out: any = {}
  for (const a of ACTIONS) out[a.key] = a.def
  return out
}

/** Normalise whatever is stored into a complete, clamped settings object. */
export function normalizeAgentSettings(raw: any): AgentSettings {
  const r = raw && typeof raw === 'object' ? raw : {}
  const rungs: any = defaultRungs()
  const stored = r.rungs && typeof r.rungs === 'object' ? r.rungs : {}
  for (const a of ACTIONS) if (stored[a.key] != null) rungs[a.key] = clampRung(stored[a.key], a.cap)
  const b = r.budgets && typeof r.budgets === 'object' ? r.budgets : {}
  const num = (v: any, d: number, max: number) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : d }
  const q = r.quietHours && typeof r.quietHours === 'object' ? r.quietHours : {}
  const hhmm = (v: any, d: string) => (/^\d{1,2}:\d{2}$/.test(String(v || '')) ? String(v) : d)
  const ch = r.channels && typeof r.channels === 'object' ? r.channels : {}
  const approvers = Array.isArray(r.approvers) ? r.approvers.map((e: any) => String(e).toLowerCase().trim()).filter((e: string) => /@/.test(e)) : []
  return {
    enabled: r.enabled === true,
    rungs,
    budgets: {
      asksPerDay: num(b.asksPerDay, DEFAULT_BUDGETS.asksPerDay, 200),
      actionsPerDay: num(b.actionsPerDay, DEFAULT_BUDGETS.actionsPerDay, 2000),
      aiUsdPerDay: num(b.aiUsdPerDay, DEFAULT_BUDGETS.aiUsdPerDay, 10000),
      moneyCeilingUsd: num(b.moneyCeilingUsd, DEFAULT_BUDGETS.moneyCeilingUsd, 1_000_000),
    },
    quietHours: { start: hhmm(q.start, DEFAULT_QUIET.start), end: hhmm(q.end, DEFAULT_QUIET.end), tz: String(q.tz || DEFAULT_QUIET.tz) },
    approvers: approvers.length ? approvers : [OWNER],
    deskApprovals: r.deskApprovals !== false,
    channels: { telegram: ch.telegram !== false, slack: ch.slack !== false, email: ch.email === true },
    pilot: (() => {
      const pl = r.pilot && typeof r.pilot === 'object' ? r.pilot : {}
      const buildings = Array.isArray(pl.buildings) ? pl.buildings.map((b: any) => String(b || '').trim()).filter(Boolean).slice(0, 12) : PILOT_DEFAULT.buildings.slice()
      const acts = Array.isArray(pl.acts) ? pl.acts.map((a: any) => String(a)).filter((a: string) => (PILOT_ALLOWED as string[]).includes(a)) as ActionType[] : PILOT_DEFAULT.acts.slice()
      // mode is the switch (Jon, 2026-10-10: "don't turn it on, build a pilot mode so I can turn on, and
      // maybe a sandbox where it shows everything it would do"). enabled = live.
      const mode: 'off' | 'sandbox' | 'live' = pl.mode === 'live' || pl.mode === 'sandbox' ? pl.mode : (pl.enabled === true ? 'live' : 'off')
      return { name: String(pl.name || PILOT_DEFAULT.name).slice(0, 40), enabled: mode === 'live' && buildings.length > 0, mode: buildings.length ? mode : 'off', buildings, acts }
    })(),
    pilotTwo: (() => {
      const pl = r.pilotTwo && typeof r.pilotTwo === 'object' ? r.pilotTwo : {}
      const buildings = Array.isArray(pl.buildings) ? pl.buildings.map((b: any) => String(b || '').trim()).filter(Boolean).slice(0, 12) : PILOT_TWO_DEFAULT.buildings.slice()
      const mode: 'off' | 'sandbox' | 'live' = pl.mode === 'live' || pl.mode === 'sandbox' ? pl.mode : 'off'
      // Live needs a building list; the sandbox may watch the whole portfolio (empty list = everywhere).
      return { name: String(pl.name || PILOT_TWO_DEFAULT.name).slice(0, 40), mode: mode === 'live' && !buildings.length ? 'off' : mode, buildings, assignTasks: pl.assignTasks !== false, assignCleans: pl.assignCleans === true }
    })(),
    people: normalizePeople(r.people),
    updatedBy: r.updatedBy || null,
    updatedAt: r.updatedAt || null,
  }
}

/**
 * READ FRESH, ON PURPOSE. lib/app-settings caches for a minute, which is right for presets and
 * wrong for a kill switch. This is one indexed read per acting decision; the acting paths are
 * rare and slow anyway (they talk to Slack or Telegram), so the cost is invisible.
 */
export async function getAgentSettings(): Promise<AgentSettings> {
  try {
    const { data } = await supabaseAdmin().from('app_settings').select('value').eq('key', AGENT_KEY).limit(1)
    const raw = Array.isArray(data) && data[0] ? (data[0] as any).value : null
    let parsed: any = null
    if (raw && typeof raw === 'object') parsed = raw
    else if (typeof raw === 'string' && raw) { try { parsed = JSON.parse(raw) } catch { parsed = null } }
    return normalizeAgentSettings(parsed)
  } catch { return normalizeAgentSettings(null) }   // fail CLOSED: no row, no read → OFF
}

export async function saveAgentSettings(patch: any, by: string): Promise<{ ok: boolean; settings: AgentSettings; error?: string }> {
  const current = await getAgentSettings()
  const merged = normalizeAgentSettings({
    ...current,
    ...(patch && typeof patch === 'object' ? patch : {}),
    rungs: { ...current.rungs, ...(patch?.rungs && typeof patch.rungs === 'object' ? patch.rungs : {}) },
    budgets: { ...current.budgets, ...(patch?.budgets && typeof patch.budgets === 'object' ? patch.budgets : {}) },
    quietHours: { ...current.quietHours, ...(patch?.quietHours && typeof patch.quietHours === 'object' ? patch.quietHours : {}) },
    channels: { ...current.channels, ...(patch?.channels && typeof patch.channels === 'object' ? patch.channels : {}) },
    pilot: { ...current.pilot, ...(patch?.pilot && typeof patch.pilot === 'object' ? patch.pilot : {}) },
    pilotTwo: { ...current.pilotTwo, ...(patch?.pilotTwo && typeof patch.pilotTwo === 'object' ? patch.pilotTwo : {}) },
  })
  merged.updatedBy = by
  merged.updatedAt = new Date().toISOString()
  const res = await setSetting(AGENT_KEY, merged, by)
  if (!res.ok) return { ok: false, settings: current, error: res.error }
  await logAgent({ action: 'memory_rule', rung: 0, allowed: true, mode: 'observe', reason: `settings changed: ${current.enabled === merged.enabled ? 'parameters' : merged.enabled ? 'AGENT MODE ON' : 'AGENT MODE OFF'}`, summary: JSON.stringify({ enabled: merged.enabled, rungs: merged.rungs, budgets: merged.budgets, limitedPeople: Object.keys(merged.people || {}).length }).slice(0, 400), by: 'chat', actor: by })
  return { ok: true, settings: merged }
}

// ---- Counters (per ET day) -----------------------------------------------------------------------

// AgentCounters is defined in ./agent-rules (re-exported above).

/** Today's counters with the row's own stamp — what a compare-and-swap write is conditional on. */
async function readCountersRow(): Promise<{ c: AgentCounters; stamp: string | null; exists: boolean; failed: boolean }> {
  const today = todayET()
  try {
    const { data, error } = await supabaseAdmin().from('app_settings').select('value,updated_at').eq('key', AGENT_COUNTERS_KEY).limit(1)
    if (error) return { c: countersFor(null, today), stamp: null, exists: false, failed: true }
    const row = Array.isArray(data) && data[0] ? (data[0] as any) : null
    return { c: countersFor(row ? row.value : null, today), stamp: row && row.updated_at ? String(row.updated_at) : null, exists: !!row, failed: false }
  } catch { return { c: countersFor(null, today), stamp: null, exists: false, failed: true } }
}
async function readCounters(): Promise<AgentCounters> {
  return (await readCountersRow()).c   // unreadable → a fresh day, as before
}

/**
 * ONE MORE ACTION OR ASK, WITHOUT LOSING SOMEBODY ELSE'S (2026-11-10). The counters are one JSON row in
 * app_settings, and the old write was read → add one → upsert: two crons finishing in the same second
 * both read 39, both wrote 40, and one action was never counted — so the daily caps under-counted
 * exactly when things were busiest, and a read that failed wrote the day back to zero.
 *
 * Now the write is a compare-and-swap on the row's own updated_at: it lands only if the row is still
 * the one that was read, and otherwise re-reads and tries again (six attempts, a short random pause
 * between). The stamp written is always later than the one read, so a write can never be mistaken
 * for the row it replaced. No migration: app_settings already carries updated_at. A read that fails
 * skips the attempt rather than writing zeros, and if every attempt loses, the count is skipped —
 * never overwritten.
 *
 * WHAT THIS DOES NOT DO: the cap is still CHECKED (agentAllowed) before the action and COUNTED after
 * it, so two crons that both read 39-of-40 at the same moment can both act. The overshoot is now at
 * most one per concurrent runner; it used to grow with every lost write.
 */
async function countAtomically(action: ActionType, countAs: 'action' | 'ask', by: string): Promise<boolean> {
  const db = supabaseAdmin()
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const cur = await readCountersRow()
      if (!cur.failed) {
        const next = bumpCounters(cur.c, action, countAs)
        const prevMs = cur.stamp ? Date.parse(cur.stamp) : NaN
        const nowMs = Date.now()
        const stamp = new Date(Number.isFinite(prevMs) && nowMs <= prevMs ? prevMs + 1 : nowMs).toISOString()
        const row = { value: JSON.stringify(next), updated_by: by || null, updated_at: stamp }
        if (!cur.exists) {
          // No row yet today-or-ever: the primary key makes the insert the swap — a second inserter fails and retries as an update.
          const { error } = await db.from('app_settings').insert({ key: AGENT_COUNTERS_KEY, ...row })
          if (!error) return true
        } else {
          const base = db.from('app_settings').update(row).eq('key', AGENT_COUNTERS_KEY)
          const { data, error } = await (cur.stamp ? base.eq('updated_at', cur.stamp) : base.is('updated_at', null)).select('key')
          if (!error && Array.isArray(data) && data.length > 0) return true
        }
      }
    } catch { /* try again */ }
    await new Promise(res => setTimeout(res, 20 + Math.floor(Math.random() * 60) * (attempt + 1)))
  }
  return false
}

/**
 * Every AI task Eve's own loop, watches and desks run — what the daily AI budget meters (2026-09-28
 * audit, F21). The old test was a prefix regex (eve…, learn, ops-focus) that missed the watch drafts
 * (guest-reply on Sonnet, review-reply on Opus), memory recall, translation, the learning probes, the
 * expectations desk and the Slack reader, so "over today's AI budget → no draft" never tripped on the
 * watches' own spend. The sentiment scan is its own job, Jon's call, and is not metered here.
 */
// 2026-11-10: the watch's drafts and the Monday expectations run bill under their scheduled twins now
// ('guest-reply-auto', 'expectations-auto' — lib/ai-budget-rules AUTO_TWIN), so both keys are listed and
// the meter reads what it read before. (Not metered here, as before: 'eve-fast' and the investigator.)
export const EVE_AI_TASKS = ['eve', 'eve-review', 'quality-audit', 'eve-vision', 'eve-brain', 'eve-correction', 'learn', 'slack-watch',
  'memory-recall', 'probe-writer', 'probe-judge', 'guest-reply', 'guest-reply-auto', 'review-reply', 'translate', 'expectations', 'expectations-auto', 'ops-focus']

/**
 * The AI-spend cap that applies to her today: the agent's own "AI spend, $" or the app-wide daily
 * total (Settings → AI models), whichever is smaller — see ./agent-rules effectiveAiCap. 0 = none.
 * If the app-wide budget cannot be read, her own number stands.
 */
export async function aiCapToday(s: AgentSettings): Promise<number> {
  let app: { on: boolean; totalUsd: number } | null = null
  try { const { spendNow } = await import('@/lib/ai-budget'); const b = (await spendNow()).budget; app = { on: !!b.on, totalUsd: Number(b.totalUsd) } } catch { app = null }
  return effectiveAiCap(s.budgets.aiUsdPerDay, app)
}

/** Dollars Eve's own tasks have spent today (ET), from the ai_usage ledger. */
export async function aiSpendToday(): Promise<number> {
  try {
    // Midnight ET as an ISO instant: take today's ET date and ask Intl what UTC offset applies.
    const day = todayET()
    const sinceLocal = new Date(day + 'T00:00:00')
    const offsetMin = etOffsetMinutes(sinceLocal)
    const since = new Date(sinceLocal.getTime() - offsetMin * 60_000).toISOString()
    // ORDERED AND PAGED (F21): an unordered .limit(5000) is 1,000 arbitrary rows on PostgREST.
    const { pageRows } = await import('@/lib/db-page')
    const { rows } = await pageRows((a, b) => supabaseAdmin().from('ai_usage').select('cost_usd')
      .in('task', EVE_AI_TASKS).gte('at', since).order('at', { ascending: true }).order('id', { ascending: true }).range(a, b), 20)
    let usd = 0
    for (const r of (rows as any[])) usd += Number(r.cost_usd) || 0
    return Math.round(usd * 100) / 100
  } catch { return 0 }
}

// etOffsetMinutes, inQuietHours and quietHoursEnd are in ./agent-rules (re-exported above).

// ---- The decision --------------------------------------------------------------------------------

export type AgentVerdict = {
  /** true only when the caller may DO the thing right now. */
  ok: boolean
  rung: Rung
  /** What the caller should do instead (or as well): act | propose | draft | observe. */
  mode: Mode
  reason: string
  /** The caller said this one is urgent (a person asked, a guest is affected now) — the room cap does not apply. */
  urgent?: boolean
  needsApproval: boolean
  enabled: boolean
  settings: AgentSettings
  /** The rung came from the pilot (unit inside a pilot building, action on the pilot's list). */
  pilot?: string | null
  /** Sandbox: the pilot WOULD have acted here; the verdict itself is the ordinary one. */
  sandbox?: string | null
  /** Echo of opts.ask, so stepDown can re-ask the fence with the unit it learns from the proposal. */
  asked?: boolean
  /** Set when the caller named a unit, pilot or not — stepDown does not re-ask then. */
  unitChecked?: boolean
  /** Set by applyPersonLimit: the person who asked is limited on this, so it is drafted for Jon (the reason). */
  personLimit?: string | null
}

/**
 * HOW MANY REQUESTS THIS PERSON HAS MADE TODAY (ET) — eve_agent_log rows with them as the actor that
 * countsAsRequest accepts. Read only for someone with a daily cap. Unreadable → 0 (the cap is a limit
 * Jon chose, not a safety lock: the welded actions and the rungs still hold).
 */
export async function requestsToday(email: string, now = new Date()): Promise<number> {
  const e = String(email || '').toLowerCase().trim()
  if (!e) return 0
  try {
    const { data } = await supabaseAdmin().from('eve_agent_log').select('action,by,reason')
      .ilike('actor', e.replace(/[\\%_]/g, m => '\\' + m)).gte('at', etDayStart(now)).limit(1000)
    return ((data as any[]) || []).filter(countsAsRequest).length
  } catch { return 0 }
}

/**
 * THE PERSON'S OWN LIMIT, ON TOP OF THE FENCE (2026-12-12). A request a team member made of Eve — chat,
 * Slack, a panel button — is checked against their entry in Settings → Eve → Agent mode → Team limits.
 * Not on their list, or past their daily number: the verdict steps DOWN to a draft (never up, and an
 * observe stays an observe), with a reason that starts "person limit", which is what the agent log
 * shows. The draft waits in the Agent panel queue for Jon. A superadmin, someone with no entry, or a
 * request with no person behind it: the verdict is returned as it was.
 */
export async function applyPersonLimit(verdict: AgentVerdict, action: ActionType, requester: string | null | undefined, now = new Date()): Promise<AgentVerdict> {
  const e = String(requester || '').toLowerCase().trim()
  if (!e || isSuperadmin(e)) return verdict
  const s = verdict.settings || await getAgentSettings()
  const rule = personRuleOf(s, e)
  if (!rule) return verdict
  const askedToday = rule.dailyCap ? await requestsToday(e, now) : 0
  const m = mayAsk(s, action, e, { askedToday })
  if (m.ok) return verdict
  const mode = lower(verdict.mode, 'draft')
  return { ...verdict, ok: false, mode, needsApproval: false, urgent: false, reason: `${m.reason}; ${verdict.reason}`, personLimit: m.reason }
}

/** Is this unit inside one of the pilot buildings? "Rustic 18 - 1BR", "Rustic 18", "rustic 21 · pest" all match 'Rustic'. */
/** Which pilot governs an action: task_assign is Pilot Two's; everything else Pilot One's. */
export function pilotFor(s: AgentSettings, action?: ActionType | string | null): { name: string; mode: 'off' | 'sandbox' | 'live'; buildings: string[]; acts: ActionType[] } | null {
  if (action === 'task_assign') return s.pilotTwo ? { name: s.pilotTwo.name, mode: s.pilotTwo.mode, buildings: s.pilotTwo.buildings, acts: s.pilotTwo.assignTasks ? ['task_assign'] : [] } : null
  return s.pilot ? { name: s.pilot.name, mode: s.pilot.mode, buildings: s.pilot.buildings, acts: s.pilot.acts } : null
}
export function pilotBuildingOf(s: AgentSettings, unit: any, action?: ActionType | string | null): string | null {
  const cfg = pilotFor(s, action)
  if (!cfg || cfg.mode === 'off') return null
  const u = String(unit || '').trim()
  if (!u) return null
  // Pilot Two's sandbox may watch everywhere: an empty building list means "all" (never for live).
  if (!cfg.buildings.length) return cfg.mode === 'sandbox' ? 'all' : null
  for (const b of cfg.buildings) {
    const re = new RegExp('(^|[^A-Za-z])' + b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*') + '(?![A-Za-z])', 'i')
    if (re.test(u)) return b
  }
  return null
}

/** The unit a proposal is about, from wherever the producer put it. Unknown → '' (and then never pilot). */
export function unitOfProposal(p: { exec?: any; subject?: string | null; summary?: string }): string {
  const e = p.exec && typeof p.exec === 'object' ? p.exec : {}
  for (const k of ['unit', 'unitName', 'unit_name', 'listing_name', 'listingName', 'nickname', 'property_name', 'where']) { const v = e[k]; if (typeof v === 'string' && v.trim()) return v.trim() }
  return ''
}

/**
 * May Eve take this action right now? Never throws. Reads the switch fresh.
 *
 * `usd` is the money at stake, when there is any; `now` is for tests.
 * `urgent` means a person asked for this right now (a door code at 2am, Jon's own yes) — quiet
 * hours hold Eve's own initiative, not a human's request.
 */
export async function agentAllowed(action: ActionType, opts: { usd?: number; now?: Date; ask?: boolean; urgent?: boolean; unit?: string | null } = {}): Promise<AgentVerdict> {
  const s = await getAgentSettings()
  const cap = ACTION_LIMITS[action] ? ACTION_LIMITS[action].cap : 2
  const why: string[] = []
  // PILOT ONE: inside a pilot building, a listed action acts. The cap still holds (a welded action
  // cannot be piloted past propose) and everything below — budgets, quiet hours — still applies.
  const pcfg = pilotFor(s, action)
  const pilotB = opts.unit !== undefined ? pilotBuildingOf(s, opts.unit, action) : null
  const eligible = !!(pcfg && pilotB && pcfg.acts.includes(action) && cap >= 4)
  const pilot = eligible && pcfg!.mode === 'live' ? pcfg!.name : null
  const sandbox = eligible && pcfg!.mode === 'sandbox' ? `${pcfg!.name} sandbox (${pilotB})` : null

  // THE DECISION IS FOUR PURE STEPS (./agent-rules, tested there): the rung and the OFF switch, the
  // money ceiling, the day's budgets, quiet hours. This function only fetches what each step needs —
  // the counters when the answer could still be act or propose, the AI ledger when it is still act.
  const start = gateStart({ action, storedRung: s.rungs[action], enabled: s.enabled, pilot, pilotBuilding: pilotB }, why)
  const rung = start.rung
  let mode = gateMoney(start.mode, { usd: opts.usd, budgets: s.budgets }, why)
  if (gateNeedsCounters(mode)) {
    const counters = await readCounters()
    let aiCapUsd = 0, aiSpendUsd = 0
    if (gateNeedsSpend(mode, { budgets: s.budgets, counters, aiCapUsd: s.budgets.aiUsdPerDay })) {
      // HER AI CAP IS THE ONE SHE CAN REACH (2026-11-10): the smaller of her own number and the
      // app-wide daily total — a 15 here against an app-wide 9 could never trip (aiCapToday).
      aiCapUsd = await aiCapToday(s)
      aiSpendUsd = aiCapUsd > 0 ? await aiSpendToday() : 0
    }
    mode = gateBudgets(mode, { action, ask: opts.ask, budgets: s.budgets, counters, aiCapUsd, aiSpendUsd }, why)
  }
  mode = gateQuiet(mode, { action, urgent: opts.urgent, quiet: !opts.urgent && inQuietHours(s, opts.now), quietHours: s.quietHours }, why)

  const reason = why.length ? why.join('; ') : (mode === 'act' ? `rung ${rung}: act` : `rung ${rung}: ${mode}`)
  return { ok: mode === 'act', rung, mode, reason, needsApproval: mode === 'propose', enabled: s.enabled, settings: s, urgent: !!opts.urgent, pilot, sandbox, asked: !!opts.ask, unitChecked: opts.unit !== undefined }
}

// ---- The log and the counters --------------------------------------------------------------------

export type AgentLogEntry = {
  action: ActionType
  rung: Rung
  allowed: boolean
  mode?: Mode
  reason?: string
  usd?: number | null
  summary?: string
  /** eve_actions id, task id, Slack ts — whatever lets a person find the thing. */
  ref?: string | null
  by: string   // 'eve' | 'cron:<name>' | 'chat' | 'watch:<key>'
  actor?: string | null
  /** What would reverse it (lib/eve/executors.ts Undo) — stored so "undo" can put it back within 24h. */
  undo?: any
}

/**
 * One row per decision. Best-effort: never throws, never blocks the caller for long. Returns the
 * row id when the insert landed in time (the undo handle), else null.
 */
export async function logAgent(e: AgentLogEntry): Promise<string | null> {
  const base: any = {
    action: e.action, rung: e.rung, allowed: !!e.allowed, mode: e.mode || null,
    reason: (e.reason || '').slice(0, 300), usd: e.usd ?? null,
    summary: (e.summary || '').slice(0, 500), ref: e.ref ? String(e.ref).slice(0, 120) : null,
    by: String(e.by || 'eve').slice(0, 60), actor: e.actor ? String(e.actor).slice(0, 120) : null,
  }
  const attempt = async (row: any) => {
    const ins = supabaseAdmin().from('eve_agent_log').insert(row).select('id').maybeSingle()
    const r: any = await Promise.race([ins, new Promise(res => setTimeout(() => res({ timeout: true }), 2500))])
    return r
  }
  try {
    let r = await attempt(e.undo ? { ...base, undo: e.undo } : base)
    // Migration 102 not run yet: the undo column is missing. Log the action anyway, without it.
    if (r?.error && e.undo && /column|schema cache/i.test(String(r.error.message || ''))) r = await attempt(base)
    const id = r?.data?.id
    return id != null ? String(id) : null
  } catch { return null }   /* migration 100 not run, or a blip — the action still happens */
}

/**
 * Count it AND log it. Call after the thing actually happened (or was proposed / drafted).
 * `mode` decides which counter moves: an act counts against actions, an ask against asks.
 * Returns the log row id (the undo handle) when there is one.
 */
export async function recordAgentAction(action: ActionType, meta: Omit<AgentLogEntry, 'action'> & { countAs?: 'action' | 'ask' | 'none' }): Promise<string | null> {
  const countAs = meta.countAs || (meta.mode === 'act' ? 'action' : (action === 'telegram_ask' || meta.mode === 'propose') ? 'ask' : 'none')
  if (countAs !== 'none') {
    try { await countAtomically(action, countAs, meta.by) } catch { /* the action already happened; the log row below still records it */ }
  }
  return logAgent({ action, ...meta })
}

/** The "Today" strip: acted / proposed / graded good / graded bad (the loop, in four numbers). */
export async function agentToday(): Promise<{ date: string; actions: number; asks: number; aiUsd: number; byAction: Record<string, number>; proposed: number; gradedGood: number; gradedBad: number; gradedPending: number }> {
  const [c, usd] = await Promise.all([readCounters(), aiSpendToday()])
  let proposed = 0, gradedGood = 0, gradedBad = 0, gradedPending = 0
  try {
    const sinceLocal = new Date(c.date + 'T00:00:00')
    const since = new Date(sinceLocal.getTime() - etOffsetMinutes(sinceLocal) * 60_000).toISOString()
    const { data } = await supabaseAdmin().from('eve_actions').select('id,payload').eq('kind', 'ask').gte('created_at', since).limit(500)
    for (const r of ((data as any[]) || [])) if (r.payload?.type === 'action') proposed++
  } catch { /* zero */ }
  try {
    const since30 = new Date(Date.now() - 30 * 86400_000).toISOString()
    // Paged in id order: thirty days of proposals can pass PostgREST's 1,000-row page (2026-09-29).
    const { rows, truncated } = await pageRows((a, b) => supabaseAdmin().from('eve_recommendations').select('id,outcome,status').eq('kind', 'action').gte('created_at', since30).order('id').range(a, b))
    if (truncated) console.error('agentToday: graded-action read incomplete — the counts may be short')
    for (const r of (rows as any[])) {
      if (r.outcome === 'worked') gradedGood++
      else if (r.outcome === 'didnt') gradedBad++
      else if (!r.outcome && r.status === 'accepted') gradedPending++
    }
  } catch { /* migration 099/102 not run: zeros */ }
  return { date: c.date, actions: c.actions, asks: c.asks, aiUsd: usd, byAction: c.byAction, proposed, gradedGood, gradedBad, gradedPending }
}

// ---- Stepping down: drafts and proposals ---------------------------------------------------------

export type Proposal = {
  action: ActionType
  summary: string
  /** What executing it takes — the executor for that action reads this. */
  exec?: any
  why?: string
  usd?: number | null
  by: string
  actor?: string | null
  /** Set by lib/eve/watches.ts: which watch fired and on what (a unit, a thread, a task). */
  watchKey?: string | null
  subject?: string | null
  /** The metric the action is expected to move — the recommendation row it creates is graded on it. */
  metric?: string | null
  /** When the action carries out a plan from the ledger: a yes accepts it, a no rejects it. */
  recommendationId?: string | null
  /** The Slack conversation the ask came out of: a yes in that same thread decides it (lib/eve/slack-approvals decideInConversation). */
  slackOrigin?: { channel: string; thread: string } | null
  /** Short evidence lines for the Thinking feed (lib/eve/thoughts.ts). */
  evidence?: string[]
  /** What Eve was asked, when this came out of chat — shown on the thought. */
  snippet?: string | null
  /** A note on the thought ('draft skipped — AI budget'). */
  note?: string | null
  /** Dedupe window for the thought; a watch passes its cooldown. */
  thoughtCooldownHours?: number
  /**
   * slack_post only: what the said-registry compares and records instead of the post's text — for a
   * post whose opening words are the same every time (the CCS handoff header), so yesterday's list is
   * not read as today's "already said". The post itself is always `exec.text`.
   */
  sayText?: string | null
  /**
   * slack_post only: this post may go out between 8pm and 7am ET (Jon's exceptions, 2026-11-09: a
   * guest-safety or guest-waiting matter, a Salato or big-booking escalation). Everything else her own
   * desks would post in those hours is held and goes out when the window opens at 7am.
   */
  afterHours?: boolean
}

/** The executor's answer (lib/eve/executors.ts ExecOut, minus the summary the caller already has). */
export type ExecResult = { ok: boolean; done?: string; error?: string; ref?: string | null; undo?: any }

/** What the proposal carries into the eve_actions payload so the receipts survive the round trip. */
function proposalMeta(p: Proposal) {
  const o = p.slackOrigin && p.slackOrigin.channel && p.slackOrigin.thread ? { origin_channel: String(p.slackOrigin.channel), origin_thread: String(p.slackOrigin.thread) } : {}
  return { actor: p.actor || null, watchKey: p.watchKey || null, subject: p.subject || null, metric: p.metric || null, recommendation_id: p.recommendationId || null, ...o }
}

// The metric an action most plausibly moves, when the caller did not say. Only ever a guess — the
// grader decides — but a guess that is measurable beats no row at all.
const ACTION_METRIC: Partial<Record<ActionType, string>> = {
  task_create: 'tasks_completed', task_assign: 'cleans_unassigned', task_note: 'tasks_completed', task_cancel: 'tasks_completed',
  guest_reply_draft: 'sentiment_negative', guest_reply_send: 'sentiment_negative',
  email_draft: 'open_field_work', guesty_write: 'glitches_open', calendar_block: 'cleans_done',
  slack_post: 'tasks_completed',
}

/**
 * THE LOOP CLOSES (Build 3, 2026-09-21). Every action she carries out becomes a recommendation row
 * (kind 'action', measured in 7 days, accepted on the spot because the thing was actually done) so
 * gradeDue measures whether it helped and the Today strip can say "graded good / graded bad".
 * Best-effort: a missing metric or a failed insert never touches the action that already happened.
 */
export async function afterAct(action: ActionType, res: ExecResult, meta: { by: string; actor?: string | null; watchKey?: string | null; subject?: string | null; summary: string; metric?: string | null }): Promise<void> {
  const internal = action === 'memory_rule' || action === 'recommendation' || action === 'telegram_ask'
  if (!res.ok || internal) return
  const metric = meta.metric || ACTION_METRIC[action]
  if (!metric) return
  try {
    const { createRecommendation, decideRecommendation } = await import('./recommendations')
    const title = `Action: ${(res.done || meta.summary || action).slice(0, 240)}`
    const detail = [`Eve carried this out (${action}) via ${meta.by}${meta.actor ? `, approved by ${meta.actor}` : ''}.`, meta.watchKey ? `Fired by watch ${meta.watchKey}${meta.subject ? ` on ${meta.subject}` : ''}.` : '', res.ref ? `Ref ${res.ref}.` : ''].filter(Boolean).join(' ')
    const r = await createRecommendation({ title, detail, metric, scope: 'portfolio', expect_direction: metricDirection(metric), measure_in_days: 7, measure_window: 7, created_by: meta.actor || 'eve', source: meta.watchKey ? 'watch' : 'chat', kind: 'action', area: 'operations' })
    if (r.ok && r.id) await decideRecommendation(r.id, 'accepted', 'eve', 'accepted automatically: the action was carried out')
  } catch { /* the ledger is a receipt, never a gate */ }
}
function metricDirection(metric: string): 'up' | 'down' {
  return /unassigned|negative|open|low_|glitches|cancel|minutes|unanswered/.test(metric) ? 'down' : 'up'
}


// ── ONE ASK PER THING (2026-10-02) ──────────────────────────────────────────────────────────────
// The week's log showed the same proposal filed again every sweep: Roberto's "announce clocking"
// reminder was proposed fifteen times over three days — five of them AFTER Jon approved it — and a
// "silent arrival" ask on one guest went out, expired unanswered, and went out again. Every one of
// those was a Telegram ping and one of the day's six asks. So a proposal now carries a fingerprint
// (the action + its summary with the moving numbers blanked), and before filing we look for the
// same fingerprint in the last 7 days: still open → return the existing row and say nothing new;
// approved/executed → it is done, say so; rejected → the answer was no, do not ask again; expired →
// nobody answered, do not ask the same words again this week (the morning roll-up still lists it).
import { proposalFingerprint } from './ask-fingerprint'
export { proposalFingerprint }
export type SameAsk = { id: string; status: string; when: string; decided_by?: string | null; kind: string }
export async function sameAskRecently(fp: string, days = 7): Promise<SameAsk | null> {
  try {
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    const { data } = await supabaseAdmin().from('eve_actions').select('id,kind,status,decided_by,created_at')
      .in('kind', ['ask', 'draft']).eq('payload->>fp', fp).gte('created_at', since).order('created_at', { ascending: false }).limit(1)
    const r: any = (data || [])[0]
    return r ? { id: String(r.id), status: String(r.status), when: String(r.created_at), decided_by: r.decided_by || null, kind: String(r.kind) } : null
  } catch { return null }
}
export async function rejectedRecently(fp: string, watchKey: string | null, subject: string | null, days = 30): Promise<SameAsk | null> {
  try {
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    const db = supabaseAdmin()
    const byFp = await db.from('eve_actions').select('id,kind,status,decided_by,created_at').in('kind', ['ask', 'draft']).eq('status', 'rejected').eq('payload->>fp', fp).gte('created_at', since).order('created_at', { ascending: false }).limit(1)
    let r: any = (byFp.data || [])[0]
    if (!r && watchKey && subject) {
      const bySubj = await db.from('eve_actions').select('id,kind,status,decided_by,created_at').in('kind', ['ask', 'draft']).eq('status', 'rejected').eq('payload->>watchKey', watchKey).eq('payload->>subject', subject).gte('created_at', since).order('created_at', { ascending: false }).limit(1)
      r = (bySubj.data || [])[0]
    }
    return r ? { id: String(r.id), status: 'rejected', when: String(r.created_at), decided_by: r.decided_by || null, kind: String(r.kind) } : null
  } catch { return null }
}
function sameAskReason(same: SameAsk): string {
  const when = same.when.slice(0, 16).replace('T', ' ')
  if (same.status === 'proposed') return `already on the table since ${when} (${same.id.slice(0, 8)}) — not asking twice`
  if (same.status === 'approved' || same.status === 'executing' || same.status === 'executed') return `already ${same.status}${same.decided_by ? ' by ' + same.decided_by : ''} (${when}) — not asking again`
  if (same.status === 'rejected') return `rejected${same.decided_by ? ' by ' + same.decided_by : ''} on ${when} — the answer was no; not asking again for 30 days`
  if (same.status === 'expired') return `asked ${when}, nobody answered and it expired — not repeating the same words this week`
  return `same ask filed ${when} (${same.status}) — skipped`
}

/** Rung 1: write it down and stop. Lands in eve_actions kind 'draft' so it shows in the queue. */
export async function saveDraft(p: Proposal, limit?: string): Promise<{ ok: boolean; id?: string; duplicateOf?: string }> {
  const fp = proposalFingerprint(p.action, p.summary)
  const same = await sameAskRecently(fp)
  if (same) {
    await recordAgentAction(p.action, { rung: 1, allowed: false, mode: 'observe', reason: sameAskReason(same), summary: p.summary, ref: same.id, by: p.by, actor: p.actor, usd: p.usd, countAs: 'none' })
    return { ok: true, id: same.id, duplicateOf: same.id }
  }
  try {
    const { data } = await supabaseAdmin().from('eve_actions').insert({
      created_by: p.actor || p.by, kind: 'draft',
      // A draft a team limit made carries who asked and why, so the queue can say "Ana asked; limited — for Jon".
      payload: { action: p.action, summary: p.summary.slice(0, 600), exec: p.exec || null, usd: p.usd ?? null, fp, ...(limit ? { person_limit: limit.slice(0, 200), requested_by: p.actor || null, for: OWNER } : {}) },
      why: (p.why || '').slice(0, 400), status: 'proposed',
    }).select('id').maybeSingle()
    const id = (data as any)?.id ? String((data as any).id) : undefined
    await recordAgentAction(p.action, { rung: 1, allowed: false, mode: 'draft', reason: limit ? limit : 'saved as draft', summary: p.summary, ref: id || null, by: p.by, actor: p.actor, usd: p.usd, countAs: 'none' })
    return { ok: true, id }
  } catch { return { ok: false } }
}

/**
 * Rung 2: file it for approval and ASK. Reuses the morning-ask envelope (eve_actions kind 'ask',
 * payload.type 'action') so a Telegram reply of "yes" lands on it exactly like a reply to a
 * question does — lib/eve/ask.ts resolveAsk handles the 'action' type. Slack gets a plain line in
 * the approvals room pointing at Settings → Eve → Agent mode, where Approve / Reject live.
 *
 * THE NOTIFICATION IS THE APPROVAL CHANNEL (2026-09-21). It is not itself a `telegram_ask` that the
 * telegram_ask rung may switch off — that is how five proposals sat unseen for three days. When
 * agent mode is on it always goes to an approver: Telegram if one is bound, else the Slack
 * approvals room, else it is logged 'undeliverable' and the panel shows it in red. In quiet hours
 * the notification is deferred to the morning, never dropped.
 */
export async function proposeAction(p: Proposal): Promise<{ ok: boolean; id?: string; notified: string[]; error?: string; duplicateOf?: string }> {
  let id: string | undefined
  const fp = proposalFingerprint(p.action, p.summary)
  // A "NO" STICKS (Eve audit 2026-10-07): a rejection muted the exact words for 7 days and the same
  // ask came back in other words. Now a no holds for 30 days on the same fingerprint, AND on the
  // same watch + subject (the thing it was about), whatever the wording.
  const same = (await sameAskRecently(fp)) || (await rejectedRecently(fp, p.watchKey || null, p.subject || null))
  if (same) {
    await recordAgentAction(p.action, { rung: 2, allowed: false, mode: 'observe', reason: sameAskReason(same), summary: p.summary, ref: same.id, by: p.by, actor: p.actor, usd: p.usd, countAs: 'none' })
    return { ok: true, id: same.id, notified: [], duplicateOf: same.id }
  }
  try {
    const { data, error } = await supabaseAdmin().from('eve_actions').insert({
      created_by: p.actor || p.by, kind: 'ask',
      payload: { type: 'action', ref: '', action: p.action, summary: p.summary.slice(0, 600), exec: p.exec || null, usd: p.usd ?? null, why: (p.why || '').slice(0, 300), delivery_count: 0, by: p.by, fp, ...proposalMeta(p) },
      why: (p.why || p.summary).slice(0, 400), status: 'proposed',
      expires_at: new Date(Date.now() + 3 * 86400_000).toISOString(),
    }).select('id').maybeSingle()
    if (error) throw error
    id = (data as any)?.id ? String((data as any).id) : undefined
  } catch (e: any) {
    return { ok: false, notified: [], error: String(e?.message || e).slice(0, 200) }
  }
  if (!id) return { ok: false, notified: [], error: 'proposal was not filed' }

  const s = await getAgentSettings()
  let notified: string[] = []
  let reason = 'proposed; waiting in the panel'
  if (s.enabled && inQuietHours(s)) {
    const d = await deferAction({ action: p.action, summary: `tell an approver: ${p.summary.slice(0, 200)}`, exec: { proposal_id: id }, why: 'proposal made in quiet hours', by: p.by, actor: p.actor }, 'proposal_notify', s)
    reason = d.ok ? `proposed; approver will be told at ${s.quietHours.end} (quiet hours)` : 'proposed; could not schedule the morning notification'
    try { await supabaseAdmin().from('eve_actions').update({ result: { delivery: 'deferred', until: d.until } }).eq('id', id) } catch { /* fine */ }
  } else if (s.enabled) {
    const n = await notifyProposal(id, s)
    notified = n.notified
    reason = notified.length ? `proposed; asked via ${notified.join('+')}` : `proposed; UNDELIVERABLE — ${n.error || 'no approver reachable'}`
  }
  // AN ASK IS AN INTERRUPTION OF A PERSON (independent audit 2026-10-10). Every queued proposal counted
  // against the day's asks, so after six the rest were demoted to drafts the Slack list never shows.
  // Only a Telegram ping — one person's phone buzzing — spends an ask; a line in a Slack list does not.
  await recordAgentAction(p.action, { rung: 2, allowed: false, mode: 'propose', reason, summary: p.summary, ref: id, by: p.by, actor: p.actor, usd: p.usd, countAs: notified.indexOf('telegram') >= 0 ? 'ask' : 'none' })
  return { ok: true, id, notified }
}

/**
 * Tell an approver about a filed proposal. Telegram first (the first approver bound to a chat),
 * then the Slack approvals room; if neither can carry it, the row is marked undeliverable so the
 * panel can shout. Returns which channels took it.
 */
/** Watches whose proposals never go to Slack — they wait in Agent mode (Eve audit follow-up, 2026-10-09). */
export const PANEL_ONLY_WATCHES = new Set<string>(['no_show_risk'])

export async function notifyProposal(id: string, settings?: AgentSettings): Promise<{ notified: string[]; error?: string }> {
  const s = settings || await getAgentSettings()
  const notified: string[] = []
  let row: any = null
  try { const { data } = await supabaseAdmin().from('eve_actions').select('id,payload,status').eq('id', id).maybeSingle(); row = data } catch { /* below */ }
  if (!row || row.status !== 'proposed') return { notified, error: row ? `already ${row.status}` : 'proposal not on file' }
  const pl = row.payload || {}
  const summary = String(pl.summary || '').slice(0, 300), why = String(pl.why || '').slice(0, 300), usd = Number(pl.usd) || 0
  const errors: string[] = []

  // ONE DELIVERY PER ASK (independent audit 2026-10-10): a desk ask went to Jon's Telegram AND the Slack
  // digest. Telegram now carries only owner-tier asks — money, Guesty writes, door codes — the ones
  // that are his alone; desk asks live in #vr-customercareteam where the team answers them.
  if (s.channels.telegram && (!s.channels.slack || tierOf(String(pl.action || ''), pl) === 'owner')) {
    try {
      const { sendMessage } = await import('@/lib/telegram')
      const { data } = await supabaseAdmin().from('telegram_contacts').select('email,dm_chat_id,status').eq('status', 'approved').limit(100)
      const rows = ((data as any[]) || []).filter(r => r.email && r.dm_chat_id && s.approvers.indexOf(String(r.email).toLowerCase()) >= 0)
      const to = rows[0]
      if (!to) errors.push('no approver is bound on Telegram')
      else {
        const text = `🤖 **Eve wants to: ${summary}**${why ? `\n\n_Why:_ ${why}` : ''}${usd ? `\n_Money:_ $${usd.toFixed(2)}` : ''}\n\nReply **yes** and I'll do it. Reply **no** and I'll drop it. It also sits in Settings → Eve → Agent mode.`
        const res = await sendMessage(String(to.dm_chat_id), text)
        if (res.ok) {
          notified.push('telegram')
          const messageId = Number((res as any)?.result?.message_id) || null
          await supabaseAdmin().from('eve_actions').update({ payload: { ...pl, chat_id: String(to.dm_chat_id), message_id: messageId, delivery_count: Number(pl.delivery_count || 0) + 1, sent_at: new Date().toISOString() }, result: { delivery: 'telegram' } }).eq('id', id)
        } else errors.push(`Telegram: ${String((res as any)?.error || 'refused').slice(0, 80)}`)
      }
    } catch (e: any) { errors.push(`Telegram: ${String(e?.message || e).slice(0, 80)}`) }
  } else errors.push('Telegram is switched off')

  // SLACK, ALWAYS when it is on (Jon, 2026-10-01: "approve any Eve ask via Slack") — not only when
  // Telegram failed. The post's thread is the answer slot (lib/eve/slack-approvals.ts).
  //
  // ONE LIST, NOT ONE POST PER ASK (Eve audit 2026-10-07): 82 proposals in a week, each its own
  // "Reply yes in this thread" post, six to nine at a time at 7:21am — nobody answered them. A
  // proposal is now QUEUED for Slack and goes out in the next approvals digest (lib/eve/slack-approvals
  // flushApprovalDigest, hourly): one numbered list, answered "1 yes · 2 no · all yes". Preventative
  // upkeep (pm_recurrence) never goes to Slack at all — it waits on the Upkeep page and in Agent mode,
  // and the digest says how many are waiting there.
  if (s.channels.slack) {
    try {
      const upkeep = String(pl.watchKey || '') === 'pm_recurrence'
      // PANEL ONLY (Jon, 2026-10-09: "get rid of this noise too" — "Eve wants to: note on today's task …
      // arrives today with no welcome call — call them?"). Silent-arrival asks are already on the
      // Today board and the Calls desk as calls owed; asking about each one in Slack is noise. They
      // wait in Lighthouse → Eve → Agent mode and are never posted.
      const panelOnly = upkeep || PANEL_ONLY_WATCHES.has(String(pl.watchKey || ''))
      await supabaseAdmin().from('eve_actions').update({ payload: { ...pl, slack_pending: !panelOnly, slack_skip: upkeep ? 'upkeep' : panelOnly ? 'panel' : null } }).eq('id', id)
      notified.push(upkeep ? 'upkeep' : panelOnly ? 'panel' : 'slack')
      if (notified.length === 1) await supabaseAdmin().from('eve_actions').update({ result: { delivery: upkeep ? 'upkeep page' : 'slack digest' } }).eq('id', id)
    } catch (e: any) { errors.push(`Slack: ${String(e?.message || e).slice(0, 80)}`) }
  } else if (!notified.length) errors.push('Slack is switched off')

  if (!notified.length) {
    const error = errors.join('; ').slice(0, 300)
    try { await supabaseAdmin().from('eve_actions').update({ result: { delivery: 'undeliverable', error } }).eq('id', id) } catch { /* fine */ }
    await logAgent({ action: String(pl.action || 'telegram_ask') as ActionType, rung: 2, allowed: false, mode: 'propose', reason: `UNDELIVERABLE: ${error}`, summary: summary, ref: id, by: 'eve' })
    return { notified, error }
  }
  return { notified }
}

// ---- Deferred: quiet hours hold the action, the morning carries it out --------------------------

export type DeferKind = 'action' | 'proposal_notify'

/**
 * Store an action to be carried out at the end of quiet hours — no yes required. Lands in
 * eve_actions kind 'ask', payload.type 'deferred' (no migration; same queue), with `deferUntil`.
 */
export async function deferAction(p: Proposal, kind: DeferKind = 'action', settings?: AgentSettings, opts: { until?: string; label?: string } = {}): Promise<{ ok: boolean; id?: string; until: string }> {
  const s = settings || await getAgentSettings()
  // `opts.until` / `opts.label`: a hold that is not quiet hours (the 8pm–7am posting window) names its
  // own end and its own reason; without them this is the quiet-hours hold it has always been.
  const until = opts.until || quietHoursEnd(s)
  const label = opts.label || 'quiet hours'
  try {
    const { data, error } = await supabaseAdmin().from('eve_actions').insert({
      created_by: p.actor || p.by, kind: 'ask',
      payload: { type: 'deferred', ref: '', deferKind: kind, action: p.action, summary: p.summary.slice(0, 600), exec: p.exec || null, usd: p.usd ?? null, deferUntil: until, by: p.by, delivery_count: 0, ...proposalMeta(p) },
      why: (p.why || (opts.label ? `held (${label}) until ${until}` : `held for quiet hours until ${s.quietHours.end} ${s.quietHours.tz}`)).slice(0, 400), status: 'proposed',
      expires_at: new Date(Date.now() + 3 * 86400_000).toISOString(),
    }).select('id').maybeSingle()
    if (error) throw error
    const id = (data as any)?.id ? String((data as any).id) : undefined
    if (kind === 'action') await recordAgentAction(p.action, { rung: 3, allowed: false, mode: 'deferred', reason: `${label}; will run at ${until}`, summary: p.summary, ref: id || null, by: p.by, actor: p.actor, usd: p.usd, countAs: 'none' })
    return { ok: true, id, until }
  } catch (e: any) {
    await logAgent({ action: p.action, rung: 3, allowed: false, mode: 'deferred', reason: `could not defer: ${String(e?.message || e).slice(0, 120)}`, summary: p.summary, by: p.by, actor: p.actor })
    return { ok: false, until }
  }
}

/**
 * Carry out everything whose hold has expired. Called from the two jobs that run through the
 * morning: /api/sentiment/scan (every 30 minutes) and the eve-ask cron. Each row is CLAIMED with a
 * conditional update first, so two overlapping callers cannot both post the same digest.
 */
export async function flushDeferred(by = 'cron:flush'): Promise<{ ran: number; failed: number; skipped: number; notes: string[] }> {
  const out = { ran: 0, failed: 0, skipped: 0, notes: [] as string[] }
  let rows: any[] = []
  try {
    const { data } = await supabaseAdmin().from('eve_actions').select('id,payload,status,created_by,created_at')
      .eq('kind', 'ask').eq('status', 'proposed').order('created_at', { ascending: true }).limit(200)
    rows = ((data as any[]) || []).filter(r => r.payload?.type === 'deferred')
  } catch { return out }
  if (!rows.length) return out
  const s = await getAgentSettings()
  if (!s.enabled) { out.skipped = rows.length; out.notes.push('agent mode is OFF; deferred work stays held'); return out }
  if (inQuietHours(s)) { out.skipped = rows.length; out.notes.push('still quiet hours'); return out }
  const now = Date.now()
  for (const r of rows) {
    const pl = r.payload || {}
    const due = Date.parse(String(pl.deferUntil || ''))
    if (Number.isFinite(due) && due > now) { out.skipped++; continue }
    // A held Slack post never goes out between 8pm and 7am ET, whatever hour quiet hours are set to end.
    if (pl.deferKind !== 'proposal_notify' && String(pl.action || 'slack_post') === 'slack_post' && !inPostWindow(new Date(now))) { out.skipped++; continue }
    // Claim it. Only the caller whose update lands moves on.
    let claimed = false
    try {
      const { data } = await supabaseAdmin().from('eve_actions').update({ status: 'approved', decided_by: by, decided_at: new Date().toISOString() }).eq('id', r.id).eq('status', 'proposed').select('id')
      claimed = !!((data as any[]) || []).length
    } catch { claimed = false }
    if (!claimed) { out.skipped++; continue }
    const action = String(pl.action || 'slack_post') as ActionType
    let res: ExecResult
    if (pl.deferKind === 'proposal_notify') {
      const n = await notifyProposal(String(pl.exec?.proposal_id || ''), s)
      res = n.notified.length ? { ok: true, done: `approver told via ${n.notified.join('+')}` } : { ok: false, error: n.error || 'undeliverable' }
    } else {
      res = await runExec(action, pl.exec || {}, by, { actor: String(pl.actor || '') || null })
    }
    const nowISO = new Date().toISOString()
    try { await supabaseAdmin().from('eve_actions').update({ status: res.ok ? 'executed' : 'failed', executed_at: res.ok ? nowISO : null, result: { by, ok: res.ok, done: res.done, error: res.error, ref: res.ref } }).eq('id', String(r.id)) } catch { /* fine */ }
    if (pl.deferKind !== 'proposal_notify') {
      await recordAgentAction(action, { rung: 3, allowed: res.ok, mode: 'act', reason: res.ok ? `deferred from quiet hours; ran at ${nowISO}` : `deferred from quiet hours; failed: ${res.error}`, summary: res.ok && res.done ? res.done : String(pl.summary || ''), ref: res.ref || String(r.id), by: String(pl.by || by), countAs: res.ok ? 'action' : 'none', undo: res.undo || undefined })
      if (res.ok) await afterAct(action, res, { by: String(pl.by || by), watchKey: String(pl.watchKey || '') || null, subject: String(pl.subject || '') || null, summary: String(pl.summary || '') })
    }
    if (res.ok) out.ran++; else { out.failed++; out.notes.push(`${action}: ${res.error}`) }
  }
  return out
}

/**
 * Step down from whatever the verdict allows. The caller passes what it WANTED to do; this files
 * the right smaller thing and returns which one. When the verdict says act, the action runs through
 * the executor registry (lib/eve/executors.ts) from `p.exec` — or through `act`, the caller's own
 * function, for the few paths that still carry their own (Slack watch). Either way it is counted
 * when it succeeds, logged with its undo, and turned into a graded recommendation row.
 * `deferred` stores the exec to run later, so `p.exec` must be complete enough for runExec.
 */
// nextPostWindowOpen (the next instant the 7am–8pm ET posting window is open) is in ./agent-rules (re-exported above).

export type StepResult = { mode: Mode; ok: boolean; ref?: string | null; error?: string; done?: string; logId?: string | null; undo?: any }

/**
 * PILOT ONE SANDBOX — "where it shows everything it would do" (Jon, 2026-10-10). A would-have-acted row on
 * the agent log (mode observe, reason starts with the pilot's name + "sandbox"), once per subject and
 * action a day. Settings → Eve → Agent mode → Pilot lists them; nothing is executed.
 */
export async function recordSandbox(tag: string, p: Proposal, rung: Rung): Promise<void> {
  const db = supabaseAdmin()
  const subject = String(p.subject || unitOfProposal(p) || '').slice(0, 120)
  try {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString()
    const { data } = await db.from('eve_agent_log').select('id,summary').eq('action', p.action).ilike('reason', `${tag}%`).gte('at', since).limit(50)
    if (((data as any[]) || []).some(r => String(r.summary || '').endsWith(` [${subject}]`))) return
  } catch { /* log it anyway */ }
  await recordAgentAction(p.action, { rung, allowed: false, mode: 'observe', reason: `${tag}: would act — ${p.why || 'pilot building'}`, summary: `would ${p.summary}${subject ? ` [${subject}]` : ''}`, by: p.by, actor: p.actor, usd: p.usd, countAs: 'none' })
}

export async function stepDown(verdict: AgentVerdict, p: Proposal, act?: () => Promise<{ ok: boolean; ref?: string | null; error?: string }>): Promise<StepResult> {
  // PILOT ONE: most callers ask the fence before they know the unit. When the proposal names one inside
  // a pilot building and the fence was asked without it, ask again with it — the same budgets and quiet
  // hours decide, only the rung changes.
  const pcfg = verdict.settings ? pilotFor(verdict.settings, p.action) : null
  if (!verdict.unitChecked && !verdict.personLimit && verdict.mode !== 'act' && pcfg && pcfg.mode !== 'off' && pcfg.acts.includes(p.action)) {
    const unit = unitOfProposal(p)
    if (unit && pilotBuildingOf(verdict.settings, unit, p.action)) {
      try { verdict = await agentAllowed(p.action, { ask: verdict.asked, urgent: verdict.urgent, usd: p.usd == null ? undefined : Number(p.usd), unit }) } catch { /* the first verdict stands */ }
    }
  }
  // SANDBOX: write down what the pilot would have done, then carry on exactly as today.
  if (verdict.sandbox && verdict.mode !== 'act') await recordSandbox(verdict.sandbox, p, verdict.rung).catch(() => {})
  // SAID ONCE, WHOEVER NOTICED (2026-09-30 audit). Every Slack post from every desk — loop nudges,
  // on-watch flags, digests, no-show alerts, the handoff — passes the one registry (lib/eve/said.ts)
  // before it goes out, is proposed, or is held for quiet hours. The same words in the same thread
  // within a week, or the same subject in the same room within six hours, is not posted again; the
  // decision is logged as observe with the reason so the Thinking tab shows what was held back.
  if (p.action === 'slack_post' && verdict.mode !== 'observe' && p.exec && (p.exec.channel || p.exec.channel_id)) {
    try {
      const { alreadySaid } = await import('./said')
      const ch = String(p.exec.channel || p.exec.channel_id || '')
      const dup = await alreadySaid({ channel: ch, threadTs: p.exec.thread_ts || null, text: String(p.sayText || p.exec.text || p.summary || ''), subject: p.subject || null })
      if (dup.dup) {
        const logId = await recordAgentAction(p.action, { rung: verdict.rung, allowed: false, mode: 'observe', reason: `already said — ${dup.why}`, summary: p.summary, by: p.by, actor: p.actor, usd: p.usd, countAs: 'none' })
        return { mode: 'observe', ok: true, ref: null, logId, error: undefined }
      }
    } catch { /* the registry never blocks a post */ }
    // A DAILY CEILING PER ROOM (Eve audit 2026-10-07): ~61 automated posts in #vr-eve in eight days
    // and one human reply. Top-level posts from her own desks (cron:*) are capped per room per ET
    // day — default 6, app_settings eve_room_caps { default, [channelId]: n } — and what is over the
    // cap waits for tomorrow's morning post instead. Thread replies, answers to people and urgent
    // posts (verdict.urgent) are never capped.
    if (!p.exec.thread_ts && String(p.by || '').startsWith('cron:') && !verdict.urgent) {
      try {
        const { getSetting } = await import('@/lib/app-settings')
        const caps = (await getSetting<Record<string, number>>('eve_room_caps', {})) || {}
        const ch = String(p.exec.channel || p.exec.channel_id || '')
        const cap = Number(caps[ch] ?? caps.default ?? 6)
        if (cap >= 0) {
          const dayStart = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()) + 'T04:00:00Z').toISOString()
          const { count } = await supabaseAdmin().from('eve_said').select('key', { count: 'exact', head: true }).eq('channel', ch).eq('thread_ts', '').gte('last_at', dayStart)
          if ((count || 0) >= cap) {
            const logId = await recordAgentAction(p.action, { rung: verdict.rung, allowed: false, mode: 'observe', reason: `room cap — ${count} posts here today already (cap ${cap}); it waits for the morning post`, summary: p.summary, by: p.by, actor: p.actor, usd: p.usd, countAs: 'none' })
            return { mode: 'observe', ok: true, ref: null, logId, error: undefined }
          }
        }
      } catch { /* a cap that cannot be read never blocks a post */ }
    }
  }
  // NOTHING FROM HER OWN DESKS BETWEEN 8PM AND 7AM ET (Jon, 2026-11-05; enforced here 2026-11-09). The
  // window lived only in lib/eve/room-gate, so every post that came through this function — an
  // escalation at 9:48pm, an evening recap catching up at 8:48pm — went out on agent quiet hours alone
  // (10pm by default, and `urgent` skipped even those). A slack_post that a cron or a watch would make
  // outside the window is now held and posted by flushDeferred when the window opens. Not held: a
  // person's own ask (chat, the panel — `by` is not cron:/watch:), and a post the caller marked
  // `afterHours` (guest safety, a guest waiting now, a Salato or big-booking escalation). Door-code
  // asks never come through here (lib/eve/approvals posts them itself).
  if (p.action === 'slack_post' && verdict.mode === 'act' && !p.afterHours && /^(cron:|watch:)/.test(String(p.by || '')) && !inPostWindow()) {
    const r = await deferAction(p, 'action', verdict.settings, { until: nextPostWindowOpen(), label: `outside ${POST_WINDOW_ET.start}am–${POST_WINDOW_ET.end - 12}pm ET` })
    return { mode: 'deferred', ok: r.ok, ref: r.id || null, error: r.ok ? undefined : 'could not defer' }
  }
  if (verdict.mode === 'act') {
    let r: ExecResult
    if (act) {
      try { r = await act() } catch (e: any) { r = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    } else {
      r = await runExec(p.action, p.exec || {}, p.by, { actor: p.actor })
    }
    const logId = await recordAgentAction(p.action, { rung: verdict.rung, allowed: r.ok, mode: 'act', reason: r.ok ? verdict.reason : `act failed: ${r.error || 'unknown'}`, summary: r.ok && r.done ? r.done : p.summary, ref: r.ref || null, by: p.by, actor: p.actor, usd: p.usd, countAs: r.ok ? 'action' : 'none', undo: r.undo || undefined })
    if (r.ok) await afterAct(p.action, r, { by: p.by, actor: p.actor, watchKey: p.watchKey, subject: p.subject, summary: p.summary, metric: p.metric })
    if (r.ok && act && p.action === 'slack_post' && p.exec && (p.exec.channel || p.exec.channel_id)) {   // runExec's own executor records itself
      try { const { markSaid } = await import('./said'); await markSaid({ channel: String(p.exec.channel || p.exec.channel_id), threadTs: p.exec.thread_ts || null, text: String(p.sayText || p.exec.text || p.summary || ''), subject: p.subject || null, by: p.by, ts: r.ref || null }) } catch { /* best effort */ }
    }
    return { mode: 'act', ok: r.ok, ref: r.ref, error: r.error, done: r.done, logId, undo: r.undo || null }
  }
  if (verdict.mode === 'deferred') {
    const r = await deferAction(p, 'action', verdict.settings)
    return { mode: 'deferred', ok: r.ok, ref: r.id || null, error: r.ok ? undefined : 'could not defer' }
  }
  if (verdict.mode === 'propose') {
    const r = await proposeAction(p)
    return { mode: 'propose', ok: r.ok, ref: r.id || null, error: r.error }
  }
  if (verdict.mode === 'draft') {
    const r = await saveDraft(p, verdict.personLimit || undefined)
    await thinkAbout(verdict, p)
    return { mode: 'draft', ok: r.ok, ref: r.id || null }
  }
  await recordAgentAction(p.action, { rung: verdict.rung, allowed: false, mode: 'observe', reason: verdict.reason, summary: p.summary, by: p.by, actor: p.actor, usd: p.usd, countAs: 'none' })
  const th = await thinkAbout(verdict, p)
  return { mode: 'observe', ok: true, ref: th?.id || null }
}

/**
 * WHAT SHE IS THINKING (2026-09-21). An observe or draft step-down used to leave one log line and
 * throw the prepared action away. Now the whole thing — payload, draft, reason, the ask she would
 * have sent — is written as a thought (lib/eve/thoughts.ts) for the Thinking tab and the Command
 * Center line. Best-effort; never touches the step-down's own result.
 */
async function thinkAbout(verdict: AgentVerdict, p: Proposal): Promise<{ id?: string } | null> {
  if (p.action === 'memory_rule' || p.action === 'recommendation') return null
  try {
    const { recordThought, wouldHaveBeenFor } = await import('./thoughts')
    const source = p.by === 'chat' ? 'chat' : p.watchKey ? `watch:${p.watchKey}` : p.by.startsWith('watch:') ? p.by : p.by.startsWith('cron:eve-ask') ? 'ask' : p.by
    const r = await recordThought({
      action: p.action, payload: p.exec ?? null, why: p.why || verdict.reason, ask: p.summary, source, subject: p.subject || null,
      rungNow: verdict.rung, wouldHaveBeen: wouldHaveBeenFor(p.action), evidence: p.evidence || [], snippet: p.snippet || null,
      note: p.note || (p.exec ? null : 'no prepared payload'), by: p.by, actor: p.actor || null, cooldownHours: p.thoughtCooldownHours,
    })
    return r.ok ? { id: r.id } : null
  } catch { return null }
}

/**
 * ONE CALL FOR "EVE WANTS TO DO X" (the chat tool and the watches). Decides with agentAllowed, then
 * steps down. `p.exec` is the full payload the executor needs.
 */
export async function attemptAction(p: Proposal, opts: { ask?: boolean; urgent?: boolean; usd?: number } = {}): Promise<StepResult & { verdict: AgentVerdict }> {
  const verdict = await agentAllowed(p.action, { ask: opts.ask, urgent: opts.urgent, usd: opts.usd ?? (p.usd || undefined) })
  const r = await stepDown(verdict, p)
  return { ...r, verdict }
}

// ---- Executing an approved proposal --------------------------------------------------------------

/**
 * The executors live in lib/eve/executors.ts (one per ActionType). This is the thin adapter every
 * path in this file uses: a stored `exec` payload in, the executor's receipt out. `human` marks a
 * person's yes — the welded actions (guest_reply_send, guesty_write, calendar_block) refuse to run
 * without it, whatever the caller thinks the rung is.
 */
async function runExec(action: ActionType, exec: any, by: string, opts: { actor?: string | null; human?: boolean } = {}): Promise<ExecResult> {
  try {
    const { runExecutor } = await import('./executors')
    const r = await runExecutor(action, exec || {}, { by, actor: opts.actor || null, human: !!opts.human })
    return { ok: r.ok, done: r.ok ? (r.done || r.summary) : undefined, error: r.ok ? undefined : (r.error || r.summary), ref: r.ref || null, undo: r.undo || null }
  } catch (e: any) { return { ok: false, error: String(e?.message || e).slice(0, 200) } }
}

/**
 * A person said yes. The executor for the action runs with `human: true`, the row is closed with
 * the receipt, and — because the thing actually happened — it is logged with its undo and becomes
 * a graded recommendation. A deferred row may be approved too: "post it now" instead of waiting.
 */
export async function executeProposal(id: string, by: string): Promise<{ ok: boolean; done?: string; error?: string; logId?: string | null; undo?: any }> {
  let row: any = null
  try {
    const { data } = await supabaseAdmin().from('eve_actions').select('*').eq('id', id).maybeSingle()
    row = data
  } catch { /* below */ }
  const isAsk = row && row.kind === 'ask' && (row.payload?.type === 'action' || row.payload?.type === 'deferred')
  if (!row || (!isAsk && row.kind !== 'draft')) return { ok: false, error: 'that proposal is no longer on file' }
  if (row.status !== 'proposed') return { ok: false, error: `already ${row.status}` }
  const action = String(row.payload?.action || '') as ActionType
  const exec = row.payload?.exec || {}
  const s = await getAgentSettings()
  if (!s.enabled) return { ok: false, error: 'Agent mode is OFF — switch it on to let her carry this out, or do it by hand.' }
  // THE APPROVER LIST APPROVES (audit 2026-10-05). Settings → Eve → Agent mode names the approvers, and
  // until now that list only chose who was notified — any admin could execute from the panel. With
  // a list set, only those people (and the owner) may; an empty list keeps the old rule.
  // A desk-tier ask (a task, a guest draft or send, no money) takes a yes from any team member with a
  // Lighthouse login — `by` is always a resolved login here (a session, or a Slack account matched to one).
  // The rule itself is ./agent-rules mayApprove — the one the Slack drafts list applies too.
  const byEmail = String(by || '').toLowerCase().trim()
  if (!mayApprove(s, action, row.payload, byEmail, isSuperadmin(byEmail))) {
    const approvers = (s.approvers || []).map((x: any) => String(x).toLowerCase().trim()).filter(Boolean)
    if (personRuleOf(s, byEmail)) return { ok: false, error: `your approvals are limited (Settings → Eve → Agent mode → Team limits) — this one needs ${approvers.map(a => a.split('@')[0]).join(', ')}` }
    return { ok: false, error: `only an approver can carry this out (${approvers.map(a => a.split('@')[0]).join(', ')})` }
  }

  const nowISO = new Date().toISOString()
  // CLAIM FIRST (2026-09-28 audit, F20). A Telegram "yes" and a panel Approve a second apart both
  // passed the status check above and both ran the executor — two Breezeway tasks, two posts, a guest
  // messaged twice. The row now moves to 'executing' with a conditional update and only the caller
  // whose update lands carries on (flushDeferred and undoAction already work this way). If the
  // executor never gets to answer, the claim is put back so a person can approve it again.
  let claimed = false
  try {
    const { data, error } = await supabaseAdmin().from('eve_actions').update({ status: 'executing', decided_by: by, decided_at: nowISO }).eq('id', id).eq('status', 'proposed').select('id')
    claimed = !error && !!((data as any[]) || []).length
  } catch { claimed = false }
  if (!claimed) return { ok: false, error: 'already being carried out — it was approved a moment ago' }
  const close = async (status: string, result: any) => {
    try { await supabaseAdmin().from('eve_actions').update({ status, decided_by: by, decided_at: nowISO, executed_at: status === 'executed' ? nowISO : null, result }).eq('id', id) } catch { /* fine */ }
  }

  let out: ExecResult
  try {
    out = row.payload?.deferKind === 'proposal_notify'
      ? await (async () => { const n = await notifyProposal(String(exec?.proposal_id || ''), s); return n.notified.length ? { ok: true, done: `approver told via ${n.notified.join('+')}` } : { ok: false, error: n.error || 'undeliverable' } })()
      : await runExec(action, exec, 'chat', { actor: by, human: true })
  } catch (e: any) {
    try { await supabaseAdmin().from('eve_actions').update({ status: 'proposed', decided_by: null, decided_at: null }).eq('id', id).eq('status', 'executing') } catch { /* stays executing; the panel shows it */ }
    return { ok: false, error: String(e?.message || e).slice(0, 200) }
  }

  await close(out.ok ? 'executed' : 'failed', { by, ok: out.ok, done: out.done, error: out.error, ref: out.ref })
  if (out.ok && row.payload?.recommendation_id) { try { const { decideRecommendation } = await import('./recommendations'); await decideRecommendation(String(row.payload.recommendation_id), 'accepted', by, 'accepted: the action was carried out') } catch { /* fine */ } }
  const logId = await recordAgentAction(action, { rung: 2, allowed: out.ok, mode: 'act', reason: out.ok ? `approved by ${by}` : `approved by ${by} but failed: ${out.error}`, summary: out.ok && out.done ? out.done : String(row.payload?.summary || ''), ref: out.ref || id, by: 'chat', actor: by, countAs: out.ok ? 'action' : 'none', undo: out.undo || undefined })
  if (out.ok && row.payload?.deferKind !== 'proposal_notify') await afterAct(action, out, { by: String(row.payload?.by || 'chat'), actor: by, watchKey: row.payload?.watchKey || null, subject: row.payload?.subject || null, summary: String(row.payload?.summary || ''), metric: row.payload?.metric || null })
  return { ok: out.ok, done: out.done, error: out.error, logId, undo: out.undo || null }
}

export async function rejectProposal(id: string, by: string, note?: string): Promise<{ ok: boolean }> {
  try {
    const { data } = await supabaseAdmin().from('eve_actions').update({ status: 'rejected', decided_by: by, decided_at: new Date().toISOString(), result: note ? { note: note.slice(0, 300) } : null }).eq('id', id).eq('status', 'proposed').select('payload')
    // A "no" to an action that carried out a plan is a "no" to the plan: the ledger says rejected.
    const recId = ((data as any[]) || [])[0]?.payload?.recommendation_id
    if (recId) { try { const { decideRecommendation } = await import('./recommendations'); await decideRecommendation(String(recId), 'rejected', by, note ? `rejected on Telegram: ${note.slice(0, 200)}` : 'rejected with the proposal') } catch { /* ledger is best-effort */ } }
    await logAgent({ action: 'memory_rule', rung: 0, allowed: false, mode: 'observe', reason: `proposal rejected by ${by}`, ref: id, by: 'chat', actor: by })
    // A "NO" FROM SLACK OR TELEGRAM IS A DECLINE TOO (independent audit 2026-10-10). Only the Thinking
    // tab's "Not this" was remembered as a declined shape; a no in a digest thread taught her nothing,
    // so once rungs sat at propose the recurrence metric went blind. It is recorded the same way now.
    try {
      const row = ((data as any[]) || [])[0]
      const pl = row?.payload || {}
      const reason = String(note || '').replace(/^\s*(no|n|nope|nah|drop|skip|reject(?:ed)?|deny|\d+[\s,]*)+\s*[:—-]?\s*/i, '').trim()
      if (pl.action && !/^(yes|no|n|nope|nah)$/i.test(reason || 'no')) {
        const { recordThought, dismissThought } = await import('./thoughts')
        // The watch usually recorded this very thought when it proposed (same source + subject within a
        // day): recordThought hands that one back, and it is the one dismissed.
        const t = await recordThought({ action: pl.action, payload: pl.exec || null, why: String(pl.why || ''), ask: String(pl.summary || ''), source: pl.watchKey ? `watch:${pl.watchKey}` : String(pl.by || 'chat'), subject: pl.subject || null, rungNow: 2, wouldHaveBeen: 'propose', evidence: [], note: 'declined in a digest thread', by: String(pl.by || 'chat'), cooldownHours: 48 })
        if (t && (t as any).id) await dismissThought(String((t as any).id), by, reason || undefined)
      }
    } catch { /* the rejection stands */ }
    return { ok: true }
  } catch { return { ok: false } }
}

/** Open proposals, drafts and deferred work, for the panel. */
export async function listProposals(limit = 40): Promise<any[]> {
  try {
    const { data } = await supabaseAdmin().from('eve_actions').select('id,kind,payload,why,status,created_by,created_at,decided_by,decided_at,result')
      .in('kind', ['ask', 'draft']).order('created_at', { ascending: false }).limit(200)
    return ((data as any[]) || []).filter(r => r.kind === 'draft' || r.payload?.type === 'action' || r.payload?.type === 'deferred').slice(0, limit)
  } catch { return [] }
}

/**
 * The graveyard sweep (2026-09-21). A morning roll-up or an "affects a guest today" post that has
 * waited more than a day for a yes is about a day that is over: posting it now would be noise.
 * Expire them, log it, and let the queue hold only things still worth a decision. Run when the
 * panel loads.
 */
export async function expireStaleDigests(): Promise<number> {
  try {
    const cutoff = new Date(Date.now() - 24 * 3600_000).toISOString()
    const { data } = await supabaseAdmin().from('eve_actions').select('id,payload,created_at')
      .eq('kind', 'ask').eq('status', 'proposed').lt('created_at', cutoff).limit(200)
    const stale = ((data as any[]) || []).filter(r => (r.payload?.type === 'action' || r.payload?.type === 'deferred') && r.payload?.action === 'slack_post' && /roll-up|digest|urgent-today|affects a guest/i.test(String(r.payload?.summary || '')))
    let n = 0
    for (const r of stale) {
      try {
        const { data: upd } = await supabaseAdmin().from('eve_actions').update({ status: 'expired', decided_by: 'eve', decided_at: new Date().toISOString(), result: { note: 'expired: a day-of post older than 24h' } }).eq('id', r.id).eq('status', 'proposed').select('id')
        if (((upd as any[]) || []).length) { n++; await logAgent({ action: 'slack_post', rung: 2, allowed: false, mode: 'observe', reason: 'expired: a digest older than 24h is about a day that is over', summary: String(r.payload?.summary || ''), ref: String(r.id), by: 'eve' }) }
      } catch { /* next */ }
    }
    return n
  } catch { return 0 }
}

/** The strip at the top of the panel: how many wait, how many the approver was never told about. */
export async function queueStatus(): Promise<{ waiting: number; deferred: number; undeliverable: number; undeliverableWhy: string[] }> {
  const out = { waiting: 0, deferred: 0, undeliverable: 0, undeliverableWhy: [] as string[] }
  try {
    const { data } = await supabaseAdmin().from('eve_actions').select('id,payload,result').eq('kind', 'ask').eq('status', 'proposed').limit(300)
    for (const r of ((data as any[]) || [])) {
      const t = r.payload?.type
      if (t === 'deferred') out.deferred++
      else if (t === 'action') {
        out.waiting++
        if (r.result?.delivery === 'undeliverable') { out.undeliverable++; if (r.result?.error && out.undeliverableWhy.length < 3) out.undeliverableWhy.push(String(r.result.error).slice(0, 160)) }
      }
    }
  } catch { /* zeros */ }
  return out
}

/** PILOT ONE — what the pilot did (live) and what it would have done (sandbox), last 14 days, newest first. */
export async function pilotReport(days = 14): Promise<{ sandbox: any[]; live: any[]; byAction: Record<string, { sandbox: number; live: number }> }> {
  const out = { sandbox: [] as any[], live: [] as any[], byAction: {} as Record<string, { sandbox: number; live: number }> }
  try {
    const s = await getAgentSettings()
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    const { data } = await supabaseAdmin().from('eve_agent_log').select('id,at,action,mode,allowed,reason,summary,ref,by,outcome,outcome_note,undone_at').or(`reason.ilike.${s.pilot.name}%,reason.ilike.${s.pilotTwo.name}%`).gte('at', since).order('at', { ascending: false }).limit(600)
    for (const r0 of ((data as any[]) || [])) {
      const r = { ...r0, pilot: String(r0.reason || '').startsWith(s.pilotTwo.name) ? s.pilotTwo.name : s.pilot.name }
      const sandbox = /sandbox/i.test(String(r.reason || ''))
      const k = String(r.action)
      out.byAction[k] = out.byAction[k] || { sandbox: 0, live: 0 }
      if (sandbox) { out.sandbox.push(r); out.byAction[k].sandbox++ }
      else if (r.mode === 'act') { out.live.push(r); out.byAction[k].live++ }
    }
  } catch { /* an empty report */ }
  return out
}

export async function agentLog(limit = 100): Promise<any[]> {
  try {
    const { data } = await supabaseAdmin().from('eve_agent_log').select('*').order('at', { ascending: false }).limit(Math.min(Math.max(limit, 1), 500))
    return (data as any[]) || []
  } catch { return [] }
}

// ---- For the prompt -------------------------------------------------------------------------------

/** One paragraph, so she never claims she can or cannot act wrongly. */
export function renderAgentModeForPrompt(s: AgentSettings): string {
  if (!s.enabled) {
    return `AGENT MODE IS OFF. You observe, answer and draft. Nothing you do leaves this app: no Slack post, no Telegram message, no task, no door code, no message to a guest. propose_action still files a DRAFT in the Agent panel queue so the work is not lost — say it is drafted, not done. If something needs doing, say precisely what and who should do it. Your own notebook ("remember") and the recommendation ledger ("recommend") still work.`
  }
  const acts: string[] = [], proposes: string[] = [], drafts: string[] = [], off: string[] = []
  for (const a of ACTIONS) {
    const r = s.rungs[a.key]
    const m = modeOf(r)
    if (a.cap <= 1) continue
    if (m === 'act') acts.push(a.label.toLowerCase())
    else if (m === 'propose') proposes.push(a.label.toLowerCase())
    else if (m === 'draft') drafts.push(a.label.toLowerCase())
    else off.push(a.label.toLowerCase())
  }
  const quiet = `Quiet hours ${s.quietHours.start}–${s.quietHours.end} ET: anything you would act on is held and goes out on its own at ${s.quietHours.end}; nobody is woken for it.`
  return `AGENT MODE IS ON, inside a fence. propose_action is how you do things; it applies these rungs for you. You may ACT on your own for: ${acts.length ? acts.join(', ') : 'nothing yet'}. You must PROPOSE and wait for a yes for: ${proposes.length ? proposes.join(', ') : 'nothing'}. You only DRAFT (a person picks it up) for: ${drafts.length ? drafts.join(', ') : 'nothing'}.${off.length ? ` You do not do: ${off.join(', ')}.` : ''} Budgets today: ${s.budgets.actionsPerDay} actions, ${s.budgets.asksPerDay} asks, $${s.budgets.aiUsdPerDay} of AI; money over $${s.budgets.moneyCeilingUsd} always needs a yes. ${quiet} Say which of these applied after you call propose_action — never claim you already did a thing that was only proposed, and never say you cannot do something you may act on. Anything you did can be undone for 24 hours ("undo").${Object.keys(s.people || {}).length ? ' Some team members have limits on what they may ask you for (Team limits); propose_action applies them — when its outcome says "person limit", tell them plainly it was drafted for Jon instead.' : ''}`
}
