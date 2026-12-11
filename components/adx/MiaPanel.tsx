'use client'
// AD STUDIO — MIA INSIDE THE STUDIO (Jon 12-11; Mia's plan "Mia inside the studio", phase 1).
//   · MiaReview, beside the editor: the free checks on every change (lib/adx/mia-rules, no cost), and "Ask Mia to look"
//     (the rendered frames read by the model). It shows Pass, or the list: MUST items block the video export, NICE items
//     are suggestions. Items with a one-click fix have an Apply button. A look review stands only for the piece as it was
//     looked at: any change after it marks it out of date.
//   · MiaChat, under the player: type a change; Mia answers in a line and the change is applied through the editor's
//     own undo (lib/adx/chat-ops applyOps, which refuses anything that breaks a brand rule and says what it did instead).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Composition, PhotoAsset } from '@/lib/adx/composition'
import type { AuditResult } from '@/lib/adx/audit'
import { restTime } from '@/lib/adx/player'
import { lookAt } from '@/lib/adx/stills'
import { miaChecks, mustCount, pieceKey, type MiaItem } from '@/lib/adx/mia-rules'
import { applyOps, type ChatOp, type OpResult } from '@/lib/adx/chat-ops'
import { MUSIC } from '@/lib/ad-engine'
import { UI } from './BriefWizard'
import { chip } from './AdxPanels'

type LookState = { key: string; verdict: 'pass' | 'fix'; summary: string; items: MiaItem[] }
const musicCtx = MUSIC.filter(m => m.file).map(m => ({ key: m.key, credit: m.credit }))

/** Mia's state for one open piece: the free checks (always current) and the last look review. */
export function useMia(doc: Composition, audit: AuditResult | null) {
  const free = useMemo(() => miaChecks(doc, audit), [doc, audit])
  const [look, setLook] = useState<LookState | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const docId = useRef(doc.id)
  if (docId.current !== doc.id) { docId.current = doc.id; if (look) setLook(null) }
  const key = useMemo(() => pieceKey(doc), [doc])
  const current = !!look && look.key === key
  const items = useMemo(() => free.concat(current && look ? look.items : []), [free, current, look])
  const musts = mustCount(items)
  const runLook = useCallback(async (d: Composition) => {
    setBusy(true); setErr('')
    try {
      const l = await lookAt(d)
      const checks = miaChecks(d, l.audit)
      const j = await fetch('/api/adx/mia', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc: d, stills: l.stills, checks }) }).then(r => r.json()).catch(() => null)
      if (!j?.ok) setErr(j?.error || 'Mia could not look just now. Try again.')
      else setLook({ key: pieceKey(d), verdict: j.verdict, summary: j.summary || '', items: Array.isArray(j.items) ? j.items : [] })
    } catch (e: any) { setErr(String(e?.message || e).slice(0, 200)) }
    setBusy(false)
  }, [])
  return { free, look, current, items, musts, busy, err, runLook, hadLook: !!look }
}
export type Mia = ReturnType<typeof useMia>

const ctxOf = (photos: Record<string, PhotoAsset>) => ({ photos, music: musicCtx })

