// AD STUDIO — THE CHAT BOX'S CHANGES (Jon 12-11: Mia inside the studio; plan "Mia inside the studio", phase 1).
// A person types "make the second scene shorter" under the player. The model answers with one reply line and a list of
// small changes (ops). This file applies them with the SAME edit functions the editor's buttons use, one by one, and
// refuses any op that would break a brand rule the piece did not already break (a number we may not claim, gold in the
// navy look, a button that is not navy and white, a price in a guest piece). A refused op comes back with the nearest
// change that is allowed. Pure: the browser applies the result through its own undo history, and the tests run it.
import type { Composition, PhotoAsset, ChannelKey } from './composition'
import { CHANNELS, plainToRuns } from './composition'
import { findLayer, patchLayer, setSceneDur, setTotal, moveSceneTo, deleteScene, duplicateScene, setMusic, setColor, setLayerColor, swapPhoto, photoInUse } from './edit'
import { reflow } from './reflow'
import { miaChecks, type MiaItem } from './mia-rules'
import { goldLike, NAVY, WHITE } from './claims'

export type ChatOp =
  | { op: 'text'; layer: string; text: string }
  | { op: 'photo'; layer: string; photo: string }
  | { op: 'duration'; scene: string; seconds: number }
  | { op: 'total'; seconds: number }
  | { op: 'move'; scene: string; to: number }
  | { op: 'delete'; scene: string }
  | { op: 'duplicate'; scene: string }
  | { op: 'music'; track: string }
  | { op: 'token'; key: string; hex: string }
  | { op: 'color'; layer: string; hex: string }
  | { op: 'canvas'; channel: ChannelKey }

export const OP_KINDS = ['text', 'photo', 'duration', 'total', 'move', 'delete', 'duplicate', 'music', 'token', 'color', 'canvas'] as const
export const MAX_OPS = 12

export type OpResult = { op: ChatOp; ok: true; said: string } | { op: unknown; ok: false; why: string; instead?: string }
export type ChatCtx = { photos: Record<string, PhotoAsset>; music: { key: string; credit: string }[] }

const HEX = /^#[0-9a-f]{6}$/i
const s = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n)

/** A model's ops, cleaned to the shapes above; anything else is dropped (and counted). */
export function parseOps(raw: unknown): { ops: ChatOp[]; dropped: number } {
  const xs = Array.isArray(raw) ? raw : []
  const ops: ChatOp[] = []
  let dropped = Math.max(0, xs.length - MAX_OPS)
  for (const x of xs.slice(0, MAX_OPS) as any[]) {
    const k = x?.op
    const o: ChatOp | null =
      k === 'text' ? { op: k, layer: s(x.layer, 60), text: s(x.text, 240) } :
      k === 'photo' ? { op: k, layer: s(x.layer, 60), photo: s(x.photo, 8) } :
      k === 'duration' ? { op: k, scene: s(x.scene, 60), seconds: Number(x.seconds) } :
      k === 'total' ? { op: k, seconds: Number(x.seconds) } :
      k === 'move' ? { op: k, scene: s(x.scene, 60), to: Number(x.to) } :
      k === 'delete' || k === 'duplicate' ? { op: k, scene: s(x.scene, 60) } :
      k === 'music' ? { op: k, track: s(x.track, 60) } :
      k === 'token' ? { op: k, key: s(x.key, 30), hex: s(x.hex, 7) } :
      k === 'color' ? { op: k, layer: s(x.layer, 60), hex: s(x.hex, 7) } :
      k === 'canvas' ? { op: k, channel: s(x.channel, 10) as ChannelKey } : null
    if (o && !(('seconds' in o && !Number.isFinite(o.seconds)) || ('to' in o && !Number.isFinite(o.to)))) ops.push(o); else dropped++
  }
  return { ops, dropped }
}

const mustKeys = (doc: Composition) => new Set(miaChecks(doc, null).filter(i => i.severity === 'must').map(i => i.key))

