// WORK LOG -> training_sync `work` rows (Jon 2026-12-14 agent scoreboard). Reads one day's agent work logs:
//   /mnt/project-files/learning/work-log/<date>/<agent>.md   (one file per agent, since 12-14 evening)
//   /mnt/project-files/learning/work-log/<date>.md           (the old shared file, still read)
// Each line is "Agent | kind | what | link". Prints {"work":[...]} for the op's args, or with --merge <file.json>
// adds them under that sync file's "standing" (the standing yes covers work rows). Lines the server would refuse
// (a money amount, phone, email, code-like text, a link inside the text) are left out here and listed on stderr;
// a link the board may not show is dropped (the line stays, with 0 points). Same line twice = one row. In a
// per-agent file, a line naming another agent is left out.
// Usage: node scripts/learning/worklog-sync.mjs [YYYY-MM-DD] [--dir /mnt/project-files/learning/work-log] [--merge f.json]
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const R = await import('../../lib/agent-ops-rules.ts')

const args = process.argv.slice(2)
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
const date = args.find(a => /^\d{4}-\d{2}-\d{2}$/.test(a)) || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const dir = opt('--dir') || '/mnt/project-files/learning/work-log'
const files = []
if (existsSync(join(dir, date))) for (const f of readdirSync(join(dir, date)).sort()) if (f.endsWith('.md')) files.push(join(dir, date, f))
if (existsSync(join(dir, date + '.md'))) files.push(join(dir, date + '.md'))

const work = [], seen = new Set(), skipped = []
let noLink = 0
for (const f of files) {
  const lines = readFileSync(f, 'utf8').split(/\r?\n/)
  lines.forEach((line, n) => {
    const p = R.parseWorkLine(line, date)
    if (!p) return
    if (!p.ok) { skipped.push(`${f}:${n + 1} ${p.error}`); return }
    // An agent's own file holds only that agent's work (Vic 12-14): nobody logs points for someone else.
    const owner = f.includes(`/${date}/`) ? f.split('/').pop().replace(/\.md$/, '').toLowerCase() : null
    if (owner && p.row.agent !== owner) { skipped.push(`${f}:${n + 1} names ${p.row.agent}, not ${owner}`); return }
    const bad = R.tsTextRefusal(p.row.what)
    if (bad) { skipped.push(`${f}:${n + 1} ${bad}`); return }
    const key = R.workKey(p.row.agent, date, p.row.what, p.row.link)
    if (seen.has(key)) return
    seen.add(key)
    if (!p.row.link) noLink++
    work.push({ agent: p.row.agent, kind: p.row.kind, what: p.row.what, link: p.row.link, at: date })
  })
}
const chk = work.length ? R.cleanTs({ work }) : { ok: true }
if (!chk.ok) { console.error('would be refused:', chk.error); process.exit(1) }
console.error(`${date}: ${files.length} file(s), ${work.length} item(s), ${noLink} with no usable link (0 points), ${skipped.length} left out`)
for (const s of skipped) console.error('  left out: ' + s)
for (let i = 0; i < work.length; i += R.TS_LIMITS.work) if (i) console.error('more than one row needed: split by ' + R.TS_LIMITS.work)
const mergeInto = opt('--merge')
if (mergeInto) {
  const j = existsSync(mergeInto) ? JSON.parse(readFileSync(mergeInto, 'utf8')) : {}
  j.standing = { ...(j.standing || {}), work }
  writeFileSync(mergeInto, JSON.stringify(j, null, 1))
  console.error('merged into ' + mergeInto)
} else process.stdout.write(JSON.stringify({ work }) + '\n')
