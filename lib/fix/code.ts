// THE FIX AGENT READS LIGHTHOUSE'S OWN CODE (2026-12-19). Half of "this number is wrong" is not wrong
// data but two pages counting the same thing two ways (the Today page's 2 vs 20 messages waiting, PR 531).
// The cause is in the code, so the agent has to be able to read it. The source files ship with the
// /api/fix function (next.config.mjs experimental.outputFileTracingIncludes) and are read from disk here:
// no GitHub token, nothing leaves the server. Read only.
import 'server-only'
import { promises as fs } from 'fs'
import path from 'path'

const ROOTS = ['app', 'lib', 'components', 'supabase/migrations']
const EXT = /\.(ts|tsx|sql|mjs)$/
const SKIP = /(^|\/)(node_modules|\.next|__tests__)(\/|$)/

let _files: string[] | null = null
const _text = new Map<string, string>()

async function walk(dir: string, out: string[]) {
  let ents: any[] = []
  try { ents = await fs.readdir(path.join(process.cwd(), dir), { withFileTypes: true }) } catch { return }
  for (const e of ents) {
    const rel = dir + '/' + e.name
    if (SKIP.test(rel)) continue
    if (e.isDirectory()) await walk(rel, out)
    else if (EXT.test(e.name)) out.push(rel)
  }
}

export async function sourceFiles(): Promise<string[]> {
  if (_files) return _files
  const out: string[] = []
  for (const r of ROOTS) await walk(r, out)
  out.push('middleware.ts')
  _files = out.sort()
  return _files
}

async function textOf(rel: string): Promise<string | null> {
  if (_text.has(rel)) return _text.get(rel)!
  try { const t = await fs.readFile(path.join(process.cwd(), rel), 'utf8'); _text.set(rel, t); return t } catch { return null }
}

/** A path the agent asked for, made safe: relative, inside the known roots, no climbing out. */
export function safeRel(p: any): string | null {
  const s = String(p || '').trim().replace(/^\.?\/+/, '')
  if (!s || s.includes('..') || s.includes('\0')) return null
  if (s !== 'middleware.ts' && !ROOTS.some(r => s === r || s.startsWith(r + '/'))) return null
  return s
}

/** Which file serves a page or an API path: /today → app/today/page.tsx, /api/ops-today?x → app/api/ops-today/route.ts. */
export async function filesForRoute(route: string): Promise<string[]> {
  const clean = String(route || '').split('?')[0].replace(/\/+$/, '') || '/'
  const files = await sourceFiles()
  const segs = clean.split('/').filter(Boolean)
  const want = clean.startsWith('/api/') ? 'route.ts' : 'page.tsx'
  const hits = files.filter(f => {
    if (!f.startsWith('app/') || !(f.endsWith('/' + want) || f === 'app/' + want)) return false
    const parts = f.slice(4).split('/').slice(0, -1).filter(p => !/^\(.+\)$/.test(p))
    if (parts.length !== segs.length) return false
    return parts.every((p, i) => p === segs[i] || /^\[.+\]$/.test(p))
  })
  // An exact folder beats a [dynamic] one: /buildings/map is app/buildings/map, not app/buildings/[slug].
  const dyn = (f: string) => (f.match(/\[/g) || []).length
  return hits.sort((a, b) => dyn(a) - dyn(b)).slice(0, 5)
}

export async function searchCode(pattern: string, opts: { under?: string; max?: number } = {}): Promise<{ file: string; line: number; text: string }[] | { error: string }> {
  let re: RegExp
  try { re = new RegExp(pattern, 'i') } catch (e: any) { return { error: 'Bad pattern: ' + String(e?.message || e) } }
  const under = opts.under ? safeRel(opts.under) : null
  const max = Math.min(Math.max(Number(opts.max) || 40, 1), 80)
  const out: { file: string; line: number; text: string }[] = []
  for (const f of await sourceFiles()) {
    if (under && !f.startsWith(under)) continue
    const t = await textOf(f); if (t == null) continue
    if (!re.test(t)) continue
    const lines = t.split('\n')
    for (let i = 0; i < lines.length && out.length < max; i++) {
      if (re.test(lines[i])) out.push({ file: f, line: i + 1, text: lines[i].trim().slice(0, 220) })
    }
    if (out.length >= max) break
  }
  return out
}

export async function readCode(rel: string, from = 1, to?: number): Promise<{ file: string; from: number; to: number; total: number; text: string } | { error: string }> {
  const f = safeRel(rel)
  if (!f) return { error: 'Give a path under app/, lib/, components/ or supabase/migrations/.' }
  const t = await textOf(f)
  if (t == null) return { error: 'No such file in this build: ' + f }
  const lines = t.split('\n')
  const a = Math.max(1, Math.floor(Number(from) || 1))
  const b = Math.min(lines.length, Math.max(a, Math.floor(Number(to) || a + 249)), a + 399)
  return { file: f, from: a, to: b, total: lines.length, text: lines.slice(a - 1, b).map((l, i) => (a + i) + '  ' + l).join('\n') }
}