/** The nearest allowed change for a refused one. */
function nearest(op: ChatOp, broke: MiaItem): string {
  if (/gold/i.test(broke.issue)) return 'Navy (#0A175F), sand (#F3EADB) or white instead of gold.'
  if (/button/i.test(broke.issue)) return 'A navy button with white words, or a white button with navy words.'
  if (/approved figure/.test(broke.issue)) return 'Use only 15%, 450+ units or 40+ platforms, or say it without a number.'
  if (/price|discount/i.test(broke.issue)) return 'Say what the stay feels like instead of what it costs.'
  return broke.fix || (op.op === 'text' ? 'Different words.' : 'A smaller change.')
}

/** One op, through the editor's own functions. Null when it does not apply to this piece. */
function step(doc: Composition, op: ChatOp, ctx: ChatCtx): { doc: Composition; said: string } | { why: string } {
  switch (op.op) {
    case 'text': {
      const f = findLayer(doc, op.layer); if (!f) return { why: `There is no layer “${op.layer}”.` }
      if (!op.text) return { why: 'The new words were empty.' }
      if (f.layer.type === 'text') return { doc: patchLayer(doc, op.layer, l => (l.type === 'text' ? { ...l, runs: plainToRuns(op.text, l) } : l)), said: `Changed the words in ${f.scene.name || f.scene.id}.` }
      if (f.layer.type === 'button') return { doc: patchLayer(doc, op.layer, l => (l.type === 'button' ? { ...l, label: op.text.slice(0, 40) } : l)), said: `Changed the button to “${op.text.slice(0, 40)}”.` }
      return { why: 'That layer has no words.' }
    }
    case 'photo': {
      const f = findLayer(doc, op.layer); if (!f || f.layer.type !== 'photo') return { why: 'That is not a photograph in the piece.' }
      const a = ctx.photos[op.photo]; if (!a) return { why: `There is no photograph “${op.photo}” in the library list.` }
      const used = photoInUse(doc, a.src, op.layer); if (used) return { why: 'That photograph is already in another scene.' }
      return { doc: swapPhoto(doc, op.layer, op.photo, a), said: `Swapped the photograph in ${f.scene.name || f.scene.id}.` }
    }
    case 'duration': {
      const sc = doc.scenes.find(x => x.id === op.scene); if (!sc) return { why: `There is no scene “${op.scene}”.` }
      return { doc: setSceneDur(doc, op.scene, op.seconds), said: `Set ${sc.name || sc.id} to ${Math.round(op.seconds * 10) / 10}s.` }
    }
    case 'total': return { doc: setTotal(doc, op.seconds), said: `Set the piece to ${Math.round(op.seconds)}s.` }
    case 'move': {
      const sc = doc.scenes.find(x => x.id === op.scene); if (!sc) return { why: `There is no scene “${op.scene}”.` }
      return { doc: moveSceneTo(doc, op.scene, op.to), said: `Moved ${sc.name || sc.id} to place ${Math.round(op.to) + 1}.` }
    }
    case 'delete': {
      if (doc.scenes.length < 2) return { why: 'A piece keeps at least one scene.' }
      const sc = doc.scenes.find(x => x.id === op.scene); if (!sc) return { why: `There is no scene “${op.scene}”.` }
      return { doc: deleteScene(doc, op.scene), said: `Took out ${sc.name || sc.id}.` }
    }
    case 'duplicate': {
      const r = duplicateScene(doc, op.scene); if (r.doc === doc) return { why: 'There is no room for another scene.' }
      return { doc: r.doc, said: 'Added a copy of that scene.' }
    }
    case 'music': {
      const m = ctx.music.find(x => x.key === op.track); if (!m) return { why: `There is no track “${op.track}”.` }
      return { doc: setMusic(doc, m.key, m.credit), said: `Changed the music.` }
    }
    case 'token': {
      if (!HEX.test(op.hex) || !Object.prototype.hasOwnProperty.call(doc.tokens.color, op.key)) return { why: `There is no colour “${op.key}”.` }
      return { doc: setColor(doc, op.key, op.hex), said: `Changed the ${op.key} colour.` }
    }
    case 'color': {
      const f = findLayer(doc, op.layer); if (!f || !HEX.test(op.hex)) return { why: 'That layer or colour is not right.' }
      return { doc: setLayerColor(doc, op.layer, op.hex.toUpperCase()), said: `Recoloured it.` }
    }
    case 'canvas': {
      if (!(op.channel in CHANNELS)) return { why: `There is no canvas “${op.channel}”.` }
      return { doc: reflow(doc, op.channel), said: `Laid the piece out for ${CHANNELS[op.channel].label}.` }
    }
  }
}

