// The words of the Lost & Found Slack note (lib/lost-found-note). Pure, so the test can read it.
// English line, then Spanish line, one message, opener first (quiet plan, Jon 12-14). First names only.

const first = (n: string) => String(n || '').trim().split(/\s+/)[0] || ''
/** Item words only: digits runs and anything that looks like contact details come out, 60 characters at most. */
export function safeItem(s: string): string {
  return String(s || '').replace(/\S+@\S+/g, '').replace(/https?:\/\/\S+/g, '').replace(/[$€£]\s?[\d.,]+/g, '').replace(/\d{3,}/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'an item'
}
const MON_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MON_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

export function paidNoteText(o: { item: string; unit: string; guest: string; date: string; people: string[] }): { text: string; lines: [string, string] } {
  const item = safeItem(o.item)
  const unit = String(o.unit || '').trim() || 'the unit'
  const g = first(o.guest)
  const d = /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? new Date(o.date + 'T12:00:00Z') : null
  const dayEn = d ? 'Tuesday ' + MON_EN[d.getUTCMonth()] + ' ' + d.getUTCDate() : 'Tuesday'
  const dayEs = d ? 'el martes ' + d.getUTCDate() + ' de ' + MON_ES[d.getUTCMonth()] : 'el martes'
  const who = o.people.map(first).filter(Boolean).slice(0, 3)
  const en = `Paid, ready to ship: ${item} from ${unit}${g ? ' (guest ' + g + ')' : ''}. Breezeway delivery task for ${dayEn}${who.length ? ', with ' + who.join(' and ') : ', not assigned yet'}.`
  const es = `Pagado, listo para enviar: ${item} de ${unit}${g ? ' (huésped ' + g + ')' : ''}. Tarea de entrega en Breezeway para ${dayEs}${who.length ? ', con ' + who.join(' y ') : ', sin asignar todavía'}.`
  return { text: "Jon's AI assistant (Lighthouse, Lost & Found):\n" + en + '\n' + es, lines: [en, es] }
}
