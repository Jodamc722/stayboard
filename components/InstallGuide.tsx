'use client'
// THE APPS, WITH THEIR LOGOS, AND "SAVE LIGHTHOUSE TO YOUR PHONE" (Jon, 2026-12-07): "Add visuals to the
// documents, make it easier to look at and do, show app logos, how to save Lighthouse as a web app on your
// iPhone and Android since it is not a downloadable app. Create step by step."
//
//   AppLogo        the app's own icon (Lighthouse's is ours; the others are each company's site icon, loaded as
//                  an image and never redrawn). A lettered tile shows if the image does not load.
//   StoreLinks     App Store / Google Play buttons for the three apps that are downloaded
//   InstallGuide   Lighthouse is a web page, not a store app. Step by step, with a picture for each step, for
//                  iPhone (Safari) and Android (Chrome). Picks the phone in their hand; one tap switches.
//                  On Android, when Chrome offers it, an "Install now" button does it in one tap.
import { useEffect, useState, type ReactNode } from 'react'
import { Share, SquarePlus, MoreVertical, Check, Compass, Globe, Download, Smartphone, X, MoreHorizontal } from 'lucide-react'

type Lang = 'en' | 'es'
const serif: React.CSSProperties = { fontFamily: "'Playfair Display','Iowan Old Style','Palatino Linotype',Georgia,ui-serif,serif", letterSpacing: '-0.01em' }

export const APP_INFO: Record<string, { label: string; logo: string; ios?: string; android?: string }> = {
  homebase: { label: 'Homebase', logo: 'https://www.google.com/s2/favicons?domain=joinhomebase.com&sz=128', ios: 'https://apps.apple.com/us/search?term=homebase%20employee%20scheduling', android: 'https://play.google.com/store/search?q=homebase%20employee%20scheduling&c=apps' },
  breezeway: { label: 'Breezeway', logo: 'https://www.google.com/s2/favicons?domain=breezeway.io&sz=128', ios: 'https://apps.apple.com/us/search?term=breezeway%20property%20operations', android: 'https://play.google.com/store/search?q=breezeway%20property%20operations&c=apps' },
  slack: { label: 'Slack', logo: 'https://www.google.com/s2/favicons?domain=slack.com&sz=128', ios: 'https://apps.apple.com/us/search?term=slack', android: 'https://play.google.com/store/search?q=slack&c=apps' },
  lighthouse: { label: 'Lighthouse', logo: '/icon-192.png?v=2' },
}
/** Which of the four apps a heading is about ("HOMEBASE — your schedule…"), or null. */
export const appOfHeading = (head: string): string | null => { const m = head.trim().toLowerCase().match(/^(homebase|breezeway|slack|lighthouse)\b/); return m ? m[1] : null }

export function AppLogo({ app, size = 36 }: { app: string; size?: number }) {
  const info = APP_INFO[app]
  const [broken, setBroken] = useState(false)
  const box: React.CSSProperties = { width: size, height: size, borderRadius: Math.round(size * 0.24) }
  if (!info || broken) return <span className="shrink-0 inline-flex items-center justify-center bg-neutral-900 text-white font-semibold" style={{ ...box, fontSize: Math.round(size * 0.42), ...serif }}>{(info?.label || app)[0]?.toUpperCase()}</span>
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={info.logo} alt={info.label} onError={() => setBroken(true)} className="shrink-0 object-cover bg-white border border-neutral-200" style={box} />
}

export function StoreLinks({ app, lang }: { app: string; lang: Lang }) {
  const info = APP_INFO[app]
  if (!info?.ios) return null
  const b = 'inline-flex items-center gap-1.5 rounded-full border border-neutral-300 bg-white text-neutral-800 text-[12.5px] font-semibold px-3 py-1.5 hover:border-neutral-500'
  return (
    <span className="flex gap-2 flex-wrap mt-2.5">
      <a href={info.ios} target="_blank" rel="noopener noreferrer" className={b}><Download size={13} /> iPhone · App Store</a>
      <a href={info.android} target="_blank" rel="noopener noreferrer" className={b}><Download size={13} /> Android · Google Play</a>
      <span className="sr-only">{lang === 'es' ? 'Descargar' : 'Download'}</span>
    </span>
  )
}

