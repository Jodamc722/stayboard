// SHE STUDIES LIGHTHOUSE ITSELF — the reader (lib/eve/app-study-rules.ts says why). Counted from the
// app's own logs once a day and kept in a setting, so the team page reads it without a heavy query.
// No model call, nothing sent, nothing changed.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { brokenJobs, pageUse, quietPages, briefUse, type AppStudy, type RunRow, type Visit } from './app-study-rules'

export const APP_STUDY_KEY = 'eve_app_study'
const WINDOW = 14
const str = (v: any) => (v == null ? '' : String(v))

export async function runAppStudy(): Promise<AppStudy & { ok: boolean; error?: string }> {
  const at = new Date().toISOString()
  const base: AppStudy = { at, windowDays: WINDOW, broken: [], top: [], quiet: [], briefs: [], people: 0 }
  try {
    const db = supabaseAdmin()
    const since7 = new Date(Date.now() - 7 * 86400_000).toISOString()
    const fails: RunRow[] = []
    for (let from = 0; from < 4000; from += 1000) {
      const { data, error } = await db.from('automation_runs').select('name,ok,error,ran_at').eq('ok', false).gte('ran_at', since7).order('ran_at', { ascending: false }).range(from, from + 999)
      if (error) throw error
      fails.push(...(((data as any[]) || []) as RunRow[]))
      if (((data as any[]) || []).length < 1000) break
    }
    const names = Array.from(new Set(fails.map(f => f.name))).slice(0, 40)
    const lastOk: Record<string, string | null> = {}
    await Promise.all(names.map(async n => {
      const { data } = await db.from('automation_runs').select('ran_at').eq('name', n).eq('ok', true).gte('ran_at', since7).order('ran_at', { ascending: false }).limit(1)
      lastOk[n] = ((data as any[]) || [])[0]?.ran_at || null
    }))
    const lastThreeOk: Record<string, boolean> = {}
    await Promise.all(names.map(async n => {
      const { data } = await db.from('automation_runs').select('ok').eq('name', n).order('ran_at', { ascending: false }).limit(3)
      const rows = (data as any[]) || []
      lastThreeOk[n] = rows.length === 3 && rows.every(r => r.ok === true)
    }))
    base.broken = brokenJobs(fails, lastOk, lastThreeOk).slice(0, 15)

    const since = new Date(Date.now() - WINDOW * 86400_000).toISOString()
    const visits: Visit[] = []
    for (let from = 0; from < 40000; from += 1000) {
      const { data, error } = await db.from('user_activity').select('email,path,at').eq('kind', 'page').gte('at', since).order('at', { ascending: false }).range(from, from + 999)
      if (error) break
      visits.push(...(((data as any[]) || []) as Visit[]))
      if (((data as any[]) || []).length < 1000) break
    }
    const use = pageUse(visits)
    base.people = new Set(visits.map(v => str(v.email).toLowerCase())).size
    base.top = use.slice(0, 12)
    // "Known" pages are the ones somebody opened in the 90 days before the window: a page that had readers and lost them.
    const before: Visit[] = []
    const since90 = new Date(Date.now() - 90 * 86400_000).toISOString()
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await db.from('user_activity').select('email,path,at').eq('kind', 'page').gte('at', since90).lt('at', since).order('at', { ascending: false }).range(from, from + 999)
      if (error) break
      before.push(...(((data as any[]) || []) as Visit[]))
      if (((data as any[]) || []).length < 1000) break
    }
    const known = pageUse(before).filter(u => u.people >= 2 && u.visits >= 10).map(u => u.page)
    base.quiet = quietPages(use, known).slice(0, 12)
    base.briefs = briefUse(use, WINDOW)
    await setSetting(APP_STUDY_KEY, base, 'app-study')
    return { ...base, ok: true }
  } catch (e: any) { return { ...base, ok: false, error: str(e?.message || e).slice(0, 200) } }
}

export async function appStudyReport(): Promise<AppStudy | null> {
  const v = await getSettingFresh<any>(APP_STUDY_KEY, null)
  return v && typeof v === 'object' && Array.isArray(v.broken) ? (v as AppStudy) : null
}
