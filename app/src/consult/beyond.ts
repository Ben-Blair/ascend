// "Beyond your face": body, style and grooming steps chosen from the person's answers (height, build,
// glasses, hairline) and their measurements. Nothing is shown to everyone: each step needs something this
// person told us or something measured in their photo. Only steps that actually work. Deliberately left out (harmful or no evidence): bonesmashing, jaw gum and jaw
// exercisers, steroids/SARMs/PEDs, melanotan, stimulants, DNP, extreme fasting, surgery, fillers and
// prescription drugs.
import type { Rating, Sex } from '../scoring/scoring'

export type HeightBand = 'lt165' | '165-173' | '173-180' | '180-188' | 'gt188'
export type Build = 'slim' | 'average' | 'athletic' | 'heavier'
export type Hairline = 'no' | 'little' | 'noticeable'
export interface Profile { height: HeightBand; build: Build; glasses: boolean; hair: Hairline }

export const HEIGHTS: { value: HeightBand; label: string }[] = [
  { value: 'lt165', label: `Under 5'5" (165 cm)` },
  { value: '165-173', label: `5'5"–5'8" (165–173 cm)` },
  { value: '173-180', label: `5'8"–5'11" (173–180 cm)` },
  { value: '180-188', label: `5'11"–6'2" (180–188 cm)` },
  { value: 'gt188', label: `Over 6'2" (188 cm)` },
]
export const BUILDS: { value: Build; label: string }[] = [
  { value: 'slim', label: 'Slim' }, { value: 'average', label: 'Average' },
  { value: 'athletic', label: 'Athletic' }, { value: 'heavier', label: 'Heavier' },
]
export const HAIRLINES: { value: Hairline; label: string }[] = [
  { value: 'no', label: 'No' }, { value: 'little', label: 'A little' }, { value: 'noticeable', label: 'Noticeably' },
]

export interface BeyondItem {
  id: string
  title: string
  how: string
  /** What in the person's answers or measurements this is based on. */
  why: string
  /** 'product': there's a product pick for it in the shop; 'free': habits and know-how only. */
  kind: 'free' | 'product'
  /** Shown to the shop as the reason for the pick. */
  reasons: { label: string; you: string }[]
}

const heightLabel = (h: HeightBand) => HEIGHTS.find((x) => x.value === h)!.label.replace(/ \(.*\)$/, '')
const buildLabel = (b: Build) => BUILDS.find((x) => x.value === b)!.label.toLowerCase()

/** The measured z-score of a feature, or null when it wasn't measured. */
function z(r: Rating, name: string): number | null {
  const f = r.features.find((x) => x.name === name)
  return f?.measured ? f.z : null
}

