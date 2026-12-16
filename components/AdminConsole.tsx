'use client'
// THE ADMIN CONSOLE (/users).
//
// ── WHY THIS WAS REBUILT (Jon, 2026-08-26) ──────────────────────────────────────────────────────
// "We need to improve the user and setting tab, it's so bad, hard to manoeuvre, clunky and not
// user friendly. Customization should be easier to understand, manage and update. We need this to
// be operated without the need of Claude."
//
// What was actually wrong, in order of how much it hurt:
//
//   1. FOURTEEN ACCORDIONS IN ONE SCROLL, six of them open on arrival. Finding "where do I change
//      who gets the morning brief" meant reading fourteen headlines and guessing. There was no
//      search, and the titles were a mix of nouns ("PAR levels") and sentences ("People, crews &
//      agencies") that did not say what they controlled.
//   2. OPENING THE TAB FIRED TEN API CALLS before you had asked for anything, because those six
//      panels all load on mount.
//   3. EVERY PANEL SHIPPED IN ONE BUNDLE — 66kB of JavaScript to change a password, because Eve's
//      memory editor and the guest-order catalog were in the same chunk.
//   4. WHEN A SETTING DID NOTHING, NOTHING SAID WHY. The Vault panel worked perfectly and every
//      save failed, because VAULT_KEY was not set on the server and no screen mentioned it.
//
// So: Settings is now a DIRECTORY. You see a searchable list of what can be configured, each with
// a sentence saying what it controls; you open one at a time; and the panels load only when opened.
// Search matches keywords as well as titles, so "spanish" finds the brief and "password" finds
// share links — you look for the thing you want to change, not the panel somebody filed it under.
//
// System check is first on the list on purpose. It is the answer to #4 and the single biggest
// reason somebody had to come and ask me what was wrong.
import { AppearanceSettings } from '@/components/AppearanceSettings'
import { useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  Users, ShieldCheck, Sliders, ChevronRight, Search, X, ArrowLeft, Loader2, Lock,
  Activity, ListChecks, Mail, Bot, ShoppingBag, HardHat, Package, MessageSquare,
  DollarSign, Sparkles, Star, Building2, ShieldQuestion, Share2, CalendarClock, Plug, Timer, Tags, Cpu, PhoneCall,
  Palette,
} from 'lucide-react'
import { UsersAdmin } from '@/components/UsersAdmin'
import { RolesAdmin } from '@/components/RolesAdmin'
import { SystemCheck } from '@/components/SystemCheck'
import { GARDEN_PAGE_DEFS } from '@/lib/garden/pages'
import type { RolesRegistry } from '@/components/RolesAdmin'

// The hotel's pages as the Roles editor's registry (same editor, the hotel's API).
const GARDEN_REGISTRY: RolesRegistry = {
  features: GARDEN_PAGE_DEFS.map(p => ({ key: p.key, label: p.label, path: p.to, group: p.section === 'Admin' ? 'Settings' : p.section })),
  groupOrder: ['Overview', 'Operations', 'Guests', 'Money', 'Settings'],
  api: '/api/garden/roles', defaultLanding: '/garden', newPerms: { today: 'view', handbook: 'view' },
}

