// THE MARK (2026-10-02 rebrand). The lighthouse reduced to three strokes: a tapered tower, two
// beams, one lamp. The tower follows the text colour (currentColor); the lamp comes from --lh-lamp (globals.css):
// sand on the Stay theme (Jon 2026-12-17: "still see the Lighthouse logo ... rebrand the color"; no gold), with a
// thin navy ring on light surfaces so it reads, and the old brass on the Paper and Legacy themes.
export function LighthouseMark({ size = 22, className = '', lamp }: { size?: number; className?: string; lamp?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true" className={'shrink-0 text-ink ' + className}>
      <circle cx="11" cy="4.5" r="2.5" className="lh-mark-lamp" style={lamp ? { fill: lamp, stroke: 'none' } : undefined} />
      <path d="M1.5 4.5h4.6M15.9 4.5h4.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M8.3 8.2h5.4l2.1 12.3H6.2z" fill="currentColor" />
    </svg>
  )
}
