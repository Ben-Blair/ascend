// Client side of the AI "after" preview. The generated image is only shown if the face in it is still
// the same face: after aligning its 478 landmarks to the original's (translation, rotation, scale), 98% of
// them must have moved by less than MAX_DRIFT inter-pupil distances. A high percentile, not an average, so
// a local change can't hide among hundreds of untouched points. Measured with the real landmarker on a demo
// face: blur + colour retouching moved them 0.003; squeezing the lower face by 5% gave 0.015 and enlarging
// the eyes by 8% gave 0.018, so both are rejected.
import { PREVIEW_STEPS } from '../../api/preview'
import type { GlowUpPlan } from '../scoring/glowup'

/** 98th-percentile landmark movement allowed after alignment, in inter-pupil distances. */
export const MAX_DRIFT = 0.012

interface Pt { x: number; y: number }
const L_EYE = 33, R_EYE = 263

/** The routine steps that can be shown honestly in a photo, as preview step ids. */
export function previewSteps(plan: GlowUpPlan): string[] {
  return [...plan.items, ...plan.untested].map((it) =>
    it.id === 'facialhair' ? (/stubble/i.test(it.title) ? 'stubble' : 'shave') : it.id).filter((id) => id in PREVIEW_STEPS)
}

/** The photo as a JPEG data URL, longest side at most `max` px. */
export function toJpeg(img: HTMLImageElement, max = 768): string {
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas')
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.9)
}

/**
 * How far the face moved between two landmark sets (each in pixels of its own image), after the best
 * similarity alignment of `b` onto `a`: the `q`-quantile point distance / inter-pupil distance of `a`.
 */
export function landmarkDrift(a: Pt[], b: Pt[], q = 0.98): number {
  const n = Math.min(a.length, b.length)
  if (n < 3) return Infinity
  const mean = (p: Pt[]) => p.slice(0, n).reduce((m, q) => ({ x: m.x + q.x / n, y: m.y + q.y / n }), { x: 0, y: 0 })
  const ma = mean(a), mb = mean(b)
  let sxx = 0, sxy = 0, nb = 0
  for (let i = 0; i < n; i++) {
    const ax = a[i].x - ma.x, ay = a[i].y - ma.y, bx = b[i].x - mb.x, by = b[i].y - mb.y
    sxx += bx * ax + by * ay      // Σ b·a
    sxy += bx * ay - by * ax      // Σ b×a
    nb += bx * bx + by * by
  }
  if (!nb) return Infinity
  // Similarity transform b -> a: rotation θ and scale s that minimise the squared error.
  const theta = Math.atan2(sxy, sxx), s = Math.hypot(sxx, sxy) / nb
  const cos = Math.cos(theta) * s, sin = Math.sin(theta) * s
  const d: number[] = []
  for (let i = 0; i < n; i++) {
    const bx = b[i].x - mb.x, by = b[i].y - mb.y
    d.push(Math.hypot(cos * bx - sin * by + ma.x - a[i].x, sin * bx + cos * by + ma.y - a[i].y))
  }
  d.sort((x, y) => x - y)
  const ipd = Math.hypot(a[L_EYE].x - a[R_EYE].x, a[L_EYE].y - a[R_EYE].y)
  return ipd ? d[Math.floor(q * (n - 1))] / ipd : Infinity
}

/** Normalised landmarks -> pixels of an image of the given size. */
export const toPx = (lm: Pt[], w: number, h: number): Pt[] => lm.map((p) => ({ x: p.x * w, y: p.y * h }))
