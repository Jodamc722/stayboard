// WHAT THE PUSH BAR ACTS ON (Jon, 2026-12-17: "when I went to push the Miami schedule, it had 906 on that push").
// The board keeps one selection for the whole day, across market tabs. A Broward clean ticked (or
// auto-ticked by picking a cleaner) on the All or Broward tab stayed selected after switching to Miami,
// and "Push N to Breezeway" and "Pick cleaner…" then acted on it too, out of sight. The bar now acts
// only on selected cleans that are on the tab being looked at; the rest stay ticked for when that tab
// is open again, and the bar says how many are waiting there.
export function splitSelection(selected: Record<string, boolean>, known: (k: string) => boolean, visible: Set<string>): { shown: string[]; hidden: string[] } {
  const shown: string[] = [], hidden: string[] = []
  for (const k of Object.keys(selected)) {
    if (!selected[k] || !known(k)) continue
    if (visible.has(k)) shown.push(k); else hidden.push(k)
  }
  return { shown, hidden }
}