/**
 * Apply the ops in order. An op that fails, or that adds a brand must the piece did not have, is refused and the piece
 * stays as it was before that op; the rest still apply.
 */
export function applyOps(doc: Composition, ops: ChatOp[], ctx: ChatCtx): { doc: Composition; results: OpResult[] } {
  let cur = doc
  const results: OpResult[] = []
  for (const op of ops.slice(0, MAX_OPS)) {
    // a colour that is gold in the house look is refused before it is tried
    if ((op.op === 'token' || op.op === 'color') && cur.concept.look === 'stay-navy' && goldLike(op.hex.toUpperCase())) { results.push({ op, ok: false, why: 'Gold is not a Stay colour.', instead: 'Navy (#0A175F), sand (#F3EADB) or white.' }); continue }
    const r = step(cur, op, ctx)
    if ('why' in r) { results.push({ op, ok: false, why: r.why }); continue }
    const before = mustKeys(cur)
    const broke = miaChecks(r.doc, null).find(i => i.severity === 'must' && !before.has(i.key))
    if (broke) { results.push({ op, ok: false, why: broke.issue, instead: nearest(op, broke) }); continue }
    cur = r.doc
    results.push({ op, ok: true, said: r.said })
  }
  return { doc: cur, results }
}

/** What the chat model is told it may do (kept here so the prompt and the parser never drift). */
export const OPS_HELP = `Ops (JSON objects, at most ${MAX_OPS}):
{"op":"text","layer":"<layer id>","text":"<new words>"}      words of a text layer or a button
{"op":"photo","layer":"<photo layer id>","photo":"<p1..p12 from the library list>"}
{"op":"duration","scene":"<scene id>","seconds":<n>}        {"op":"total","seconds":<n>}
{"op":"move","scene":"<scene id>","to":<0-based place>}     {"op":"delete","scene":"<id>"}   {"op":"duplicate","scene":"<id>"}
{"op":"music","track":"<track key>"}
{"op":"token","key":"<colour token>","hex":"#RRGGBB"}       {"op":"color","layer":"<layer id>","hex":"#RRGGBB"}
{"op":"canvas","channel":"vertical|story|feed|square"}
Buttons stay ${NAVY} with ${WHITE} words, or ${WHITE} with ${NAVY} words. No gold. Numbers: only 15%, 450+ units, 40+ platforms.`

/** The piece as the chat and review models read it: scenes, layer ids, words, colours and what each photograph shows. */
export function pieceOutline(doc: Composition): string {
  const out: string[] = [`Canvas ${doc.canvas.w}x${doc.canvas.h}. Look ${doc.concept.look}. Audience ${doc.brief.audience}. Colours: ${Object.entries(doc.tokens.color).map(([k, v]) => k + ' ' + v).join(', ')}. Music ${doc.assets.audio.music.track || 'none'}.`]
  doc.scenes.forEach((sc, i) => {
    out.push(`SCENE ${i} id=${sc.id} "${sc.name}" ${sc.dur.toFixed(1)}s`)
    const vo = doc.script.lines.filter(l => l.scene === sc.id).map(l => l.vo).join(' ')
    if (vo) out.push(`  spoken: "${vo}"`)
    for (const l of sc.layers) {
      const w = l.type === 'text' ? l.runs.map(r => ('t' in r ? r.t : ' ')).join('') : l.type === 'button' ? l.label : ''
      const p = l.type === 'photo' ? doc.assets.photos[l.photo] : null
      const col = l.type === 'button' ? `${l.fill}/${l.color}` : 'color' in l ? String((l as any).color) : ''
      out.push(`  ${l.id} ${l.type}${w ? ` "${w}"` : ''}${col ? ` ${col}` : ''}${p ? ` shows: ${p.shows || p.area || '?'}` : ''}`)
    }
  })
  out.push(`Caption: "${doc.social.caption}"`)
  return out.join('\n')
}
