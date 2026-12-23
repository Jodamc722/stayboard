// WHAT ENGLISH DOES LIGHTHOUSE SHOW? Reads the source with the TypeScript parser and returns every piece of text a
// screen can put in front of a person, in the same shape the browser will hold it (lib/i18n/engine.ts):
//   · the words between tags, joined with the values beside them:  {n} open {n === 1 ? 'task' : 'tasks'}
//     -> "{0} open task" and "{0} open tasks"
//   · placeholder / title / aria-label and every other prop that holds words
//   · words in plain code that end up on a screen: labels, messages, errors, confirm() questions
// Used by check.mjs (fails when a team screen has English with no Spanish) and by todo.mjs (what is left to write).
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import { cut, keysFor } from '../../lib/i18n/text.mjs'
import { date } from '../../lib/i18n/engine.mjs'

const require = createRequire(import.meta.url)
let ts
try { ts = require('typescript') } catch { ts = require(path.join(execSync('npm root -g').toString().trim(), 'typescript')) }
const K = ts.SyntaxKind

const HOLE = { hole: true }, BREAK = { brk: true }
const MAX_VARIANTS = 16

const cook = s => s.replace(/\u00a0/g, ' ')
/** JSX text the way React keeps it: lines trimmed, blank lines dropped, one space between lines. */
function jsxText(raw) {
  const lines = raw.split(/\r\n|\n|\r/)
  let last = -1
  lines.forEach((l, i) => { if (/[^ \t]/.test(l)) last = i })
  let out = ''
  lines.forEach((l, i) => {
    let t = l.replace(/\t/g, ' ')
    if (i !== 0) t = t.replace(/^ +/, '')
    if (i !== lines.length - 1) t = t.replace(/ +$/, '')
    if (t) { if (i !== last) t += ' '; out += t }
  })
  return decode(out)
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…', middot: '·', rarr: '→', larr: '←', times: '×', copy: '©', bull: '•', uarr: '↑', darr: '↓', ge: '≥', le: '≤', minus: '−', check: '✓' }
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m))

const cross = (a, b) => { const o = []; for (const x of a) for (const y of b) { o.push(x.concat(y)); if (o.length > MAX_VARIANTS) return null } return o }

/** Every way an expression can read, as lists of text / hole / break. */
function variants(e) {
  if (!e) return [[]]
  switch (e.kind) {
    case K.ParenthesizedExpression: case K.AsExpression: case K.NonNullExpression: return variants(e.expression)
    case K.StringLiteral: case K.NoSubstitutionTemplateLiteral: return [[cook(e.text)]]
    case K.NumericLiteral: return [[HOLE]]
    case K.NullKeyword: case K.TrueKeyword: case K.FalseKeyword: return [[]]
    case K.Identifier: return e.text === 'undefined' ? [[]] : [[HOLE]]
    case K.TemplateExpression: {
      let acc = [[cook(e.head.text)]]
      for (const s of e.templateSpans) { const v = variants(s.expression); const n = cross(acc, v) || cross(acc, [[HOLE]]) || acc; acc = n.map(x => x.concat([cook(s.literal.text)])) }
      return acc
    }
    case K.ConditionalExpression: { const v = variants(e.whenTrue).concat(variants(e.whenFalse)); return v.length > MAX_VARIANTS ? [[HOLE]] : v }
    case K.BinaryExpression: {
      const op = e.operatorToken.kind
      if (op === K.PlusToken) { const l = variants(e.left), r = variants(e.right); return cross(l, r) || [[HOLE]] }
      if (op === K.AmpersandAmpersandToken) return [[]].concat(variants(e.right))
      if (op === K.BarBarToken || op === K.QuestionQuestionToken) return variants(e.left).concat(variants(e.right))
      return [[HOLE]]
    }
    case K.JsxElement: case K.JsxSelfClosingElement: return [[BREAK]]
    case K.JsxFragment: return childVariants(e.children)
    case K.CallExpression: {
      // list.map(x => <li/>) is elements; anything else is a value.
      const f = e.expression
      if (ts.isPropertyAccessExpression(f) && /^(map|flatMap)$/.test(f.name.text)) return [[BREAK]]
      return [[HOLE]]
    }
    default: return [[HOLE]]
  }
}
/** JSX children cut where the browser layer cuts them (" · " and between sentences), so each piece keeps few variants. */
function childParts(c) {
  if (c.kind === K.JsxText) {
    const t = jsxText(c.text); if (!t) return [[]]
    const out = []
    cut(' ' + t + ' ').forEach((p, i, a) => { out.push(i === 0 ? p.t.replace(/^ /, m => /^\s/.test(t) ? m : '') : p.t); if (i < a.length - 1) out.push(BREAK) })
    if (!/\s$/.test(t) && typeof out[out.length - 1] === 'string') out[out.length - 1] = out[out.length - 1].replace(/ $/, '')
    if (/[.!?]\s*$/.test(t) && /\s$/.test(t)) out.push(BREAK)
    if (/^\s*[·•|]\s/.test(t)) out.unshift(BREAK)
    if (/\s[·•|]\s*$/.test(t)) out.push(BREAK)
    return [out]
  }
  if (c.kind === K.JsxExpression) return c.expression ? variants(c.expression) : [[]]
  if (c.kind === K.JsxFragment) return childVariants(c.children)
  return [[BREAK]]
}
/** All the ways the children can read; finished segments are pushed to `emit` when given. */
function childVariants(children, emit) {
  let acc = [[]]
  for (const c of children) {
    let v = childParts(c)
    if (emit && v.length === 1 && v[0].includes(BREAK)) {
      const i = v[0].indexOf(BREAK), j = v[0].lastIndexOf(BREAK)
      for (const x of acc) emit(x.concat(v[0].slice(0, i)))
      if (j > i) emit(v[0].slice(i + 1, j))
      acc = [v[0].slice(j + 1)]
      continue
    }
    if (emit && c.kind === K.JsxExpression && v.every(x => !x.length || (x[0] === BREAK && x[x.length - 1] === BREAK))) {
      for (const x of acc) emit(x)
      for (const x of v) emit(x)
      acc = [[]]; continue
    }
    const n = cross(acc, v)
    if (n) acc = n
    else { if (emit) for (const x of v) emit(x); acc = cross(acc, [[HOLE]]) || acc }
  }
  if (emit) { for (const x of acc) emit(x); return [[]] }
  return acc
}
/** parts -> the dictionary keys in them */
function keysOf(parts) {
  const segs = [[]]
  for (const p of parts) { if (p === BREAK) segs.push([]); else segs[segs.length - 1].push(p) }
  const out = []
  for (const s of segs) {
    let k = '', prevHole = false
    for (const p of s) { if (p === HOLE) { if (!prevHole) k += '{0}'; prevHole = true } else if (p) { k += p.replace(/[{}]/g, ''); prevHole = false } }
    out.push(...keysFor(k))
  }
  return out
}

