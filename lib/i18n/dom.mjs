// THE LAYER THAT PUTS THE SPANISH ON THE SCREEN. Started only when a person picked Spanish; in English none of this runs.
//
// It changes the TEXT inside React's own text nodes and never adds, moves or removes a node, so React keeps working as
// it did (this is where browser translators break React apps: they replace nodes). What React wrote is remembered per
// node, so an update from React is seen, translated again, and stop() puts the English back.
import { hasWords } from './text.mjs'
import { nameLike } from './engine.mjs'

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'aria-description', 'data-tip']
const SKIP_TAG = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT', 'IFRAME', 'CANVAS'])
const isSkip = el => SKIP_TAG.has(el.tagName) || el.getAttribute('translate') === 'no' || el.isContentEditable === true || el.hasAttribute('data-live-es')

/**
 * @param {{ translate: (s: string, ctx?: any) => string | null, root?: Document, onMiss?: (s: string, el: Element) => void }} o
 */
export function startLayer({ translate, root = document, onMiss }) {
  const win = root.defaultView || window
  const orig = new WeakMap(), wrote = new WeakMap(), attrOrig = new WeakMap()
  const english = n => (wrote.has(n) && wrote.get(n) === n.data ? orig.get(n) : n.data)
  const set = (n, en, es) => { orig.set(n, en); wrote.set(n, es); if (n.data !== es) n.data = es }
  const ctxOf = el => ({ tag: el.closest('button') ? 'button' : el.tagName.toLowerCase(), path: win.location.pathname })
  const skipped = el => { for (let e = el; e; e = e.parentElement) if (isSkip(e)) return true; return false }

  // The text nodes that sit side by side are one line: `{n} open {n === 1 ? 'task' : 'tasks'}` is three of them.
  function doParent(el) {
    if (!el || isSkip(el)) return
    let run = []
    const flush = () => {
      if (!run.length) return
      const list = run; run = []
      const en = list.map(english), full = en.join('')
      if (!hasWords(full)) { list.forEach((n, i) => set(n, en[i], en[i])); return }
      const ctx = ctxOf(el)
      if (el.tagName === 'OPTION' && !el.hasAttribute('value')) el.setAttribute('value', full.trim())   // its value IS its text
      const es = translate(full, ctx)
      if (es != null) { let done = false; list.forEach((n, i) => { const use = !done && en[i].length > 0; if (use) done = true; set(n, en[i], use ? es : '') }); return }
      // Not known as one line: piece by piece, but only when nothing is left half in English.
      const bits = list.length > 1 ? en.map(x => translate(x, ctx)) : [null]
      const any = bits.some(b => b != null) && bits.every((b, i) => b != null || !hasWords(en[i]) || nameLike(en[i]))
      list.forEach((n, i) => set(n, en[i], any ? bits[i] ?? en[i] : en[i]))
      if (!any && onMiss) onMiss(full.trim(), el)
    }
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) run.push(c)
      else if (c.nodeType !== 8) flush()
    }
    flush()
  }
  function doAttrs(el) {
    for (const a of ATTRS) {
      const now = el.getAttribute(a)
      if (now == null) continue
      let m = attrOrig.get(el); if (!m) { m = {}; attrOrig.set(el, m) }
      const en = m[a] && m[a].es === now ? m[a].en : now
      const es = translate(en, ctxOf(el)) ?? en
      m[a] = { en, es }
      if (now !== es) el.setAttribute(a, es)
    }
  }
  function doTree(el) {
    if (el.nodeType === 3) { if (el.parentElement && !skipped(el.parentElement)) doParent(el.parentElement); return }
    if (el.nodeType !== 1 || (el.parentElement && skipped(el.parentElement))) return
    // A text box keeps what was typed in it, and its placeholder still reads in Spanish.
    const box = n => n.tagName === 'TEXTAREA' && n.getAttribute('translate') !== 'no'
    const w = root.createTreeWalker(el, 1, { acceptNode: n => (isSkip(n) && !box(n) ? 2 : 1) })
    if (isSkip(el)) { if (box(el)) doAttrs(el); return }
    for (let n = el; n; n = w.nextNode()) { doAttrs(n); if (n.firstChild) doParent(n) }
  }
  const title = () => { const t = root.querySelector('title'); if (t) doParent(t) }

  const opts = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS }
  const obs = new win.MutationObserver(list => {
    const parents = new Set(), trees = new Set(), attrs = new Set()
    for (const m of list) {
      if (m.type === 'characterData') { if (wrote.get(m.target) !== m.target.data && m.target.parentElement) parents.add(m.target.parentElement) }
      else if (m.type === 'attributes') attrs.add(m.target)
      else { m.addedNodes.forEach(n => { if (n.nodeType === 1) trees.add(n) }); if (m.target.nodeType === 1) parents.add(m.target) }
    }
    trees.forEach(n => { if (n.isConnected) doTree(n) })
    parents.forEach(p => { if (p.isConnected && !skipped(p)) doParent(p) })
    attrs.forEach(e => { if (e.isConnected && e.getAttribute('translate') !== 'no' && !(e.parentElement && skipped(e.parentElement))) doAttrs(e) })
    obs.takeRecords()                                    // our own writes
  })
  doTree(root.body); title()
  obs.observe(root.body, opts)
  const head = new win.MutationObserver(() => { title(); head.takeRecords() })
  head.observe(root.head, { subtree: true, childList: true, characterData: true })

  // "Delete this?" boxes the browser draws itself.
  const real = { confirm: win.confirm, alert: win.alert, prompt: win.prompt }
  const say = m => String(m ?? '').split('\n').map(l => translate(l, { path: win.location.pathname }) ?? l).join('\n')
  win.confirm = m => real.confirm.call(win, say(m)); win.alert = m => real.alert.call(win, say(m)); win.prompt = (m, d) => real.prompt.call(win, say(m), d)

  /** The English of an element, for code that reads the page's own words. */
  const englishOf = el => { let s = ''; const w = root.createTreeWalker(el, 4); while (w.nextNode()) s += english(w.currentNode); return s }
  win.__lhEnglish = englishOf
  return {
    refresh: () => { doTree(root.body); title() },
    stop: () => {
      obs.disconnect(); head.disconnect(); Object.assign(win, real); delete win.__lhEnglish
      const w = root.createTreeWalker(root.documentElement, 5)
      while (w.nextNode()) {
        const n = w.currentNode
        if (n.nodeType === 3) { if (wrote.has(n) && wrote.get(n) === n.data) n.data = orig.get(n) }
        else { const m = attrOrig.get(n); if (m) for (const a in m) if (n.getAttribute(a) === m[a].es) n.setAttribute(a, m[a].en) }
      }
    },
  }
}
