// OUR STORY ← SLACK PHOTOS (Jon, 2026-12-09: "Should pull photos from slack of group photos, new listing, etc").
//
// SUGGESTIONS ONLY. Photos posted in two channels are copied into the private `story` bucket and offered in
// the timeline's edit mode as "Suggested from Slack" cards. Nothing reaches the timeline until a person picks
// one: attach it to an entry, make it a new entry, or skip it (skipped cards can be put back).
//
// Which channels: #everybody (group photos, team moments) and #vr-social-media-content (new listings,
// buildings). NEVER the ops channels — housekeeping, maintenance, damage reports, lost and found and cameras
// hold guests' homes and belongings, not our story. The allow-list is by channel id/name and the ops names are
// refused again on top of it, so a renamed channel can't slip in.
//
// Photos from #vr-social-media-content that name a building ("Arya", "Eden") are also offered on that
// building's own timeline entries (comes online, new units).
//
// Copying needs Slack's files:read scope (same as Lost & Found). Without it the scan stores no cards and the
// page shows one line asking Jon to reconnect Slack.
//
// State lives in app_settings `history_slack` (no table, no migration): per-channel bookmark, the cards,
// and which were used or skipped.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { slackGet, fetchChannels, fetchUsers } from './slack'
import { copySlackImages, cleanText, FILES_READ_HINT } from './lost-found-slack'
import { SOCIAL_CHANNEL_ID, storyChannelOk, buildingIn } from './story-rules'

const KEY = 'history_slack'
const BUCKET = 'story'
const FIRST_LOOK_DAYS = 120
const MAX_CARDS = 300
const MAX_POSTS_PER_SCAN = 25