type Step = { icon: ReactNode; title: string; text: string; show?: ReactNode }
/** A row that looks like the menu row they are hunting for on their phone. */
const MenuRow = ({ children, icon }: { children: ReactNode; icon: ReactNode }) => <span className="mt-2 inline-flex items-center justify-between gap-6 rounded-xl bg-neutral-100 border border-neutral-200 px-3.5 py-2.5 text-[14px] text-neutral-900 min-w-[13rem]"><span>{children}</span><span className="text-neutral-600">{icon}</span></span>
const Key = ({ children }: { children: ReactNode }) => <span className="mt-2 inline-flex items-center justify-center rounded-xl bg-sky-600 text-white text-[14px] font-semibold px-5 py-2">{children}</span>
const HomeIcon = ({ lang }: { lang: Lang }) => (
  <span className="mt-2 inline-flex flex-col items-center gap-1 rounded-2xl bg-neutral-100 border border-neutral-200 px-5 py-3">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/icon-192.png?v=2" alt="" className="w-14 h-14 rounded-[14px] shadow-sm" />
    <span className="text-[11.5px] text-neutral-700">Stay</span>
    <span className="sr-only">{lang === 'es' ? 'Icono en tu pantalla de inicio' : 'Icon on your home screen'}</span>
  </span>
)

function steps(os: 'ios' | 'android', lang: Lang): Step[] {
  const es = lang === 'es'
  if (os === 'ios') return [
    { icon: <Compass size={20} />, title: es ? 'Abre esta página en Safari' : 'Open this page in Safari', text: es ? 'Safari es la brújula azul. Si abriste el enlace desde el correo u otra app, toca “Abrir en Safari”.' : 'Safari is the blue compass. If the link opened inside your email or another app, tap “Open in Safari”.' },
    { icon: <Share size={20} />, title: es ? 'Toca Compartir' : 'Tap Share', text: es ? 'Es el cuadro con la flecha hacia arriba, abajo en la pantalla. ¿No lo ves? Toca primero los tres puntos.' : 'It is the square with the arrow pointing up, at the bottom of the screen. Do not see it? Tap the three dots first.', show: <span className="mt-2 inline-flex items-center gap-2"><span className="w-11 h-11 rounded-xl bg-neutral-100 border border-neutral-200 inline-flex items-center justify-center text-sky-600"><Share size={20} /></span><span className="text-[12px] text-neutral-500">{es ? 'o' : 'or'}</span><span className="w-11 h-11 rounded-xl bg-neutral-100 border border-neutral-200 inline-flex items-center justify-center text-neutral-700"><MoreHorizontal size={20} /></span></span> },
    { icon: <SquarePlus size={20} />, title: es ? 'Toca “Agregar a inicio”' : 'Tap “Add to Home Screen”', text: es ? 'Desliza la lista hacia abajo hasta encontrarlo.' : 'Scroll down the list until you find it.', show: <MenuRow icon={<SquarePlus size={18} />}>{es ? 'Agregar a inicio' : 'Add to Home Screen'}</MenuRow> },
    { icon: <Check size={20} />, title: es ? 'Toca “Agregar”' : 'Tap “Add”', text: es ? 'Arriba a la derecha.' : 'Top right corner.', show: <Key>{es ? 'Agregar' : 'Add'}</Key> },
    { icon: <Smartphone size={20} />, title: es ? 'Listo: ábrela desde tu pantalla de inicio' : 'Done: open it from your home screen', text: es ? 'Busca este icono. Se abre como una app, directo en tu página.' : 'Look for this icon. It opens like an app, straight to your page.', show: <HomeIcon lang={lang} /> },
  ]
  return [
    { icon: <Globe size={20} />, title: es ? 'Abre esta página en Chrome' : 'Open this page in Chrome', text: es ? 'Si abriste el enlace desde el correo u otra app, toca los tres puntos y “Abrir en Chrome”.' : 'If the link opened inside your email or another app, tap the three dots and “Open in Chrome”.' },
    { icon: <MoreVertical size={20} />, title: es ? 'Toca los tres puntos' : 'Tap the three dots', text: es ? 'Arriba a la derecha.' : 'Top right corner.', show: <span className="mt-2 w-11 h-11 rounded-xl bg-neutral-100 border border-neutral-200 inline-flex items-center justify-center text-neutral-700"><MoreVertical size={20} /></span> },
    { icon: <SquarePlus size={20} />, title: es ? 'Toca “Agregar a la pantalla principal”' : 'Tap “Add to Home screen”', text: es ? 'En algunos teléfonos dice “Instalar app”.' : 'On some phones it says “Install app”.', show: <MenuRow icon={<SquarePlus size={18} />}>{es ? 'Agregar a la pantalla principal' : 'Add to Home screen'}</MenuRow> },
    { icon: <Check size={20} />, title: es ? 'Toca “Instalar” o “Agregar”' : 'Tap “Install” or “Add”', text: es ? 'Confirma en la ventana que aparece.' : 'Confirm in the box that pops up.', show: <Key>{es ? 'Instalar' : 'Install'}</Key> },
    { icon: <Smartphone size={20} />, title: es ? 'Listo: ábrela desde tu pantalla de inicio' : 'Done: open it from your home screen', text: es ? 'Busca este icono. Se abre como una app, directo en tu página.' : 'Look for this icon. It opens like an app, straight to your page.', show: <HomeIcon lang={lang} /> },
  ]
}

