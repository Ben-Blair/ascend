import { describe, expect, it } from 'vitest'
import { validate } from '../../api/plan'
import { spot, spottedItems, THRESHOLDS, type Pixels } from './detect'

// A synthetic 400x400 "face": warm skin everywhere, with landmarks placed where the checks sample.
// IPD (468 -> 473) is 100 px.
const W = 400
const SKIN: [number, number, number] = [205, 160, 135]
function face(paint: (set: (x: number, y: number, r: number, c: [number, number, number]) => void, at: Record<number, { x: number; y: number }>) => void = () => {}) {
  const data = new Uint8ClampedArray(W * W * 4)
  for (let i = 0; i < W * W; i++) data.set([...SKIN, 255], i * 4)
  const lm = Array.from({ length: 478 }, () => ({ x: 200, y: 200 }))
  const at: Record<number, { x: number; y: number }> = {
    468: { x: 150, y: 170 }, 473: { x: 250, y: 170 }, 33: { x: 110, y: 172 }, 133: { x: 180, y: 172 }, 263: { x: 290, y: 172 }, 362: { x: 220, y: 172 },
    168: { x: 200, y: 165 }, 4: { x: 200, y: 250 }, 6: { x: 200, y: 185 }, 151: { x: 200, y: 80 }, 50: { x: 130, y: 260 }, 280: { x: 270, y: 260 },
    117: { x: 130, y: 215 }, 346: { x: 270, y: 215 }, 105: { x: 135, y: 130 }, 52: { x: 155, y: 135 }, 334: { x: 265, y: 130 }, 282: { x: 245, y: 135 },
    55: { x: 180, y: 138 }, 285: { x: 220, y: 138 }, 145: { x: 150, y: 185 }, 374: { x: 250, y: 185 },
  }
  Object.assign(lm, at)
  const set = (cx: number, cy: number, r: number, c: [number, number, number]) => {
    for (let y = Math.round(cy - r); y <= cy + r; y++) for (let x = Math.round(cx - r); x <= cx + r; x++) data.set([...c, 255], (y * W + x) * 4)
  }
  // Dark brows on every face, so the unibrow check has a reference.
  set(145, 132, 6, [60, 45, 35]); set(255, 132, 6, [60, 45, 35])
  paint(set, at)
  return { px: { data, width: W, height: W } as Pixels, lm }
}
const scleraPts = (at: Record<number, { x: number; y: number }>) => [[468, 33], [468, 133], [473, 263], [473, 362]]
  .map(([a, b]) => ({ x: at[a].x + (at[b].x - at[a].x) * 0.62, y: at[a].y + (at[b].y - at[a].y) * 0.62 }))

describe('spotted in the photo', () => {
  it('a plain face with white eye whites triggers nothing', () => {
    const { px, lm } = face((set, at) => scleraPts(at).forEach((p) => set(p.x, p.y, 5, [235, 235, 232])))
    const s = spot(px, lm)!
    expect(spottedItems(s, 'M')).toEqual([])
  })
  it('red and yellow eye whites are told apart', () => {
    const red = spot(...Object.values(face((set, at) => scleraPts(at).forEach((p) => set(p.x, p.y, 5, [235, 175, 175])))) as [Pixels, never])!
    const yellow = spot(...Object.values(face((set, at) => scleraPts(at).forEach((p) => set(p.x, p.y, 5, [235, 222, 160])))) as [Pixels, never])!
    expect(red.scleraRed).toBeGreaterThan(THRESHOLDS.scleraRed)
    expect(spottedItems(red, 'M').map((x) => x.id)).toContain('eyered')
    expect(yellow.scleraYellow).toBeGreaterThan(THRESHOLDS.scleraYellow)
    const y = spottedItems(yellow, 'F').find((x) => x.id === 'eyeyellow')!
    expect(y.how).toMatch(/see a doctor/)
    expect(y.how).toMatch(/can't whiten yellow/)
  })
  it('spots shine, dark spots, a unibrow and under-eye bags', () => {
    const { px, lm } = face((set, at) => {
      scleraPts(at).forEach((p) => set(p.x, p.y, 5, [235, 235, 232]))
      for (const i of [6, 4]) set(at[i].x, at[i].y, 4, [250, 248, 246])                 // specular highlights
      for (const [dx, dy] of [[-6, -4], [5, 3], [-2, 7]]) for (const i of [117, 346]) set(at[i].x + dx, at[i].y + dy, 1, [140, 100, 80])  // spots
      set(200, 138, 5, [80, 60, 50])                                                     // hair between the brows
      // A bag: a brighter bulge, then a shadow trough, along the lid -> cheek line the check scans.
      for (const [lid, cheek] of [[145, 50], [374, 280]]) {
        const p = (t: number) => ({ x: at[lid].x + (at[cheek].x - at[lid].x) * t, y: at[lid].y + (at[cheek].y - at[lid].y) * t })
        set(p(0.3).x, p(0.3).y, 3, [228, 188, 165]); set(p(0.55).x, p(0.55).y, 3, [150, 115, 95])
      }
    })
    const ids = spottedItems(spot(px, lm), 'F').map((x) => x.id)
    expect(ids).toEqual(expect.arrayContaining(['shine', 'spots', 'unibrow', 'puffy']))
  })
  it('product picks for spotted items are on target', () => {
    const r = validate({ actions: [{ id: 'eyered', explanation: 'Clear red eyes.', products: [{ name: 'Lumify Redness Reliever Eye Drops', why: 'x', query: 'lumify' }] },
      { id: 'unibrow', explanation: 'Tidy.', products: [{ name: 'Just for Men brow dye', why: 'x', query: 'brow dye' }] }] },
    { sex: 'F', items: [{ id: 'eyered', title: 'e', reasons: [] }, { id: 'unibrow', title: 'u', reasons: [] }] })
    expect(r.actions[0].products[0].name).toMatch(/Lumify/)
    expect(r.actions[1].products[0].name).toBe('Tweezerman Slant Tweezer')
  })
})
