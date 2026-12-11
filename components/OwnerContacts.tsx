'use client'
// OWNER CONTACTS (Jon, 2026-12-10: "have a owner contact page with all owner details, please pull from
// guesty, like vendor").
//
// One row per owner, the way the Vendors page has one row per vendor: who they are, the number, the
// email, and which units are theirs. Tap the phone to call, the envelope to write. Open a row for the
// mailing address, every unit, and when they last signed in to the owner portal.
//
// Guesty is the record. Nothing is typed in here: fix the owner in Guesty, then "Pull from Guesty".
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Phone, Mail, Search, Users, RefreshCw, Copy } from 'lucide-react'
import { LeanHead, Tag, LeanSection, LeanList, LeanRow, LeanEmpty, IconBtn, LeanPick } from '@/components/lean'
import { dialable } from '@/lib/vendor-find'
import { findOwners, type OwnerContact } from '@/lib/owner-contacts'

const input = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink placeholder:text-muted/70 focus:outline-none focus:border-ink/40'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50'
type Show = 'all' | 'nophone' | 'nounits'

const when = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)
}
const nice = (ymd: string) => {
  if (!ymd) return ''
  const d = new Date(ymd + 'T12:00:00Z')
  return isNaN(d.getTime()) ? ymd : new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(d)
}

