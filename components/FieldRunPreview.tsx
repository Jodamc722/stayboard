'use client'
// WHAT THE TEAM ACTUALLY GETS AT 7 AM (Jon, 2026-12-17: "that page should be the actual brief that is going to be
// displayed in the morning to the team"). The Field Run per market, drawn by the same builder the morning cron
// sends (/api/cron/ops-brief?preview=…), in English or Spanish, with who receives which. Read only: nothing sends here.
import { useState } from 'react'
import { asLang, type BriefLang } from '@/lib/brief-lang'

/** Who gets each market's run, split by language on the server. `to` is the addresses only for people with briefs
 *  edit or admins (Vic 12-17: least access); everyone else gets the count. */
export type FieldRunGroup = { lang: BriefLang; n: number; to?: string[] }
export type FieldRunCfg = { groups: { Miami: FieldRunGroup[]; Broward: FieldRunGroup[] }; lang: { miami?: string; broward?: string } }
type M = 'Miami' | 'Broward'

export function FieldRunPreview({ cfg }: { cfg: FieldRunCfg }) {
  const [m, setM] = useState<M>('Miami')
  const base = asLang(m === 'Miami' ? cfg.lang.miami : cfg.lang.broward)
  const [lang, setLang] = useState<BriefLang | null>(null)
  const shown = lang || base
  const groups = cfg.groups[m]
  const [n, setN] = useState(0)
  const seg = (on: boolean) => 'px-3 py-1.5 text-[12.5px] font-semibold ' + (on ? 'bg-[#0A175F] text-white' : 'bg-white text-slate-600 hover:text-ink')
  return (
    <section className="mb-6 rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-bold text-ink">Field Run: what the team gets at 7 AM</h2>
        <span className="ml-auto inline-flex overflow-hidden rounded-xl border border-line" role="group" aria-label="Market">
          {(['Miami', 'Broward'] as M[]).map(x => <button key={x} onClick={() => { setM(x); setLang(null) }} aria-pressed={m === x} className={seg(m === x)}>{x}</button>)}
        </span>
        <span className="inline-flex overflow-hidden rounded-xl border border-line" role="group" aria-label="Language">
          {(['en', 'es'] as BriefLang[]).map(l => <button key={l} onClick={() => setLang(l)} aria-pressed={shown === l} className={seg(shown === l)}>{l.toUpperCase()}</button>)}
        </span>
        <button onClick={() => setN(x => x + 1)} className="h-8 rounded-lg border border-line px-3 text-[12.5px] font-semibold text-ink">Refresh</button>
      </div>
      <div className="mt-2 text-[12.5px] text-slate-600">
        {groups.length ? groups.map(g => <div key={g.lang}><b className="text-ink">{g.lang === 'es' ? 'Spanish' : 'English'}:</b> {g.to ? g.to.join(', ') : `${g.n} ${g.n === 1 ? 'person' : 'people'}`}</div>)
          : <div>No one is on this market&apos;s list, so it does not send. Recipients are set on /users.</div>}
        <div className="mt-0.5 text-slate-500">Built from the day as it stands now, exactly as the morning email builds it. Tomorrow&apos;s Field Run can only be seen once tomorrow starts.</div>
      </div>
      <iframe key={`${m}-${shown}-${n}`} title={`Field Run ${m}`} src={`/api/cron/ops-brief?preview=${m}&lang=${shown}`} className="mt-3 h-[900px] w-full rounded-xl border border-line bg-[#FBF7F4]" />
    </section>
  )
}
