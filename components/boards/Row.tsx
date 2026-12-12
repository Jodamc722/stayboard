'use client'
// ONE CARD AS ONE ROW (lean.tsx rule 2). The done circle first (a 36px tap target), then the title in bold, the first line
// of the Claude line under it in muted text, then one meta strip: priority (only when the lane does not already say it),
// due, area, where it came from, subtasks, links, photos, people. The first photo sits at the right end.
// A card linked to the Agent desk (lib/boards-agents) says so first: "With Builder" while the agent works on it,
// "Builder needs you" when the agent is waiting on an answer.
import { Check, ListChecks, Link2, Camera, MessageSquare, Mail, Wrench, DollarSign, Bot, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { Tag } from '@/components/lean'
import { agentBadge, type Area, type AgentLink } from '@/lib/boards-rules'
import { type Card, PRIO_LOOK, TEAM_PRIO_LOOK, dueTag, first, cap, looksFinished } from './shared'
import { RowThumb } from './Media'

const SRC_MARK: Record<string, { icon: ReactNode; label: string }> = {
  gmail: { icon: <Mail className="w-3 h-3" />, label: 'Email' }, slack: { icon: <MessageSquare className="w-3 h-3" />, label: 'Slack' },
  work: { icon: <Wrench className="w-3 h-3" />, label: 'Lighthouse' }, money: { icon: <DollarSign className="w-3 h-3" />, label: 'Revenue' },
  agents: { icon: <Bot className="w-3 h-3" />, label: 'Agent' },
}
const DOT: Record<string, string> = { sky: 'bg-sky-500', violet: 'bg-violet-500', emerald: 'bg-emerald-500', amber: 'bg-amber-500', rose: 'bg-rose-500', slate: 'bg-slate-400' }

export function Row({ c, t, section, team, board, area, me, canToggle, onOpen, onDone }: {
  c: Card; t: string; section: string; team: boolean; board: string | null; area: Area | null; me: string; canToggle: boolean
  onOpen: () => void; onDone: () => void
}) {
  const due = dueTag(c, t)
  const agent = c.done ? null : agentBadge((c as Card & { agent?: AgentLink | null }).agent)
  const subsDone = c.subs.filter(s => s.done).length
  // The card's priority, said only where the section it sits in does not say it already.
  const pKey = team ? c.lane : c.priority
  const prio = pKey && pKey !== section ? (team ? TEAM_PRIO_LOOK : PRIO_LOOK)[pKey] : null
  const finished = looksFinished(c)
  const lines = (c.summary || '').split('\n').map(l => l.trim()).filter(Boolean)
  const line = ((finished ? lines.find(l => /^looks finished/i.test(l)) : lines[0]) || '').replace(/^looks finished:\s*/i, '')
  const nPhotos = team ? c.photos || 0 : c.media.length
  const thumb = !team && board && c.media[0] ? c.media[0] : null
  return (
    <div className={`lh-row flex items-start gap-1 pl-1 pr-2 sm:pr-3 py-1.5 hover:bg-app/60 ${c.done ? 'opacity-75' : ''}`}>
      <button type="button" onClick={onDone} disabled={!canToggle} aria-label={c.done ? 'Reopen' : 'Mark done'} title={c.done ? 'Reopen' : 'Mark done'}
        className="group w-9 h-9 shrink-0 inline-flex items-center justify-center disabled:opacity-40">
        <span className={`w-5 h-5 rounded-full border-2 inline-flex items-center justify-center ${c.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-300 group-hover:border-emerald-500'}`}>{c.done ? <Check className="w-3 h-3" /> : null}</span>
      </button>
      <button type="button" onClick={onOpen} data-row={c.id} className="min-w-0 flex-1 text-left py-1.5">
        <span className={`block text-[14px] font-semibold text-ink break-words leading-snug ${c.done ? 'line-through text-muted' : ''}`}>{c.title}</span>
        {line ? <span className="mt-0.5 flex items-start gap-1 text-[12.5px] text-muted"><Sparkles className="w-3 h-3 mt-[3px] shrink-0 text-violet-500" /><span className="line-clamp-1 break-words">{finished ? 'Looks finished: ' : ''}{line}</span></span> : null}
        <span className="mt-1 flex items-center gap-x-2.5 gap-y-1 flex-wrap text-[11.5px] text-muted">
          {agent ? <Tag tone={agent.tone}><Bot className="w-3 h-3 inline -mt-0.5 mr-0.5" />{agent.label}</Tag> : null}
          {prio ? <Tag tone={prio.tone}>{prio.name}</Tag> : null}
          {due ? <Tag tone={due.tone}>{due.label}</Tag> : null}
          {area ? <span className="inline-flex items-center gap-1"><span className={`w-1.5 h-1.5 rounded-full ${DOT[area.color] || DOT.slate}`} />{area.name}</span> : null}
          {c.property ? <span>{c.property}</span> : null}
          {c.source && SRC_MARK[c.source] && !(agent && c.source === 'agents') ? <span className="inline-flex items-center gap-0.5" title={'From ' + SRC_MARK[c.source].label}>{SRC_MARK[c.source].icon}{SRC_MARK[c.source].label}</span> : null}
          {c.subs.length ? <span className="inline-flex items-center gap-0.5" title="Subtasks done"><ListChecks className="w-3 h-3" />{subsDone}/{c.subs.length}</span> : null}
          {c.links.length ? <span className="inline-flex items-center gap-0.5" title="Links"><Link2 className="w-3 h-3" />{c.links.length}</span> : null}
          {c.comments ? <span className="inline-flex items-center gap-0.5" title="Comments"><MessageSquare className="w-3 h-3" />{c.comments}</span> : null}
          {nPhotos ? <span className="inline-flex items-center gap-0.5" title="Photos and videos"><Camera className="w-3 h-3" />{nPhotos}</span> : null}
          {c.assignees.length ? <span className="truncate max-w-[200px]">{c.assignees.map(e => (e === me ? 'You' : cap(first(e)))).join(', ')}</span> : null}
        </span>
      </button>
      {finished && canToggle ? <button type="button" onClick={onDone} className="shrink-0 self-center h-8 px-2.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-[12px] font-semibold hover:bg-emerald-100" title="The Claude line says this looks finished">Close it</button> : null}
      {thumb ? <button type="button" onClick={onOpen} tabIndex={-1} aria-hidden="true" className="shrink-0 self-center ml-1"><RowThumb board={board!} card={c.id} m={thumb} /></button> : null}
    </div>
  )
}
