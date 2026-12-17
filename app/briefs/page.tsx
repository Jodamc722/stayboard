// BRIEFS (Jon, 2026-11-25: "We should have a briefs page where we can see the briefs … make changes
// before they go out, add notes"). The plan each team reads in the morning: Broward, Miami, North and
// Customer Care. Gated by the `briefs` key (lib/features): view reads, edit changes and sends.
import { Shell } from '@/components/Shell'
import { BriefsPage } from '@/components/BriefsPage'
import { FieldRunPreview, type FieldRunCfg } from '@/components/FieldRunPreview'
import { getSetting } from '@/lib/app-settings'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Briefs' }

const list = (v: unknown) => (Array.isArray(v) ? v.map(x => String(x || '').trim()).filter(Boolean) : [])

export default async function Briefs() {
  // Who gets each Field Run, from the same ops_brief setting the morning cron reads (app/api/cron/ops-brief).
  const c: any = await getSetting<any>('ops_brief', {}).catch(() => ({}))
  const cfg: FieldRunCfg = { miami: list(c?.miami), broward: list(c?.broward), es: list(c?.es), lang: { miami: c?.lang?.miami, broward: c?.lang?.broward } }
  return (
    <Shell>
      <BriefsPage fieldRun={<FieldRunPreview cfg={cfg} />} />
    </Shell>
  )
}
