// Presentation layer for the consultation view: a professional 1–10 score, neutral bands, and a
// region-by-region summary written from the person's own measurements. The underlying model and
// PSL scale are unchanged (see scoring/scoring.ts); this only changes how results are worded.
import { featureInfo } from '../scoring/features'
import type { FeatureResult } from '../scoring/scoring'

/** PSL (1–8, 4 = average, 1 PSL = 1 SD of human ratings) -> 1–10 (5 = average, 1.25 points per SD). */
export const toTen = (psl: number) => Math.max(1, Math.min(10, 5 + 1.25 * (psl - 4)))
/** A PSL difference expressed on the 1–10 scale. */
export const gainToTen = (gain: number) => gain * 1.25

/** Neutral description of where a score falls among the reference faces. */
export function band(percentile: number): string {
  if (percentile >= 97.7) return 'Exceptional'
  if (percentile >= 84) return 'Very attractive'
  if (percentile >= 60) return 'Above average'
  if (percentile >= 40) return 'Average'
  if (percentile >= 16) return 'Below average'
  return 'Well below average'
}

export const topShare = (percentile: number) => Math.max(1, Math.min(99, Math.round(100 - percentile)))

/** Display names for the pillars (the model's "Softmax" pillar reads better as "Softness"). */
export const PILLAR_LABEL: Record<string, string> = {
  Harmony: 'Harmony', Dimorphism: 'Dimorphism', Angularity: 'Angularity', Softmax: 'Softness',
}

export interface Region { id: string; title: string; groups: string[] }

/** The walkthrough order, top to bottom of the face, the way a clinician would examine it. */
export const REGIONS: Region[] = [
  { id: 'skin', title: 'Skin & colouring', groups: ['skin', 'colouring'] },
  { id: 'eyes', title: 'Eyes', groups: ['eyes'] },
  { id: 'brows', title: 'Brows', groups: ['brows'] },
  { id: 'nose', title: 'Nose', groups: ['nose'] },
  { id: 'lips', title: 'Lips', groups: ['mouth'] },
  { id: 'jaw', title: 'Jaw & lower face', groups: ['jaw', 'leanness'] },
  { id: 'structure', title: 'Structure & symmetry', groups: ['proportions', 'symmetry', 'depth', 'shape'] },
  { id: 'hair', title: 'Hair & grooming', groups: ['hair'] },
]

export type Focus = 'overall' | 'skin' | 'eyes' | 'jaw'

/** Put the regions the person asked about first; keep the rest in examination order. */
export function orderRegions(focus: Focus): Region[] {
  const first: Record<Focus, string[]> = { overall: [], skin: ['skin'], eyes: ['eyes', 'brows'], jaw: ['jaw', 'structure'] }
  const lead = first[focus]
  return [...REGIONS.filter((r) => lead.includes(r.id)), ...REGIONS.filter((r) => !lead.includes(r.id))]
}

export interface RegionRow { name: string; label: string; you: string; target: string; good: boolean; text: string }
export interface RegionSummary { region: Region; rating: number; rows: RegionRow[] }

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1) + '.'

/** Rating (0–10) of one region from its features' contributions, and the 1–3 measurements that matter most. */
export function summarizeRegion(region: Region, features: FeatureResult[]): RegionSummary | null {
  const fs = features.filter((f) => f.measured && region.groups.includes(f.group) && !f.name.startsWith('shape_pc')
    && f.importance > 0.003)
  if (!fs.length) return null
  const psl = fs.reduce((t, f) => t + f.psl, 0)
  const spread = Math.sqrt(fs.reduce((t, f) => t + f.importance ** 2, 0)) + 1e-9
  const rating = 5 + 5 * Math.tanh(psl / (1.5 * spread))
  const rows = [...fs].filter((f) => Math.abs(f.psl) > 0.01).sort((a, b) => Math.abs(b.psl) - Math.abs(a.psl)).slice(0, 3)
    .map((f) => {
      const info = featureInfo(f.name)
      const pts = Math.abs(gainToTen(f.psl)).toFixed(2)
      // The description compares the value with the top-rated average, which can read oddly for a strength
      // (e.g. "faint lashes" when the value equals the average), so strengths just state the benefit.
      const text = f.psl > 0 ? `Working in your favour: adds about ${pts} to your score.`
        : `${sentence(f.description)} Costs you about ${pts} points.`
      return { name: f.name, label: info.label, you: info.fmt(f.value), target: info.fmt(f.target), good: f.psl > 0, text }
    })
  return { region, rating, rows }
}

/** One plain sentence on how a region compares, given where it ranks among this person's regions. */
export function verdict(s: RegionSummary, rank: 'best' | 'worst' | 'other'): string {
  if (rank === 'best' && s.rating >= 5.5) return 'This is your strongest area.'
  if (rank === 'worst' && s.rating < 4.5) return 'This is the area holding your score back the most.'
  if (s.rating >= 6.5) return 'This is a clear strength.'
  if (s.rating >= 5.4) return 'This area is working in your favour.'
  if (s.rating >= 4.6) return 'This area is about average: not helping or hurting much.'
  if (s.rating >= 3.5) return 'This area is costing you some points.'
  return 'This area is costing you a lot of points.'
}