// ── LAZY PANELS ─────────────────────────────────────────────────────────────────────────────────
// One chunk each, fetched the moment you open that setting and never before. This is what takes
// the tab from "download everything to change one number" back to something a phone can open.
const spin = () => (
  <div className="py-8 flex items-center justify-center gap-2 text-muted text-[13px]">
    <Loader2 size={14} className="animate-spin" /> Loading&hellip;
  </div>
)
const L = {
  eve: dynamic(() => import('@/components/EveAdmin').then(m => m.EveAdmin), { loading: spin, ssr: false }),
  ops: dynamic(() => import('@/components/OpsPresetsAdmin').then(m => m.OpsPresetsAdmin), { loading: spin, ssr: false }),
  brief: dynamic(() => import('@/components/OpsBriefAdmin').then(m => m.OpsBriefAdmin), { loading: spin, ssr: false }),
  automation: dynamic(() => import('@/components/TaskAutomationAdmin').then(m => m.TaskAutomationAdmin), { loading: spin, ssr: false }),
  orders: dynamic(() => import('@/components/GuestOrdersAdmin').then(m => m.GuestOrdersAdmin), { loading: spin, ssr: false }),
  crews: dynamic(() => import('@/components/CrewRolesAdmin').then(m => m.CrewRolesAdmin), { loading: spin, ssr: false }),
  par: dynamic(() => import('@/components/ParAdmin').then(m => m.ParAdmin), { loading: spin, ssr: false }),
  slack: dynamic(() => import('@/components/SlackRulesAdmin').then(m => m.SlackRulesAdmin), { loading: spin, ssr: false }),
  approvals: dynamic(() => import('@/components/ApprovalLimitsAdmin').then(m => m.ApprovalLimitsAdmin), { loading: spin, ssr: false }),
  listingAi: dynamic(() => import('@/components/ListingAiAdmin').then(m => m.ListingAiAdmin), { loading: spin, ssr: false }),
  reviewVoice: dynamic(() => import('@/components/ReviewVoiceAdmin').then(m => m.ReviewVoiceAdmin), { loading: spin, ssr: false }),
  notices: dynamic(() => import('@/components/ReservationEmailsAdmin').then(m => m.ReservationEmailsAdmin), { loading: spin, ssr: false }),
  salato: dynamic(() => import('@/components/SalatoVerifyEmailAdmin').then(m => m.SalatoVerifyEmailAdmin), { loading: spin, ssr: false }),
  // Moved here from the retired bare /salato page (2026-09-28 audit) — its only editor.
  salatoUnits: dynamic(() => import('@/components/SalatoUnitsPicker').then(m => m.SalatoUnitsPicker), { loading: spin, ssr: false }),
  share: dynamic(() => import('@/components/ShareLinksCard').then(m => m.ShareLinksCard), { loading: spin, ssr: false }),
  taskCats: dynamic(() => import('@/components/TaskCategoriesAdmin').then(m => m.TaskCategoriesAdmin), { loading: spin, ssr: false }),
  revAudit: dynamic(() => import('@/components/ReviewAuditPanel').then(m => m.ReviewAuditPanel), { loading: spin, ssr: false }),
  cadences: dynamic(() => import('@/components/CadencesAdmin').then(m => m.CadencesAdmin), { loading: spin, ssr: false }),
  // Three former pages, folded in by the September audit (pass 2): /integrations and
  // /settings/labor redirect to their panel here; /settings/custom-fields was removed.
  integrations: dynamic(() => import('@/components/IntegrationsAdmin').then(m => m.IntegrationsAdmin), { loading: spin, ssr: false }),
  laborSettings: dynamic(() => import('@/components/LaborSettings').then(m => m.LaborSettings), { loading: spin, ssr: false }),
  customFields: dynamic(() => import('@/components/CustomFieldsAdmin').then(m => m.CustomFieldsAdmin), { loading: spin, ssr: false }),
  talkroute: dynamic(() => import('@/components/TalkrouteAdmin').then(m => m.TalkrouteAdmin), { loading: spin, ssr: false }),
  aiModels: dynamic(() => import('@/components/AiModelsAdmin').then(m => m.AiModelsAdmin), { loading: spin, ssr: false }),
  // The Garden Hotel's panels (business="garden").
  gSettings: dynamic(() => import('@/components/GardenSettings').then(m => m.GardenSettings), { loading: spin, ssr: false }),
  gDesk: dynamic(() => import('@/components/GardenDesk').then(m => m.GardenDesk), { loading: spin, ssr: false }),
  gTeam: dynamic(() => import('@/components/GardenTeam').then(m => m.GardenTeam), { loading: spin, ssr: false }),
  gAdam: dynamic(() => import('@/components/AdamAdmin').then(m => m.AdamAdmin), { loading: spin, ssr: false }),
  gHomebase: dynamic(() => import('@/components/GardenHomebase').then(m => m.GardenHomebase), { loading: spin, ssr: false }),
  gBotanicaSlack: dynamic(() => import('@/components/GardenBotanicaSlack').then(m => m.GardenBotanicaSlack), { loading: spin, ssr: false }),
}

