// BOARD PHOTOS AND VIDEOS (Jon, 2026-12-12: "there's no priority or photos or videos… this should be for all boards").
// Files live in the private storage bucket 'board-media' under cards/<card id>/, so a card moved to another board keeps
// them. The browser PUTs each file straight to a signed upload link (a phone video is far past what a Vercel request may
// carry), then tells the card. Every view is a 5-minute signed link, handed out only after the board check
// (app/api/boards/media). Never a public link: board-photos (Tasks & Projects) is public and private cards must not be.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { cardOn, type Board, type Card } from './boards'
import { cleanMedia, mediaPathOk, IMAGE_EXT, VIDEO_EXT, IMAGE_MAX_BYTES, VIDEO_MAX_BYTES, MEDIA_MAX, type Media } from './boards-rules'

export const MEDIA_BUCKET = 'board-media'
export const SIGNED_SECONDS = 300
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const nowIso = () => new Date().toISOString()
const rand = () => (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)).toLowerCase()

let bucketReady = false
async function ensureBucket(): Promise<void> {
  if (bucketReady) return
  const sb = supabaseAdmin()
  const { data } = await sb.storage.getBucket(MEDIA_BUCKET)
  if (!data) {
    const { error } = await sb.storage.createBucket(MEDIA_BUCKET, { public: false, fileSizeLimit: VIDEO_MAX_BYTES })
    if (error && !/already exists/i.test(error.message || '')) throw new Error('storage bucket: ' + error.message)
  }
  bucketReady = true
}

/** Upload links for one file (and a thumbnail for a video) on a card this person sees. */
export async function signMediaUpload(b: Board, cardId: string, inp: { kind?: any; ext?: any; size?: any }): Promise<
  { ok: true; path: string; signedUrl: string; thumbPath: string | null; thumbUrl: string | null } | { ok: false; error: string }> {
  const card = await cardOn(b, cardId)
  if (!card) return { ok: false, error: 'No such card.' }
  if (card.media.length >= MEDIA_MAX) return { ok: false, error: 'A card holds ' + MEDIA_MAX + ' photos and videos at most.' }
  const kind = inp.kind === 'video' ? 'video' : 'image'
  const ext = str(inp.ext).toLowerCase().replace(/^\./, '')
  if (!(kind === 'video' ? VIDEO_EXT : IMAGE_EXT).includes(ext)) return { ok: false, error: kind === 'video' ? 'Videos: .mp4, .mov, .m4v or .webm.' : 'Photos: .jpg, .png, .webp, .heic or .gif.' }
  const size = Number(inp.size) || 0
  const max = kind === 'video' ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES
  if (size > max) return { ok: false, error: (kind === 'video' ? 'Videos' : 'Photos') + ' up to ' + Math.round(max / 1048576) + ' MB.' }
  await ensureBucket()
  const sb = supabaseAdmin().storage.from(MEDIA_BUCKET)
  const id = rand()
  const path = `cards/${card.id}/${id}.${ext}`
  const a = await sb.createSignedUploadUrl(path)
  if (a.error || !a.data) return { ok: false, error: 'Could not start the upload.' }
  let thumbPath: string | null = null, thumbUrl: string | null = null
  if (kind === 'video') {
    thumbPath = `cards/${card.id}/${id}t.jpg`
    const t = await sb.createSignedUploadUrl(thumbPath)
    if (!t.error && t.data) thumbUrl = t.data.signedUrl
    else thumbPath = null
  }
  return { ok: true, path, signedUrl: a.data.signedUrl, thumbPath, thumbUrl }
}

/** The uploaded file joins the card. Only paths under this card's own folder, and only files that are really there. */
export async function addMedia(b: Board, cardId: string, item: any, by: string): Promise<{ ok: true; media: Media[] } | { error: string }> {
  const card = await cardOn(b, cardId)
  if (!card) return { error: 'No such card.' }
  if (!mediaPathOk(item?.path, card.id)) return { error: 'That file is not on this card.' }
  const next = cleanMedia([...card.media, { ...item, by, at: nowIso() }], card.id)
  if (next.length === card.media.length) return { error: 'A card holds ' + MEDIA_MAX + ' photos and videos at most.' }
  const { error } = await supabaseAdmin().from('board_cards').update({ media: next, updated_at: nowIso() }).eq('id', card.id).eq('board_id', b.id)
  if (error) return { error: 'Could not save it.' }
  return { ok: true, media: next }
}

export async function removeMedia(b: Board, cardId: string, id: string): Promise<{ ok: true; media: Media[] } | { error: string }> {
  const card = await cardOn(b, cardId)
  if (!card) return { error: 'No such card.' }
  const gone = card.media.find(m => m.id === str(id))
  if (!gone) return { ok: true, media: card.media }
  const next = card.media.filter(m => m.id !== gone.id)
  const { error } = await supabaseAdmin().from('board_cards').update({ media: next, updated_at: nowIso() }).eq('id', card.id).eq('board_id', b.id)
  if (error) return { error: 'Could not remove it.' }
  try { await supabaseAdmin().storage.from(MEDIA_BUCKET).remove([gone.path, ...(gone.thumb ? [gone.thumb] : [])]) } catch { /* best effort */ }
  return { ok: true, media: next }
}

/** A 5-minute link to one file of a card this person sees. */
export async function mediaLink(b: Board, cardId: string, path: string): Promise<string | null> {
  const card = await cardOn(b, cardId)
  if (!card || !card.media.some(m => m.path === path || m.thumb === path)) return null
  // A video gets an hour: the player asks for more of the file as it plays and seeks.
  const ttl = /\.(mp4|mov|m4v|webm)$/.test(path) ? 3600 : SIGNED_SECONDS
  const { data, error } = await supabaseAdmin().storage.from(MEDIA_BUCKET).createSignedUrl(path, ttl)
  return error || !data?.signedUrl ? null : data.signedUrl
}

/** A card deleted for good takes its files with it (best effort, never throws). */
export async function dropCardMedia(cards: Pick<Card, 'media'>[]): Promise<void> {
  const paths = cards.flatMap(c => c.media.flatMap(m => [m.path, ...(m.thumb ? [m.thumb] : [])]))
  if (!paths.length) return
  try { for (let i = 0; i < paths.length; i += 100) await supabaseAdmin().storage.from(MEDIA_BUCKET).remove(paths.slice(i, i + 100)) } catch { /* best effort */ }
}
