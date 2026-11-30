// "Also spotted in your photo": colour and texture checks on the original, full-resolution photo that the
// scoring model doesn't use, each turned into a specific recommendation. They only drive advice, never the
// models. All of them are heuristics without a labelled dataset behind them, so the thresholds are set to fire
// only on clear-cut readings, and colours are white-balanced first (grey-world) so warm indoor light doesn't
// read as yellow eyes.
import type { Sex } from '../scoring/scoring'
import type { BeyondItem } from './beyond'

interface Pt { x: number; y: number }
type RGB = [number, number, number]

export interface Spotted {
  /** Eye-white chromaticity after white balance: (R-G)/sum and ((R+G)/2-B)/sum. */
  scleraRed: number; scleraYellow: number
  /** Share of T-zone and cheek skin pixels that are bright, colourless specular highlights. */
  shine: number
  /** Share of upper-cheek skin pixels clearly darker than their surroundings. */
  spots: number
  /** How far the skin between the brows is toward brow darkness (0 = skin, 1 = as dark as the brows). */
  unibrow: number
  /** Depth of a shadow trough below the lower lid, the signature of under-eye bags. */
  puffiness: number
}

export const THRESHOLDS = { scleraRed: 0.05, scleraYellow: 0.05, shine: 0.04, spots: 0.025, unibrow: 0.45, puffiness: 0.12 }

const lum = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0)
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0 }
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

/** RGBA pixels, any size. */
export interface Pixels { data: Uint8ClampedArray | number[]; width: number; height: number }

function patch(px: Pixels, c: Pt, r: number, gain: RGB): RGB[] {
  const out: RGB[] = []
  const x0 = Math.max(0, Math.round(c.x - r)), x1 = Math.min(px.width - 1, Math.round(c.x + r))
  const y0 = Math.max(0, Math.round(c.y - r)), y1 = Math.min(px.height - 1, Math.round(c.y + r))
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const o = (y * px.width + x) * 4
    out.push([px.data[o] * gain[0], px.data[o + 1] * gain[1], px.data[o + 2] * gain[2]])
  }
  return out
}

/** Grey-world white balance from the face region: gains that make its average colour neutral, clamped. */
function whiteBalance(px: Pixels, lm: Pt[], ipd: number): RGB {
  const face = patch(px, lerp(lm[168], lm[4], 0.5), ipd * 1.1, [1, 1, 1])
  const m = [0, 1, 2].map((i) => mean(face.map((p) => p[i])))
  const g = (m[0] + m[1] + m[2]) / 3
  // Skin is naturally warm, so only correct half of the cast (a full correction would turn every face blue).
  return m.map((v) => Math.min(1.25, Math.max(0.8, 1 + 0.5 * (g / (v || 1) - 1)))) as RGB
}

export function spot(px: Pixels, lm: Pt[]): Spotted | null {
  if (lm.length < 478) return null
  const ipd = dist(lm[468], lm[473])
  if (!(ipd > 20)) return null  // too small to sample reliably
  const gain = whiteBalance(px, lm, ipd)

  // Eye whites: between each iris and both corners; keep the brighter half so lids and lashes don't count.
  const sclera: RGB[] = []
  for (const [iris, corners] of [[468, [33, 133]], [473, [263, 362]]] as [number, number[]][])
    for (const k of corners) {
      const p = patch(px, lerp(lm[iris], lm[k], 0.62), ipd * 0.03, gain).sort((a, b) => lum(b) - lum(a))
      sclera.push(...p.slice(0, Math.max(1, p.length >> 1)))
    }
  const sc = [0, 1, 2].map((i) => mean(sclera.map((p) => p[i]))) as RGB
  const sum = sc[0] + sc[1] + sc[2] || 1

  // Shine: bright, colourless pixels on forehead, nose and cheeks.
  const zone = [151, 6, 4, 50, 280].flatMap((i) => patch(px, lm[i], ipd * 0.1, gain))
  const m = median(zone.map(lum))
  const shine = zone.filter((p) => { const hi = Math.max(...p), lo = Math.min(...p); return lum(p) > Math.max(1.3 * m, 190) && (hi - lo) / (hi || 1) < 0.2 }).length / (zone.length || 1)

  // Dark spots: upper cheeks (above any beard), pixels well below their own patch's median.
  let dark = 0, total = 0
  for (const i of [117, 346]) {
    const p = patch(px, lm[i], ipd * 0.12, gain).map(lum)
    const md = median(p)
    dark += p.filter((v) => v < 0.82 * md).length; total += p.length
  }

  // Unibrow: between the inner brow ends vs forehead skin and the brows themselves.
  const skinL = mean(patch(px, lm[151], ipd * 0.06, gain).map(lum))
  const browL = mean([[105, 52], [334, 282]].flatMap(([a, b]) => patch(px, lerp(lm[a], lm[b], 0.5), ipd * 0.03, gain).map(lum)))
  const glabL = mean(patch(px, lerp(lm[55], lm[285], 0.5), ipd * 0.04, gain).map(lum))
  const unibrow = skinL - browL > 15 ? Math.max(0, (skinL - glabL) / (skinL - browL)) : 0

  // Puffiness: brightness down from the lower lid toward the cheek; a bag shows as a bulge then a shadow trough.
  const depths = [[145, 50], [374, 280]].map(([lid, cheek]) => {
    const prof = Array.from({ length: 20 }, (_, k) => mean(patch(px, lerp(lm[lid], lm[cheek], 0.05 + k * 0.045), ipd * 0.02, gain).map(lum)))
    const lo = prof.slice(7, 17), minI = 7 + lo.indexOf(Math.min(...lo))
    const before = Math.max(...prof.slice(2, minI)), after = Math.max(...prof.slice(minI))
    const ref = Math.min(before, after)
    return ref > 0 ? (ref - prof[minI]) / ref : 0
  })

  return {
    scleraRed: (sc[0] - sc[1]) / sum, scleraYellow: ((sc[0] + sc[1]) / 2 - sc[2]) / sum,
    shine, spots: total ? dark / total : 0, unibrow, puffiness: Math.min(...depths),
  }
}

