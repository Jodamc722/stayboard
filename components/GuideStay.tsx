'use client'
// THE "STAY" GUEST GUIDE (Mia's design spec + Lucy's content audit, 12-11; Jon: the guidebooks should look like Stay).
// One navy look for every book: navy #0A175F, sand, white; Julius Sans One uppercase headings, Montserrat body; no gold.
// The stored theme is ignored. What shows and what hides is in lib/guide-stay-rules (tested). Codes never render:
// /g/[id] passes the book through lib/guidebook-codes guestSafeBook first. Nothing here writes.
// The classic look (components/GuideMobile) stays at /g/<id>?classic=1 while the content is moved over.
import { useEffect, useMemo, useState } from 'react'
import StayLogo from '@/components/StayLogo'
import { Wifi, MapPin, MessageSquare, KeyRound, LogOut, Copy, Check, Car, Waves, Trash2, Shirt, Snowflake, Flame, Umbrella, ShoppingBasket, Info, AlarmSmoke, Users, CalendarHeart } from 'lucide-react'
import { guideData } from '@/components/GuideMobile'
import { stayHeading, otaChoices, normTime, goodToKnow, rulesShort, gettingIn, checkoutList, nearby, aboutText, clean, safeHttps, photoSet, entryHelp } from '@/lib/guide-stay-rules'

const NAVY = '#0A175F', BTN = '#07185F', DEEP = '#080F3B', INK = '#142143', SAND = '#FBF7F4', SLATE = '#6D7480', LINE = '#E6E2DA', DISC = '#EEF0F7', GREY = '#C7C9D7'
const mapsUrl = (q: string) => 'https://maps.google.com/?q=' + encodeURIComponent(q)
const GOOD_ICON: Record<string, any> = { parking: Car, pool: Waves, trash: Trash2, laundry: Shirt, ac: Snowflake, hotWater: Flame, beach: Umbrella, grocery: ShoppingBasket, smokeAlarm: AlarmSmoke, team: Users }

