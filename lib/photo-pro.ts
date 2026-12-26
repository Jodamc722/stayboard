// Pro enhance: the tools, their briefs and the price. Shared by the route (app/api/photo-enhance/ai) and the photo
// panel, so the labels and the honesty flags shown are the ones the server uses.
export type ProTool = 'enhance' | 'relight' | 'straighten' | 'declutter' | 'sky'

export const PRO_MODEL = process.env.PHOTO_AI_MODEL || 'gpt-image-2.5-sunburst'

/** honest: corrects the photo only. Not honest: changes what is in the frame, so the result is labelled. */
export const PRO_TOOLS: { key: ProTool; label: string; hint: string; honest: boolean }[] = [
  { key: 'enhance', label: 'Pro enhance', hint: 'Professional retouch: balanced light, windows held, true colour, straight lines, crisp detail', honest: true },
  { key: 'relight', label: 'Brighten room', hint: 'A dark room shown in bright natural daylight', honest: true },
  { key: 'straighten', label: 'Straighten', hint: 'Vertical lines vertical and a level horizon', honest: true },
  { key: 'declutter', label: 'Remove clutter', hint: 'Cords, bins, bottles and toiletries removed. Furniture and fixtures stay', honest: false },
  { key: 'sky', label: 'Clear sky', hint: 'A grey or blown-out sky replaced with a clear one', honest: false },
]

const KEEP = 'Keep the room exactly as it is: the same furniture, objects, finishes, colours of materials, layout, size, ' +
  'camera position, framing and view. Do not add, remove, move or restyle anything, do not change any text, artwork or ' +
  'screen, and do not hide wear or damage. The result must be a truthful photo of this exact space for a vacation-rental listing.'

const BRIEF: Record<ProTool, string> = {
  enhance: 'Retouch this vacation-rental photo the way a professional real-estate photo editor would. Balance the exposure ' +
    'so the room is bright and inviting with open shadows, while the windows keep the real outside view without blowing out. ' +
    'Neutral, true-to-life white balance (white walls read white). Natural, slightly rich colour, no oversaturation. Correct ' +
    'lens distortion and make vertical lines vertical. Clean, crisp detail with no noise, halos or HDR look.',
  relight: 'This room photo is too dark. Show the same room as if photographed on a bright day with the lights on: even, ' +
    'natural daylight, open shadows, true white balance, windows not blown out. No dramatic or artificial lighting.',
  straighten: 'Correct the perspective only: make all vertical lines (walls, door frames, windows) perfectly vertical and the ' +
    'horizon level, the way a tilt-shift lens would. Crop the edges as little as possible. Change nothing else.',
  declutter: 'Remove only small, loose, temporary clutter: cables and cords, trash bins, bottles, cleaning supplies, toiletries, ' +
    'papers, chargers and personal items. Fill the cleared areas so they match the surroundings exactly. Never remove furniture, ' +
    'appliances, fixtures, decor that belongs to the home, or any wear or damage. Otherwise keep the photo identical.',
  sky: 'Replace only the sky, which is grey or blown out, with a natural clear blue sky with a few soft clouds, matching the ' +
    'direction and colour of the existing light. Keep buildings, water, trees, railings and everything else exactly as they are.',
}

export const proBrief = (tool: ProTool) => BRIEF[tool] + ' ' + KEEP

/** A high-quality edit, priced from OpenAI's usage when it is returned ($8 / M input, $30 / M output tokens). */
export const PRO_PRICE_EST = 0.25
export function proCostUsd(usage: any): { usd: number; estimated: boolean } {
  const out = Number(usage?.output_tokens) || 0
  if (usage && out > 0) return { usd: ((Number(usage.input_tokens) || 0) * 8 + out * 30) / 1_000_000, estimated: false }
  return { usd: PRO_PRICE_EST, estimated: true }
}
