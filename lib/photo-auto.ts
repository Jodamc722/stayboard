// BASIC ENHANCE, REBUILT (Jon, 2026-12-18: "the current enhance feels like it does nothing … a basic enhance which
// doesn't cost much and it's easy to run on all photos"). Still a photographic correction made with sharp on our own
// server: no model call and no cost per photo. Nothing is painted in or removed. What changed is how far it is
// allowed to go and what it does. The earlier Auto capped white balance at ±5%, saturation at +5% and the mid-tone
// lift at a gamma of 0.80, so on a typical phone shot the change was hard to see.
//
// One pass, in this order, each step materialised before the next (sharp runs its own operations in a fixed internal
// order, whatever order they are called in, so the order is enforced here):
//   1. white balance  per-channel gains from a blend of grey-world and the brightest 1% (white patch), each capped
//                     at -15% / +18%. Removes the blue overcast cast and the orange tungsten cast.
//   2. levels         a 0.3 / 99.7 percentile stretch
//   3. tone curve     mid-tones toward a bright interior (median about 0.50, gamma down to 0.68), shadow lift up to
//                     0.30, and a highlight roll-off when the window side is near clipping, so the room brightens
//                     without the view blowing out
//   4. clarity        local contrast on luminance from a large-radius blur: what makes a flat phone shot look
//                     photographed. Fades out in the highlights so windows do not halo
//   5. colour         a vibrance-style saturation lift (+10% at Standard)
//   6. detail         an unsharp mask tuned for 2048 px output
//   7. size           a source under 1600 px on the long side is upscaled (Lanczos) to 2048, so it clears the size
//                     the booking sites ask for. Resampling only.
// Strength (Subtle 0.6 · Standard 1 · Stronger 1.3) scales every step.
import sharp, { type Metadata, type Sharp } from 'sharp'

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Tone curve as a 256-entry table: gamma for the mid-tones, a shadow lift, a highlight roll-off. Monotonic. */
export function toneLut(gamma: number, lift: number, roll = 0): Uint8Array {
  const lut = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    let x = Math.pow(i / 255, gamma)
    x = x + lift * 4 * x * Math.pow(1 - x, 3)
    // Roll-off: pulls the top quarter down a little (peaks near 0.85, zero at 1 so white stays white).
    x = x - roll * 6 * Math.pow(x, 4) * (1 - x)
    lut[i] = Math.max(0, Math.min(255, Math.round(x * 255)))
  }
  // Keep it monotonic whatever the dials (a non-monotonic curve would posterise).
  for (let i = 1; i < 256; i++) if (lut[i] < lut[i - 1]) lut[i] = lut[i - 1]
  return lut
}

export type AutoResult = { pipe: Sharp; why: string; upscaled: boolean }

/**
 * `src` is the photo as downloaded; `base` is it already turned / flipped as wanted (no resize yet).
 * Returns a pipeline ready for the sRGB JPEG encode.
 */
