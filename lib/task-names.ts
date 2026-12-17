// WHAT KIND OF TASK A BREEZEWAY NAME IS — pure, no imports, so plain node can test it and every surface
// agrees. Moved here unchanged (2026-12-16) from lib/breezeway (isDepartureCleanName) and lib/billing
// (isUnitCheckName, isStripName), which re-export them: the scheduler's task tabs
// (lib/task-tabs-rules) classify with the very rule the departure board counts with, so a tab can
// never take a clean off the board or add one to its KPIs.
//
// Checked against live data: every genuine departure clean in the portfolio is named "Departure
// Clean Checklist" (sometimes with notes appended). So the rule is that the name must SAY it is the
// turnover. Anything else a housekeeper does is real work, it just does not belong on this board.
// IT HAS TO SAY IT IS A CLEAN, NOT JUST SAY "DEPARTURE" (2026-09-09). A bare /departur/ also
// matched "Departure inspection", "Post-departure check", "Departure photos" and "Late departure" —
// none of which are the turnover, and one of which then walked into cost per clean as a free clean.
// Requiring the clean word after the turnover word keeps every real name ("Departure Clean
// Checklist", "Departure clean + strip beds", "Limpieza de salida") and drops the rest.
const SAYS_TURNOVER = /(departur\w*|turnover|move-?out|check-?out)[\s\-_/]*(clean|limpieza)|limpieza de salida/i
const NOT_THE_TURNOVER = /strip|walk-?through|inspect|unit check/i

export function isDepartureCleanName(name: any): boolean {
  const n = String(name || '')
  if (!n.trim()) return false
  if (SAYS_TURNOVER.test(n)) return true          // says departure -> it is one, appended notes are fine
  return false                                     // everything else stays off the board
}
/** Kept separate: strip/walkthrough/inspection are never the clean even if adopted as a fallback. */
export function isPrepTaskName(name: any): boolean { return NOT_THE_TURNOVER.test(String(name || '')) }

export const isUnitCheckName = (s: string) => /unit[\s\-_]*check/i.test(String(s || ''))
// "Strip & Walkthrough", "Unit strip", "Strip beds" — not "weather strip" inside a maintenance title.
export const isStripName = (s: string) => /(^|[^a-z])(?<!weather[\s-]?)(unit\s*)?strip\s*(&|and|\/|beds?|walk|linen|:|-|$)/i.test(String(s || ''))
