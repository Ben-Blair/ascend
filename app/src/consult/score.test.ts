import { describe, expect, it } from 'vitest'
import type { FeatureResult } from '../scoring/scoring'
import { band, gainToTen, orderRegions, REGIONS, summarizeRegion, toTen, topShare, verdict } from './score'

const feat = (name: string, group: string, psl: number, value = 1, target = 1): FeatureResult => ({
  name, group, pillar: 'Harmony', value, measured: true, target, z: 0, lin: 0, quad: 0, importance: 0.1, psl, rating: 5,
  description: 'textured skin' })

describe('consult score', () => {
  it('maps PSL to 1–10 with 5 = average, clamped', () => {
    expect(toTen(4)).toBe(5)
    expect(toTen(6)).toBe(7.5)
    expect(toTen(1)).toBe(1.25)
    expect(toTen(8)).toBe(10)
    expect(toTen(0)).toBe(1)
    expect(gainToTen(0.4)).toBeCloseTo(0.5)
  })
  it('uses neutral bands and top-share', () => {
    expect(band(50)).toBe('Average')
    expect(band(69)).toBe('Above average')
    expect(band(99)).toBe('Exceptional')
    expect(band(5)).toBe('Well below average')
    expect(topShare(69)).toBe(31)
    expect(topShare(99.9)).toBe(1)
  })
  it('puts the focus region first and keeps every region once', () => {
    expect(orderRegions('skin')[0].id).toBe('skin')
    expect(orderRegions('jaw').slice(0, 2).map((r) => r.id)).toEqual(['jaw', 'structure'])
    expect(orderRegions('eyes').map((r) => r.id).sort()).toEqual(REGIONS.map((r) => r.id).sort())
  })
  it('summarizes a region: strengths never get the weakness description', () => {
    const skin = REGIONS.find((r) => r.id === 'skin')!
    const s = summarizeRegion(skin, [feat('skin_texture', 'skin', -0.3), feat('lash_line', 'colouring', 0.1),
      feat('canthal_tilt', 'eyes', 0.5)])!
    expect(s.rows.map((r) => r.name)).toEqual(['skin_texture', 'lash_line'])
    expect(s.rows[0].good).toBe(false)
    expect(s.rows[0].text).toMatch(/^Textured skin\. Costs you about 0\.38 points\.$/)
    expect(s.rows[1].text).toMatch(/^Working in your favour/)
    expect(s.rating).toBeLessThan(5)
    expect(summarizeRegion(REGIONS.find((r) => r.id === 'hair')!, [feat('skin_texture', 'skin', -0.3)])).toBeNull()
  })
  it('only one region is called the worst', () => {
    const r = { region: REGIONS[0], rating: 2, rows: [] }
    expect(verdict(r, 'worst')).toMatch(/holding your score back the most/)
    expect(verdict(r, 'other')).not.toMatch(/most/)
  })
})
