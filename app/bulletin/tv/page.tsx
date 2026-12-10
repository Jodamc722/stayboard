'use client'
// THE OFFICE TV (Bulletin revamp, Jon approved 2026-12-09): the same board as the pop-up on Today, full
// screen, large type, no buttons, refreshed every 5 minutes. Team-safe: no "needs a hand", no people status,
// no $ (those live on Today and, for leaders, on /bulletin/live). Signed-in only, same access as Today.
// Body copy is English with Spanish under the section labels and the tip.
import { useEffect, useState } from 'react'
import { BulletinSections, TODAY_URL, type TodayRes } from '@/components/command/BulletinSections'
import { cleanText } from '@/lib/api-v1-text'

// Everything on the wall goes through the house scrubber (Security, 12-10): no codes on a TV.
const wall = (s: any, max: number) => String(cleanText(String(s || '').slice(0, max)) || '')

type Board = { ok?: boolean; posts?: { id: string; kind: string; title?: string; body?: string; review?: { text: string; guest: string; unit: string } }[]; quote?: { q: string; a: string } }

export default function BulletinTv() {
  const [t, setT] = useState<TodayRes | null>(null)
  const [b, setB] = useState<Board | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const [a, c] = await Promise.all([fetch(TODAY_URL, { cache: 'no-store' }).then(r => r.json()), fetch('/api/command/bulletin', { cache: 'no-store' }).then(r => r.json()).catch(() => null)])
        if (stop) return
        if (a?.ok) { setT(a); setErr('') } else setErr(a?.error || 'Could not load')
        if (c?.ok !== false) setB(c)
        if (a?.stale) setTimeout(load, 8000)
      } catch (e: any) { if (!stop) setErr(String(e?.message || e)) }
    }
    load()
    const id = setInterval(load, 5 * 60_000)
    return () => { stop = true; clearInterval(id) }
  }, [])
  const posts = (b?.posts || []).filter(p => p.kind !== 'reminder' && p.kind !== 'quote').slice(0, 4)
  const quote = (b?.posts || []).find(p => p.kind === 'quote')
  const q = quote ? { q: String(quote.body || quote.title || ''), a: quote.body && quote.title ? String(quote.title) : '' } : b?.quote
  return (
    <div className="fixed inset-0 z-[60] bg-white overflow-hidden p-10">
      {t ? (
        <BulletinSections t={t} lang="en" tv
          people={q?.q ? <figure className="sm:col-span-2"><blockquote className="lh-display text-[28px] leading-[1.25] text-ink">“{wall(q.q, 300)}”</blockquote>{q.a && <figcaption className="text-[17px] text-muted">— {q.a}</figcaption>}</figure> : null}
          posts={posts.length ? (
            <div className="grid grid-cols-2 gap-4">
              {posts.map(p => (
                <div key={p.id} className="rounded-2xl border border-line px-5 py-4 text-[19px]">
                  {p.review ? <>“{wall(p.review.text, 220)}” <span className="text-muted">— {p.review.guest}, {p.review.unit}</span></> : <><b>{wall(p.title, 120)}</b>{p.body ? <div className="text-ink/80">{wall(p.body, 240)}</div> : null}</>}
                </div>
              ))}
            </div>
          ) : null} />
      ) : (
        <div className="h-full flex items-center justify-center text-[24px] text-muted">{err ? 'Reconnecting…' : 'Loading the board…'}</div>
      )}
    </div>
  )
}
