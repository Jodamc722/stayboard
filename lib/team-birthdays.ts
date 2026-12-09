// BIRTHDAYS IN SLACK (Jon, 2026-12-08: "When a birthday happens it should send a message in Slack to everyone").
//
// Every morning: anyone active on a team track whose birthday (month-day, no year: the About me form never
// asks for one) is today gets one post in the workspace-wide channel — the channel Slack itself marks as the
// one every member is in — tagging them when their Slack id is on file. Never twice for the same person in
// the same year (app_settings team_birthdays_sent), so a re-run or a second cron firing is harmless.
// 29 February birthdays are celebrated on 28 February in years without one. Override the channel with
// app_settings team_birthday_channel = "<channel id>"; set it to "off" to stop the posts.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { fetchChannels, postToChannel } from './slack'
import { getSettingFresh, setSetting } from './app-settings'

const str = (v: any) => (v == null ? '' : String(v)).trim()
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0

export async function birthdayChannel(): Promise<string | null> {
  const set = str(await getSettingFresh<string>('team_birthday_channel', '').catch(() => ''))
  if (set === 'off') return null
  if (set) return set
  const ch = (await fetchChannels()).find(c => c.isGeneral)
  return ch ? ch.id : null
}

export async function runBirthdays(opts: { dryRun?: boolean } = {}): Promise<{ ok: boolean; today: string; people: string[]; posted: string[]; skipped: string[]; channel: string | null; error?: string }> {
  const today = todayET()
  const y = Number(today.slice(0, 4)), md = today.slice(5)
  const want = [md]
  if (md === '02-28' && !isLeap(y)) want.push('02-29')
  const { data, error } = await supabaseAdmin().from('training_people').select('key,name,email,birthday,slack_id,active,role_track').in('birthday', want)
  if (error) return { ok: false, today, people: [], posted: [], skipped: [], channel: null, error: error.message }
  // Test accounts (a name starting "Test", an email with "test" after the +) are never announced to the company.
  const isTest = (p: any) => /^test\b/i.test(str(p.name)) || /\+[^@]*test[^@]*@/i.test(str(p.email))
  const people = ((data || []) as any[]).filter(p => p.active !== false && p.role_track && !isTest(p))
  if (!people.length) return { ok: true, today, people: [], posted: [], skipped: [], channel: null }
  const channel = await birthdayChannel()
  if (!channel) return { ok: true, today, people: people.map(p => str(p.name)), posted: [], skipped: people.map(p => str(p.name)), channel: null, error: 'No channel (or birthdays are off).' }
  const sent = (await getSettingFresh<Record<string, string>>('team_birthdays_sent', {}).catch(() => ({}))) as Record<string, string>
  const posted: string[] = [], skipped: string[] = []
  for (const p of people) {
    const key = str(p.key), first = str(p.name).split(/\s+/)[0]
    if (sent[key] === String(y)) { skipped.push(str(p.name)); continue }
    const who = p.slack_id ? `<@${str(p.slack_id)}>` : `*${str(p.name)}*`
    const text = `:birthday: Happy birthday ${who}! Everyone at Stay Hospitality wishes you a wonderful day.\n:tada: ¡Feliz cumpleaños, ${first}! Todo el equipo de Stay te desea un día maravilloso.`
    if (opts.dryRun) { posted.push(str(p.name) + ' (dry run)'); continue }
    const r = await postToChannel(channel, text)
    if (r.ok) { posted.push(str(p.name)); sent[key] = String(y) } else skipped.push(str(p.name) + ' (' + (r.error || 'failed') + ')')
  }
  if (!opts.dryRun && posted.length) await setSetting('team_birthdays_sent', sent)
  return { ok: true, today, people: people.map(p => str(p.name)), posted, skipped, channel }
}
