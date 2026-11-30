import { describe, expect, it } from 'vitest'
import type { PlanItem } from '../scoring/glowup'
import type { FeatureResult } from '../scoring/scoring'
import { impact, orderRegions, REGIONS, summarizeRegion, topStrengths } from './score'

const feat = (name: string, group: string, psl: number): FeatureResult => ({
  name, group, pillar: 'Harmony', value: 1, measured: true, target: 1, z: 0, lin: 0, quad: 0, importance: 0.1, psl, rating: 5,
  description: 'textured skin' })
const step = (id: string, feature: string, gain: number | null, tip: string | null = null): PlanItem => ({
  id, title: `Title ${id}`, how: `How ${id}`, tip, reasons: [{ name: feature, label: feature, you: '1', target: '2' }],
  predicted: null, gain, success: gain == null ? null : 0.8 })
const skin = REGIONS.find((r) => r.id === 'skin')!
const NEGATIVE = /score|points|below average|costs|holding|worst|flaw|gap|weak/i

describe('consult wording', () => {
  it('puts the focus region first and keeps every region once', () => {
    expect(orderRegions('skin')[0].id).toBe('skin')
    expect(orderRegions('jaw').slice(0, 2).map((r) => r.id)).toEqual(['jaw', 'structure'])
    expect(orderRegions('eyes').map((r) => r.id).sort()).toEqual(REGIONS.map((r) => r.id).sort())
  })
  it('strengths are friendly names, strongest first, never weaknesses', () => {
    expect(topStrengths([feat('skin_texture', 'skin', 0.1), feat('symmetry', 'symmetry', 0.3),
      feat('canthal_tilt', 'eyes', -0.4)])).toEqual(['Facial symmetry', 'Smooth skin'])
  })
  it('never calls something a strength while recommending a step for it', () => {
    const fs = [feat('skin_yellow', 'skin', 0.2), feat('skin_lum', 'skin', -0.2), feat('lash_line', 'colouring', 0.1)]
    const plan = [step('glow', 'skin_lum', 0.03)]
    expect(topStrengths(fs, plan)).toEqual(['Defined lashes'])
    expect(summarizeRegion(skin, fs, plan)!.strengths).toEqual(['Defined lashes'])
  })
  it('weak measurements appear only through an action, and only if one exists', () => {
    const s = summarizeRegion(skin, [feat('skin_texture', 'skin', -0.3), feat('skin_redness', 'skin', -0.2),
      feat('lash_line', 'colouring', 0.1)], [step('skincare', 'skin_texture', 0.13, 'Use a retinoid.')])!
    expect(s.strengths).toEqual(['Defined lashes'])
    expect(s.tips).toEqual([{ id: 'skincare', title: 'Title skincare', text: 'Use a retinoid.', impact: 'High impact' }])
    for (const t of [s.intro, ...s.strengths, ...s.tips.flatMap((t) => [t.title, t.text, t.impact])]) expect(t).not.toMatch(NEGATIVE)
  })
  it('regions with only unfixable weaknesses are skipped, and each step is shown once', () => {
    const nose = REGIONS.find((r) => r.id === 'nose')!
    expect(summarizeRegion(nose, [feat('nose_tip_width', 'nose', -0.5)], [])).toBeNull()
    const used = new Set<string>()
    const plan = [step('skincare', 'skin_texture', 0.06)]
    expect(summarizeRegion(skin, [feat('skin_texture', 'skin', -0.3)], plan, used)!.tips).toHaveLength(1)
    expect(summarizeRegion(skin, [feat('skin_texture', 'skin', -0.3)], plan, used)).toBeNull()
  })
  it('impact labels are words, not numbers', () => {
    expect([impact(0.2), impact(0.06), impact(0.02), impact(null)]).toEqual(['High impact', 'Medium impact', 'Small boost', 'Worth trying'])
  })
})