const CSS = `
.gs{background:${SAND};color:${INK};font:400 15px/1.5 Montserrat,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;min-height:100vh}
.gs *{box-sizing:border-box}
.gs .h{font-family:'Julius Sans One',Helvetica,sans-serif;text-transform:uppercase;letter-spacing:.08em;font-weight:400}
.gs .col{max-width:520px;margin:0 auto}
.gs .hero{position:relative;height:380px;background:${NAVY} center/cover no-repeat}
.gs .hero:before{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(8,15,59,.55) 0%,rgba(8,15,59,0) 25%)}
.gs .hero:after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(8,15,59,0) 30%,rgba(8,15,59,.5) 58%,rgba(8,15,59,.94) 100%)}
.gs .hero>*{position:relative;z-index:1}
.gs .hero.nophoto{height:220px}
.gs .logo{position:absolute;top:16px;left:20px}
.gs .ht{position:absolute;left:20px;right:20px;bottom:58px;color:#fff;text-shadow:0 1px 14px rgba(8,15,59,.45)}
.gs .ht .k{font-size:11px;letter-spacing:.28em;color:rgba(255,255,255,.85)}
.gs .ht h1{font-size:30px;line-height:1.12;margin:6px 0 0;letter-spacing:.06em}
.gs .ht p{font-size:13px;margin:6px 0 0;opacity:.9;font-weight:500}
.gs .wrap{padding:0 14px 110px;margin-top:-40px;position:relative;z-index:2}
.gs .card{background:#fff;border-radius:18px;box-shadow:0 1px 2px rgba(8,15,59,.06),0 8px 24px rgba(8,15,59,.06);padding:18px;margin-bottom:14px}
.gs .times{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.gs .t{background:${SAND};border-radius:12px;padding:12px 14px}
.gs .lab{font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:${SLATE}}
.gs .t b{display:block;font-size:22px;font-weight:600;color:${NAVY};margin-top:2px}
.gs .row{display:flex;align-items:center;gap:12px;padding:14px 0;border-bottom:1px solid ${LINE}}
.gs .row:last-child{border-bottom:0}
.gs .ic{width:38px;height:38px;border-radius:50%;background:${DISC};color:${NAVY};display:flex;align-items:center;justify-content:center;flex-shrink:0}
.gs .m{flex:1;min-width:0}
.gs .v{font-weight:600;font-size:15px;color:${INK};word-break:break-word}
.gs .s{font-size:12.5px;color:${SLATE}}
.gs .pill{background:${BTN};color:#fff;border-radius:22px;padding:0 14px;min-height:36px;font:600 12.5px Montserrat,Helvetica,sans-serif;white-space:nowrap;border:0;display:inline-flex;align-items:center;gap:6px;text-decoration:none;cursor:pointer}
.gs .pill.o{background:#fff;color:${NAVY};border:1.5px solid ${NAVY};min-height:44px}
.gs .cta{display:grid;grid-template-columns:1fr;gap:10px;margin-top:14px}
.gs .cta a,.gs .cta button{border:0;cursor:pointer;font-family:inherit;width:100%;display:flex;align-items:center;justify-content:center;gap:8px;height:48px;border-radius:14px;font-weight:600;font-size:14px;text-decoration:none}
.gs .cta .p{background:${BTN};color:#fff}.gs .cta .q{border:1.5px solid ${NAVY};color:${NAVY}}
.gs .chips{position:sticky;top:0;z-index:5;display:flex;gap:8px;overflow-x:auto;margin:0 -14px 4px;padding:10px 20px;background:${SAND};scrollbar-width:none}
.gs .chips::-webkit-scrollbar{display:none}
.gs .chip{font-size:12.5px;font-weight:600;color:${NAVY};background:#fff;border:1px solid ${LINE};border-radius:20px;padding:7px 13px;white-space:nowrap;text-decoration:none;min-height:34px;display:inline-flex;align-items:center}
.gs .chip.on{background:${NAVY};color:#fff;border-color:${NAVY}}
.gs .sec{margin:26px 6px 10px;scroll-margin-top:60px}
.gs .sec .k{font-size:10.5px;font-weight:600;letter-spacing:.22em;color:${SLATE};text-transform:uppercase}
.gs .sec h2{font-size:21px;color:${NAVY};margin:4px 0 0}
.gs .step{display:flex;gap:12px;padding:12px 0;border-bottom:1px solid ${LINE}}
.gs .step:last-child{border-bottom:0}
.gs .num{width:28px;height:28px;border-radius:50%;background:${NAVY};color:#fff;font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:2px}
.gs .step b{font-weight:600;font-size:15px;display:block}
.gs .step p{font-size:13.5px;color:#3A4560;margin:2px 0 0}
.gs .thumb{width:64px;height:64px;border-radius:10px;background-size:cover;background-position:center;flex-shrink:0}
.gs .note{display:flex;gap:10px;background:${DISC};border-radius:12px;padding:12px 14px;font-size:13px;color:${NAVY};margin-top:12px}
.gs .good{display:flex;gap:12px;padding:12px 0;border-bottom:1px solid ${LINE};align-items:flex-start}
.gs .good:last-child{border-bottom:0}
.gs .good b{font-weight:600;font-size:14px;display:block}
.gs .good span{font-size:13.5px;color:#3A4560}
.gs ul.list{margin:0;padding:0}
.gs .list li{list-style:none;display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-bottom:1px solid ${LINE};font-size:14px;cursor:pointer}
.gs .list li:last-child{border-bottom:0}
.gs .box{width:20px;height:20px;border:2px solid ${NAVY};border-radius:6px;flex-shrink:0;margin-top:1px;display:flex;align-items:center;justify-content:center;color:#fff}
.gs .box.on{background:${NAVY}}
.gs .rule{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid ${LINE};font-size:14px}
.gs .rule:last-child{border-bottom:0}.gs .rule b{font-weight:600}.gs .rule span{color:${SLATE};text-align:right}
.gs .place{display:flex;gap:12px;align-items:center;padding:12px 0;border-bottom:1px solid ${LINE}}
.gs .place:last-child{border-bottom:0}
.gs .place b{font-weight:600;font-size:15px}.gs .place p{font-size:12.5px;color:${SLATE};margin:0}
.gs .dist{font-size:12px;font-weight:600;color:${NAVY};background:${DISC};border-radius:14px;padding:5px 10px;white-space:nowrap;text-decoration:none}
.gs .help{background:${DEEP};color:#fff}
.gs .help .lab{color:${GREY}}
.gs .big{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid rgba(255,255,255,.12)}
.gs .big:last-child{border-bottom:0}
.gs .help b{font-weight:600;font-size:15px}.gs .help p{font-size:12.5px;color:${GREY};margin:0}
.gs .help .pill{background:#fff;color:${NAVY}}
.gs .thanks{text-align:center;padding:26px 18px}
.gs .thanks h3{font-size:19px;color:${NAVY};margin:0}
.gs .thanks p{font-size:13.5px;color:#3A4560;margin:8px 0 14px}
.gs .foot{text-align:center;font-size:12px;color:${SLATE};padding:6px 0 0}
.gs .foot .ph{margin-top:4px;color:${SLATE};-webkit-user-select:text;user-select:text}
.gs .sheet{position:fixed;inset:0;background:rgba(10,23,95,.45);display:flex;align-items:flex-end;justify-content:center;z-index:60}
.gs .sheet .in{background:#fff;width:100%;max-width:520px;border-radius:20px 20px 0 0;padding:20px 18px calc(18px + env(safe-area-inset-bottom))}
.gs .sheet h3{margin:0 0 6px;font-size:18px;color:${NAVY}}.gs .sheet p{margin:0 0 14px;font-size:14px;color:${SLATE};line-height:1.45}
.gs .sheet .ota{display:flex;align-items:center;justify-content:center;height:48px;border-radius:14px;background:${BTN};color:#fff;font-weight:600;text-decoration:none;margin-top:8px}
.gs .sheet .x{display:block;width:100%;margin-top:10px;height:44px;border:0;background:none;color:${NAVY};font-weight:600;font-family:inherit;cursor:pointer}
.gs .about{margin:0;font-size:15px;line-height:1.6;color:${INK}}
.gs .foot .lg{display:flex;justify-content:center;margin:4px 0 8px}
.gs .strip{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;scrollbar-width:none;margin:0 -14px;padding:0 14px}
.gs .strip::-webkit-scrollbar{display:none}
.gs .strip div{flex:0 0 84%;aspect-ratio:4/3;border-radius:12px;background:${DISC} center/cover no-repeat;scroll-snap-align:center}
.gs .dots{display:flex;justify-content:center;gap:6px;margin:10px 0 14px}
.gs .dots i{width:6px;height:6px;border-radius:50%;background:${LINE}}
.gs .dots i.on{background:${NAVY}}
.gs .gthumb{display:flex;flex-direction:column;align-items:flex-end;gap:8px}
.gs .bar{position:fixed;left:0;right:0;bottom:0;background:${NAVY};z-index:9;padding:9px 6px calc(14px + env(safe-area-inset-bottom,0px))}
.gs .bar .in{max-width:520px;margin:0 auto;display:grid;grid-template-columns:repeat(4,1fr)}
.gs .bar button{background:none;border:0;cursor:pointer;font-family:inherit}
.gs .bar a,.gs .bar button{color:#fff;text-decoration:none;font-size:11px;font-weight:600;display:flex;flex-direction:column;align-items:center;gap:4px;opacity:.92;min-height:44px;justify-content:center}
.gs a,.gs button{-webkit-tap-highlight-color:transparent;touch-action:manipulation}
@media print{.gs .bar,.gs .chips{display:none}}
.gs .bookband{background:${NAVY};color:#fff;border-radius:18px;padding:20px 18px;margin-bottom:14px;position:relative;overflow:hidden}
.gs .bookband .lab{color:${GREY}}
.gs .bookband h3{font-family:'Julius Sans One',Helvetica,sans-serif;text-transform:uppercase;letter-spacing:.06em;font-weight:400;font-size:20px;line-height:1.2;margin:6px 0 6px}
.gs .bookband p{font-size:13.5px;color:#D9DCEA;margin:0 0 14px}
.gs .bookband .go{display:flex;align-items:center;justify-content:center;gap:8px;height:46px;border-radius:14px;background:#fff;color:${NAVY};font-weight:700;font-size:14px;text-decoration:none}
.gs .homes{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-padding-left:14px;margin:0 -14px;padding:2px 14px 6px;scrollbar-width:none}
.gs .homes::-webkit-scrollbar{display:none}
.gs .home{flex:0 0 72%;scroll-snap-align:start;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 1px 2px rgba(8,15,59,.06),0 8px 24px rgba(8,15,59,.06);text-decoration:none;color:${INK}}
.gs .home .ph{aspect-ratio:4/3;background:${NAVY} center/cover no-repeat;display:flex;align-items:flex-end;padding:10px}
.gs .home .ph span{font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#fff;background:rgba(8,15,59,.7);border-radius:12px;padding:4px 8px}
.gs .home .tx{padding:12px 14px 14px}
.gs .home b{font-family:'Julius Sans One',Helvetica,sans-serif;text-transform:uppercase;letter-spacing:.06em;font-weight:400;font-size:17px;color:${NAVY};display:block}
.gs .home .s{margin-top:2px}
.gs .home .lk{display:inline-flex;margin-top:10px;font-size:12.5px;font-weight:700;color:${NAVY}}
.gs .bar .in.five{grid-template-columns:repeat(5,1fr)}
.gs .home.more .ph{align-items:center;justify-content:center;text-align:center;background:linear-gradient(160deg,${NAVY},${DEEP})}
.gs .home.more .ph p{color:#D9DCEA;font-size:12.5px;margin:10px 0 0}
`

