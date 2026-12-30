// EVERY AI POST IN SLACK SAYS WHO IT IS (Jon, 2026-12-13: "make note of any post that you make that you are my AI
// assistant and the assistant that is requesting that post"). Pure, no imports: lib/__tests__/slack-label.test.mjs.
// Every post and reply Lighthouse sends through lib/slack.ts opens with one plain line:
//   Jon's AI assistant (Eve, chief of staff):
// The agent is the one asking for the post; Eve when the caller names none. Eve's own chat and translation replies
// (app/api/slack/events) post as Eve directly and are not labelled; neither is a person's own words relayed by the bot
// (`unlabeled`). The Eve translator tag <@U0BR6RFTX8R> stays last: the label only ever goes in front.

export const DEFAULT_AGENT = 'Eve, chief of staff'
export const LABEL_RE = /^\s*Jon['’]s AI assistant \(/

/** "Jon's AI assistant (Hazel, housekeeping):" */
export function aiLabel(agent?: string | null): string {
  const a = String(agent || '').replace(/[()\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || DEFAULT_AGENT
  return `Jon's AI assistant (${a}):`
}

/** The label line in front of the text, once. Text that already opens with it is left as it is. */
export function withLabel(text: string, agent?: string | null): string {
  const t = String(text || '')
  if (LABEL_RE.test(t)) return t
  return `${aiLabel(agent)}\n${t}`
}

/** Blocks show instead of `text` in Slack, so the label leads the blocks too (one small context block). */
export function labelBlocks(blocks: any[] | undefined, agent?: string | null): any[] | undefined {
  if (!blocks || !blocks.length) return blocks
  const first = blocks[0]
  const firstText = String(first?.text?.text || first?.elements?.[0]?.text || '')
  if (LABEL_RE.test(firstText)) return blocks
  return [{ type: 'context', elements: [{ type: 'mrkdwn', text: aiLabel(agent) }] }, ...blocks]
}

/** The outbox events whose posts another agent asks for (the rest are Eve's). */
export const EVENT_AGENT: Readonly<Record<string, string>> = {
  hk_kpi: 'Hazel, housekeeping',
  saver_inactivity: 'PI, inactivity check',
  hk_time_alerts: 'Nico, time auditor',
  airbnb_offline: 'Lola, listing review',
  botanica_turnover: 'Adam, Garden Hotel',
}
