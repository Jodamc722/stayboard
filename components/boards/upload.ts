'use client'
// BOARD PHOTOS AND VIDEOS, the browser half (app/api/boards/media has the other). Client only.
// A file goes straight to a signed upload link (a phone video is far past what a Vercel request may carry):
//   1. sign   → an upload link (and one for a video's still frame)
//   2. PUT    → the file, with progress; a photo is shrunk to a 1600px JPEG first (lib/shrink-photo)
//   3. PUT    → for a video, a JPEG frame from about 1s in, 640px wide, so the card shows a picture
//   4. add    → the card lists it; the answer is the card's whole list
import { shrinkPhoto } from '@/lib/shrink-photo'
import { IMAGE_EXT, VIDEO_EXT, IMAGE_MAX_BYTES, VIDEO_MAX_BYTES, type Media } from '@/lib/boards-rules'
import { OFFLINE, friendly } from './shared'

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v', 'video/webm': 'webm',
}
const mb = (n: number) => Math.round(n / 1048576)

/** What a picked file is, or why it cannot go on a card. */
export function sortFile(f: File): { kind: 'image' | 'video'; ext: string } | { error: string } {
  const byName = (f.name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase()
  const ext = byName || MIME_EXT[f.type] || ''
  const video = f.type.startsWith('video/') || VIDEO_EXT.includes(ext)
  const image = !video && (f.type.startsWith('image/') || IMAGE_EXT.includes(ext))
  if (!video && !image) return { error: f.name + ': only photos and videos can go on a card.' }
  if (video && !VIDEO_EXT.includes(ext)) return { error: f.name + ': videos can be .mp4, .mov, .m4v or .webm.' }
  if (image && !IMAGE_EXT.includes(ext)) return { error: f.name + ': photos can be .jpg, .png, .webp, .heic or .gif.' }
  if (video && f.size > VIDEO_MAX_BYTES) return { error: f.name + ' is ' + mb(f.size) + ' MB. Videos can be up to ' + mb(VIDEO_MAX_BYTES) + ' MB: trim it or send a shorter clip.' }
  return { kind: video ? 'video' : 'image', ext: ext === 'jpeg' ? 'jpg' : ext }
}

export const putFile = (url: string, body: Blob, type: string, onPct?: (n: number) => void) => new Promise<void>((res, rej) => {
  const xhr = new XMLHttpRequest()
  xhr.open('PUT', url)
  xhr.setRequestHeader('Content-Type', type)
  xhr.setRequestHeader('x-upsert', 'true')
  xhr.upload.onprogress = e => { if (e.lengthComputable && onPct) onPct(Math.round(e.loaded / e.total * 100)) }
  xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? res() : rej(new Error('The upload did not go through (' + xhr.status + '). Try again.')))
  xhr.onerror = () => rej(new Error(navigator.onLine === false ? OFFLINE : 'The upload did not go through. Check the connection and try again.'))
  xhr.send(body)
})

/** A video's length, size and a still from about 1s in. Gives up quietly after 10s (some phones' .mov will not play in the browser). */
export function videoMeta(f: Blob): Promise<{ dur: number | null; thumb: Blob | null; w: number | null; h: number | null }> {
  return new Promise(res => {
    const url = URL.createObjectURL(f)
    const v = document.createElement('video')
    let done = false
    const finish = (out: { dur: number | null; thumb: Blob | null; w: number | null; h: number | null }) => { if (done) return; done = true; URL.revokeObjectURL(url); res(out) }
    const timer = window.setTimeout(() => finish({ dur: Number.isFinite(v.duration) ? v.duration : null, thumb: null, w: v.videoWidth || null, h: v.videoHeight || null }), 10000)
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url
    v.onloadeddata = () => { v.currentTime = Math.min(1, (Number.isFinite(v.duration) ? v.duration : 2) / 2) }
    v.onseeked = () => {
      try {
        const c = document.createElement('canvas'); c.width = 640; c.height = Math.round(640 * (v.videoHeight || 360) / (v.videoWidth || 640))
        c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
        c.toBlob(b => { window.clearTimeout(timer); finish({ dur: Number.isFinite(v.duration) ? v.duration : null, thumb: b, w: v.videoWidth || null, h: v.videoHeight || null }) }, 'image/jpeg', 0.8)
      } catch { window.clearTimeout(timer); finish({ dur: null, thumb: null, w: null, h: null }) }
    }
    v.onerror = () => { window.clearTimeout(timer); finish({ dur: null, thumb: null, w: null, h: null }) }
  })
}

async function imageSize(b: Blob): Promise<{ w: number | null; h: number | null }> {
  try { const bmp = await createImageBitmap(b); const out = { w: bmp.width, h: bmp.height }; bmp.close?.(); return out } catch { return { w: null, h: null } }
}

async function post(body: any): Promise<any> {
  let r: Response
  try { r = await fetch('/api/boards/media', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) } catch (e) { throw new Error(friendly(e)) }
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false) throw new Error(String(j.error || 'Could not save it (' + r.status + ').'))
  return j
}

/** One file onto one card. Resolves to the card's new list; throws with words a person can read. */
export async function uploadMedia(board: string, card: string, f: File, onPct: (n: number) => void): Promise<Media[]> {
  const s = sortFile(f)
  if ('error' in s) throw new Error(s.error)
  let blob: Blob = f, ext = s.ext, mime = f.type || (s.kind === 'video' ? 'video/mp4' : 'image/jpeg')
  let w: number | null = null, h: number | null = null, dur: number | null = null, thumb: Blob | null = null
  if (s.kind === 'image') {
    const small = await shrinkPhoto(f)
    if (small !== f) { blob = small; ext = 'jpg'; mime = 'image/jpeg' }
    if (blob.size > IMAGE_MAX_BYTES) throw new Error(f.name + ' is ' + mb(blob.size) + ' MB. Photos can be up to ' + mb(IMAGE_MAX_BYTES) + ' MB.')
    ;({ w, h } = await imageSize(blob))
  } else {
    ;({ dur, thumb, w, h } = await videoMeta(f))
  }
  const signed = await post({ action: 'sign', board, card, kind: s.kind, ext, size: blob.size })
  await putFile(signed.signedUrl, blob, mime, onPct)
  let thumbPath: string | null = null
  if (thumb && signed.thumbUrl && signed.thumbPath) { try { await putFile(signed.thumbUrl, thumb, 'image/jpeg'); thumbPath = signed.thumbPath } catch { /* the video still goes on */ } }
  const name = f.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 120) || (s.kind === 'video' ? 'Video' : 'Photo')
  const added = await post({ action: 'add', board, card, item: { kind: s.kind, path: signed.path, thumb: thumbPath, name, mime, size: blob.size, w, h, dur } })
  return Array.isArray(added.media) ? added.media : []
}

export async function removeMedia(board: string, card: string, id: string): Promise<Media[]> {
  const r = await post({ action: 'remove', board, card, id })
  return Array.isArray(r.media) ? r.media : []
}
