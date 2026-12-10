'use client'
// THE SUMMARY ON TOP, one component (Lighthouse revamp PR 5): reads a summary route ({ ok, text, at }) and shows its 2-3
// sentences once they arrive. The page never waits on it, and a failure shows nothing.
import { useEffect, useState } from 'react'

export function SummaryLine({ src }: { src: string }) {
  const [text, setText] = useState('')
  useEffect(() => {
    let dead = false
    fetch(src).then(r => r.json()).then(j => { if (!dead && j?.ok && j.text) setText(String(j.text)) }).catch(() => { /* nothing shown */ })
    return () => { dead = true }
  }, [src])
  if (!text) return null
  return <p className="mb-3 rounded-2xl border border-line bg-app px-4 py-3 text-[13.5px] text-ink leading-relaxed">{text}</p>
}