export type SlackCard = {
  id: string                // channel:ts
  channel: string; channelName: string
  ts: string; date: string  // ET day
  caption: string; by: string | null   // poster's first name
  paths: string[]
  buildingId: string | null
  status: 'new' | 'used' | 'skipped'
  usedOn?: string | null
}
type State = { cards: SlackCard[]; marks: Record<string, string>; lastScanAt: string | null; error: string | null }
const str = (v: any) => (v == null ? '' : String(v))
const etDay = (ts: string) => new Date(Number(ts) * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

async function load(): Promise<State> {
  const raw = await getSettingFresh<Partial<State>>(KEY, {})
  return {
    cards: Array.isArray(raw?.cards) ? raw.cards as SlackCard[] : [],
    marks: raw?.marks && typeof raw.marks === 'object' ? raw.marks as Record<string, string> : {},
    lastScanAt: str(raw?.lastScanAt) || null,
    error: str(raw?.error) || null,
  }
}
const save = (s: State, by: string | null) => setSetting(KEY, { ...s, cards: s.cards.slice(-MAX_CARDS) }, by)

async function channels(): Promise<{ id: string; name: string }[]> {
  const all = await fetchChannels().catch(() => [] as any[])
  const out: { id: string; name: string }[] = []
  const social = all.find((c: any) => c.id === SOCIAL_CHANNEL_ID)
  out.push({ id: SOCIAL_CHANNEL_ID, name: social?.name || 'vr-social-media-content' })
  const every = all.find((c: any) => c.name === 'everybody')
  if (every) out.push({ id: every.id, name: every.name })
  return out.filter(c => storyChannelOk(c.id, c.name))
}

const isImg = (f: any) => /^image\//.test(str(f?.mimetype)) || /\.(jpe?g|png|heic|webp)$/i.test(str(f?.name))

/** Read both channels since the last look and copy new photo posts into cards. */
export async function scanSlackPhotos(by: string | null): Promise<{ ok: boolean; added: number; error: string | null }> {
  const t0 = Date.now()
  const db = supabaseAdmin()
  const s = await load()
  const known = new Set(s.cards.map(c => c.id))
  const users: Record<string, string> = {}
  try { for (const u of await fetchUsers()) users[u.id] = u.name } catch { /* names fall back */ }
  const buildings = await db.from('dim_building').select('id,label').then(r => (r.data || []) as any[], () => [])
  let added = 0, error: string | null = null, budget = MAX_POSTS_PER_SCAN
  for (const ch of await channels()) {
    const markKey = ch.id
    const oldest = s.marks[markKey] || String(Math.floor(Date.now() / 1000) - FIRST_LOOK_DAYS * 86400)
    const posts: any[] = []
    let cursor = ''
    for (let page = 0; page < 5; page++) {
      const j = await slackGet('conversations.history', { channel: ch.id, oldest, limit: '200', ...(cursor ? { cursor } : {}) })
      if (!j.ok) { error = 'Slack: ' + j.error + (j.error === 'not_in_channel' ? ' — Lighthouse is not in #' + ch.name + '. In that channel type: /invite @Eve' : ''); break }
      for (const x of (j.messages || []) as any[]) {
        if (x?.type !== 'message' || x.bot_id) continue
        if (x.subtype && x.subtype !== 'file_share') continue
        const files = (Array.isArray(x.files) ? x.files : []).filter(isImg)
        if (files.length) posts.push({ ts: str(x.ts), user: str(x.user), text: str(x.text), files })
      }
      cursor = j.response_metadata?.next_cursor || ''
      if (!j.has_more || !cursor) break
    }
    posts.sort((a, b) => Number(a.ts) - Number(b.ts))
    let mark = oldest
    for (const p of posts) {
      if (budget <= 0 || Date.now() - t0 > 80_000) break
      const id = ch.id + ':' + p.ts
      if (known.has(id)) { mark = p.ts; continue }
      const cp = await copySlackImages(db, BUCKET, 'timeline/slack/' + ch.id + '/' + p.ts.replace('.', '-'), p.files, 8)
      if (cp.error === FILES_READ_HINT) { error = FILES_READ_HINT; break }
      budget--
      mark = p.ts
      if (!cp.paths.length) continue
      const caption = cleanText(p.text, users).slice(0, 400)
      const first = str(users[p.user]).split(/\s+/)[0] || null
      s.cards.push({
        id, channel: ch.id, channelName: ch.name, ts: p.ts, date: etDay(p.ts), caption, by: first, paths: cp.paths,
        buildingId: ch.id === SOCIAL_CHANNEL_ID ? buildingIn(caption, buildings) : null, status: 'new',
      })
      known.add(id); added++
    }
    if (error === FILES_READ_HINT) break
    s.marks[markKey] = mark
  }
  s.lastScanAt = new Date().toISOString()
  s.error = error
  const w = await save(s, by)
  return { ok: w.ok, added, error: error || w.error || null }
}

async function sign(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {}
  try {
    const { data } = await supabaseAdmin().storage.from(BUCKET).createSignedUrls(Array.from(new Set(paths)), 6 * 60 * 60)
    const out: Record<string, string> = {}
    for (const d of (data || []) as any[]) if (d?.path && d?.signedUrl) out[d.path] = d.signedUrl
    return out
  } catch { return {} }
}

export type CardOut = Omit<SlackCard, 'paths'> & { photos: { path: string; url: string }[] }
/** For edit mode: the open cards (newest first), how many were skipped, and the reconnect line if needed. */
export async function slackSuggestions(): Promise<{ cards: CardOut[]; skipped: number; lastScanAt: string | null; error: string | null; needsReconnect: boolean }> {
  const s = await load()
  const open = s.cards.filter(c => c.status === 'new').sort((a, b) => Number(b.ts) - Number(a.ts)).slice(0, 60)
  const urls = await sign(open.flatMap(c => c.paths))
  return {
    cards: open.map(({ paths, ...c }) => ({ ...c, photos: paths.filter(p => urls[p]).map(p => ({ path: p, url: urls[p] })) })).filter(c => c.photos.length),
    skipped: s.cards.filter(c => c.status === 'skipped').length,
    lastScanAt: s.lastScanAt, error: s.error, needsReconnect: s.error === FILES_READ_HINT,
  }
}

/** Mark a card used (after its photos went onto an entry) or skipped; or put every skipped card back. */
export async function markCard(id: string | null, status: 'new' | 'used' | 'skipped', usedOn: string | null, by: string): Promise<{ ok: boolean; error?: string; card?: SlackCard }> {
  const s = await load()
  if (!id) { s.cards = s.cards.map(c => (c.status === 'skipped' ? { ...c, status: 'new' as const } : c)); return save(s, by) }
  const c = s.cards.find(x => x.id === id)
  if (!c) return { ok: false, error: 'That suggestion is gone — check Slack again.' }
  c.status = status; c.usedOn = usedOn
  const r = await save(s, by)
  return { ...r, card: c }
}
export async function getCard(id: string): Promise<SlackCard | null> {
  return (await load()).cards.find(c => c.id === id) || null
}
