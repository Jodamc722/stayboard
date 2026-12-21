'use client'
// THE FULL BULLETIN BOARD (revamp, Jon approved 2026-12-09; mockup https://claude.ai/artifact/JtJZcQE56vqSdqxkxF7Zx4).
// The same sections in the pop-up over Today and on the office TV (/bulletin/tv): header with freshness and
// EN/ES, today by building, wins this week, guest love, needs a hand (pop-up only), people and posts.
// Data: /api/command/bulletin/today (rules in lib/bulletin-today.ts). Posts come in as `posts` so the pop-up
// can pass the interactive cards and the TV a read-only list.
import { useEffect, useState, type ReactNode } from 'react'
import type { Bi, Lang, BuildingDay, Win, Hand } from '@/lib/bulletin-today'
import { greeting } from '@/lib/bulletin-today'

export const TODAY_URL = '/api/command/bulletin/today'

export type TodayRes = {
  ok: boolean; error?: string; stale?: boolean
  today: string; asOf: string
  band: { cleans: { done: number; due: number }; issuesOpen: number; answered: number; five: { now: number; prev: number } | null }
  fresh: { at: string | null; stale: boolean; oldest: string | null; sources: { source: string; at: string | null }[]; reviewsPausedSince?: string | null }
  buildings: BuildingDay[]
  wins: Win[]
  avg30: number | null; reviews30: number; reviewsLive?: boolean
  named: { who: string; unit: string; quote: string; guest?: string }[]
  top: { who: string; n: number }[]
  love: { id: string; quote: string; guest: string; unit: string; channel: string; date: string }[]
  needs: Hand[]
  hires: { name: string; since: string }[]
  birthdays: { name: string; md: string; inDays: number }[]
  /** v2 screensaver: the whole month's birthdays and the reviews board (absent on an older cached read). */
  birthdaysMonth?: { name: string; md: string; day: number; today: boolean }[]
  reviewScene?: { avg: number; n: number; buildings: { name: string; avg: number; n: number }[]; quote: { text: string; guest: string; building: string } | null } | null
  tip: Bi
  photos?: Record<string, string>
}

export const L = (b: Bi, lang: Lang) => lang === 'es' ? b.es : b.en
/** Section labels are always both languages; the toggle switches the body copy. */
function Label({ en, es, tv }: { en: string; es: string; tv?: boolean }) {
  return (
    <h3 className={(tv ? 'text-[15px]' : 'text-[11px]') + ' font-bold uppercase tracking-wider text-muted mb-2'}>
      {en} <span className="font-semibold normal-case tracking-normal text-muted/70">· {es}</span>
    </h3>
  )
}

const timeET = (iso?: string | null) => { if (!iso) return ''; try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(iso)) } catch { return '' } }
const dateLong = (ymd: string, lang: Lang) => { try { return new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(ymd + 'T12:00:00Z')) } catch { return ymd } }
const hourET = () => { try { return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date())) } catch { return 9 } }
const shortMd = (ymd: string) => { try { return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(ymd.slice(0, 10) + 'T12:00:00Z')) } catch { return ymd } }
const mdText = (md: string, lang: Lang) => { try { return new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date('2000-' + md + 'T12:00:00Z')) } catch { return md } }