// ── THE DIRECTORY ───────────────────────────────────────────────────────────────────────────────
// `blurb` is the promise this entry makes; `find` is everything somebody might type when looking
// for it, including words that appear nowhere in the title. Both are the difference between a list
// you scan and a list you search.
type Entry = {
  key: string
  title: string
  blurb: string
  find: string
  group: string
  Icon: any
  ownerOnly?: boolean
  render: (p: { isOwner: boolean; canEdit?: boolean }) => React.ReactNode
  need?: string        // garden: the hotel page key whose level gates this panel (full = edit it)
}

const ENTRIES: Entry[] = [
  {
    key: 'appearance', title: 'Appearance', group: 'Start here', Icon: Palette,
    blurb: 'How Lighthouse looks for you: the October 2026 look, or Legacy (the app as it was before). Saved per person.',
    find: 'appearance theme look legacy old new design colors font dark light revert switch',
    render: () => <AppearanceSettings />,
  },
  {
    key: 'health', title: 'System check', group: 'Start here', Icon: Activity,
    blurb: 'Whether the integrations and keys these settings depend on are actually working — and what to do when one is not.',
    find: 'health status broken error vault key homebase slack email api down not working missing env',
    render: () => <SystemCheck />,
  },

  {
    key: 'integrations', title: 'Integrations', group: 'Start here', Icon: Plug,
    blurb: 'The outside apps Lighthouse talks to — Slack, outbound email, Guesty, Breezeway, Homebase — and whether each background feed is actually listening.',
    find: 'integrations connected apps slack email guesty breezeway homebase feed sync status listening webhook connect',
    render: () => <L.integrations />,
  },
  {
    key: 'talkroute', title: 'Talkroute (phone)', group: 'Communications', Icon: PhoneCall,
    blurb: 'Connect the phone system. Welcome calls get marked by the call record itself (answered / voicemail / no answer), and texts and voicemails show in Messages.',
    find: 'talkroute phone calls call log welcome call answered picked up voicemail sms text texting inbox webhook api key dial',
    render: () => <L.talkroute />,
  },
  {
    key: 'review-audit', title: 'Review audit', group: 'Start here', Icon: Star,
    blurb: 'Are guest reviews still arriving? Compares checkouts against reviews per channel, and names the recent stays with no review so you can spot-check one on Airbnb.',
    find: 'review reviews audit airbnb vrbo booking missing not coming in stopped channel guesty stale',
    render: () => <L.revAudit />,
  },

  {
    key: 'task-cats', title: 'Task categories', group: 'Operations', Icon: Bot,
    blurb: 'The counters on Today in Ops and in the daily briefs — add a category, change a symbol, or fix which task names land where.',
    find: 'category categories counter tile departure cleaning glitch maintenance inspection audit pool pest rule regex classify type symbol icon',
    render: () => <L.taskCats isAdmin />,
  },
  {
    key: 'ops', title: 'Today-in-Ops presets', group: 'Operations', Icon: ListChecks, ownerOnly: true,
    blurb: 'Which vendor cleans which building, the cleaner roster and ratios, the 4pm deadline and the at-risk window.',
    find: 'vendor botanica cleaner roster ratio deadline 4pm at risk timing audit cadence clean time benchmark',
    render: p => <L.ops isOwner={p.isOwner} />,
  },
  {
    key: 'cadences', title: 'Preventative cadences', group: 'Operations', Icon: CalendarClock, ownerOnly: true,
    blurb: 'The work that comes due on a clock — A/C deep cleans, filters, batteries, deep cleans — and the caps that keep the daily suggestion list short enough to actually work.',
    find: 'preventative preventive cadence suggestion suggestions battery batteries ac air conditioning filter deep clean dryer vent water heater interval every six months schedule due overdue automation cap proximity pm',
    render: p => <L.cadences isOwner={p.isOwner} />,
  },
  {
    key: 'automation', title: 'Task automation', group: 'Operations', Icon: Bot, ownerOnly: true,
    blurb: 'Inspections the app creates by itself: pre-arrival for big or VIP stays, and a quality walk after a bad review. Plus who is never assigned in Breezeway.',
    find: 'auto inspection arrival vip owner stay bad review rating threshold breezeway automatic notice draft long stay never assign exclude block owner office person people',
    render: p => <L.automation isOwner={p.isOwner} />,
  },
  {
    key: 'par', title: 'PAR levels (restock)', group: 'Operations', Icon: Package, ownerOnly: true,
    blurb: 'How much of each essential a unit should hold, per unit, guest, bedroom, bathroom or bed.',
    find: 'par restock inventory supplies essentials towels linen amenities quantity',
    render: p => <L.par isOwner={p.isOwner} />,
  },

  {
    key: 'brief', title: 'Morning brief & daily emails', group: 'Communications', Icon: Mail, ownerOnly: true,
    blurb: 'Who receives the ops brief and the day sheets — and which language each crew gets them in.',
    find: 'morning brief email recipients day sheet spanish english language maintenance brief labor true-up salato digest sender mailbox staffing margin',
    render: p => <L.brief isOwner={p.isOwner} />,
  },
  {
    key: 'slack', title: 'Slack alerts & rules', group: 'Communications', Icon: MessageSquare, ownerOnly: true,
    blurb: 'Where each alert goes, who approves what, and the thresholds behind "worth knowing".',
    find: 'slack channel alert notification approver overtime expiry tone big booking long stay area building',
    render: p => <L.slack isOwner={p.isOwner} />,
  },
  {
    key: 'notices', title: 'Front-desk notices', group: 'Communications', Icon: Building2, ownerOnly: true,
    blurb: 'The arrival notice each building gets: recipients, subject, body and how far ahead it sends.',
    find: 'front desk notice building elser reservation email template lead hours attach form preview',
    render: p => <L.notices isOwner={p.isOwner} />,
  },
  {
    key: 'salato', title: 'Salato verification email', group: 'Communications', Icon: ShieldQuestion,
    blurb: 'Who is told when a Salato guest finishes ID verification.',
    find: 'salato verification id selfie email recipients cc notify',
    render: () => <L.salato />,
  },
  {
    key: 'salato-units', title: 'Salato front-desk units', group: 'Communications', Icon: Building2,
    blurb: 'Which units the Salato board, its share link, ID verification and the daily email cover.',
    find: 'salato units unit list front desk board share link listing add building verification daily email',
    render: () => <L.salatoUnits />,
  },

  {
    key: 'crews', title: 'People, crews & agencies', group: 'Team & money', Icon: HardHat, ownerOnly: true,
    blurb: 'Which crew each person works in, which agency they come from, and what that agency costs.',
    find: 'crew housekeeping maintenance agency atlantic fee hourly rate loaded cost w2 contractor department supervisor',
    render: p => <L.crews isOwner={p.isOwner} />,
  },
  {
    key: 'labor-settings', title: 'Labor thresholds', group: 'Team & money', Icon: Timer, ownerOnly: true,
    blurb: 'Per-market labor % bands, clock-in grace, the overtime week and the attribution gate — the numbers behind the Labor board, the Schedule strip and the briefs.',
    find: 'labor settings threshold band percent grace clock in overtime week attribution gate market homebase',
    render: () => <L.laborSettings />,
  },
  {
    key: 'approvals', title: 'Approval limits', group: 'Team & money', Icon: DollarSign, ownerOnly: true,
    blurb: 'How much can be approved without you, in general and per owner.',
    find: 'approval limit spend ceiling gm auto approve owner override purchase money',
    render: p => <L.approvals isOwner={p.isOwner} />,
  },
  {
    key: 'orders', title: 'Guest orders', group: 'Team & money', Icon: ShoppingBag, ownerOnly: true,
    blurb: 'The pre-arrival extras guests can buy: catalog, pricing, cutoffs and which buildings offer them.',
    find: 'guest order pre-arrival extras catalog product price tax cutoff charge hub building branding',
    render: p => <L.orders isOwner={p.isOwner} />,
  },

  {
    key: 'ai-models', title: 'AI models — which model runs which task', group: 'AI', Icon: Cpu, ownerOnly: true,
    blurb: 'Every job the app hands to Claude, what it is asked to do, who reads the answer, and which model does it. Change a row to trade cost for depth — live within a minute, no deploy.',
    find: 'ai model models opus sonnet haiku cost price cheaper expensive api bill anthropic tokens eve sentiment polish which model',
    render: p => <L.aiModels isOwner={p.isOwner} />,
  },
  {
    key: 'eve', title: 'Eve — memory, voice & direction', group: 'AI', Icon: Sparkles, ownerOnly: true,
    blurb: 'What Eve knows, how she sounds, what she is told to push on, and where her approvals land.',
    find: 'eve ai memory voice direction recommendation approvals channel audit questions learn thinking thoughts observe what she would have done agent mode watches',
    render: p => <L.eve canEdit={p.isOwner} />,
  },
  {
    key: 'listing-ai', title: 'Listing copy — voice & training', group: 'AI', Icon: Star, ownerOnly: true,
    blurb: 'Teach the AI how your listings should sound — the house voice, real examples per field, the phrases it must never write, and the length rules. Also the photo and enhance prompts.',
    find: 'listing ai copy prompt photo enhance preset title description honesty optimize voice tone training train retrain example examples banned never write cliche nestled style writing copywriter',
    render: p => <L.listingAi isOwner={p.isOwner} />,
  },
  {
    key: 'review-voice', title: 'Review-reply voice', group: 'AI', Icon: Star,
    blurb: 'How replies to guest reviews should sound, with examples and a playground to test it.',
    find: 'review reply voice tone guideline example playground airbnb response',
    render: () => <L.reviewVoice />,
  },

  {
    key: 'custom-fields', title: 'Guesty custom fields', group: 'Operations', Icon: Tags,
    blurb: 'Which Guesty custom fields Lighthouse tracks, and which of them count as KPIs.',
    find: 'custom field fields guesty track tracked kpi slug sync sensitive guest welcome call verified vip',
    render: () => <L.customFields />,
  },
  {
    key: 'share', title: 'Share links & passwords', group: 'Access', Icon: Share2,
    blurb: 'The passwords on the vendor board, owner audit, marketing links, Salato rules and the Vault code.',
    find: 'password share link vendor owner audit marketing salato rules vault code secret access',
    render: () => <L.share />,
  },
]

