// THE FAQ SHEET, READ ONLY (Jon, 2026-12-30). Server only. Reads the team's FAQ sheet with the Google read access Jon
// gave Lighthouse (google_read_grant, drive.readonly), and only the tabs that belong to the homes asked about
// (lib/faq-sheet-rules tabsFor; tabs with logins, codes, accounts, vendors or people are never fetched). What comes back
// is yes or no per line: no cell's words are kept, logged or returned. The sheet's id is a setting ('faq_sheet': { id }),
// never in the code. Nothing here writes to Google.
import 'server-only'
import { getSetting } from './app-settings'
import { getGoogleReadGrant } from './google-read'
import { accessTokenFor, forgetToken } from './gmail-send'
import { SKIP_TAB, tabsFor, faqFor, type FaqHome, type FaqFound } from './faq-sheet-rules'

export const FAQ_SHEET_KEY = 'faq_sheet'
const DRIVE_READ = 'https://www.googleapis.com/auth/drive.readonly'
export type FaqResult = { read: boolean; why?: string; byHome: Map<string, { tabs: string[]; found: FaqFound }> }

let _cache: { at: number; key: string; res: FaqResult } | null = null

/** homes: id → building, nickname, unit. read=false (with why) when the sheet can't be read; then nothing is known. */
export async function readFaqSheet(homes: Map<string, FaqHome>, opts: { fresh?: boolean } = {}): Promise<FaqResult> {
  const key = Array.from(homes.keys()).sort().join(',')
  if (!opts.fresh && _cache && _cache.key === key && Date.now() - _cache.at < 30 * 60_000) return _cache.res
  const out: FaqResult = { read: false, byHome: new Map() }
  const done = (why?: string) => { if (why) out.why = why; _cache = { at: Date.now(), key, res: out }; return out }
  const cfg = await getSetting<{ id?: string } | null>(FAQ_SHEET_KEY, null)
  const id = String(cfg?.id || '').trim()
  if (!/^[A-Za-z0-9_-]{20,}$/.test(id)) return done('No FAQ sheet set')
  const grant = await getGoogleReadGrant()
  if (!grant.granted || !grant.email || grant.scopes.indexOf(DRIVE_READ) < 0) return done('No Google read access')
  let t = await accessTokenFor(grant.email)
  if (!t.token) return done('Google sign-in failed')
  const get = async (url: string) => {
    let r = await fetch(url, { headers: { Authorization: 'Bearer ' + t.token }, cache: 'no-store' })
    if (r.status === 401 || r.status === 403) { forgetToken(grant.email!); t = await accessTokenFor(grant.email!); if (t.token) r = await fetch(url, { headers: { Authorization: 'Bearer ' + t.token }, cache: 'no-store' }) }
    return r
  }
  const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(id)
  const m = await get(base + '?fields=sheets.properties.title')
  if (!m.ok) return done('Sheet not readable (' + m.status + ')')
  const titles: string[] = ((await m.json())?.sheets || []).map((s: any) => String(s?.properties?.title || '')).filter((s: string) => s && !SKIP_TAB.test(s))
  const want = new Map<string, string[]>()
  for (const [hid, h] of Array.from(homes.entries())) want.set(hid, tabsFor(titles, h))
  const need = Array.from(new Set(Array.from(want.values()).flat()))
  const rowsOf = new Map<string, unknown[][]>()
  for (let i = 0; i < need.length; i += 20) {
    const q = new URLSearchParams({ majorDimension: 'ROWS', valueRenderOption: 'FORMATTED_VALUE' })
    for (const tab of need.slice(i, i + 20)) q.append('ranges', "'" + tab.replace(/'/g, "''") + "'!A1:BZ400")
    const r = await get(base + '/values:batchGet?' + q.toString())
    if (!r.ok) return done('Sheet tabs not readable (' + r.status + ')')
    const j: any = await r.json()
    ;(j?.valueRanges || []).forEach((vr: any, k: number) => rowsOf.set(need[i + k], Array.isArray(vr?.values) ? vr.values : []))
  }
  for (const [hid, h] of Array.from(homes.entries())) {
    const tabs = (want.get(hid) || []).map(title => ({ title, rows: rowsOf.get(title) || [] }))
    if (tabs.length) out.byHome.set(hid, faqFor(tabs, h))
  }
  rowsOf.clear()
  out.read = true
  return done()
}
