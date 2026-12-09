// FREE TEXT LEAVING THE READ API (Security review of PR 183, 2026-12-09). Staff type door codes into
// Breezeway task names ("change door code ... new door code 1234") and guests put them in glitch
// overviews, and an outside app can pull a month of either in one call. Every free-text field the
// v1 feeds return goes through the stored-text scrubber first; unit names ("17WEST 402") are kept.
import { scrubStoredText, UNIT_KEEP_RE } from './eve/redact'

export function cleanText(s: any): string | null {
  if (s == null || s === '') return s ?? null
  return scrubStoredText(s, [], undefined, { keep: UNIT_KEEP_RE })
}