export function GuideStay({ gb }: { gb: any }) {
  const d = useMemo(() => guideData(gb), [gb])
  const s = d.s
  const { name, sub } = stayHeading(gb, d.subtitle)
  const ph = useMemo(() => photoSet(s), [s])
  const cover = ph.cover
  const checkIn = normTime(d.checkIn), checkOut = normTime(d.checkOut)
  const phone = d.phone || '954-526-8998'
  const gi = gettingIn(s)
  const good = goodToKnow(s)
  const rules = rulesShort(s)
  const outList = checkoutList(s)
  const places = nearby(s)
  const about = aboutText(s)
  const hospital = d.hospitals[0]
  const bookUrl = d.bookUrl || 'https://stay-hospitality.com'
  const featured: any[] = Array.isArray(gb?._featured) ? gb._featured : []
  const addrLines = d.address ? [d.address.split(',')[0], d.address.split(',').slice(1).join(',').trim()] : []

  const [slide, setSlide] = useState(0)
  // Jon 12-12: guests message us in their booking app (?via=airbnb|booking|vrbo picks one), never a call button.
  const [msg, setMsg] = useState(false)
  const [via, setVia] = useState('')
  useEffect(() => { try { setVia(new URLSearchParams(window.location.search).get('via') || '') } catch { /* all three */ } }, [])
  const otas = otaChoices(via)
  const [copied, setCopied] = useState(false)
  const [showPw, setShowPw] = useState(false)
  const copyPw = async () => { try { await navigator.clipboard.writeText(d.wifiPw); setCopied(true); setTimeout(() => setCopied(false), 1600) } catch { setShowPw(true) } }
  const [ticked, setTicked] = useState<Record<number, boolean>>({})
  useEffect(() => { try { const r = localStorage.getItem('gb-ticks-' + gb?.id); if (r) setTicked(JSON.parse(r)) } catch { /* private mode */ } }, [gb?.id])
  const tick = (i: number) => setTicked(t => { const n = { ...t, [i]: !t[i] }; try { localStorage.setItem('gb-ticks-' + gb?.id, JSON.stringify(n)) } catch { /* fine */ } return n })

  const chips = [
    { id: 'glance', label: 'At a glance' },
    about || ph.strip.length ? { id: 'about', label: 'About' } : null,
    gi.steps.length ? { id: 'getin', label: 'Get in' } : null,
    good.length ? { id: 'good', label: 'Good to know' } : null,
    places.length ? { id: 'todo', label: 'Things to do' } : null,
    { id: 'checkout', label: 'Checkout' },
    { id: 'book', label: 'Book direct' },
  ].filter(Boolean) as { id: string; label: string }[]
  const [active, setActive] = useState('glance')
  useEffect(() => {
    const pick = () => { let cur = chips[0]?.id || ''; for (const c of chips) { const el = document.getElementById('gs-' + c.id); if (el && el.getBoundingClientRect().top <= 90) cur = c.id } setActive(cur) }
    pick(); window.addEventListener('scroll', pick, { passive: true }); return () => window.removeEventListener('scroll', pick)
  }, [chips.map(c => c.id).join()])

  let n = 0
  const secNo = () => ++n
  const reviewUrl = safeHttps(clean(s.review?.url))

  return (
    <div className="gs">
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Julius+Sans+One&family=Montserrat:wght@400;500;600;700&display=swap" />
      <style>{CSS}</style>
      <div className="col">
        <header className={cover ? "hero" : "hero nophoto"} style={cover ? { backgroundImage: `url("${cover}")` } : undefined}>
          <div className="logo"><StayLogo width={96} color="#FFFFFF" /></div>
          <div className="ht"><div className="k h">Welcome to</div><h1 className="h">{name}</h1>{sub ? <p>{sub}</p> : null}</div>
        </header>

        <div className="wrap">
          <section className="card" id="gs-glance" aria-label="Your stay at a glance">
            <div className="lab" style={{ marginBottom: 10 }}>Your stay at a glance</div>
            {checkIn || checkOut ? <div className="times">
              <div className="t"><div className="lab">Check-in</div><b>{checkIn || '—'}</b></div>
              <div className="t"><div className="lab">Checkout</div><b>{checkOut || '—'}</b></div>
            </div> : null}
            {d.wifiNet ? <div className="row">
              <div className="ic"><Wifi size={18} /></div>
              <div className="m"><div className="s">Wi-Fi</div><div className="v" style={String(d.wifiNet).length > 34 ? { fontWeight: 400, fontSize: 14 } : undefined}>{d.wifiNet}</div>
                {d.wifiPw ? <div className="s">Password <button type="button" onClick={() => setShowPw(v => !v)} style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: INK, fontWeight: 600, cursor: 'pointer' }}>{showPw ? d.wifiPw : <>••••••••<span style={{ fontWeight: 400, color: '#5B6478' }}> (tap to show)</span></>}</button></div> : null}</div>
              {d.wifiPw ? <button type="button" className="pill" onClick={copyPw} aria-label="Copy the Wi-Fi password">{copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy</>}</button> : null}
            </div> : null}
            {d.address ? <div className="row">
              <div className="ic"><MapPin size={18} /></div>
              <div className="m"><div className="v" style={{ fontSize: 14 }}>{addrLines[0]}</div>{addrLines[1] ? <div className="s">{addrLines[1]}</div> : null}</div>
              <a className="pill o" href={mapsUrl(d.address)} target="_blank" rel="noreferrer">Map</a>
            </div> : null}
            <div className="cta">
              <button type="button" className="p" onClick={() => setMsg(true)}><MessageSquare size={18} />Message us</button>
            </div>
          </section>

          {/* BOOK DIRECT, EARLY (Jon 12-18: "book your next stay with us is a very important thing"). */}
          <section className="bookband" aria-label="Book direct">
            <div className="lab">Stay Hospitality · Book direct</div>
            <h3>Book your next stay directly with us</h3>
            <p>Better rates and no booking fees, with the same local team looking after you.</p>
            <a className="go" href="#gs-book">See our homes</a>
          </section>

          <nav className="chips" aria-label="Sections">
            {chips.map(c => <a key={c.id} href={'#gs-' + c.id} className={'chip' + (active === c.id ? ' on' : '')}>{c.label}</a>)}
          </nav>

          {/* Jon 12-12: no pre-arrival steps here (ID, hold, codes live in the pre-arrival messages). */}
          {about || ph.strip.length ? <>
            <div className="sec" id="gs-about"><div className="k">{secNo()} · About this home</div><h2 className="h">Your home</h2></div>
            {about ? <section className="card"><p className="about">{about}</p></section> : null}
            {ph.strip.length ? <>
            <div className="strip" aria-label="Photos of your stay" onScroll={e => { const el = e.currentTarget; const w = el.firstElementChild ? (el.firstElementChild as HTMLElement).offsetWidth + 10 : 1; setSlide(Math.round(el.scrollLeft / w)) }}>
              {ph.strip.map((u, i) => <div key={i} role="img" aria-label="Photo of the home" style={{ backgroundImage: `url("${u}")` }} />)}
            </div>
            <div className="dots" aria-hidden="true">{ph.strip.map((_, i) => <i key={i} className={i === slide ? 'on' : ''} />)}</div>
            </> : null}
          </> : null}


          {gi.steps.length ? <>
            <div className="sec" id="gs-getin"><div className="k">{secNo()} · Getting in</div><h2 className="h">Step by step</h2></div>
            <section className="card">
              {gi.steps.map((st, i) => <div key={i} className="step"><div className="num">{i + 1}</div><div className="m">{st.title ? <b>{st.title}</b> : null}{st.body ? <p style={st.title ? undefined : { fontSize: 14.5, color: INK, margin: 0 }}>{st.body}</p> : null}</div>{(() => { const u = ph.allow(st.photo) || (i === 0 ? ph.entry : null); return u ? <div className="thumb" style={{ backgroundImage: `url("${u}")` }} /> : null })()}</div>)}
              {gi.notes.map((t, i) => <div key={'n' + i} className="note"><Info size={18} style={{ flexShrink: 0, marginTop: 1 }} /><div>{t}</div></div>)}
              {(() => { const h = entryHelp(gi.steps); return <div className="note"><MessageSquare size={18} style={{ flexShrink: 0, marginTop: 1 }} /><div><b>{h.title}</b> {h.body}</div></div> })()}
            </section>
          </> : null}

          {good.length ? <>
            <div className="sec" id="gs-good"><div className="k">{secNo()} · Good to know</div><h2 className="h">How things work</h2></div>
            <section className="card">
              {good.map(g => { const Icon = GOOD_ICON[g.key] || Info; return <div key={g.key} className="good"><div className="ic"><Icon size={18} /></div><div className="m"><b>{g.label}</b><span>{g.text}</span></div>{ph.rows[g.key] || g.map ? <div className="gthumb">{ph.rows[g.key] ? <div className="thumb" role="img" aria-label={g.label + ' photo'} style={{ backgroundImage: `url("${ph.rows[g.key]}")` }} /> : null}{g.map ? <a className="pill o" href={g.map} target="_blank" rel="noreferrer">Map</a> : null}</div> : null}</div> })}
            </section>
          </> : null}

          {places.length ? <>
            <div className="sec" id="gs-todo"><div className="k">{secNo()} · Things to do</div><h2 className="h">Local favorites</h2></div>
            <section className="card">
              {places.map((p, i) => <div key={i} className="place"><div className="m"><b>{p.name}</b>{p.why ? <p>{p.why}</p> : null}</div>{p.dist ? <span className="dist">{p.dist}</span> : p.map ? <a className="pill o" href={p.map} target="_blank" rel="noreferrer">Map</a> : null}</div>)}
            </section>
          </> : null}

          <div className="sec" id="gs-checkout"><div className="k">{secNo()} · Before you go</div><h2 className="h">{checkOut ? 'Checkout by ' + checkOut : 'Checkout'}</h2></div>
          {outList.length ? <section className="card"><ul className="list">
            {outList.map((t, i) => <li key={i} onClick={() => tick(i)}><span className={'box' + (ticked[i] ? ' on' : '')}>{ticked[i] ? <Check size={13} /> : null}</span>{t}</li>)}
          </ul></section> : null}

          <div className="sec" id="gs-book"><div className="k">{secNo()} · Come back soon</div><h2 className="h">Book direct &amp; save</h2></div>
          {featured.length ? <div className="homes" aria-label="Our homes">
            {featured.map((h: any, i: number) => <a key={i} className="home" href={h.url || bookUrl} target="_blank" rel="noreferrer">
              <div className="ph" style={h.photo ? { backgroundImage: `url("${h.photo}")` } : undefined}><span>Stay Hospitality</span></div>
              <div className="tx"><b>{h.name}</b><div className="s">{h.city}</div><span className="lk">View &amp; book →</span></div>
            </a>)}
            {/* Jon 12-18: "see more" at the end of the homes, straight to the direct site. */}
            <a className="home more" href={bookUrl} target="_blank" rel="noreferrer">
              <div className="ph"><div><StayLogo width={92} color="#FFFFFF" /><p>{featured.length ? 'More homes across South Florida' : 'Our homes across South Florida'}</p></div></div>
              <div className="tx"><b>See more</b><div className="s">stay-hospitality.com</div><span className="lk">Browse &amp; book direct →</span></div>
            </a>
          </div> : null}
          <section className="card" style={{ marginTop: 12 }}>
            <p className="about" style={{ fontSize: 14 }}>Loved it here? Book your next stay directly with us at <b>stay-hospitality.com</b>. You get better rates, pay no booking fees, and have the same team on call.</p>
            <div className="cta"><a className="p" href={bookUrl} target="_blank" rel="noreferrer">Book your next stay</a></div>
          </section>

          {rules.length ? <>
            <div className="sec"><div className="k">{secNo()} · House rules</div><h2 className="h">The short version</h2></div>
            <section className="card">{rules.map((r, i) => <div key={i} className="rule"><b>{r.label}</b><span>{r.value}</span></div>)}</section>
          </> : null}

          <section className="card help" aria-label="Help">
            <div className="lab" style={{ marginBottom: 4 }}>Help, any time</div>
            <div className="big"><div><b>Emergency</b><p>Police, fire or ambulance</p></div><a className="pill" href="tel:911">911</a></div>
            {hospital ? <div className="big"><div><b>{hospital.name}</b><p>{[hospital.address, typeof hospital.miles === 'number' ? 'about ' + hospital.miles + ' mi' : ''].filter(Boolean).join(' · ')}</p></div><a className="pill" href={mapsUrl(hospital.name + ' ' + (hospital.address || ''))} target="_blank" rel="noreferrer">Map</a></div> : null}
          </section>

          <section className="card thanks">
            <h3 className="h">One last thing</h3>
            <p>Thank you for staying with us. A quick review helps our local team and the next guest.</p>
            {reviewUrl ? <a className="pill" href={reviewUrl} target="_blank" rel="noreferrer">Leave a review</a> : <span className="s">You&apos;ll find the review link in your booking app.</span>}
          </section>
          <div className="foot"><div className="lg"><StayLogo width={120} color={NAVY} /></div>stay-hospitality.com{d.email ? ' · ' + d.email : ''}<div className="ph">{phone}</div></div>
        </div>
      </div>

      {msg ? <div className="sheet" role="dialog" aria-label="Message us" onClick={() => setMsg(false)}><div className="in" onClick={e => e.stopPropagation()}>
        <h3>Message us in your booking app</h3>
        <p>Open your trip in the app you booked with and tap Message host. We answer 24/7.</p>
        {otas.map(o => <a key={o.key} className="ota" href={o.url} target="_blank" rel="noreferrer">Open {o.label}</a>)}
        <button type="button" className="x" onClick={() => setMsg(false)}>Close</button>
      </div></div> : null}
      <nav className="bar" aria-label="Quick links"><div className="in five">
        <a href="#top" onClick={e => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }) }}><Wifi size={20} />Wi-Fi</a>
        <a href={gi.steps.length ? '#gs-getin' : '#gs-glance'}><KeyRound size={20} />Get in</a>
        <button type="button" onClick={() => setMsg(true)}><MessageSquare size={20} />Message</button>
        <a href="#gs-checkout"><LogOut size={20} />Checkout</a>
        <a href="#gs-book"><CalendarHeart size={20} />Book</a>
      </div></nav>
    </div>
  )
}
