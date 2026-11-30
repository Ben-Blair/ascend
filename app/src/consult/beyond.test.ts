import { describe, expect, it } from 'vitest'
import { validate, type ShopRequest } from '../../api/plan'
import type { Rating } from '../scoring/scoring'
import { beyondFace, type Profile } from './beyond'

const rating = (zs: Record<string, number>) => ({ features: Object.entries(zs).map(([name, z]) => ({ name, z, measured: true })) }) as unknown as Rating
const base: Profile = { height: '180-188', build: 'athletic', glasses: false, hair: 'no' }
const ids = (p: Partial<Profile>, sex: 'M' | 'F' = 'M', zs: Record<string, number> = {}) =>
  beyondFace({ ...base, ...p }, rating(zs), sex).map((x) => x.id)

describe('beyond your face', () => {
  it('only suggests lifts and height styling to people who are shorter', () => {
    expect(ids({ height: 'gt188' })).not.toContain('lifts')
    expect(ids({ height: 'gt188' })).not.toContain('proportions')
    expect(ids({ height: '165-173' })).toEqual(expect.arrayContaining(['lifts', 'proportions']))
    expect(ids({ height: '173-180' })).toContain('proportions')
    expect(ids({ height: '173-180' })).not.toContain('lifts')
    expect(ids({ height: 'lt165' }, 'F')).toContain('proportions')
    expect(ids({ height: 'lt165' }, 'F')).not.toContain('lifts')
  })
  it('suggests frame work by build, and nothing male-specific to women', () => {
    expect(ids({ build: 'slim' })).toEqual(expect.arrayContaining(['shoulders', 'jacket']))
    expect(ids({ build: 'athletic' })).not.toContain('shoulders')
    expect(ids({ build: 'heavier' })).toEqual(expect.arrayContaining(['recomp', 'shoulders']))
    expect(ids({ build: 'heavier' })).not.toContain('jacket')
    const f = ids({ build: 'slim', height: 'lt165' }, 'F', { neck_width: -2 })
    for (const id of ['lifts', 'shoulders', 'jacket', 'neck']) expect(f).not.toContain(id)
  })
  it('uses measurements: neck only when measured slim, colours from undertone, frames from face shape', () => {
    expect(ids({}, 'M', { neck_width: -1 })).toContain('neck')
    expect(ids({}, 'M', { neck_width: 0.2 })).not.toContain('neck')
    expect(ids({}, 'M')).not.toContain('colours')  // undertone not measured: no guess
    const warm = beyondFace(base, rating({ skin_yellow: 1 }), 'M').find((x) => x.id === 'colours')!
    expect(warm.how).toMatch(/olive, camel/)
    expect(ids({ glasses: false })).not.toContain('glasses')
    const g = beyondFace({ ...base, glasses: true }, rating({ face_lw: 1.2 }), 'M').find((x) => x.id === 'glasses')!
    expect(g.how).toMatch(/longer side/)
  })
  it('hairline: only when thinning, over-the-counter only, with a dermatologist referral', () => {
    expect(ids({ hair: 'no' })).not.toContain('hairloss')
    const h = beyondFace({ ...base, hair: 'little' }, rating({}), 'M').find((x) => x.id === 'hairloss')!
    expect(h.how).toMatch(/5% minoxidil/)
    expect(h.how).toMatch(/dermatologist/)
    expect(h.how).not.toMatch(/finasteride/i)
  })
  it('nothing is shown to everyone: a typical person with nothing measured or answered gets nothing', () => {
    expect(ids({ height: '180-188', build: 'athletic', glasses: false, hair: 'no' }, 'M')).toEqual([])
    expect(ids({ height: '173-180', build: 'average', glasses: false, hair: 'no' }, 'F')).toEqual([])
  })
})

describe('beyond-face products are safe', () => {
  const req: ShopRequest = { sex: 'M', items: [{ id: 'hairloss', title: 'h', reasons: [] }, { id: 'teeth', title: 't', reasons: [] },
    { id: 'jacket', title: 'j', reasons: [] }] }
  it('allows minoxidil only for the hairline and teeth whitening strips', () => {
    const r = validate({ actions: [
      { id: 'hairloss', explanation: 'OTC minoxidil works; see a dermatologist for prescription options.', products: [{ name: 'Minoxidil 5% Foam', why: 'x', query: 'minoxidil 5% foam' }] },
      { id: 'teeth', explanation: 'Brighter smile.', products: [{ name: 'Crest 3D Whitestrips', why: 'teeth whitening', query: 'crest whitestrips' }] },
      { id: 'jacket', explanation: 'Wider frame.', products: [{ name: 'Minoxidil foam', why: 'x', query: 'minoxidil' }] },
    ] }, req)
    expect(r.actions.map((a) => a.products[0].name)).toEqual(['Minoxidil 5% Foam', 'Crest 3D Whitestrips', "Men's slim-fit blazer with structured shoulders"])
  })
  it('blocks prescription drugs and looksmax hazards everywhere', () => {
    for (const bad of ['Finasteride 1mg', 'Melanotan II', 'Mastic jawline gum', 'SARMs stack', 'Jaw exerciser'])
      expect(validate({ actions: [{ id: 'hairloss', explanation: 'x', products: [{ name: bad, why: 'x', query: bad }] }] },
        { sex: 'M', items: [{ id: 'hairloss', title: 'h', reasons: [] }] }).actions[0].products[0].name).not.toBe(bad)
  })
})
