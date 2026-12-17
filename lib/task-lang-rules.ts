// BREEZEWAY TASKS IN SPANISH — rules (pure; lib/__tests__/task-lang.test.mjs). The server side is lib/task-lang.ts and the
// one place it runs is createBreezewayTask (lib/breezeway.ts), so every task Lighthouse creates goes through it.
//
// Jon, 2026-12-17: "push tasks to breezeway in spanish" · "It should push how the team wants. We can make it default
// and we can do smart assign when spanish speaking it will send in breezeway to spanish based on how they assign
// their team and roster."
//
// So: a DEFAULT for every task (English, Spanish, or both), and SMART: a task assigned to someone the team marked as
// a Spanish speaker on the roster goes in Spanish. When an English speaker and a Spanish speaker share a task it goes
// in both. The name keeps its English text first ("Pre-arrival inspection — 17W 402 || Inspección previa…") because
// Lighthouse finds its own tasks by those English words; the description is written Spanish first, then English.
export type TaskLang = 'en' | 'es' | 'both'
export type TaskLangCfg = { mode: 'default' | 'smart'; def: TaskLang; es: number[]; en: number[] }
export const TASK_LANG_KEY = 'task_language'
export const TASK_LANG_DEFAULT: TaskLangCfg = { mode: 'smart', def: 'en', es: [], en: [] }

export function cleanTaskLang(v: any): TaskLangCfg {
  const o = v && typeof v === 'object' ? v : {}
  const ids = (x: any) => Array.from(new Set((Array.isArray(x) ? x : []).map((n: any) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0))) as number[]
  const def: TaskLang = o.def === 'es' || o.def === 'both' ? o.def : 'en'
  return { mode: o.mode === 'default' ? 'default' : 'smart', def, es: ids(o.es), en: ids(o.en).filter(n => !ids(o.es).includes(n)) }
}

/** The language a task goes out in, from who it is assigned to. */
export function langFor(assignees: number[], cfg: TaskLangCfg): TaskLang {
  if (cfg.mode === 'default' || !assignees.length) return cfg.def
  const es = assignees.filter(a => cfg.es.includes(a)).length
  const en = assignees.filter(a => cfg.en.includes(a)).length
  const unknown = assignees.length - es - en
  if (es && !en && !unknown) return 'es'
  if (es) return 'both'
  return cfg.def
}

/** "English || Español", capped at Breezeway's name length; nothing doubled when the two are the same. */
export function bilingualName(en: string, es: string, max = 200): string {
  const a = String(en || '').trim(), b = String(es || '').trim()
  if (!b || b.toLowerCase() === a.toLowerCase() || a.includes(' || ')) return a.slice(0, max)
  return (a + ' || ' + b).slice(0, max)
}
export function bilingualDescription(en: string, es: string): string {
  const a = String(en || '').trim(), b = String(es || '').trim()
  if (!a) return b
  if (!b || b === a) return a
  return b + '\n\n— English —\n' + a
}
