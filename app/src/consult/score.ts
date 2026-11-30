// Presentation layer for the consultation view. The person never sees a score: the model runs underneath
// to find what is already working for them and to rank the non-surgical changes that help most. Weak
// measurements are only ever mentioned through the action that improves them, and measurements no action
// can change (bone structure) are never mentioned at all.
import { featureInfo } from '../scoring/features'
import { actionFeatures, type PlanItem } from '../scoring/glowup'
import type { FeatureResult } from '../scoring/scoring'

export interface Region { id: string; title: string; groups: string[] }

/** The walkthrough order, top to bottom of the face. */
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

const usable = (f: FeatureResult) => f.measured && f.group !== 'expression' && !f.name.startsWith('shape_pc')

/** Friendly names for measurements when they are a strength (the technical labels read as jargon or as flaws). */
const STRENGTH_LABEL: Record<string, string> = {
  canthal_tilt: 'Eye tilt', canthal_asym: 'Evenly tilted eyes', eye_spacing: 'Well-spaced eyes',
  intercanthal_eye: 'Well-spaced eyes', eye_width: 'Eye size', iris_fill: 'Iris size', scleral_show: 'Eye shape',
  upper_scleral: 'Eye shape', brow_eye: 'Brow position', brow_length: 'Brow length', brow_gap: 'Brow spacing',
  nose_intercanthal: 'Nose width', nose_face: 'Nose width', nose_bridge: 'Nose bridge', nose_tip_width: 'Refined nose tip',
  mouth_nose: 'Mouth width', mouth_ipd: 'Mouth width', lip_ratio: 'Lip balance', philtrum_lower: 'Philtrum length',
  chin_philtrum: 'Chin proportions', chin_width: 'Chin shape', jaw_cheek: 'Jaw-to-cheekbone balance',
  jaw_angle: 'Jaw angle', jaw_frame: 'Jaw width', chin_angle: 'Chin shape', ramus: 'Jaw height', fwhr: 'Facial width',
  midface_ratio: 'Compact midface', lower_third: 'Facial proportions', upper_third: 'Facial proportions',
  face_lw: 'Face shape', temple_cheek: 'Cheekbone width', lower_face_fullness: 'Lean lower face',
  lip_projection: 'Lip profile', orbital_depth: 'Eye depth', symmetry: 'Facial symmetry', sym_eyes: 'Symmetric eyes',
  sym_brows: 'Symmetric brows', sym_nose: 'Straight nose', sym_mouth: 'Symmetric mouth', sym_jaw: 'Symmetric jaw',
  averageness: 'Facial harmony', dimorphism: 'Defined features', skin_tone_var: 'Even skin tone',
  skin_texture: 'Smooth skin', skin_redness: 'Healthy colour', skin_yellow: 'Warm skin tone', skin_lum: 'Skin brightness',
  under_eye: 'Bright under-eyes', sclera_bright: 'Bright eyes', brow_contrast: 'Defined brows', lash_line: 'Defined lashes',
  iris_lightness: 'Eye colour', iris_blue: 'Eye colour', cheek_hollow: 'Cheekbone contour', jaw_definition: 'Defined jawline',
}
export const strengthLabel = (name: string) => STRENGTH_LABEL[name] ?? featureInfo(name).label
const uniq = (xs: string[]) => [...new Set(xs)]

/** Measurements a recommended step works on: never called a strength, so the advice can't contradict itself. */
const targeted = (plan: PlanItem[]) => new Set(plan.flatMap((it) => actionFeatures(it.id)))

/** The person's biggest strengths across the whole face, strongest first. */
export function topStrengths(features: FeatureResult[], plan: PlanItem[] = [], n = 3): string[] {
  const skip = targeted(plan)
  return uniq(features.filter((f) => usable(f) && f.psl > 0.02 && !skip.has(f.name)).sort((a, b) => b.psl - a.psl)
    .map((f) => strengthLabel(f.name))).slice(0, n)
}

/** How much a plan step is predicted to help, in words (gains are on the internal PSL scale). */
export function impact(gain: number | null): string {
  if (gain == null) return 'Worth trying'
  if (gain >= 0.12) return 'High impact'
  if (gain >= 0.05) return 'Medium impact'
  return 'Small boost'
}

export interface Tip { id: string; title: string; text: string; impact: string }
export interface RegionSummary { region: Region; strengths: string[]; tips: Tip[]; intro: string }

/**
 * What to say about one region: up to two strengths, and the plan steps that improve one of this region's
 * weaker measurements. `used` holds plan step ids already shown in an earlier region, so each appears once.
 * Returns null when there is nothing worth saying.
 */
export function summarizeRegion(region: Region, features: FeatureResult[], plan: PlanItem[],
  used = new Set<string>()): RegionSummary | null {
  const fs = features.filter((f) => usable(f) && region.groups.includes(f.group) && f.importance > 0.003)
  const skip = targeted(plan)
  const strengths = uniq(fs.filter((f) => f.psl > 0.01 && !skip.has(f.name)).sort((a, b) => b.psl - a.psl).map((f) => strengthLabel(f.name)))
    .slice(0, 2)
  const weak = new Set(fs.filter((f) => f.psl < -0.01).map((f) => f.name))
  const tips = plan.filter((it) => !used.has(it.id) && it.reasons.some((x) => weak.has(x.name))).map((it) => {
    used.add(it.id)
    return { id: it.id, title: it.title, text: it.tip ?? it.how, impact: impact(it.gain) }
  })
  if (!strengths.length && !tips.length) return null
  const intro = !tips.length ? 'Looking great here: nothing to change.'
    : !strengths.length ? (tips.length > 1 ? 'A couple of easy wins here.' : 'One easy win here.')
      : 'Already working for you, with an easy win on top.'
  return { region, strengths, tips, intro }
}
