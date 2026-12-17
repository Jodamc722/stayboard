'use client'
// One clean's assign strip on the Scheduler WEEK grid (Jon, 2026-12-17). A chip says who is on it,
// or "Unassigned"; the Assign picker lists that market's cleaners on shift that day first, with the
// hours already on them that day. Picking assigns in Breezeway straight away (same /api/schedule/assign
// the day view's Push uses); the board offers Undo.
import CleanerPicker from './CleanerPicker'
import { weekChip } from '@/lib/schedule-week-assign'

type Person = { id: number; name: string; region: string | null }

export default function WeekAssign({ clean, today, people, onShift, hours, busy, canAssign, onPick }: {
  clean: { assignedNames?: string[] | null; date: string; vendor?: string | null; movedTo?: string | null; unit: string }
  today: string
  people: Person[]
  onShift: Set<string>
  hours: Record<string, number>
  busy: boolean
  canAssign: boolean
  onPick: (p: Person) => void
}) {
  const chip = weekChip(clean, today)
  if (chip.kind === 'none') return null
  const cls = chip.kind === 'assigned'
    ? 'bg-[#0A175F] text-white border-[#0A175F]'
    : chip.urgent ? 'bg-rose-50 text-rose-700 border-rose-300' : 'bg-[#F3EADB] text-[#0A175F] border-[#E6D9C3]'
  return (
    <div className="mt-1 flex items-center gap-1 min-w-0">
      <span title={chip.title} className={'shrink-0 max-w-[60%] truncate text-[9.5px] font-semibold border rounded px-1 py-px ' + cls}>{chip.label}</span>
      {canAssign && (
        <div className={'flex-1 min-w-0 ' + (busy ? 'opacity-50 pointer-events-none' : '')} aria-label={'Assign a cleaner to ' + clean.unit}>
          <CleanerPicker
            people={people}
            scheduled={onShift}
            onLabel="On shift this day"
            value={null}
            existing=""
            placeholder={busy ? 'Saving…' : chip.kind === 'assigned' ? 'Change' : 'Assign'}
            hint={p => { const h = hours[p.name.trim().toLowerCase()]; return h ? h + 'h' : null }}
            onChange={p => { if (p) onPick(p) }}
          />
        </div>
      )}
    </div>
  )
}
