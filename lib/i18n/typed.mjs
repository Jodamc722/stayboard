// TEXT PEOPLE TYPE (task notes, comments, guest messages) AND TEXT THE AI WRITES. It cannot be in the dictionary, so
// when the setting `live_spanish` is on, lines the dictionary does not know are collected here and sent together to
// /api/i18n/text, which remembers each one so it is paid for once. Off by default (Jon approves the cost first).
import { hasWords } from './text.mjs'
import { nameLike } from './engine.mjs'

const EN = new Set('the of and to no not for with all add is are was were be been from by on in at it this that these those your you we our they he she his her my me us or any please need needs needed have has had can cannot will would should could do does did done check clean call called left there here still only also after before when what who where why how if but as so too very about out up off over into unit guest door room new broken missing replace fix fixed bring ask asked send sent leave make sure hi hello thank thanks'.split(' '))
const ES = new Set('el la los las un una unos unas de del que en y es son está están para por con sin se su sus al lo le les como más pero hay fue ser no'.split(' '))
export const MAX = 1200
/** Is this a sentence in English that a person or the AI wrote, worth translating: three words or more, not a name, not Spanish already. */
export function typedEnglish(s) {
  const t = String(s || '').trim()
  if (t.length < 9 || t.length > MAX || !hasWords(t) || /^(https?:|www\.)\S+$/.test(t)) return false
  const w = (t.toLowerCase().match(/\p{L}[\p{L}'’]*/gu) || [])
  if (w.length < 3 || nameLike(t)) return false
  const en = w.filter(x => EN.has(x)).length, es = w.filter(x => ES.has(x)).length
  return en > 0 && en > es && en / w.length >= 0.12
}

/** Collects lines for a moment, asks once for all of them, and calls onReady when some came back. */
export function makeTyped({ ask, onReady, wait = 600, batch = 25 }) {
  const known = new Map(), asked = new Set()
  let queue = [], timer = null, stopped = false
  async function run() {
    timer = null
    while (queue.length && !stopped) {
      const list = queue.splice(0, batch)
      let out = null
      try { out = await ask(list) } catch { /* stays in English */ }
      if (out === false) { stopped = true; queue = []; return }      // switched off, signed out or over budget: do not ask again on this page load
      let any = false
      if (Array.isArray(out)) list.forEach((t, i) => { if (typeof out[i] === 'string' && out[i].trim()) { known.set(t, out[i]); any = true } })
      if (any) onReady()
    }
  }
  return {
    get: s => known.get(String(s).trim()) ?? null,
    miss: s => { const t = String(s).trim(); if (stopped || asked.has(t) || !typedEnglish(t)) return; asked.add(t); queue.push(t); if (!timer) timer = setTimeout(run, wait) },
  }
}