const GROUP_ORDER = ['Start here', 'Operations', 'Communications', 'Team & money', 'AI', 'Access']

// ── THE GARDEN HOTEL'S DIRECTORY ────────────────────────────────────────────────────────────────
// Same console, same directory, same search — the hotel's own settings behind it (Jon, 2026-09-29:
// "it should still be users and settings… same web app, same design, just different API
// connections"). Each entry is gated by the hotel role's level on its page key.
const GARDEN_ENTRIES: Entry[] = [
  { key: 'feeds', title: 'Cloudbeds & feeds', group: 'Start here', Icon: Plug, need: 'setup',
    blurb: 'Whether Cloudbeds is connected, when each feed last synced — rooms, reservations, housekeeping, calendar, payments — and a sync now.',
    find: 'cloudbeds connect api key property sync status feeds integration health broken',
    render: p => <L.gDesk view="setup" canEdit={!!p.canEdit} owner={p.isOwner} /> },
  { key: 'homebase', title: 'Homebase (labor)', group: 'Start here', Icon: Timer, need: 'staff',
    blurb: 'The hotel\'s contract labor on Homebase — connect its account or its location in Stay\'s, match people to the roster, and see the week\'s hours and cost.',
    find: 'homebase labor hours timecards punches clock in payroll contract 1099 wages cost staff connect location',
    render: p => <L.gHomebase owner={p.isOwner} canEdit={!!p.canEdit} /> },
  { key: 'hotel', title: 'Hotel profile', group: 'Start here', Icon: Building2, need: 'settings',
    blurb: 'Name, desk phone, manager, check-in and check-out times, the Slack channel the hotel posts to.',
    find: 'hotel name phone manager check in check out time slack channel address profile',
    render: p => <L.gSettings only="hotel" owner={p.isOwner} canEdit={!!p.canEdit} /> },
  { key: 'triggers', title: 'Triggers & automations', group: 'Operations', Icon: Bot, need: 'settings',
    blurb: 'When something happens at the hotel (an arrival tomorrow, a dirty room, a missed call, a bad review), what the app does by itself.',
    find: 'trigger triggers automation automatic event rule action queue call task slack review',
    render: p => <L.gSettings only="triggers" owner={p.isOwner} canEdit={!!p.canEdit} /> },
  // Jon, 2026-12-16: checkouts (hotel / Airbnb) and stayover cleans to the VR Botanica Slack each morning, built and
  // triggered in Lighthouse. Gated like the hotel's other settings: view sees the preview, full switches it or posts.
  { key: 'botanica-slack', title: 'Botanica Slack: checkouts & stayovers', group: 'Operations', Icon: MessageSquare, need: 'settings',
    blurb: 'One post each morning to the VR Botanica Slack: today\'s checkouts split hotel / Airbnb (by source), then the stayover cleans (none for Airbnb). Switch, time, channel, preview and Send now.',
    find: 'botanica slack checkout checkouts stayover stayovers housekeeping airbnb virtual rooms morning post vr-botanica channel turnover',
    render: p => <L.gBotanicaSlack owner={p.isOwner} /> },
  { key: 'staff', title: 'Staff roster', group: 'Team & money', Icon: HardHat, need: 'staff',
    blurb: 'The hotel\'s front desk, housekeeping, maintenance and managers — who reports to whom. The scheduler plans shifts from this list.',
    find: 'staff roster team housekeeping front desk maintenance manager department reports to crew people',
    render: p => <L.gTeam rosterOnly canEdit={!!p.canEdit} /> },
  { key: 'voice', title: 'Guest voice', group: 'Communications', Icon: MessageSquare, need: 'settings',
    blurb: 'How the hotel sounds in welcome calls, messages and review replies — guidelines, examples, sign-off, languages.',
    find: 'voice tone guest message welcome call script review reply sign off language spanish example',
    render: p => <L.gSettings only="voice" owner={p.isOwner} canEdit={!!p.canEdit} /> },
  { key: 'phone', title: 'Phone system', group: 'Communications', Icon: PhoneCall, need: 'settings',
    blurb: 'Which phone provider the desk uses and how its calls reach the call desk.',
    find: 'phone talkroute twilio ringcentral webhook calls voicemail number provider',
    render: p => <L.gSettings only="phone" owner={p.isOwner} canEdit={!!p.canEdit} /> },
  { key: 'adam', title: 'Adam — name, voice & direction', group: 'AI', Icon: Sparkles, need: 'adam',
    blurb: 'How Adam sounds, what he is told to push on, and whether he is switched on. What he knows lives on his tab.',
    find: 'adam ai agent voice direction name switch off assistant',
    render: p => <L.gAdam only="voice" owner={p.isOwner} canEdit={!!p.canEdit} /> },
  { key: 'ai-models', title: 'AI models — which model runs which task', group: 'AI', Icon: Cpu, ownerOnly: true,
    blurb: 'Every job the app hands to Claude — Adam\'s included — and which model does it.',
    find: 'ai model models opus sonnet haiku cost adam',
    render: p => <L.aiModels isOwner={p.isOwner} /> },
]