export function MiaReview({ doc, mia, canEdit, commit, onGo }: { doc: Composition; mia: Mia; canEdit: boolean; commit: (d: Composition) => void; onGo: (scene?: string, layer?: string) => void }) {
  const [note, setNote] = useState('')
  const apply = (it: MiaItem) => {
    const r = applyOps(doc, (it.autofix || []) as ChatOp[], ctxOf({}))
    const no = r.results.filter((x): x is Extract<OpResult, { ok: false }> => !x.ok)
    if (r.doc !== doc) commit(r.doc)
    setNote(no.length ? 'Part of that fix was not applied: ' + no.map(x => x.why + (x.instead ? ' ' + x.instead : '')).join(' ') : '')
  }
  const lookItems = mia.current && mia.look ? mia.look.items : []
  const shown = mia.free.concat(lookItems).sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'must' ? -1 : 1))
  return (
    <section style={{ background: UI.panel, border: '1px solid ' + (mia.musts ? 'rgba(224,108,108,0.5)' : UI.line), borderRadius: 12, padding: '11px 13px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <p style={{ margin: 0, fontSize: 13, fontWeight: 800, flex: 1 }}>
          Mia’s review{' '}
          {mia.musts ? <span style={{ color: UI.red }}>· {mia.musts} must fix before export</span>
            : mia.current && mia.look ? <span style={{ color: UI.green }}>· ✓ Pass</span>
            : <span style={{ color: UI.mut, fontWeight: 500, fontSize: 12 }}>· brand checks pass{mia.hadLook ? '; changed since Mia looked' : ''}</span>}
        </p>
        {canEdit ? <button type="button" disabled={mia.busy} onClick={() => mia.runLook(doc)} style={chip(false, mia.busy)} title="Mia looks at every scene as it will export, against the brand guide. Uses a little of Ad Studio’s AI budget.">{mia.busy ? 'Mia is looking…' : mia.hadLook ? 'Look again' : 'Ask Mia to look'}</button> : null}
      </div>
      {mia.current && mia.look?.summary ? <p style={{ margin: '6px 0 0', fontSize: 12.5, color: UI.mut, lineHeight: 1.45 }}>{mia.look.summary}</p> : null}
      {mia.err ? <p style={{ margin: '6px 0 0', fontSize: 12, color: UI.red }}>{mia.err}</p> : null}
      {shown.slice(0, 10).map(it => (
        <div key={it.key} style={{ display: 'flex', gap: 8, alignItems: 'baseline', padding: '7px 0 0' }}>
          <button type="button" onClick={() => onGo(it.scene, it.layer)} style={{ flex: 1, textAlign: 'left', background: 'transparent', border: 0, padding: 0, color: UI.ink, cursor: it.scene ? 'pointer' : 'default', fontSize: 12.5, lineHeight: 1.45 }}>
            <span style={{ color: it.severity === 'must' ? UI.red : UI.gold, fontWeight: 800, marginRight: 6 }}>{it.severity === 'must' ? 'Must' : 'Nice'}</span>
            {it.issue} <span style={{ color: UI.mut }}>{it.fix}</span>
          </button>
          {canEdit && it.autofix && it.autofix.length ? <button type="button" onClick={() => apply(it)} style={chip()}>Apply</button> : null}
        </div>
      ))}
      {note ? <p style={{ margin: '6px 0 0', fontSize: 12, color: UI.gold }}>{note}</p> : null}
    </section>
  )
}

type Turn = { role: 'person' | 'mia'; text: string }

export function MiaChat({ doc, mia, commit }: { doc: Composition; mia: Mia; commit: (d: Composition) => void }) {
  const [msg, setMsg] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const lib = useRef<{ q: string; photos: Record<string, PhotoAsset> } | null>(null)
  const docRef = useRef(doc); docRef.current = doc
  useEffect(() => { setTurns([]) }, [doc.id])
  const photos = async (): Promise<Record<string, PhotoAsset>> => {
    const q = doc.brief.moment + '|' + doc.brief.area
    if (lib.current?.q === q) return lib.current.photos
    const j = await fetch('/api/adx/photos?' + new URLSearchParams({ moment: doc.brief.moment, area: doc.brief.area, q: '' }).toString()).then(r => r.json()).catch(() => null)
    const all: Record<string, PhotoAsset> = j?.ok && j.pool?.photos ? j.pool.photos : j?.ok && j.photos ? j.photos : {}
    const keep: Record<string, PhotoAsset> = {}
    for (const k of Object.keys(all).filter(k => /^p\d{1,2}$/.test(k)).slice(0, 12)) keep[k] = all[k]
    lib.current = { q, photos: keep }
    return keep
  }
  const send = async () => {
    const text = msg.trim(); if (!text || busy) return
    setBusy(true); setMsg('')
    const history = turns.slice(-6)
    setTurns(t => t.concat({ role: 'person', text }))
    let lines: string[] = []
    try {
      const pool = await photos()
      const j = await fetch('/api/adx/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc: docRef.current, message: text, history, photos: pool }) }).then(r => r.json()).catch(() => null)
      if (!j?.ok) lines = [j?.error || 'That did not go through. Try again.']
      else {
        const before = docRef.current
        const r = applyOps(before, Array.isArray(j.ops) ? j.ops : [], ctxOf(pool))
        if (r.doc !== before) commit(r.doc)                        // one step of undo for the whole request
        const no = r.results.filter((x): x is Extract<OpResult, { ok: false }> => !x.ok)
        lines = [j.reply, ...no.map(x => 'Not done: ' + x.why + (x.instead ? ' ' + x.instead : ''))]
        if (r.doc !== before && mia.hadLook) setTimeout(() => mia.runLook(docRef.current), 400)   // Mia looks again at what changed
      }
    } catch (e: any) { lines = [String(e?.message || e).slice(0, 200)] }
    setTurns(t => t.concat({ role: 'mia', text: lines.filter(Boolean).join(' ') }))
    setBusy(false)
  }
  return (
    <div style={{ margin: '10px auto 0', maxWidth: 820, background: UI.panel, border: '1px solid ' + UI.line, borderRadius: 12, padding: '9px 11px' }}>
      {turns.slice(-4).map((t, i) => (
        <p key={i} style={{ margin: '0 0 6px', fontSize: 12.5, lineHeight: 1.45, color: t.role === 'mia' ? UI.ink : UI.mut }}><b style={{ color: t.role === 'mia' ? UI.gold : UI.mut }}>{t.role === 'mia' ? 'Mia' : 'You'}</b> {t.text}</p>
      ))}
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={msg} onChange={e => setMsg(e.target.value.slice(0, 400))} onKeyDown={e => { if (e.key === 'Enter') send() }} disabled={busy} aria-label="Ask Mia to change the piece"
          placeholder={busy ? 'Mia is working on it…' : 'Ask Mia: “shorter second scene”, “swap the pool photo”, “square version”'}
          style={{ flex: 1, minWidth: 0, background: UI.bg, border: '1px solid ' + UI.line, borderRadius: 8, color: UI.ink, padding: '8px 10px', fontSize: 13 }} />
        <button type="button" onClick={send} disabled={busy || !msg.trim()} style={chip(false, busy || !msg.trim())}>Send</button>
      </div>
      <p style={{ margin: '5px 0 0', fontSize: 11, color: UI.mut }}>Every change Mia makes can be undone (⌘Z). She will not break the brand rules; if you ask, she says what she did instead.</p>
    </div>
  )
}

/** Where a Mia item points: the scene's resting moment. */
export const sceneTime = (doc: Composition, scene?: string) => { const s = doc.scenes.find(x => x.id === scene); return s ? restTime(s) : null }
