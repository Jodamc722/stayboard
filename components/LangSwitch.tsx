'use client'
// THE LANGUAGE SWITCH. Always written in the language it switches TO, so a person who reads only Spanish can find it
// on an English screen. `row` is the menu version in the sidebar and the phone drawer; `pill` sits on a phone link.
import { Languages } from 'lucide-react'
import { useLang } from '@/lib/lang'

export function LangSwitch({ kind = 'pill', className = '' }: { kind?: 'pill' | 'row' | 'link'; className?: string }) {
  const [lang, setLang] = useLang()
  const to = lang === 'es' ? 'en' : 'es'
  const label = to === 'es' ? 'Español' : 'English'
  const say = to === 'es' ? 'Cambiar a español' : 'Switch to English'
  const cls = kind === 'row'
    ? 'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-muted hover:bg-app hover:text-ink transition-all'
    : kind === 'link'
      ? 'text-[11px] text-muted hover:text-ink flex items-center gap-1 whitespace-nowrap py-1.5 -my-1.5'
      : 'inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 min-h-[36px] text-[12.5px] font-semibold text-ink'
  return (
    <button type="button" translate="no" lang={to} aria-label={say} title={say} onClick={() => setLang(to)} className={cls + ' ' + className}>
      <Languages size={kind === 'row' ? 16 : kind === 'link' ? 10 : 14} aria-hidden /> {label}
    </button>
  )
}