type Tab = 'people' | 'roles' | 'settings'
const TABS: { key: Tab; label: string; Icon: any }[] = [
  { key: 'people', label: 'People', Icon: Users },
  { key: 'roles', label: 'Roles', Icon: ShieldCheck },
  { key: 'settings', label: 'Settings', Icon: Sliders },
]

export function AdminConsole({ myEmail, isOwner, business = 'vr', gLevels, canVr = false }: { myEmail: string; isOwner: boolean; business?: 'vr' | 'garden'; gLevels?: Record<string, string>; canVr?: boolean }) {
  const G = business === 'garden'
  const RANK: Record<string, number> = { off: 0, view: 1, edit: 2, full: 3 }
  const lvl = (k?: string) => (k && gLevels ? RANK[gLevels[k] || 'off'] || 0 : 0)
  const ALL: Entry[] = G ? GARDEN_ENTRIES.filter(e => !e.need || lvl(e.need) >= 1) : ENTRIES
  const canPeople = !G || lvl('users') >= 1
  const panelOwner = (e: Entry) => G ? (e.need ? lvl(e.need) >= 3 : isOwner) : isOwner
  const panelEdit = (e: Entry) => G ? (e.need ? lvl(e.need) >= 2 : isOwner) : isOwner
  const [tab, setTab] = useState<Tab>(business === 'garden' && !(gLevels && ['view', 'edit', 'full'].includes(gLevels.users || '')) ? 'settings' : 'people')
  const [panel, setPanel] = useState<string | null>(null)
  const [q, setQ] = useState('')
  // Unseen thoughts (what Eve would have done) — a badge on the Eve entry. Admins only; a 403 is a 0.
  const [eveThoughts, setEveThoughts] = useState(0)
  useEffect(() => {
    let alive = true
    fetch('/api/eve/thoughts?count=1').then(r => (r.ok ? r.json() : null)).then(j => { if (alive && j?.ok) setEveThoughts(Number(j.unseen) || 0) }).catch(() => {})
    return () => { alive = false }
  }, [panel])

  // Deep links: /users?tab=settings&panel=brief opens straight into the morning brief.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const t = sp.get('tab')
    if (t === 'roles' || t === 'settings' || t === 'people') setTab(t)
    const p = sp.get('panel')
    if (p && ALL.some(e => e.key === p)) { setTab('settings'); setPanel(p) }
  }, [])
  const writeUrl = (t: Tab, p: string | null) => {
    const url = new URL(window.location.href)
    url.searchParams.set('tab', t)
    if (p) url.searchParams.set('panel', p); else url.searchParams.delete('panel')
    window.history.replaceState(null, '', url.toString())
  }
  const pickTab = (t: Tab) => { setTab(t); setPanel(null); writeUrl(t, null) }
  const openPanel = (k: string) => { setPanel(k); writeUrl('settings', k); window.scrollTo({ top: 0 }) }
  const closePanel = () => { setPanel(null); writeUrl('settings', null) }

  const hits = useMemo(() => {
    const n = q.trim().toLowerCase()
    if (!n) return ALL
    return ALL.filter(e => (e.title + ' ' + e.blurb + ' ' + e.find + ' ' + e.group).toLowerCase().includes(n))
  }, [q, ALL])

  const current = panel ? ALL.find(e => e.key === panel) || null : null

  return (
    <div>
      <div className="sticky top-0 z-20 -mx-3 px-3 py-1.5 bg-app/95 backdrop-blur sm:static sm:mx-0 sm:px-0 sm:py-0 sm:bg-transparent sm:backdrop-blur-none mb-3 sm:mb-5">
        <div className="inline-flex rounded-xl border border-line bg-white p-1">
          {TABS.filter(t => canPeople || t.key === 'settings').map(({ key, label, Icon }) => (
            <button key={key} onClick={() => pickTab(key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition-colors ${tab === key ? 'bg-brand-600 text-white' : 'text-muted hover:text-ink'}`}>
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'people' && canPeople && <UsersAdmin myEmail={myEmail} isOwner={G ? lvl('users') >= 3 : isOwner} business={business} canVr={canVr} />}
      {tab === 'roles' && canPeople && <RolesAdmin isOwner={G ? lvl('users') >= 3 : isOwner} registry={G ? GARDEN_REGISTRY : undefined} />}

      {tab === 'settings' && (current ? (
        // ── ONE SETTING, FULL WIDTH ──
        <div>
          <button onClick={closePanel}
            className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-muted hover:text-ink mb-2.5">
            <ArrowLeft size={13} /> All settings
          </button>
          <div className="rounded-2xl border border-line bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-line bg-app/40">
              <div className="flex items-center gap-2 flex-wrap">
                <current.Icon size={15} className="text-muted shrink-0" />
                <h2 className="text-[15px] font-bold text-ink">{current.title}</h2>
                {(G ? !panelOwner(current) : current.ownerOnly && !isOwner) && (
                  <span className="text-[10.5px] font-bold px-1.5 py-0.5 rounded-md bg-app text-muted border border-line inline-flex items-center gap-1">
                    <Lock size={9} /> View only
                  </span>
                )}
              </div>
              <p className="text-[12.5px] text-muted mt-1">{current.blurb}</p>
            </div>
            <div className="p-4">{current.render({ isOwner: panelOwner(current), canEdit: panelEdit(current) })}</div>
          </div>
        </div>
      ) : (
        // ── THE DIRECTORY ──
        <div>
          <div className="relative mb-3">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input value={q} onChange={e => setQ(e.target.value)} autoComplete="off"
              placeholder={G ? 'What do you want to change? Try “cloudbeds”, “voice”, “staff”…' : 'What do you want to change? Try “spanish”, “password”, “approve”…'}
              className="w-full rounded-xl border-2 border-line bg-white pl-9 pr-8 py-2.5 text-[13.5px] focus:outline-none focus:border-ink" />
            {q && <button onClick={() => setQ('')} title="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink"><X size={13} /></button>}
          </div>

          {hits.length === 0 && (
            <div className="rounded-2xl border border-line bg-white px-4 py-8 text-center">
              <p className="text-[13.5px] font-semibold text-ink">Nothing matches &ldquo;{q}&rdquo;.</p>
              <p className="text-[12.5px] text-muted mt-1">Try a word for the thing itself &mdash; a channel, an email, a price, a password.</p>
            </div>
          )}

          {GROUP_ORDER.map(g => {
            const rows = hits.filter(e => e.group === g)
            if (!rows.length) return null
            return (
              <div key={g} className="mb-4">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted mb-1.5">{g}</p>
                <div className="rounded-2xl border border-line bg-white overflow-hidden divide-y divide-line">
                  {rows.map(e => (
                    <button key={e.key} onClick={() => openPanel(e.key)}
                      className="w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-app/50">
                      <e.Icon size={15} className="text-muted shrink-0 mt-0.5" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[13.5px] font-bold text-ink">{e.title}</span>
                          {e.key === 'eve' && eveThoughts > 0 && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-brand-600 text-white" title="What she would have done, not yet seen">{eveThoughts} thought{eveThoughts === 1 ? '' : 's'}</span>
                          )}
                          {(G ? !panelOwner(e) : e.ownerOnly && !isOwner) && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-app text-muted border border-line inline-flex items-center gap-1">
                              <Lock size={8} /> view only
                            </span>
                          )}
                        </span>
                        <span className="block text-[12px] text-muted mt-0.5 leading-snug">{e.blurb}</span>
                      </span>
                      <ChevronRight size={15} className="text-muted shrink-0 mt-0.5" />
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