export function InstallGuide({ lang }: { lang: Lang }) {
  const es = lang === 'es'
  const [os, setOs] = useState<'ios' | 'android'>('ios')
  const [installed, setInstalled] = useState(false)
  const [offer, setOffer] = useState<any>(null)
  useEffect(() => {
    try {
      if (/android/i.test(navigator.userAgent)) setOs('android')
      if (window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true) setInstalled(true)
    } catch { /* stays on iPhone */ }
    // Android Chrome: when it is willing to install this page, keep the offer so one button can do it.
    const on = (e: any) => { e.preventDefault(); setOffer(e) }
    const done = () => { setInstalled(true); setOffer(null) }
    window.addEventListener('beforeinstallprompt', on); window.addEventListener('appinstalled', done)
    return () => { window.removeEventListener('beforeinstallprompt', on); window.removeEventListener('appinstalled', done) }
  }, [])
  const list = steps(os, lang)
  const pick = (k: 'ios' | 'android') => `flex-1 rounded-xl py-2.5 text-[14px] font-semibold border ${os === k ? 'bg-neutral-900 border-neutral-900 text-white' : 'bg-white border-neutral-200 text-neutral-600'}`
  return (
    <div className="rounded-3xl border border-neutral-200 bg-white overflow-hidden">
      <div className="px-4 pt-4 pb-3 flex items-center gap-3">
        <AppLogo app="lighthouse" size={48} />
        <div className="min-w-0">
          <div className="text-[18px] font-semibold text-neutral-900 leading-tight" style={serif}>{es ? 'Guarda Lighthouse en tu teléfono' : 'Save Lighthouse to your phone'}</div>
          <div className="text-[12.5px] text-neutral-500 leading-snug mt-0.5">{es ? 'No está en la tienda de apps. Es una página que guardas en tu pantalla de inicio. Un minuto.' : 'It is not in the app store. It is a page you save to your home screen. One minute.'}</div>
        </div>
      </div>
      {installed ? <div className="mx-4 mb-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[13.5px] font-semibold px-3.5 py-2.5 flex items-center gap-2"><Check size={16} /> {es ? 'Ya la tienes en tu pantalla de inicio.' : 'It is already on your home screen.'}</div> : null}
      <div className="px-4 flex gap-2">
        <button type="button" onClick={() => setOs('ios')} className={pick('ios')}>iPhone</button>
        <button type="button" onClick={() => setOs('android')} className={pick('android')}>Android</button>
      </div>
      {os === 'android' && offer && !installed ? <div className="px-4 mt-3"><button type="button" onClick={async () => { try { offer.prompt(); await offer.userChoice } catch { /* they follow the steps */ } setOffer(null) }} className="w-full rounded-2xl bg-neutral-900 text-white py-3.5 text-[15px] font-semibold inline-flex items-center justify-center gap-2"><Download size={16} /> {es ? 'Instalar ahora' : 'Install now'}</button><p className="text-[12px] text-neutral-500 text-center mt-1.5">{es ? 'O sigue los pasos:' : 'Or follow the steps:'}</p></div> : null}
      <ol className="px-4 py-4 space-y-4">
        {list.map((s, i) => (
          <li key={i} className="flex gap-3.5">
            <span className="shrink-0 flex flex-col items-center">
              <span className="w-10 h-10 rounded-full bg-neutral-900 text-white inline-flex items-center justify-center">{s.icon}</span>
              {i < list.length - 1 ? <span className="w-px flex-1 bg-neutral-200 mt-1.5" /> : null}
            </span>
            <span className="min-w-0 pb-1">
              <span className="block text-[10.5px] font-bold uppercase tracking-[0.14em] text-neutral-500">{es ? 'Paso' : 'Step'} {i + 1}</span>
              <span className="block text-[16px] font-semibold text-neutral-900 leading-snug">{s.title}</span>
              <span className="block text-[13.5px] text-neutral-600 leading-snug mt-0.5">{s.text}</span>
              {s.show ? <span className="block">{s.show}</span> : null}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** The guide in a sheet over the page, opened from the apps card. */
export function InstallSheet({ lang, onClose }: { lang: Lang; onClose: () => void }) {
  useEffect(() => { const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = prev } }, [])
  return (
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="w-full max-w-md max-h-[92dvh] overflow-y-auto bg-[#f5f5f3] rounded-t-3xl sm:rounded-3xl p-3" onClick={e => e.stopPropagation()} style={{ fontFamily: "'Montserrat',system-ui,sans-serif" }}>
        <div className="flex justify-end mb-1"><button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 rounded-full bg-white border border-neutral-200 inline-flex items-center justify-center text-neutral-600"><X size={18} /></button></div>
        <InstallGuide lang={lang} />
      </div>
    </div>
  )
}
