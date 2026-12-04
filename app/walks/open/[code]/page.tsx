// THE OPEN ITEMS OF A PLACE, FOR ITS OWNERS (lib/walk-issues; Jon, 2026-12-04: "let's add all the
// issues on a live link, where it shows all tasks from reports"). No login: the 16-hex code in the
// link is the key, like /walks/<code>. Everything reported on the weekly walks and still open, in
// plain words with its photos, and where each one stands — read live off its Breezeway task, so the
// page keeps moving between the weekly letters. Then what was done in the last sixty days.
// Robots noindex. Open by OPEN_PREFIXES ('/walks/').
import { notFound } from 'next/navigation'
import { programForIssueCode, issuesView } from '@/lib/walk-issues'
import { loadPrograms } from '@/lib/site-programs'
import { shortDay, type ListedIssue } from '@/lib/walk-issues-rules'

export const dynamic = 'force-dynamic'

const thumb = (u: string) => { const m = /^https:\/\/s3\.amazonaws\.com\/brzw-photos\/([A-Za-z0-9._-]+)$/.exec(u); return m ? 'https://images.breezeway.io/480x360xfill/brzw-photos/' + m[1] : u }

async function load(code: string) {
  const programId = await programForIssueCode(code)
  if (!programId) return null
  const program = (await loadPrograms()).find(p => p.id === programId)
  if (!program) return null
  const v = await issuesView(programId)
  return v.list.code === code.toLowerCase() ? { program, ...v } : null
}

export async function generateMetadata({ params }: { params: { code: string } }) {
  const base = { robots: { index: false, follow: false } }
  const d = await load(String(params.code || ''))
  return d ? { ...base, title: d.program.name + ' open items' } : { ...base, title: 'Open items' }
}

function Photos({ urls }: { urls: string[] }) {
  if (!urls.length) return null
  return <div className="flex gap-2 flex-wrap mt-2">{urls.slice(0, 3).map((u, i) => <a key={u + i} href={u} target="_blank" rel="noreferrer"><img src={thumb(u)} alt="" className="h-24 w-32 object-cover rounded-lg border border-line" /></a>)}</div>
}

function Standing({ i }: { i: ListedIssue }) {
  const k = i.standing.kind
  const cls = k === 'done' ? 'bg-emerald-50 text-emerald-800' : k === 'progress' ? 'bg-sky-50 text-sky-800' : k === 'scheduled' ? 'bg-violet-50 text-violet-800' : 'bg-amber-50 text-amber-800'
  return <span className={'inline-flex h-5 px-2 items-center rounded-full text-[11px] font-bold whitespace-nowrap ' + cls}>{i.standing.label}</span>
}

function Row({ i }: { i: ListedIssue }) {
  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="text-[14.5px] font-semibold leading-snug">{i.title}</div>
          {i.detail ? <p className="text-[13.5px] text-ink/80 mt-0.5">{i.detail}</p> : null}
          {i.note ? <p className="text-[13px] text-ink mt-1"><span className="font-semibold">Where it stands:</span> {i.note}</p> : null}
          <p className="text-[12px] text-muted mt-1">{i.raisedOn ? 'Reported ' + shortDay(i.raisedOn) : ''}{i.lastSeenOn && i.lastSeenOn > i.raisedOn ? ' · seen again ' + shortDay(i.lastSeenOn) : ''}</p>
        </div>
        <Standing i={i} />
      </div>
      {i.standing.kind !== 'done' ? <Photos urls={i.photos} /> : null}
    </li>
  )
}

export default async function OpenItemsPage({ params }: { params: { code: string } }) {
  const d = await load(String(params.code || ''))
  if (!d) notFound()
  const { program, view, list } = d
  const updated = list.updatedAt ? new Date(list.updatedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'America/New_York' }) : ''
  return (
    <main className="min-h-screen bg-app text-ink">
      <div className="max-w-[720px] mx-auto px-4 py-8 space-y-6">
        <header className="space-y-1">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Stay Hospitality</p>
          <h1 className="text-[24px] font-bold leading-tight">{program.name}: open items</h1>
          <p className="text-[13.5px] text-muted">Everything reported on the weekly walks, and where each one stands. Status is live from our maintenance board.{updated ? ' List last edited ' + updated + '.' : ''}</p>
        </header>

        <section className="rounded-2xl border border-line bg-white px-4 py-2">
          <h2 className="text-[15px] font-bold pt-2">{view.open.length ? 'Open (' + view.open.length + ')' : 'Nothing is open'}</h2>
          <ul className="divide-y divide-line">{view.open.map(i => <Row key={i.id} i={i} />)}</ul>
        </section>

        {view.done.length ? (
          <section className="rounded-2xl border border-line bg-white px-4 py-2">
            <h2 className="text-[15px] font-bold pt-2">Done in the last 60 days ({view.done.length})</h2>
            <ul className="divide-y divide-line">{view.done.map(i => <Row key={i.id} i={i} />)}</ul>
          </section>
        ) : null}

        <footer className="text-[12px] text-muted">
          <p>Questions on any item: reply to the weekly email and we will pick it up.</p>
        </footer>
      </div>
    </main>
  )
}