/** Run the checks on a photo (landmarks in that photo's pixels). Downscaled so the IPD is ~140 px. */
export function spotPhoto(img: HTMLImageElement, lm: Pt[]): Spotted | null {
  const ipd = lm.length >= 478 ? dist(lm[468], lm[473]) : 0
  if (!ipd) return null
  const k = Math.min(1, 140 / ipd)
  const c = document.createElement('canvas')
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, c.width, c.height)
  const d = ctx.getImageData(0, 0, c.width, c.height)
  const s = spot({ data: d.data, width: d.width, height: d.height }, lm.map((p) => ({ x: p.x * k, y: p.y * k })))
  console.info('[Ascend] spotted:', s)
  return s
}

/** The recommendations for what was spotted. */
export function spottedItems(s: Spotted | null, sex: Sex): BeyondItem[] {
  if (!s) return []
  const T = THRESHOLDS, out: BeyondItem[] = []
  if (s.scleraRed > T.scleraRed) out.push({ id: 'eyered', kind: 'product', reasons: [{ label: 'Eye whites', you: 'reddish' }],
    why: 'The whites of your eyes look a little red in your photo.', title: 'Whiten red eyes',
    how: 'Lumify (low-dose brimonidine, no prescription) clears redness within minutes. Save it for photos and events rather than every day, and use preservative-free lubricating drops for daily dryness. More sleep and screen breaks help most.' })
  if (s.scleraYellow > T.scleraYellow) out.push({ id: 'eyeyellow', kind: 'product', reasons: [{ label: 'Eye whites', you: 'yellowish' }],
    why: 'The whites of your eyes look yellowish in your photo (lighting can cause this too).', title: 'Protect the whites of your eyes',
    how: 'Eye drops can\'t whiten yellow. A mild yellow tint usually comes from sun exposure, so wear UV-blocking sunglasses outdoors. If your eye whites also look clearly yellow in daylight, see a doctor: it can be a sign of a liver problem.' })
  if (s.shine > T.shine) out.push({ id: 'shine', kind: 'product', reasons: [{ label: 'Skin', you: 'shiny T-zone' }],
    why: 'Your forehead, nose or cheeks show some shine in your photo.', title: 'Control shine',
    how: sex === 'M'
      ? 'A mattifying, oil-control moisturiser in the morning keeps shine down all day; blotting sheets fix it in seconds before photos.'
      : 'A mattifying primer or oil-control moisturiser under makeup, and blotting sheets during the day, keep shine down without drying your skin.' })
  if (s.spots > T.spots) out.push({ id: 'spots', kind: 'product', reasons: [{ label: 'Skin', you: 'dark spots' }],
    why: 'Your photo shows some darker spots on your upper cheeks.', title: 'Fade dark spots',
    how: 'If you\'d like a more even tone, a tranexamic acid or vitamin C serum fades dark spots over 8–12 weeks; daily SPF keeps them from coming back. (Freckles are fine to keep!)' })
  if (s.unibrow > T.unibrow) out.push({ id: 'unibrow', kind: 'product', reasons: [{ label: 'Brows', you: 'hair between the brows' }],
    why: 'There is some hair between your brows in your photo.', title: 'Clear the space between your brows',
    how: sex === 'M'
      ? 'Trim or pluck just the hair between your brows, keeping the gap about the width of your inner eye corner. Don\'t touch the brow shape itself.'
      : 'Tweeze just the hair between your brows, keeping the gap about the width of your inner eye corner, after a warm shower when it hurts least.' })
  if (s.puffiness > T.puffiness) out.push({ id: 'puffy', kind: 'product', reasons: [{ label: 'Under-eyes', you: 'puffy' }],
    why: 'Your photo shows some puffiness under your eyes.', title: 'Depuff under your eyes',
    how: 'Cold caffeine eye patches or an ice roller in the morning, cutting back on salt and alcohol in the evening, and sleeping with your head slightly raised all reduce morning puffiness.' })
  return out
}
