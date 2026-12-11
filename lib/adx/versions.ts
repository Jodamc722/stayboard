// AD STUDIO — VERSIONS (Jon, 2026-11-20: "make this world class designer and have new versions, revamp and add new
// versions 1 a week"). One entry per release, newest first; the studio home shows the latest. Each weekly release adds
// an entry here: what a person can now do that they could not last week, in their words, not ours. Client-safe, no imports.
export type AdxVersion = { v: string; date: string; title: string; items: string[] }
export const ADX_VERSIONS: AdxVersion[] = [
  { v: '1.3', date: '2026-12-11', title: 'Stay navy, and designs for the season', items: [
    'Two new house designs, free to open: Winter sun for guests (Miami and Fort Lauderdale, December to March) and a year-end thank-you for our owners',
    'Stay navy is the house look: navy, sand and white, headlines in Julius Sans One capitals, labels in Montserrat, as on stay-hospitality.com. Our stays, For owners and both new designs use it',
    'The owners’ year-end thank-you ends on a thank-you from the team, not a sales line',
    'Every button is navy or white with navy; the seasonal designs keep their colours and end on navy',
    'The owners piece says “more than four hundred and fifty units”, the same as the screen',
    'A house design is offered only while its moment is still ahead; Thanksgiving and Art Basel now point to 2027',
    'NEW marks a piece for its first week only, and an empty Classic list is no longer shown',
  ] },
  { v: '1.2', date: '2026-11-21', title: 'Better designs, real scores, every shape', items: [
    'A craft score on every piece: six marks out of ten (first frame, hierarchy, composition, brand, rhythm, finish) with the reason for each mark taken off',
    'One piece, every shape: make a feed post, a square or a story from any piece in one click, no AI used',
    'Where it can go: Reels, TikTok, Shorts, Stories, feed and square, each marked ready or what it needs',
    'Finished house designs for Our stays, For owners and Team, free to open and edit',
    'The designer is told how its work is marked and what each format has to do, and the review is given what scored low',
    'On a phone: an open piece fills the screen and a tap on it plays it',
  ] },
  { v: '1.1', date: '2026-11-21', title: 'A real editor', items: [
    'A timeline under the picture: drag the playhead, drag a clip’s edges to trim it, drag a clip to move it',
    'Cut a scene in two at the playhead (S), duplicate it (⌘D), play with Space, step frame by frame with the arrows',
    'Video clips: add one from the video library or your computer, then trim it, cut it, change its speed, keep or mute its sound',
    'Enhance: after your own edits, the creative director improves the design around them — and one click puts it back',
    'Pieces up to a minute and sixteen scenes',
  ] },
  { v: '1.0', date: '2026-11-20', title: 'The new studio', items: [
    'Every piece is designed for its brief, then looked at and redone by a creative director before you see it',
    'Click anything in the video to change it: words, photos, colours, songs, lengths, transitions',
    'Pieces for guests, owners and the team, as a video, an animated post or a still',
    'Nine styles and AI-made graphics (once the image key is added)',
    'Sixteen new songs',
  ] },
]
export const adxVersion = () => ADX_VERSIONS[0]
