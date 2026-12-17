// BREEZEWAY TASKS IN SPANISH — the server side (rules: lib/task-lang-rules.ts). Called from createBreezewayTask.
// Never blocks a task: a translation that fails or takes longer than ~5 s leaves the task in English.
import 'server-only'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { TASK_LANG_KEY, cleanTaskLang, langFor, bilingualName, bilingualDescription, type TaskLangCfg } from '@/lib/task-lang-rules'

export async function getTaskLang(): Promise<TaskLangCfg> { return cleanTaskLang(await getSettingFresh<any>(TASK_LANG_KEY, null)) }
export async function saveTaskLang(v: any, by: string) { return setSetting(TASK_LANG_KEY, cleanTaskLang(v), by) }

const withTimeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>(r => setTimeout(() => r(null), ms))])

/** The task body in the language its assignees read. Unchanged when English is wanted or anything fails. */
export async function applyTaskLanguage(body: Record<string, any>): Promise<Record<string, any>> {
  try {
    const cfg = await getTaskLang()
    const ids = (Array.isArray(body?.assignments) ? body.assignments : []).map((x: any) => Number(typeof x === 'object' ? x?.assignee_id ?? x?.id : x)).filter((n: number) => n > 0)
    const lang = langFor(ids, cfg)
    if (lang === 'en') return body
    const name = String(body?.name || '').trim(), desc = String(body?.description || '').trim()
    if (!name) return body
    const { translate } = await import('@/lib/eve/slack-triage')
    const packed = desc ? name + '\n\u0001\u0001\n' + desc : name
    const out = await withTimeout(translate(packed, 'en' as any, 'es' as any).catch(() => null), 5000)
    if (!out) return body
    const [esName, ...rest] = String(out).split(/\n?\u0001\u0001\n?/)
    const esDesc = rest.join('\n').trim()
    return {
      ...body,
      // Spanish or both: the name carries both (Lighthouse matches its tasks on the English words), the description
      // reads Spanish first with the English under it.
      name: bilingualName(name, esName),
      ...(desc ? { description: bilingualDescription(desc, esDesc) } : {}),
    }
  } catch { return body }
}