export function FreshChip({ t, tv }: { t: TodayRes; tv?: boolean }) {
  const at = t.fresh?.at
  const stale = !!t.fresh?.stale
  const title = (t.fresh?.sources || []).map(s => s.source + ': ' + (s.at ? timeET(s.at) : 'unknown')).join(' · ')
  return (
    <span title={title} className={'inline-flex items-center gap-1.5 rounded-full px-2 h-6 ' + (tv ? 'text-[14px]' : 'text-[11.5px]') + ' font-semibold ' + (stale ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800')}>
      <span className={'w-1.5 h-1.5 rounded-full ' + (stale ? 'bg-amber-500' : 'bg-emerald-500')} />
      {at ? (stale ? 'Data from ' : 'Updated ') + timeET(at) : (tv ? 'Last update unknown' : 'Last update unknown · Sin hora de actualización')}
      {t.fresh?.reviewsPausedSince && <span className="font-normal text-muted"> · Reviews paused since {shortMd(t.fresh.reviewsPausedSince)}</span>}
    </span>
  )
}

export function BulletinSections({ t, lang, setLang, tv, canPost, onPost, onLive, posts, people }: {
  t: TodayRes; lang: Lang; setLang?: (l: Lang) => void; tv?: boolean; canPost?: boolean; onPost?: () => void; onLive?: () => void
  /** leader posts (EOTM, shout-outs, announcements, reviews) and open reminders, already rendered */
  posts?: ReactNode
  /** quote of the day, rendered by the caller (a leader's quote post or the house list) */
  people?: ReactNode
}) {
  const big = tv ? 'text-[44px]' : 'text-[28px]'
  const body = tv ? 'text-[19px]' : 'text-[13.5px]'
  const [qi, setQi] = useState(0)
  useEffect(() => { const n = t.love?.length || 0; if (n < 2) return; const id = setInterval(() => setQi(i => (i + 1) % n), tv ? 15_000 : 10_000); return () => clearInterval(id) }, [t.love?.length, tv])
  const q = t.love?.[qi % Math.max(1, t.love?.length || 1)]
  const g = greeting(hourET())
  return (
    <div className={tv ? 'space-y-8' : 'space-y-6'}>
      {/* 1. header */}
      <header className={"flex flex-wrap items-end gap-x-4 gap-y-2" + (tv ? "" : " pr-10")}>
        <div className="min-w-0">
          <div className={'lh-display ' + (tv ? 'text-[52px]' : 'text-[30px]') + ' leading-[1.05] text-ink'}>{L(g, lang)}</div>
          {!tv && <div className="text-[13px] text-muted">{L(g, lang === 'es' ? 'en' : 'es')}</div>}
          <div className={(tv ? 'text-[20px]' : 'text-[13px]') + ' text-muted mt-1'}>{dateLong(t.today, lang)}</div>
        </div>
        <span className="flex-1" />
        <FreshChip t={t} tv={tv} />
        {!tv && setLang && (
          <div role="group" aria-label="Language" className="inline-flex rounded-lg border border-line overflow-hidden text-[12px] font-semibold">
            {(['en', 'es'] as Lang[]).map(l => <button key={l} onClick={() => setLang(l)} aria-pressed={lang === l} className={'px-2.5 h-7 ' + (lang === l ? 'bg-ink text-white' : 'text-muted hover:text-ink')}>{l.toUpperCase()}</button>)}
          </div>
        )}
        {!tv && onLive && <button onClick={onLive} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 h-7 text-[12px] font-semibold text-ink hover:border-ink/40"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />Live</button>}
        {!tv && canPost && onPost && <button onClick={onPost} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 h-7 text-[12px] font-semibold text-ink hover:border-ink/40">+ Post</button>}
      </header>

      {/* 2. today by building */}
      <section>
        <Label en="Today by building" es="Hoy por edificio" tv={tv} />
        {t.buildings?.length ? (
          <div className="overflow-x-auto">
            <table className={'w-full ' + (tv ? 'text-[19px]' : 'text-[13px]') + ' tabular-nums'}>
              <thead><tr className="text-left text-muted">
                <th className="font-semibold py-1 pr-3">{lang === 'es' ? 'Edificio' : 'Building'}</th>
                <th className="font-semibold py-1 px-2 text-right">{lang === 'es' ? 'Llegadas' : 'Check-ins'}</th>
                <th className="font-semibold py-1 px-2 text-right">{lang === 'es' ? 'Salidas' : 'Check-outs'}</th>
                <th className="font-semibold py-1 px-2 text-right">{lang === 'es' ? 'Limpiezas' : 'Cleans'}</th>
                <th className="font-semibold py-1 px-2 text-right">{lang === 'es' ? 'Inspecciones' : 'Inspections left'}</th>
                <th className="font-semibold py-1 pl-2 text-right">{lang === 'es' ? 'Mismo día' : 'Same-day turns'}</th>
              </tr></thead>
              <tbody>
                {t.buildings.map(b => (
                  <tr key={b.building} className="border-t border-line/60">
                    <td className="py-1.5 pr-3 font-semibold text-ink">{b.label}</td>
                    <td className="py-1.5 px-2 text-right">{b.checkIns}</td>
                    <td className="py-1.5 px-2 text-right">{b.checkOuts}</td>
                    <td className="py-1.5 px-2 text-right">{b.cleansDone} / {b.cleansDue}</td>
                    <td className="py-1.5 px-2 text-right">{b.inspectionsLeft}</td>
                    <td className="py-1.5 pl-2 text-right">{b.sameDayTurns}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className={body + ' text-muted'}>{lang === 'es' ? 'Sin llegadas ni salidas hoy.' : 'No arrivals or departures today.'}</div>}
      </section>

      {/* 3. wins this week */}
      <section>
        <Label en="Wins this week" es="Logros de la semana" tv={tv} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-3">
          {(t.wins || []).map(w => {
            const d = w.now - w.prev
            return (
              <div key={w.key} className="min-w-0">
                <div className={(tv ? 'text-[15px]' : 'text-[11px]') + ' text-muted truncate'}>{L(w.label, lang)}</div>
                <div className={'lh-display ' + big + ' leading-[1.1] text-ink'}>{w.now}</div>
                <div className={(tv ? 'text-[15px]' : 'text-[11.5px]') + ' ' + (d > 0 ? 'text-emerald-700' : 'text-muted')}>{d ? (d > 0 ? '▲ ' : '▼ ') + Math.abs(d) : '='} {lang === 'es' ? 'vs semana pasada' : 'vs last week'}</div>
              </div>
            )
          })}
        </div>
        {t.avg30 != null && <div className={(tv ? 'text-[16px]' : 'text-[12px]') + ' text-muted mt-2'}>{lang === 'es' ? 'Promedio de 30 días' : '30-day average'} {t.avg30.toFixed(2)}★ · {t.reviews30} {lang === 'es' ? 'reseñas' : 'reviews'}</div>}
        {(t.named?.length > 0 || t.top?.length > 0) && (
          <div className="grid sm:grid-cols-2 gap-4 mt-3">
            {t.named?.length > 0 && (
              <div>
                <div className={(tv ? 'text-[16px]' : 'text-[12px]') + ' font-semibold text-ink mb-1'}>{lang === 'es' ? 'Nombrados por huéspedes' : 'Named by guests'} 🌟{!t.reviewsLive && <span className="font-normal text-muted"> · {lang === 'es' ? 'de reseñas recientes' : 'from recent reviews'}</span>}</div>
                <ul className={body + ' space-y-1'}>
                  {t.named.slice(0, tv ? 4 : 5).map((n, i) => <li key={i}><b>{n.who}</b> <span className="text-muted">· {n.unit}</span> <span className="text-ink/80">“{n.quote}”</span></li>)}
                </ul>
              </div>
            )}
            {t.top?.length > 0 && (
              <div>
                <div className={(tv ? 'text-[16px]' : 'text-[12px]') + ' font-semibold text-ink mb-1'}>{lang === 'es' ? 'Lo mejor de la semana' : 'Top of the week'}</div>
                <ol className={body + ' space-y-0.5'}>
                  {t.top.map((p, i) => <li key={p.who}>{i + 1}. <b>{p.who}</b> <span className="text-muted">· {p.n} {lang === 'es' ? 'limpiezas' : 'cleans'}</span></li>)}
                </ol>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. guest love */}
      {q && (
        <section>
          <Label en="Guest love" es="Amor de huéspedes" tv={tv} />
          {!t.reviewsLive && <div className={(tv ? 'text-[14px]' : 'text-[11px]') + ' text-muted -mt-1.5 mb-1'}>{lang === 'es' ? 'de reseñas recientes' : 'from recent reviews'}</div>}
          <figure key={q.id} className="lh-fade">
            <blockquote className={'lh-display ' + (tv ? 'text-[34px]' : 'text-[21px]') + ' leading-[1.25] text-ink'}>“{q.quote}”</blockquote>
            <figcaption className={(tv ? 'text-[17px]' : 'text-[12.5px]') + ' text-muted mt-1'}>— {q.guest} · {q.unit}{q.channel ? ' · ' + q.channel : ''}</figcaption>
          </figure>
        </section>
      )}

      {/* 5. needs a hand: pop-up only, never on the wall */}
      {!tv && t.needs?.length > 0 && (
        <section>
          <Label en="Needs a hand" es="Necesita una mano" />
          <ul className={body + ' space-y-1'}>
            {t.needs.map(n => <li key={n.key} className="flex items-start gap-2"><span className="mt-[7px] w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />{L(n.text, lang)}</li>)}
          </ul>
        </section>
      )}

      {/* 6. people and posts */}
      <section>
        <Label en="People and posts" es="Gente y anuncios" tv={tv} />
        <div className="grid sm:grid-cols-2 gap-x-6 gap-y-3">
          {(t.hires?.length > 0 || t.birthdays?.length > 0) && (
            <div className={body + ' space-y-1'}>
              {t.hires?.length > 0 && <div>👋 {lang === 'es' ? 'Bienvenidos' : 'Welcome'}: <b>{t.hires.map(h => h.name).join(', ')}</b></div>}
              {t.birthdays?.map(b => <div key={b.name + b.md}>🎂 <b>{b.name}</b> · {b.inDays === 0 ? (lang === 'es' ? '¡hoy!' : 'today!') : mdText(b.md, lang)}</div>)}
            </div>
          )}
          <div className={body}>
            <div className={(tv ? 'text-[15px]' : 'text-[11px]') + ' text-muted'}>{lang === 'es' ? 'Consejo del día' : 'Tip of the day'}</div>
            <div className="text-ink">{L(t.tip, lang)}</div>
            {tv && <div className="text-muted text-[16px] mt-0.5">{L(t.tip, 'es')}</div>}
          </div>
          {people}
        </div>
        {posts && <div className="mt-4">{posts}</div>}
      </section>
    </div>
  )
}