const bare = k => k.replace(/\{\d+\}/g, ' ')
const hasWord = k => /[A-Za-z]{2,}/.test(bare(k))
const looksCode = k => {
  const b = bare(k).trim()
  if (!hasWord(k)) return true
  if (/^use (client|server)$/.test(b) || /^[a-z]{2}-[A-Z]{2}$/.test(b) || /^(GET|POST|PUT|PATCH|DELETE|HTTP|Content-Type|America\/\S+)$/.test(b)) return true
  if (/^\(?(min|max|prefers|display)-/.test(b)) return true
  if (/^(https?:|mailto:|tel:|\/|#|\.|@\/|data:|image\/|application\/)/.test(b)) return true
  if (/[áéíóúñ¿¡]/i.test(b)) return true
  if (/^[a-z0-9_.\-:/[\]()%#,&=?<>!*'"$|]+$/.test(b)) return true                      // one lower-case token
  if (/^[A-Z0-9_]{2,}$/.test(b) && b.includes('_')) return true
  if (/^[a-z]+([A-Z][a-z]*)+$/.test(b)) return true                                     // camelCase
  if (/(^|\s)(flex|grid|px-|py-|mt-|mb-|ml-|mr-|text-\[|text-(xs|sm|lg|muted|ink|white|center|right)|bg-|border(-|\b)|rounded|w-full|h-\d|gap-|items-|justify-|inline-|absolute|relative|hidden\b.*:|hover:|sm:|md:|lg:|font-(bold|semibold|medium)|tracking-|space-[xy]-|min-w-|max-w-|truncate$|shrink-0|tabular-nums)/.test(' ' + b)) return true
  if (/(rgba?\(|translate\(|linear-gradient|#[0-9a-f]{3,6}\b|\d+px\b|@media|cubic-bezier|\bvar\(--)/i.test(b)) return true
  if (/^[MLHVCSQTAZ][\d\s.,\-MLHVCSQTAZmlhvcsqtaz]+$/.test(b)) return true                 // svg path
  return false
}
// Attributes that never hold words for a person.
const ATTR_SKIP = /^(className|class|style|href|src|srcSet|id|key|type|name|value|defaultValue|role|d|viewBox|fill|stroke|rel|target|accept|autoComplete|inputMode|htmlFor|method|action|tabIndex|xmlns|transform|points|as|variant|tone|size|color|align|lang|pattern|dataTestid|data-.*|preserveAspectRatio|strokeLinecap|strokeLinejoin|dangerouslySetInnerHTML|enterKeyHint|capture|loading|decoding|crossOrigin|referrerPolicy|sandbox|allow|cls|kind|icon|dir|wrap|download|media|sizes)$/
const PROP_SKIP = /^(className|class|cls|style|href|url|path|src|id|key|type|kind|tone|color|bg|icon|table|column|select|from|to|method|headers|Authorization|Accept|contentType|cacheControl|system|prompt|model|role|en|es|css|html|sql|query|regex|match|status|state|variant|channel|event|locale|timeZone|weekday|month|day|year|hour|minute|format|fontFamily|font|background|border|boxShadow|gridTemplateColumns|transition|animation|padding|margin|width|height|transform)$/
const CALL_SKIP = /^(console|querySelector|querySelectorAll|getElementById|closest|addEventListener|removeEventListener|setAttribute|getAttribute|removeAttribute|getItem|setItem|removeItem|require|fetch|from|select|eq|neq|in|is|or|ilike|like|gte|lte|gt|lt|order|rpc|includes|indexOf|startsWith|endsWith|split|replace|replaceAll|match|test|RegExp|toLocaleDateString|toLocaleTimeString|toLocaleString|DateTimeFormat|get|set|has|append|delete|createElement|revalidatePath|redirect|push|importmap|cachedJson|forgetCached|logActivity|join|padStart|localeCompare|matches|dispatchEvent|CustomEvent|Event|track|cn|clsx)$/

const callName = n => { const e = n.expression; return ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '' }
const callRoot = n => { let e = n.expression; while (ts.isPropertyAccessExpression(e) || ts.isCallExpression(e)) e = e.expression; return ts.isIdentifier(e) ? e.text : '' }

export function extractSource(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const isTsx = file.endsWith('x')
  const out = []
  const add = (k, how, node) => {
    k = k.replace(/\s+/g, ' ').trim()
    if (!k || !hasWord(k)) return
    if (how !== 'text' && looksCode(k)) return
    if (how === 'text' && /^[a-z]{1,2}$/.test(k)) return
    if (date(k)) return                                                                  // the engine writes dates itself
    if (!/\s/.test(k) && (/[\\/|:=@;_]./.test(k) && !/^[A-Z][a-z]+\/[A-Z][a-z]+$/.test(k) || /\.(csv|jpe?g|png|pdf|xlsx?|json|zip|html|txt|ics|mp4|md)$/.test(k) || /\.[a-z]/.test(k))) return
    if (how === 'text' && /[áéíóúñ¿¡]/i.test(k)) return
    out.push({ k, how, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 })
  }
  const addExpr = (e, how) => { for (const v of variants(e)) for (const k of keysOf(v)) add(k, how, e) }
  const done = new Set()
  const markDone = n => { done.add(n); ts.forEachChild(n, markStrings) }
  const markStrings = n => { if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isFunctionLike(n)) return; done.add(n); ts.forEachChild(n, markStrings) }
  const visit = n => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return
    // <style>/<script> and anything marked as not for translation
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
      const open = ts.isJsxElement(n) ? n.openingElement : n
      const tag = open.tagName.getText(sf)
      if (tag === 'style' || tag === 'script') return
      if (open.attributes.properties.some(a => ts.isJsxAttribute(a) && a.name.getText(sf) === 'translate' && a.initializer && a.initializer.getText(sf).includes('no'))) return
    }
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      childVariants(n.children, v => { for (const k of keysOf(v)) add(k, 'text', n) })
      for (const c of n.children) if (c.kind === K.JsxExpression && c.expression) {
        const e = c.expression
        // the strings in it are covered above; still walk it for nested elements
        const mark = x => { if (ts.isStringLiteral(x) || x.kind === K.NoSubstitutionTemplateLiteral || ts.isTemplateExpression(x)) done.add(x); if (ts.isConditionalExpression(x) || ts.isParenthesizedExpression(x) || ts.isBinaryExpression(x)) ts.forEachChild(x, mark) }
        mark(e)
      }
      ts.forEachChild(n, visit); return
    }
    if (ts.isJsxAttribute(n)) {
      const name = n.name.getText(sf)
      if (ATTR_SKIP.test(name)) { if (n.initializer && ts.isJsxExpression(n.initializer) && !/^(className|style|cls)$/.test(name)) ts.forEachChild(n.initializer, visit); return }
      if (n.initializer) {
        if (ts.isStringLiteral(n.initializer)) { if (!looksCode(n.initializer.text)) for (const k of keysFor(decode(n.initializer.text).replace(/[{}]/g, ''))) add(k, 'attr', n); return }
        if (ts.isJsxExpression(n.initializer) && n.initializer.expression) visit(n.initializer.expression)
      }
      return
    }
    // a screen's own Spanish: const ES = {…}, { en: {…}, es: {…} }
    if (ts.isVariableDeclaration(n) && /^(ES|es|EN_ES|[A-Z_]*_ES|[a-z]+Es)$/.test(n.name.getText(sf))) return
    if (ts.isPropertyAssignment(n) && /^['"]?(en|es)['"]?$/.test(n.name.getText(sf))) return
    if (ts.isPropertyAssignment(n)) { const nm = n.name.getText(sf).replace(/['"]/g, ''); if (PROP_SKIP.test(nm)) { if (!ts.isStringLiteral(n.initializer) && !ts.isTemplateExpression(n.initializer) && n.initializer.kind !== K.NoSubstitutionTemplateLiteral && !ts.isConditionalExpression(n.initializer)) visit(n.initializer); return } visit(n.initializer); return }
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const nm = callName(n), root = callRoot(n)
      if (root === 'console' || CALL_SKIP.test(nm)) { for (const a of n.arguments || []) if (!ts.isStringLiteral(a) && !ts.isTemplateExpression(a) && a.kind !== K.NoSubstitutionTemplateLiteral && !ts.isBinaryExpression(a)) visit(a); if (ts.isPropertyAccessExpression(n.expression)) visit(n.expression.expression); return }
      // T('English', 'Español'): a screen that carries its own Spanish
      const a = n.arguments || []
      if (a.length >= 2 && a.every(x => ts.isStringLiteral(x) || ts.isTemplateExpression(x) || x.kind === K.NoSubstitutionTemplateLiteral || ts.isConditionalExpression(x)) && /^(t|T|tr|L|s|tx|w)$/.test(nm)) return
    }
    if (ts.isBinaryExpression(n) && /^(={2,3}|!={1,2}|in)$/.test(n.operatorToken.getText(sf))) { return }
    if (ts.isCaseClause(n)) { n.statements.forEach(visit); return }
    if (ts.isElementAccessExpression(n)) { visit(n.expression); return }
    // lang === 'es' ? 'Español' : 'English'
    if (ts.isConditionalExpression(n) && /\b(es|lang|isEs|spanish)\b/i.test(n.condition.getText(sf)) && /[áéíóúñ¿¡]|\b(el|la|los|de|para|sin|ver|con|una?)\b/i.test(n.getText(sf))) { visit(n.condition); return }
    if (!done.has(n)) {
      if (ts.isTemplateExpression(n) || (ts.isBinaryExpression(n) && n.operatorToken.kind === K.PlusToken) ) {
        const vs = variants(n)
        if (vs.some(v => v.some(p => typeof p === 'string' && /[A-Za-z]{2,}/.test(p)))) { addExpr(n, 'code'); markStrings(n); ts.forEachChild(n, visit); return }
      }
      if (ts.isStringLiteral(n) || n.kind === K.NoSubstitutionTemplateLiteral) { if (!looksCode(cook(n.text))) for (const k of keysFor(cook(n.text).replace(/[{}]/g, ''))) add(k, 'code', n); return }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

export const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const EXT = ['.tsx', '.ts', '/index.tsx', '/index.ts']
export function resolveImport(from, spec) {
  let base
  if (spec.startsWith('@/')) base = path.join(root, spec.slice(2)); else if (spec.startsWith('.')) base = path.join(path.dirname(from), spec); else return null
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base
  for (const e of EXT) if (fs.existsSync(base + e)) return base + e
  return null
}
export function importsOf(file) {
  const t = fs.readFileSync(file, 'utf8'), out = []
  for (const m of t.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\sfrom\s+)?['"]([^'"]+)['"]/g)) if (!m[1]) out.push(m[2])
  for (const m of t.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1])
  return out.map(s => resolveImport(file, s)).filter(Boolean)
}
export function apiCallsOf(file) {
  const t = fs.readFileSync(file, 'utf8'), out = []
  for (const m of t.matchAll(/['"`](\/api\/[a-zA-Z0-9_\-/[\]]+)/g)) out.push(m[1].replace(/\/$/, ''))
  return Array.from(new Set(out))
}
export const walk = (d, f, out = []) => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/node_modules|__tests__|\.next/.test(e.name)) walk(p, f, out) } else if (f(p)) out.push(p) } return out }