export async function autoEnhance(src: Buffer, base: Sharp, strength = 1): Promise<AutoResult> {
  const s = clamp(strength, 0.4, 1.4)
  const meta = await sharp(src, { failOn: 'none' }).metadata().catch(() => ({} as Metadata))
  const longSide = Math.max(Number(meta.width) || 0, Number(meta.height) || 0)
  const upscaled = longSide > 0 && longSide < 1600
  const sized = upscaled
    ? base.resize({ width: 2048, height: 2048, fit: 'inside', kernel: 'lanczos3' })
    : base.resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })

  // ── 1. MEASURE on a small copy ──────────────────────────────────────────────────────────────────────────
  const small = await sharp(src, { failOn: 'none' }).rotate().resize(360, 360, { fit: 'inside' }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const ch = small.info.channels, n = small.info.width * small.info.height
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  const sum = [0, 0, 0]
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const v = small.data[i * ch + c]; hist[c][v]++; sum[c] += v }
  const pct = (h: Uint32Array, q: number) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += h[v]; if (acc >= n * q) return v } return 255 }
  const mean = sum.map(x => x / n)
  const grey = (mean[0] + mean[1] + mean[2]) / 3
  const top = [0, 1, 2].map(c => Math.max(1, pct(hist[c], 0.99)))
  const topMax = Math.max(...top)
  // Gains: half grey-world, half white-patch, capped, scaled by strength.
  const gains = [0, 1, 2].map(c => {
    const gw = grey / Math.max(1, mean[c]), wp = topMax / top[c]
    const k = clamp(0.5 * gw + 0.5 * wp, 0.85, 1.18)
    return 1 + (k - 1) * Math.min(1, s)
  })
  // Normalise so overall brightness is unchanged by the balance (the curve does exposure).
  const gAvg = (gains[0] + gains[1] + gains[2]) / 3
  const k = gains.map(g => g / gAvg)

  // ── 2. BALANCE + LEVELS, materialised ──────────────────────────────────────────────────────────────────
  let staged = sized
  if (k.some(g => Math.abs(g - 1) > 0.01)) staged = staged.recomb([[k[0], 0, 0], [0, k[1], 0], [0, 0, k[2]]])
  const balanced = await staged.removeAlpha().toColourspace('srgb').withIccProfile('srgb').raw().toBuffer({ resolveWithObject: true })
  const leveled = await sharp(balanced.data, { raw: { width: balanced.info.width, height: balanced.info.height, channels: balanced.info.channels } })
    .normalise({ lower: s < 0.8 ? 0.15 : 0.3, upper: s < 0.8 ? 99.85 : 99.7 })
    .raw().toBuffer({ resolveWithObject: true })

  // ── 3. TONE CURVE from the levelled histogram ──────────────────────────────────────────────────────────
  const lh = new Uint32Array(256), lc = leveled.info.channels, ln = leveled.info.width * leveled.info.height
  const stride = Math.max(1, Math.floor(ln / 200000))
  let counted = 0
  for (let i = 0; i < ln; i += stride) { const o = i * lc; lh[Math.round(0.2126 * leveled.data[o] + 0.7152 * leveled.data[o + 1] + 0.0722 * leveled.data[o + 2])]++; counted++ }
  const lp = (q: number) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += lh[v]; if (acc >= counted * q) return v / 255 } return 1 }
  const median = clamp(lp(0.5), 0.03, 0.97), p10 = lp(0.1), p97 = lp(0.97)
  const want = clamp(Math.log(0.5) / Math.log(median), 0.68, 1.08)
  const gamma = 1 + (want - 1) * s
  const p10After = Math.pow(Math.max(0.001, p10), gamma)
  const lift = clamp((0.14 - p10After) * 2.4, 0, 0.3) * Math.min(1.25, s)
  // Roll the highlights when the bright end sits at the ceiling (a window, a lamp) and we are brightening.
  const roll = p97 > 0.94 && gamma < 0.95 ? clamp((p97 - 0.9) * 2.5, 0, 0.22) * Math.min(1.25, s) : 0
  const lut = toneLut(gamma, lift, roll)
  for (let i = 0; i < leveled.data.length; i++) leveled.data[i] = lut[leveled.data[i]]

  // ── 4. CLARITY: local contrast on luminance ─────────────────────────────────────────────────────────────
  // out = x + a·(Y − Yblur), the same delta on all three channels so colour does not shift. The large-radius blur
  // runs on a quarter-size copy (sharp.clahe at this size took 3–8 s a photo; this takes well under 100 ms). The
  // delta fades out in the brightest tones, so a window frame does not get a halo.
  const W = leveled.info.width, H = leveled.info.height
  const blurred = await sharp(leveled.data, { raw: { width: W, height: H, channels: lc } })
    .resize(Math.max(8, Math.round(W / 4))).blur(Math.max(2, Math.round(Math.max(W, H) / 256))).resize(W, H).raw().toBuffer()
  const amount = 0.42 * s
  const d = leveled.data
  for (let i = 0; i + 2 < d.length; i += lc) {
    const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
    const yb = 0.2126 * blurred[i] + 0.7152 * blurred[i + 1] + 0.0722 * blurred[i + 2]
    const fade = 1 - Math.pow(y / 255, 6)
    const delta = amount * (y - yb) * fade
    d[i] = clamp(Math.round(d[i] + delta), 0, 255); d[i + 1] = clamp(Math.round(d[i + 1] + delta), 0, 255); d[i + 2] = clamp(Math.round(d[i + 2] + delta), 0, 255)
  }

  // ── 5–6. COLOUR, DETAIL ─────────────────────────────────────────────────────────────────────────────────
  const pipe = sharp(d, { raw: { width: W, height: H, channels: lc } })
    .modulate({ saturation: 1 + 0.10 * s })
    .sharpen({ sigma: upscaled ? 1.1 : 0.9, m1: 0.6, m2: 2.2 * Math.min(1.2, s) })

  const why = [
    gamma < 0.97 ? 'brightened' : gamma > 1.02 ? 'eased the exposure' : '',
    lift > 0.04 ? 'opened the shadows' : '',
    roll > 0.03 ? 'held the window' : '',
    Math.abs(k[2] - 1) > 0.03 || Math.abs(k[0] - 1) > 0.03 ? (k[2] > k[0] ? 'removed a warm cast' : 'removed a blue cast') : '',
    'clarity and colour',
    upscaled ? `upscaled from ${longSide}px` : '',
  ].filter(Boolean).join(' · ')
  return { pipe, why, upscaled }
}
