// THE DOUBLE-BOOKING EMAIL (Adam, 2026-12-09; for Jon's approval). When the calendar audit finds a NEW real double
// booking (two different guests, codes do not match) in a Botanica room within the next 60 days, the front desk
// and Stay ops get one email about it, once:
//   To  lwilliams@thegardenftl.com, margaux@ and bernadette@stay-hospitality.com    Cc  jon@stay-hospitality.com
//   Subject  "Action today: Room 6104 double booked nights of Dec 11 to Dec 12"
// OFF until app_settings garden_double_mail.on is set to true (Jon's call). While off nothing is sent and
// nothing is recorded. Sent through Resend from NOTIFY_FROM_EMAIL, never from a person's mailbox.
import 'server-only'
import { getSettingFresh, setSetting } from '../app-settings'
import { sendResendEmail } from '../resend-send'
import { siteOrigin } from '../site-origin'
import { toMail, subjectFor, bodyFor, doubleKey, DOUBLE_MAIL_TO, DOUBLE_MAIL_CC, type Double } from './double-mail-rules'

const KEY = 'garden_double_mail'
type State = { on: boolean; sent: string[]; last?: { at: string; subject: string; ok: boolean; error?: string }[] }
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function doubleMailState(): Promise<State> {
  const v = await getSettingFresh<Partial<State> | null>(KEY, null).catch(() => null)
  return { on: v?.on === true, sent: Array.isArray(v?.sent) ? v!.sent.map(String) : [], last: Array.isArray(v?.last) ? v!.last : [] }
}

export async function mailNewDoubles(doubles: Double[]): Promise<{ sent: number; skipped?: string }> {
  const st = await doubleMailState()
  if (!st.on) return { sent: 0, skipped: 'off' }
  const todo = toMail(doubles, st.sent, todayET()).slice(0, 5)   // never a flood: five a pass at most
  if (!todo.length) return { sent: 0 }
  const link = siteOrigin() + '/garden/setup'
  const log: NonNullable<State['last']> = []
  const sent: string[] = []
  for (const d of todo) {
    const subject = subjectFor(d)
    const r = await sendResendEmail({ to: DOUBLE_MAIL_TO, cc: DOUBLE_MAIL_CC, subject, html: bodyFor(d, link) })
    log.push({ at: new Date().toISOString(), subject, ok: r.ok, error: r.error })
    if (r.ok) sent.push(doubleKey(d))   // a failed send is tried again next audit
  }
  const cur = await doubleMailState()
  await setSetting(KEY, { ...cur, sent: [...cur.sent, ...sent].slice(-500), last: [...log, ...(cur.last || [])].slice(0, 30) }, 'calendar-audit')
  return { sent: sent.length }
}
