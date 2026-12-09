// Pure, so lib/__tests__/task-questions-tag.test.mjs can load it. See lib/task-questions.
/** "@Stay Help", "@stay help", "@StayHelp": the mention as Breezeway hands it back (cleaned to @Name). */
export const HELP_TAG = /@\s*stay\s*help\b/i
export const isHelpQuestion = (body: string) => HELP_TAG.test(String(body || ''))
/** The question without the tag, for reading. */
export const questionText = (body: string) => String(body || '').replace(new RegExp(HELP_TAG.source, 'gi'), '').replace(/\s+/g, ' ').trim()