export function OwnerContacts({ canEdit }: { canEdit: boolean }) {
  const [owners, setOwners] = useState<OwnerContact[]>([])
  const [synced, setSynced] = useState<string | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading')
  const [q, setQ] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [openId, setOpenId] = useState('')
  const [pulling, setPulling] = useState(false)
  const [note, setNote] = useState('')

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/owners', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j?.ok) { setState('error'); return }
      setOwners(j.owners || []); setSynced(j.synced || null); setState('ok')
    } catch { setState('error') }
  }, [])
  useEffect(() => { load() }, [load])

  const pull = async () => {
    setPulling(true); setNote('')
    try {
      const r = await fetch('/api/owners', { method: 'POST' })
      const j = await r.json().catch(() => ({}))
      if (j?.cooldown) setNote(`Pulled a moment ago. Try again in ${j.wait || 60} seconds.`)
      else if (!r.ok || !j?.ok) setNote('Guesty did not answer. Try again in a minute.')
      else { setNote(`Pulled ${j.owners} owners from Guesty.`); await load() }
    } catch { setNote('Guesty did not answer. Try again in a minute.') }
    setPulling(false)
  }
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setNote(what + ' copied.') } catch { setNote('Copy did not work here.') }
  }

  const have = useMemo(() => ({
    nophone: owners.filter(o => o.missing.indexOf('phone') >= 0).length,
    nounits: owners.filter(o => !o.units.length).length,
  }), [owners])
  const shown = useMemo(() => findOwners(owners.filter(o =>
    show === 'all' || (show === 'nophone' ? o.missing.indexOf('phone') >= 0 : !o.units.length)), q), [owners, q, show])
  const narrowed = !!q || show !== 'all'
  const sub = state === 'loading' ? 'Reading the owners…'
    : `${owners.length} owners from Guesty${synced ? ' · pulled ' + when(synced) : ''}`

  return (
    <div>
      <LeanHead title="Owner contacts" icon={<Users size={20} className="text-brand-600" />} sub={sub}>
        {canEdit && <button className={ghost + ' lh-primary'} disabled={pulling} onClick={pull} title="Read the owners from Guesty again now"><RefreshCw size={13} className={pulling ? 'animate-spin' : ''} /> {pulling ? 'Pulling…' : 'Pull from Guesty'}</button>}
      </LeanHead>

      <div className="mb-3 flex items-center gap-2 flex-wrap">
        <label className="relative flex-1 min-w-[14rem] max-w-md">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="a name, a unit, a building, an email, a number…" aria-label="Search owners" className={input + ' pl-8'} />
        </label>
        {(have.nophone > 0 || have.nounits > 0) && (
          <LeanPick<Show> size="sm" title="Everyone, or the records that are missing something" value={show} onPick={setShow}
            options={([{ v: 'all', label: 'Everyone' }] as { v: Show; label: string; title?: string }[])
              .concat(have.nophone ? [{ v: 'nophone', label: `No phone (${have.nophone})`, title: 'No phone number on the owner in Guesty' }] : [])
              .concat(have.nounits ? [{ v: 'nounits', label: `No unit (${have.nounits})`, title: 'No listing on the owner in Guesty' }] : [])} />
        )}
        {shown.some(o => o.email) && (
          <button className={ghost} onClick={() => copy(shown.map(o => o.email).filter(Boolean).join(', '), `${shown.filter(o => o.email).length} emails`)} title="Copy the email of every owner shown"><Copy size={13} /> Copy emails</button>
        )}
        {note ? <span className="text-[12px] text-muted" role="status">{note}</span> : null}
      </div>

      <LeanSection title={narrowed ? 'Matches' : 'Every owner'} n={shown.length}>
        {state === 'error' ? <LeanEmpty>The owner list did not load. Refresh the page.</LeanEmpty>
          : state === 'loading' ? <LeanEmpty>Reading the owners…</LeanEmpty>
          : !owners.length ? <LeanEmpty>No owners yet.{canEdit ? ' Pull from Guesty to read them.' : ''}</LeanEmpty>
          : !shown.length ? <LeanEmpty>No owner fits that.</LeanEmpty> : (
            <LeanList>
              {shown.map(o => {
                const tel = dialable(o.phone)
                const unitLine = o.units.length === 1 ? o.units[0].name : o.units.length ? `${o.units.length} units` : ''
                const meta = [o.company, o.phone, unitLine].filter(Boolean).join(' · ')
                return (
                  <LeanRow key={o.id} name={o.name} meta={meta || undefined}
                    open={openId === o.id} onToggle={() => setOpenId(k => k === o.id ? '' : o.id)}
                    tags={<>
                      {o.buildings.slice(0, 2).map(b => <Tag key={b} title="Building">{b}</Tag>)}
                      {o.buildings.length > 2 ? <Tag title={o.buildings.slice(2).join(', ')}>+{o.buildings.length - 2}</Tag> : null}
                      {o.missing.indexOf('phone') >= 0 ? <Tag tone="amber" title="No phone number on this owner in Guesty">No phone</Tag> : null}
                      {!o.active ? <Tag title="Marked not active in Guesty">Not active</Tag> : null}
                    </>}
                    actions={<>
                      {tel ? <IconBtn title={'Call ' + o.phone} href={'tel:+1' + tel}><Phone size={14} /></IconBtn> : null}
                      {o.email ? <IconBtn title={'Email ' + o.email} href={'mailto:' + o.email.split(/[\s/;,]+/)[0]}><Mail size={14} /></IconBtn> : null}
                    </>}>
                    <div className="text-[12.5px] text-ink/85 space-y-1">
                      {o.company ? <p>Company: {o.company}</p> : null}
                      <p>Phone: {o.phone ? <span className="select-all">{o.phone}</span> : <span className="text-muted">none in Guesty</span>}</p>
                      <p>Email: {o.email ? <span className="select-all break-all">{o.email}</span> : <span className="text-muted">none in Guesty</span>}</p>
                      {o.address ? <p>Mailing address: <span className="select-all">{o.address}</span></p> : null}
                      <p>Units: {o.units.length
                        ? o.units.map(u => u.name + (u.building && u.name.toLowerCase().indexOf(u.building.toLowerCase()) < 0 ? ` (${u.building})` : '')).join(', ')
                        : <span className="text-muted">no listing on this owner in Guesty</span>}</p>
                      <p className="text-muted">
                        {[o.since ? 'Owner since ' + nice(o.since) : '',
                          o.portalSeen ? (o.lastLogin ? 'last in the owner portal ' + nice(o.lastLogin) : 'has signed in to the owner portal') : 'has never signed in to the owner portal',
                        ].filter(Boolean).join(' · ')}
                      </p>
                      {o.notes ? <p className="whitespace-pre-wrap">Notes in Guesty: {o.notes}</p> : null}
                    </div>
                  </LeanRow>
                )
              })}
            </LeanList>
          )}
      </LeanSection>
      <p className="px-1 text-[11.5px] text-muted">Read from Guesty twice a day. To change a number, an email or an address, change the owner in Guesty{canEdit ? ', then Pull from Guesty.' : '.'}</p>
    </div>
  )
}