export function beyondFace(p: Profile, r: Rating, sex: Sex): BeyondItem[] {
  const out: BeyondItem[] = []
  const M = sex === 'M'
  const h = heightLabel(p.height), height = [{ label: 'Height', you: h }], build = [{ label: 'Build', you: buildLabel(p.build) }]
  const shortM = M && (p.height === 'lt165' || p.height === '165-173')
  const belowAvg = M ? ['lt165', '165-173', '173-180'].includes(p.height) : p.height === 'lt165'

  if (shortM) out.push({ id: 'lifts', kind: 'product', reasons: height, why: `Because you're ${h}.`,
    title: 'Add a discreet inch or two',
    how: 'Hidden gel lift insoles (1–1.5") or hidden-lift sneakers add height nobody can see. Start with 1" so your gait stays natural, and pick shoes with a higher collar so the lift stays hidden.' })

  if (belowAvg) out.push({ id: 'proportions', kind: 'free', reasons: height, why: `Because you're ${h}.`,
    title: 'Dress to look taller',
    how: M
      ? 'Tonal or monochrome outfits (one colour head to toe) make one long line. Tops that end mid-hip, slim tapered trousers with no break at the shoe, and the same colour for shoes and trousers all add visual height. Skip long shorts and baggy layers.'
      : 'High-waisted bottoms lengthen the legs; tonal outfits, nude or pointed shoes and cropped or tucked tops add visual height. Avoid ankle straps and very wide-leg cuts that cut the line.' })

  if (M && p.build !== 'athletic') out.push({ id: 'shoulders', kind: 'product', reasons: build, why: `Because your build is ${buildLabel(p.build)}.`,
    title: 'Build wider-looking shoulders',
    how: 'Lateral raises (3×12–15) and overhead presses (3×8–10), 2–3 times a week. Side delts widen your frame and create a V-taper faster than any other muscle group. Add weight slowly and keep the form strict.' })

  if (M && (p.build === 'slim' || p.build === 'average')) out.push({ id: 'jacket', kind: 'product', reasons: build, why: `Because your build is ${buildLabel(p.build)}.`,
    title: 'Wear structured shoulders',
    how: 'Overshirts and blazers with structured, lightly padded shoulders, fitted at the waist, widen your frame immediately. The shoulder seam should sit right at the edge of your shoulder.' })

  if (p.build === 'heavier') out.push({ id: 'recomp', kind: 'product', reasons: build, why: 'Because your build is heavier.',
    title: 'Lean out with strength training',
    how: 'Lift 3 times a week, eat about 1.6 g of protein per kg of body weight, and keep a modest calorie deficit (around 300–500 kcal a day). Weighing food for a couple of weeks makes portions easy to judge. Losing fat sharpens your jaw and face too.' })

  const neck = z(r, 'neck_width')
  if (M && p.build !== 'heavier' && neck !== null && neck < -0.6) out.push({ id: 'neck', kind: 'product', reasons: [{ label: 'Neck width', you: 'slim' }],
    why: 'Because your neck measured on the slim side.', title: 'Train your neck',
    how: 'Neck curls and extensions 2 times a week (2×15 each way), starting with light weight or just your hand as resistance. A thicker neck balances a strong jaw and broad shoulders.' })

  if (p.glasses) {
    const len = z(r, 'face_lw'), soft = z(r, 'jaw_angle')
    const tip = len !== null && len > 0.6 ? 'Your face is on the longer side: deeper (taller) frames, or ones with a strong top bar, balance its length.'
      : len !== null && len < -0.6 ? 'Your face is on the wider side: rectangular frames a little wider than they are tall slim it.'
      : soft !== null && soft > 0.6 ? 'Your jawline is soft: angular, squarer frames add definition.'
      : 'Your proportions are balanced: most shapes work; pick frames as wide as your face with the top edge following your brows.'
    out.push({ id: 'glasses', kind: 'free', reasons: [], why: 'Because you wear glasses (shape chosen from your measurements).',
      title: 'Choose frames for your face', how: `${tip} Get them fitted by an optician so the lenses centre on your pupils.` })
  }

  if (p.hair !== 'no') out.push({ id: 'hairloss', kind: 'product', reasons: [{ label: 'Hair thinning', you: p.hair === 'little' ? 'a little' : 'noticeable' }],
    why: 'Because you said your hair is thinning.', title: 'Protect your hairline',
    how: 'Over-the-counter 5% minoxidil foam on the scalp every day keeps and regrows hair for many people; expect some shedding in the first weeks and give it 4–6 months. Keep it away from cats (it is toxic to them) and don\'t use it while pregnant. A 1% ketoconazole shampoo 2–3 times a week helps too. See a dermatologist soon: prescription options work best when started early. Until then, a textured crop with shorter sides hides thinning best.' })

  const warm = z(r, 'skin_yellow'), hair = z(r, 'hair_darkness')
  const tone = warm === null ? null : warm > 0.3 ? 'warm' : warm < -0.3 ? 'cool' : 'neutral'
  const palette = tone === 'warm' ? 'earthy, warm colours suit you: olive, camel, rust, cream and warm browns'
    : tone === 'cool' ? 'cool colours suit you: navy, charcoal, crisp white, burgundy and jewel tones'
    : 'you have a neutral undertone, so you can wear both warm and cool colours; soft white, navy, olive and grey are safe bets'
  const contrast = hair !== null && hair > 0.5 ? 'Your hair contrasts strongly with your skin, so bold combinations (black and white, navy and white) look sharp on you.'
    : hair !== null && hair < -0.5 ? 'Your colouring is soft, so tonal outfits look better on you than stark contrasts.' : ''
  if (tone) out.push({ id: 'colours', kind: 'free', reasons: [], why: 'From your measured skin undertone and colouring.',
    title: 'Wear the colours that suit you', how: `${palette[0].toUpperCase()}${palette.slice(1)}. ${contrast}`.trim() })

  return out
}
