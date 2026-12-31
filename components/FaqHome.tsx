'use client'
// /faq (2026-12-09): three views. Unit facts (components/UnitFacts: Wi-Fi, codes behind the vault PIN, parking,
// quirks, last inspection, what is missing) and the Q&A desk (components/FaqDesk: each unit's questions,
// drafts and how-tos, unchanged) and Building rules (components/BuildingRules, 2026-12-31: what each building asks
// of us, its guests and a new home). ?view=qa and ?view=rules open those two.
import { useEffect, useState } from 'react'
import { FaqDesk } from '@/components/FaqDesk'
import { BuildingRules } from '@/components/BuildingRules'
import { UnitFacts } from '@/components/UnitFacts'

type View = 'facts' | 'rules' | 'qa'
export function FaqHome() {
  const [view, setView] = useState<View>('facts')
  useEffect(() => { try { const v = new URLSearchParams(window.location.search).get('view'); if (v === 'qa' || v === 'rules') setView(v) } catch { /* server */ } }, [])
  const pick = (v: View) => { setView(v); try { const u = new URL(window.location.href); v === 'facts' ? u.searchParams.delete('view') : u.searchParams.set('view', v); if (v !== 'rules') u.searchParams.delete('building'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ } }
  return (
    <div>
      <div className="flex items-end gap-3 flex-wrap mb-3">
        <div><h1 className="text-[22px] font-bold text-ink">Property FAQ</h1><p className="text-[13px] text-muted">Everything about each unit in one place. The agent team reads the same facts.</p></div>
        <div className="ml-auto inline-flex rounded-xl bg-app p-1" role="tablist">
          {([['facts', 'Unit facts'], ['rules', 'Building rules'], ['qa', 'Q&A desk']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={view === k} onClick={() => pick(k)} className={'rounded-lg px-3.5 py-1.5 text-[13px] font-semibold ' + (view === k ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink')}>{l}</button>)}
        </div>
      </div>
      {view === 'facts' ? <UnitFacts /> : view === 'rules' ? <BuildingRules /> : <FaqDesk />}
    </div>
  )
}
