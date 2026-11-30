// POST /api/plan: "Shop this plan". A Vercel serverless function (Web Request/Response signature).
//
// The browser sends only the glow-up plan (action ids, titles and the measurements behind each action),
// the person's chosen gender and age band. Never the photo, landmarks or any pixels. Gemini searches the web
// (Grounding with Google Search) for specific, currently sold products that suit that person, writes a short
// personal explanation per action, and we turn each product name into an Amazon search link carrying the
// Associates tag. A search for the exact product name always resolves, unlike a model-invented product URL.
// Without GEMINI_API_KEY, or when Gemini fails or returns junk, the curated FALLBACK picks are returned.
//
// Two steps: GEMINI_SEARCH_MODEL searches and answers in plain text (models skip the search tool when told to
// reply with only JSON), then GEMINI_MODEL turns that answer into JSON under a schema.
// Then enrich() (below) adds product photos and, with Amazon Creators API credentials, verified Amazon links.
// Env: GEMINI_API_KEY (optional), GEMINI_MODEL, GEMINI_SEARCH_MODEL (defaults below), AMAZON_ASSOC_TAG (e.g. name-20),
// AMAZON_CREDENTIAL_ID + AMAZON_CREDENTIAL_SECRET (optional, Creators API; AMAZON_TOKEN_URL overrides the US token URL).
// This file is also imported by the browser (fallback picks + link builder), so it uses no Node APIs.

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite'
/** Does the web search. Lite models tend to skip the search tool and answer from memory, so a full model. */
export const DEFAULT_SEARCH_MODEL = 'gemini-3.5-flash'
export const DISCLOSURE = 'As an Amazon Associate, Ascend Labs earns from qualifying purchases.'

export const AGE_BANDS = ['18-24', '25-34', '35-44', '45-54', '55-64', '65+'] as const
export type AgeBand = typeof AGE_BANDS[number]

export interface ShopReason { label: string; you: string; target?: string }
export interface ShopRequestItem { id: string; title: string; reasons: ShopReason[] }
export interface ShopRequest { sex: 'M' | 'F'; age?: AgeBand; items: ShopRequestItem[] }
export interface ShopProduct {
  name: string; why: string; query: string; url: string
  /** Product photo (Amazon's, or from the retailer page Google cited). */
  image?: string
  /** Confirmed in Amazon's catalog; `url` is then the product page itself. */
  verified?: boolean
}
export interface ShopAction { id: string; explanation: string; products: ShopProduct[] }
export interface ShopResponse {
  source: 'gemini' | 'curated'; tagged: boolean; actions: ShopAction[]; disclosure: string
  /** Google's "Search suggestions" HTML, which must be shown with grounded answers. */
  searchSuggestions?: string
}

type Pick = { name: string; why: string; query?: string }
type Fallback = { explanation: string; products: Pick[] }

/** Curated picks per action: well-known, long-running products where we are sure of the exact name (their
 * Amazon search resolves), otherwise a product type. Nobody paid for placement. */
export const FALLBACK: Record<string, Fallback> = {
  skincare: { explanation: 'A basic cleanser, moisturiser and daily SPF is the routine dermatologists agree on.',
    products: [
      { name: 'CeraVe AM Facial Moisturizing Lotion SPF 30', why: 'Moisturiser and daily SPF in one step.' },
      { name: 'CeraVe Hydrating Facial Cleanser', why: 'Cleans without stripping the skin barrier.' },
      { name: 'The Ordinary Retinol 0.2% in Squalane', why: 'A gentle first retinol that smooths texture over 8 to 12 weeks.' } ] },
  redness: { explanation: 'Niacinamide and azelaic acid calm visible redness; a green primer hides it instantly.',
    products: [
      { name: 'The Ordinary Niacinamide 10% + Zinc 1%', why: 'Reduces redness and evens tone.' },
      { name: 'Green colour-correcting primer', why: 'Neutralises redness on the spot.', query: 'green color correcting primer redness' } ] },
  undereye: { explanation: 'Cooling, caffeine and a peach corrector brighten dark circles.',
    products: [
      { name: 'The Ordinary Caffeine Solution 5% + EGCG', why: 'Reduces puffiness and shadows over a few weeks.' },
      { name: 'Peach colour-corrector concealer', why: 'Cancels blue-purple shadows.', query: 'peach color corrector under eye dark circles' } ] },
  glow: { explanation: 'A gradual self-tanner warms skin tone without UV damage.',
    products: [
      { name: 'Jergens Natural Glow Face Daily Moisturizer SPF 20', why: 'Builds a natural glow over a few days.' },
      { name: 'Matte bronzer', why: 'Instant warmth for photos.', query: 'matte bronzer powder natural' } ] },
  jaw: { explanation: 'A soft contour under the jawbone deepens the jaw shadow.',
    products: [
      { name: 'Cream contour stick', why: 'Easy to blend along the jawline.', query: 'cream contour stick' },
      { name: 'Angled contour brush', why: 'Gives a soft, blended line.', query: 'angled contour brush' } ] },
  cheeks: { explanation: 'Contour under the cheekbone adds definition.',
    products: [ { name: 'Cream contour stick', why: 'Blendable shadow under the cheekbone.', query: 'cream contour stick' } ] },
  brows: { explanation: 'Darker, more defined brows frame the eyes; this tested well on most faces.',
    products: [
      { name: 'e.l.f. Wow Brow', why: 'Tinted gel that darkens and sets brows in one step.' },
      { name: 'Micro brow pencil', why: 'Hair-like strokes to fill thin areas.', query: 'micro eyebrow pencil' } ] },
  lashes: { explanation: 'A defined lash line makes the eyes read stronger.',
    products: [
      { name: 'Maybelline Lash Sensational Mascara', why: 'Defines and lengthens lashes quickly.' },
      { name: 'Waterproof gel eyeliner pencil', why: 'For tightlining the upper lash line.', query: 'waterproof gel eyeliner pencil black brown' } ] },
  lips: { explanation: 'A tinted balm adds definition and colour to the lips.',
    products: [ { name: "Burt's Bees Tinted Lip Balm", why: 'Subtle colour with moisture.' } ] },
  facialhair: { explanation: 'Even, well-kept facial hair adds definition to the lower face.',
    products: [ { name: 'Philips Norelco Multigroom', why: 'Adjustable guards keep stubble at an even length.' } ] },
  hair: { explanation: 'Texture and volume on top with tidy sides suits most faces.',
    products: [
      { name: 'Hanz de Fuko Claymation', why: 'Matte hold with texture and no shine.' },
      { name: 'Sea salt texturising spray', why: 'Adds volume before styling.', query: 'sea salt texturizing spray' } ] },
  eyes: { explanation: 'Sleep, hydration and lubricating drops brighten the whites of the eyes.',
    products: [ { name: 'Preservative-free lubricating eye drops', why: 'Relieves dryness and redness from screens.', query: 'preservative free lubricating eye drops' } ] },
  lean: { explanation: 'A cold roll in the morning drains overnight puffiness; cutting back on salt and alcohol and drinking more water keep it down.',
    products: [
      { name: 'Stainless steel facial ice roller', why: 'Stays cold for minutes and de-puffs the face and jaw in the morning.', query: 'stainless steel ice roller face' },
      { name: 'Large reusable water bottle', why: 'Makes hitting your water target easy.', query: 'large reusable water bottle with time markers' } ] },
  expression: { explanation: 'A relaxed forehead and a slight natural smile look great in photos. Nothing to buy here.', products: [] },
  // Spotted in the photo (src/consult/detect.ts)
  eyered: { explanation: 'Lumify clears red eyes within minutes; keep it for photos and events.',
    products: [ { name: 'Lumify Redness Reliever Eye Drops', why: 'Low-dose brimonidine whitens red eyes in about a minute, no prescription.' } ] },
  eyeyellow: { explanation: 'UV-blocking sunglasses protect the whites of your eyes from the sun damage that yellows them.',
    products: [ { name: 'UV400 polarized sunglasses', why: 'Blocks 100% of UVA and UVB.', query: 'uv400 polarized sunglasses' } ] },
  shine: { explanation: 'Blotting sheets lift shine in seconds without disturbing your skin.',
    products: [ { name: 'Clean & Clear Oil Absorbing Sheets', why: 'Lifts shine in seconds, no powder needed.' } ] },
  spots: { explanation: 'Tranexamic acid fades dark spots over a couple of months; SPF keeps them away.',
    products: [ { name: 'Tranexamic acid serum for dark spots', why: 'Evens tone gently, suitable for daily use.', query: 'tranexamic acid serum dark spots' } ] },
  unibrow: { explanation: 'Precise tweezers make clearing between the brows quick and tidy.',
    products: [ { name: 'Tweezerman Slant Tweezer', why: 'Grips even short hairs precisely.' } ] },
  puffy: { explanation: 'Cold caffeine patches reduce morning puffiness in minutes.',
    products: [ { name: 'Caffeine hydrogel under-eye patches', why: 'Cooling and depuffing in 10 minutes.', query: 'caffeine under eye patches hydrogel depuffing' } ] },
  // Beyond the face (src/consult/beyond.ts)
  lifts: { explanation: 'Hidden lift insoles add an inch or more that nobody can see.',
    products: [ { name: 'Hidden height-increasing gel insoles', why: 'Adjustable layers, so you can start at 1 inch.', query: 'height increase insoles invisible gel adjustable' } ] },
  shoulders: { explanation: 'Lateral raises and presses widen your shoulders; adjustable dumbbells let you add weight as you progress.',
    products: [ { name: 'Adjustable dumbbell set', why: 'Covers every weight you need for raises and presses at home.', query: 'adjustable dumbbells pair' } ] },
  jacket: { explanation: 'A structured shoulder widens your frame the moment you put it on.',
    products: [ { name: "Men's slim-fit blazer with structured shoulders", why: 'Padded shoulders and a fitted waist build a V-shape.', query: 'mens slim fit blazer structured shoulders' } ] },
  recomp: { explanation: 'Weighing food for a few weeks makes it easy to hit your protein and calorie targets.',
    products: [ { name: 'Digital kitchen food scale', why: 'Accurate to the gram, so portions stop being guesswork.', query: 'digital kitchen food scale grams' } ] },
  neck: { explanation: 'A neck harness lets you train your neck safely and progressively.',
    products: [ { name: 'Neck training harness', why: 'Adjustable, padded, and takes plates or a dumbbell.', query: 'neck harness training adjustable' } ] },
  hairloss: { explanation: 'Over-the-counter 5% minoxidil keeps and regrows hair for many people; a ketoconazole shampoo supports it. See a dermatologist for prescription options.',
    products: [
      { name: "Women's Rogaine 5% Minoxidil Foam", why: 'The over-the-counter treatment proven to keep and regrow hair.' },
      { name: 'Nizoral A-D Anti-Dandruff Shampoo (1% ketoconazole)', why: 'Calms the scalp and supports hair growth when used 2–3 times a week.' } ] },
  teeth: { explanation: 'Enamel-safe whitening strips brighten your smile in about two weeks.',
    products: [ { name: 'Crest 3D Whitestrips', why: 'Enamel-safe and dentist-recommended for at-home whitening.' } ] },
  trimmer: { explanation: 'A small trimmer keeps nose, ear and brow hair tidy in two minutes a week.',
    products: [ { name: 'Panasonic ER-GN30 Nose and Ear Hair Trimmer', why: 'Wet/dry and painless, with a vortex that pulls hair in.' } ] },
}

/** The right kind of product for each step (and gender): Gemini picks the specific product within this type,
 * so it can't improvise something that doesn't address the step (a tinted moisturiser for puffiness). */
export const PRODUCT_TYPE: Record<string, { F: string; M: string }> = {
  skincare: { F: 'a daily facial moisturiser with broad-spectrum SPF 30+ suited to her skin',
    M: 'a daily facial moisturiser with broad-spectrum SPF 30+ (matte, non-greasy, no white cast)' },
  redness: { F: 'a redness-calming serum or cream with azelaic acid or niacinamide (treats the cause, fragrance-free)',
    M: 'a redness-calming serum or moisturiser with azelaic acid or niacinamide (treats the cause, fragrance-free)' },
  undereye: { F: 'a caffeine eye serum or eye cream for dark circles and puffiness',
    M: 'a caffeine eye serum or eye cream for dark circles and puffiness (fast-absorbing, no tint)' },
  glow: { F: 'a gradual self-tanning face lotion or drops', M: 'a gradual self-tanning face moisturiser for men or face tanning drops' },
  jaw: { F: 'a cool-toned matte cream contour stick', M: 'a cool-toned matte contour powder or stick, sheer enough to be undetectable' },
  cheeks: { F: 'a cool-toned matte cream contour stick', M: 'a cool-toned matte contour powder or stick, sheer enough to be undetectable' },
  lean: { F: 'a stainless-steel facial ice roller for morning de-puffing', M: 'a stainless-steel facial ice roller for morning de-puffing' },
  brows: { F: 'a tinted brow gel or fibre gel one shade darker than her hair', M: 'a tinted or clear brow gel for men, natural finish' },
  lashes: { F: 'a lengthening, defining mascara', M: 'a clear or brown-black lash-and-brow gel made for use on lashes (no mascara look)' },
  lips: { F: 'a tinted lip balm with SPF', M: 'an untinted SPF lip balm' },
  facialhair: { F: '', M: 'an electric beard trimmer with fine length settings (1-5 mm) for even stubble and a clean neckline' },
  hair: { F: 'a texturising or volumising spray', M: 'a matte styling clay or texture paste' },
  eyes: { F: 'preservative-free lubricating eye drops (artificial tears)', M: 'preservative-free lubricating eye drops (artificial tears)' },
  expression: { F: '', M: '' },
  eyered: { F: 'Lumify (brimonidine 0.025%) redness reliever eye drops', M: 'Lumify (brimonidine 0.025%) redness reliever eye drops' },
  eyeyellow: { F: 'UV400 sunglasses', M: 'UV400 polarized sunglasses for men' },
  shine: { F: 'a mattifying primer or oil-absorbing blotting sheets', M: 'a mattifying oil-control daily moisturiser for men' },
  spots: { F: 'a tranexamic acid or vitamin C serum for dark spots', M: 'a tranexamic acid or vitamin C serum for dark spots' },
  unibrow: { F: 'precision slant tweezers', M: 'a precision eyebrow trimmer' },
  puffy: { F: 'cooling caffeine under-eye patches', M: 'cooling caffeine under-eye patches or a caffeine eye roller' },
  lifts: { F: 'hidden height-increasing insoles', M: 'hidden height-increasing gel insoles for men, adjustable 1-1.5 inches' },
  shoulders: { F: 'a pair of adjustable dumbbells or a resistance band set', M: 'a pair of adjustable dumbbells (or a resistance band set) for lateral raises and presses' },
  jacket: { F: "a women's blazer with structured shoulders", M: "a men's slim-fit blazer or overshirt with structured, lightly padded shoulders" },
  recomp: { F: 'a digital kitchen food scale', M: 'a digital kitchen food scale' },
  neck: { F: '', M: 'an adjustable neck training harness' },
  hairloss: { F: "over-the-counter 5% minoxidil foam for women", M: 'over-the-counter 5% minoxidil foam for men' },
  teeth: { F: 'enamel-safe teeth whitening strips', M: 'enamel-safe teeth whitening strips' },
  trimmer: { F: 'a nose and ear hair trimmer', M: 'a nose and ear hair trimmer' },
}

/** For men: the same effect with products that don't read as makeup (tinted SPF over primer, clear gels,
 * bronzer over contour sticks, a lash tint over mascara). */
export const FALLBACK_M: Record<string, Fallback> = {
  hairloss: { explanation: 'Over-the-counter 5% minoxidil keeps and regrows hair for many men; a ketoconazole shampoo supports it. See a dermatologist for prescription options.',
    products: [
      { name: 'Kirkland Signature Minoxidil 5% Foam for Men', why: 'The over-the-counter treatment proven to keep and regrow hair.' },
      { name: 'Nizoral A-D Anti-Dandruff Shampoo (1% ketoconazole)', why: 'Calms the scalp and supports hair growth when used 2–3 times a week.' } ] },
  redness: { explanation: 'Niacinamide calms redness over a few weeks; a lightly tinted sunscreen evens it out today without looking like makeup.',
    products: [
      { name: 'The Ordinary Niacinamide 10% + Zinc 1%', why: 'Reduces redness and evens tone.' },
      { name: 'CeraVe Hydrating Mineral Sunscreen Sheer Tint SPF 30', why: 'A sheer tint that evens out redness while protecting your skin.' } ] },
  undereye: { explanation: 'Sleep, a cold rinse and a caffeine serum take the edge off dark circles; a concealer made for men hides the rest invisibly.',
    products: [
      { name: 'The Ordinary Caffeine Solution 5% + EGCG', why: 'Reduces puffiness and shadows over a few weeks.' },
      { name: 'Stryx Concealer for Men', why: 'A twist-up stick you tap in with a finger; undetectable once blended.' } ] },
  glow: { explanation: 'A bronzing moisturiser warms your skin tone gradually, without UV damage.',
    products: [ { name: 'Jergens Natural Glow Face Daily Moisturizer SPF 20', why: 'Builds a natural glow over a few days while it moisturises.' } ] },
  jaw: { explanation: 'A light dusting of matte bronzer under the jawbone deepens the jaw shadow; nobody will notice the product, only the definition.',
    products: [
      { name: 'Matte bronzer', why: 'No shimmer, so it reads as natural shadow.', query: 'matte bronzer powder no shimmer' },
      { name: 'Kabuki brush', why: 'Blends it so there is no visible line.', query: 'kabuki makeup brush' } ] },
  cheeks: { explanation: 'A light dusting of matte bronzer below the cheekbone adds definition without looking made up.',
    products: [ { name: 'Matte bronzer', why: 'No shimmer, so it reads as natural shadow.', query: 'matte bronzer powder no shimmer' } ] },
  brows: { explanation: 'Darker, tidier brows frame the eyes; a tinted gel does it in seconds and looks natural.',
    products: [
      { name: 'Benefit Gimme Brow+', why: 'Tiny fibres add fullness and darken brows, with no drawn-on look.' },
      { name: 'Anastasia Beverly Hills Clear Brow Gel', why: 'Keeps brows groomed in place all day.' } ] },
  lashes: { explanation: 'Darker lashes make the eyes look more defined, with no visible makeup.',
    products: [
      { name: 'Clear lash and brow gel', why: 'Separates and defines lashes invisibly.', query: 'clear mascara brow gel' } ] },
  lips: { explanation: 'Smooth, moisturised lips look healthier and better defined.',
    products: [
      { name: 'Aquaphor Lip Repair', why: 'Fixes dry, flaky lips overnight.' },
      { name: 'Sun Bum SPF 30 Lip Balm', why: 'Keeps lips from drying and burning outdoors.' } ] },
}

/** From 45: richer, gentler skincare built for mature skin. */
const FALLBACK_MATURE: Record<string, Fallback> = {
  skincare: { explanation: 'A gentle cleanser, a rich moisturiser, daily SPF and a retinol made for mature skin keep it smooth and even.',
    products: [
      { name: 'Olay Regenerist Micro-Sculpting Cream', why: 'Rich hydration with peptides that firms and plumps.' },
      { name: 'CeraVe Hydrating Facial Cleanser', why: 'Cleans without stripping the skin barrier.' },
      { name: 'CeraVe Skin Renewing Retinol Serum', why: 'An encapsulated retinol that smooths lines with less irritation.' } ] },
}

const isMature = (age?: AgeBand) => age === '45-54' || age === '55-64' || age === '65+'

/** The curated picks for this action, gender and age. */
export function fallbackFor(id: string, sex: 'M' | 'F', age?: AgeBand): Fallback | undefined {
  return (isMature(age) ? FALLBACK_MATURE[id] : undefined) ?? (sex === 'M' ? FALLBACK_M[id] : undefined) ?? FALLBACK[id]
}

export function amazonUrl(query: string, tag?: string): string {
  const q = encodeURIComponent(query.trim().slice(0, 120))
  const t = tag && /^[A-Za-z0-9-]{3,40}$/.test(tag) ? `&tag=${tag}` : ''
  return `https://www.amazon.com/s?k=${q}${t}`
}

/** Brands that aren't sold on amazon.com (store brands of other retailers, and retailer-exclusive lines). */
/** Products that must never be suggested for the eye area (dyes are unsafe near the eyes). */
const NOT_NEAR_EYES = /\b(dye|beard|moustache|mustache|just for men|hair colou?r)\b/i
const NOT_ON_AMAZON = /^(glossier|sephora collection|ulta beauty collection|rare beauty|fenty beauty)\b/i

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '')
/** Never let the model point people at drugs, supplements or anything medical. */
const BANNED = /\b(pill|supplement|ozempic|semaglutide|tirzepatide|injection|filler|botox|steroids?|sarms?|melanotan|dnp|peptide injection|finasteride|dutasteride|prescription|surgery|diet pill|fat burner|appetite suppressant|skin bleach|skin whitening|bonesmash\w*|mastic|jawline gum|jaw exerciser|minoxidil)\b/i
/** The hairline step may name over-the-counter minoxidil and point to prescription options; nothing else may. */
const banned = (text: string, id: string) => (id === 'hairloss' ? text.replace(/\b(minoxidil|prescription)\b/gi, '') : text).match(BANNED) !== null

export function curated(req: ShopRequest, tag?: string): ShopResponse {
  return {
    source: 'curated', tagged: !!tag, disclosure: DISCLOSURE,
    actions: req.items.flatMap((it) => {
      const f = fallbackFor(it.id, req.sex, req.age)
      return f ? [{ id: it.id, explanation: f.explanation,
        products: f.products.slice(0, 1).map((p) => ({ name: p.name, why: p.why, query: p.query ?? p.name, url: amazonUrl(p.query ?? p.name, tag) })) }] : []
    }),
  }
}

/** Validate Gemini's JSON against the request: known ids only, bounded lengths, safe products. Anything
 * missing or rejected falls back to the curated pick for that action. */
export function validate(raw: unknown, req: ShopRequest, tag?: string, searchSuggestions?: string): ShopResponse {
  const base = curated(req, tag)
  const list = (raw as { actions?: unknown })?.actions
  if (!Array.isArray(list)) return base
  const byId = new Map<string, ShopAction>()
  for (const a of list as Record<string, unknown>[]) {
    const id = clip(a?.id, 40)
    if (!req.items.some((it) => it.id === id) || byId.has(id)) continue
    const explanation = clip(a.explanation, 320)
    const products = (Array.isArray(a.products) ? a.products : []).slice(0, 1)
      .map((p: Record<string, unknown>) => ({ name: clip(p?.name, 100), why: clip(p?.why, 160), query: clip(p?.query, 120) || clip(p?.name, 100) }))
      .filter((p) => p.name && p.query && !banned(`${p.name} ${p.query} ${p.why}`, id) && !NOT_ON_AMAZON.test(p.name)
        && !(['lashes', 'brows', 'undereye', 'unibrow', 'puffy', 'eyered'].includes(id) && NOT_NEAR_EYES.test(`${p.name} ${p.query}`)))
      .map((p) => ({ ...p, url: amazonUrl(p.query, tag) }))
    if (!explanation || banned(explanation, id)) continue
    byId.set(id, { id, explanation, products: products.length ? products : (base.actions.find((b) => b.id === id)?.products ?? []) })
  }
  if (!byId.size) return base
  const actions = req.items.map((it) => byId.get(it.id) ?? base.actions.find((b) => b.id === it.id)).filter((a): a is ShopAction => !!a)
  return { source: 'gemini', tagged: !!tag, disclosure: DISCLOSURE, actions,
    ...(searchSuggestions ? { searchSuggestions: searchSuggestions.slice(0, 40000) } : {}) }
}

export function parseRequest(body: unknown): ShopRequest | null {
  const b = body as Record<string, unknown>
  if (!b || (b.sex !== 'M' && b.sex !== 'F') || !Array.isArray(b.items)) return null
  const items = (b.items as Record<string, unknown>[]).slice(0, 20).map((it) => ({
    id: clip(it?.id, 40), title: clip(it?.title, 80),
    reasons: (Array.isArray(it?.reasons) ? it.reasons : []).slice(0, 3).map((r: Record<string, unknown>) => ({
      label: clip(r?.label, 60), you: clip(r?.you, 24) })),
  })).filter((it) => it.id in FALLBACK)
  const age = AGE_BANDS.find((a) => a === b.age)
  return items.length ? { sex: b.sex, ...(age ? { age } : {}), items } : null
}

/** What "smart" means for this person: products they would actually buy and use. */
function audience(sex: 'M' | 'F', age?: AgeBand): string[] {
  const who = sex === 'M' ? 'a man' : 'a woman'
  const lines = [`The person is ${who}${age ? ` aged ${age.replace('-', ' to ').replace('+', ' or older')}` : ''}.`]
  if (sex === 'M') lines.push(
    'Pick what a typical man would happily buy and use: products that give the effect without reading as makeup.',
    'Prefer a tinted moisturiser or tinted sunscreen over foundation or primer, a concealer stick made for men over',
    'colour correctors, matte bronzer over contour kits, clear or tinted brow gel, a lash tint or clear gel over',
    'mascara and eyeliner, and plain or SPF lip balm over coloured lip products. Products made for men are a plus.')
  else lines.push('Makeup is fine where it is the best tool, but favour easy, natural-looking, everyday products.')
  if (age === '18-24') lines.push('For this age: lightweight, oil-controlling, non-comedogenic, acne-friendly and budget-friendly.')
  else if (age === '25-34') lines.push('For this age: prevention first (daily SPF, antioxidants, a gentle starter retinol).')
  else if (age === '35-44') lines.push('For this age: retinol, vitamin C and hydration for early fine lines and uneven tone.')
  else if (age === '45-54') lines.push('For this age: products for mature skin: retinol or retinal, peptides, richer moisturisers, cream rather than powder.')
  else if (age === '55-64' || age === '65+') lines.push('For this age: gentle formulas for dry, thinner mature skin: ceramides, peptides, rich',
    'moisturisers, fragrance-free; cream products that do not settle into lines; avoid harsh acids and heavy powder.')
  return lines
}

export function buildPrompt(req: ShopRequest, search = true): string {
  const lines = req.items.map((it) => `- id=${it.id} "${it.title}"; based on: ` +
    (it.reasons.length ? it.reasons.map((r) => `${r.label} (${r.you})`).join('; ') : 'general care') +
    (PRODUCT_TYPE[it.id]?.[req.sex] ? `; product type: ${PRODUCT_TYPE[it.id][req.sex]}` : ''))
  return [
    'You are the shopping assistant inside Ascend Labs, a personalized grooming and skincare app. The app has',
    "measured the person's face on their own device and chose these non-surgical steps for them:", ...lines, '',
    ...audience(req.sex, req.age), '',
    'For EACH action id, write "explanation": 1-2 warm, concrete sentences on how this product type improves this',
    'step for them (say what it does, not vague praise). Frame everything as an upgrade. Never describe a flaw, weakness, deficit or gap, never compare them',
    'with other people, and never mention scores, ratings or attractiveness.',
    'Then pick exactly ONE product per id, the single best one for this person (a list "products" with one entry).',
    'It MUST be the product type given for that id: the best-reviewed, most effective product of that type.',
    'Body, style and grooming ids (lifts, shoulders, jacket, recomp, neck, hairloss, teeth, trimmer) are based on the',
    'person\'s height, build and hairline answers; pick for those.',
    'Never repurpose a product for a use it is not made for (no beard, moustache or hair dye on brows or lashes,',
    'nothing used in or near the eyes unless it is made and labelled for that).',
    'a SPECIFIC real product (brand and product name), with "name" (the exact',
    'product name as sold, brand first, including shade or variant if relevant), a one-sentence "why" on what it',
    'will do for them (same positive tone), and "query": the Amazon search that finds exactly that product',
    '(normally the brand and product name).',
    'Only pick products that amazon.com (US) sells through Amazon itself or the brand\'s official Amazon store. Skip',
    'Sephora- or Ulta-exclusive lines and brands sold only on their own website; prefer widely distributed brands.',
    ...(search ? [
      'Use Google Search to check that each product currently exists, is sold on amazon.com in the US, and is well',
      'reviewed (around 4 stars or better). Never invent a product; prefer widely available, long-running products',
      'from established brands at sensible prices.'] : [
      'Only name long-running, widely available products from established brands that you are certain exist.']),
    'Rules: over-the-counter cosmetics, skincare and grooming tools only. Never suggest medication, supplements,',
    'diet products, injections, fillers, hair-loss drugs, skin bleaching or surgery. For "expression", return an',
    'empty products list. Use only the ids given.',
    ...(search ? ['', 'First run Google searches to find and verify the products. Then answer in plain text: for each',
      'id, its explanation and its one product, with name, why and Amazon query.'] : []),
  ].join('\n')
}

const SCHEMA = {
  type: 'OBJECT', required: ['actions'],
  properties: { actions: { type: 'ARRAY', items: { type: 'OBJECT', required: ['id', 'explanation', 'products'],
    properties: {
      id: { type: 'STRING' }, explanation: { type: 'STRING' },
      products: { type: 'ARRAY', items: { type: 'OBJECT', required: ['name', 'why', 'query'],
        properties: { name: { type: 'STRING' }, why: { type: 'STRING' }, query: { type: 'STRING' } } } },
    } } } },
}

type Env = Record<string, string | undefined>
const env = (): Env => (globalThis as { process?: { env: Env } }).process?.env ?? {}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

/** Step 2: turn the searched, plain-text answer into the response JSON. */
export function buildStructurePrompt(req: ShopRequest, answer: string): string {
  return [
    'Convert these product recommendations into JSON. Copy the explanations, product names, "why" lines and Amazon',
    'queries faithfully; do not add, invent or change products. Use only these ids:',
    req.items.map((it) => it.id).join(', '), '', '---', answer.slice(0, 12000),
  ].join('\n')
}

export interface GeminiShop { raw: unknown; searchSuggestions?: string }

type Candidate = { content?: { parts?: { text?: string }[] }, groundingMetadata?: { searchEntryPoint?: { renderedContent?: string }; groundingChunks?: { web?: { uri?: string } }[] } }

async function generate(fetchFn: typeof fetch, key: string, model: string, body: unknown, ms: number): Promise<Candidate> {
  const res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body), signal: AbortSignal.timeout(ms),
  })
  if (!res.ok) throw new Error(`Gemini ${model} ${res.status}`)
  const c = (await res.json() as { candidates?: Candidate[] }).candidates?.[0]
  if (!c) throw new Error(`Gemini ${model}: no candidate`)
  return c
}
const textOf = (c: Candidate) => c.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
const structured = (prompt: string) => ({ contents: [{ role: 'user', parts: [{ text: prompt }] }],
  generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.2, maxOutputTokens: 2048 } })

/**
 * Ask Gemini for picks. With `searchModel`, that model first searches Google and answers in plain text, and
 * `model` structures the answer; without it, `model` answers from its own knowledge under the schema.
 */
export async function askGemini(req: ShopRequest, key: string, model: string, fetchFn: typeof fetch = fetch,
  searchModel?: string): Promise<GeminiShop> {
  if (!searchModel) return { raw: JSON.parse(textOf(await generate(fetchFn, key, model, structured(buildPrompt(req, false)), 12000))) }
  const found = await generate(fetchFn, key, searchModel, { contents: [{ role: 'user', parts: [{ text: buildPrompt(req, true) }] }],
    tools: [{ google_search: {} }], generationConfig: { temperature: 0.3, maxOutputTokens: 4096 } }, 35000)
  const answer = textOf(found)
  if (!answer.trim()) throw new Error('Gemini search: empty answer')
  const out = await generate(fetchFn, key, model, structured(buildStructurePrompt(req, answer)), 10000)
  return { raw: JSON.parse(textOf(out)), searchSuggestions: found.groundingMetadata?.searchEntryPoint?.renderedContent }
}

// ---- Product photos and Amazon verification for the shop picks ---------------------------------------
//
// 1. Amazon Creators API (the successor of PA-API 5; needs AMAZON_CREDENTIAL_ID / AMAZON_CREDENTIAL_SECRET,
//    issued in Associates Central > Tools > Creators API once the account has 10 qualifying sales in 30 days):
//    each pick is looked up in Amazon's catalog. Found: link to the real product page, with Amazon's photo.
//    Not found: the pick is dropped, because Amazon doesn't sell it.
// 2. Otherwise the photo comes from Open Beauty Facts, an open cosmetics database, when it has the product;
//    if not, each product gets a short Google search of its own (through Gemini); the photo comes from a
//    page that search returned (its og:image), but only when the page's title names the product, so a review
//    article or category page can't supply a wrong photo. (The big search's citations attach to sentences,
//    not products, and Gemini's own product-page URLs are mostly invented, so neither is used.)

export interface Enrichable { name: string; query: string; url: string; image?: string; verified?: boolean }
/** Gemini access for the per-product photo searches, cheapest model first. */
export interface PhotoSearch { key: string; models: string[] }
export interface CreatorsCreds { id: string; secret: string; tag: string; tokenUrl?: string }

const UA = 'Mozilla/5.0 (compatible; AscendLabs/1.0; +https://ascendlabs-app.vercel.app)'
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const STOP = new Set(['the', 'and', 'for', 'with', 'in', 'of', 'a', 'to', 'by', 'men', 'mens', 'women', 'oz', 'ml', 'fl', 'spf'])

/** Product-type words: a title of a different type (a cleanser for a moisturiser) is a different product. */
const TYPES = new Set(['cleanser', 'wash', 'moisturizer', 'moisturiser', 'lotion', 'cream', 'serum', 'gel', 'balm', 'sunscreen',
  'concealer', 'foundation', 'primer', 'mascara', 'pencil', 'liner', 'eyeliner', 'toner', 'mask', 'scrub', 'oil', 'spray', 'stick',
  'powder', 'bronzer', 'tint', 'roller', 'drops', 'trimmer', 'clay', 'pomade', 'shampoo', 'conditioner'])

/** How well `title` names the product (0 = not this product): the share of the name's distinctive words in
 * the title, if that's at least 80% (and at least two words) and the title isn't another type of product. */
export function matchScore(title: string, name: string): number {
  const tw = norm(title).split(' '), t = new Set(tw)
  const words = [...new Set(norm(name).split(' '))].filter((w) => w.length > 1 && !STOP.has(w))
  if (!words.length) return 0
  const hit = words.filter((w) => t.has(w)).length
  if (hit < Math.min(2, words.length) || hit / words.length < 0.8) return 0
  const nt = words.filter((w) => TYPES.has(w)), tt = tw.filter((w) => TYPES.has(w))
  return nt.some((w) => !t.has(w)) && tt.some((w) => !nt.includes(w)) ? 0 : hit / words.length
}
export const namesProduct = (title: string, name: string) => matchScore(title, name) > 0

/** The product's front photo from Open Beauty Facts (an open cosmetics database; photos CC BY-SA). */
export async function openBeautyPhoto(name: string, f: typeof fetch, ms: number): Promise<string | null> {
  const q = new URLSearchParams({ search_terms: name, json: '1', page_size: '5', fields: 'product_name,brands,image_front_url' })
  try {
    const res = await f(`https://world.openbeautyfacts.org/cgi/search.pl?${q}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(ms) })
    if (!res.ok) return null
    const items = ((await res.json()) as { products?: { product_name?: string; brands?: string; image_front_url?: string }[] }).products ?? []
    let best: string | null = null, top = 0
    for (const it of items) {
      const sc = it.image_front_url?.startsWith('https://') ? matchScore(`${it.brands ?? ''} ${it.product_name ?? ''}`, name) : 0
      if (sc > top) { top = sc; best = it.image_front_url! }
    }
    return best
  } catch { return null }
}

/** Pages a short Google search (via Gemini) finds for this product. */
export async function pagesFor(name: string, g: PhotoSearch, model: string, f: typeof fetch, ms: number): Promise<string[]> {
  const res = await f(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': g.key }, signal: AbortSignal.timeout(ms),
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: `Search Google for the official product page of "${name}". Reply with just the product's full name.` }] }],
      tools: [{ google_search: {} }], generationConfig: { temperature: 0, maxOutputTokens: 256 } }),
  })
  if (!res.ok) return []
  const c = ((await res.json()) as { candidates?: Candidate[] }).candidates?.[0]
  return (c?.groundingMetadata?.groundingChunks ?? []).map((x) => x.web?.uri).filter((u): u is string => !!u).slice(0, 4)
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x2F;/gi, '/')
const attr = (tag: string, name: string) => decode(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'is').exec(tag)?.[2] ?? '')

/** The page's share image and title. */
export function pageMeta(html: string, base: string): { image: string | null; title: string } {
  const meta: Record<string, string> = {}
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = (attr(tag, 'property') || attr(tag, 'name')).toLowerCase()
    const content = attr(tag, 'content')
    if (key && content && !(key in meta)) meta[key] = content
  }
  const raw = meta['og:image:secure_url'] ?? meta['og:image'] ?? meta['twitter:image'] ?? meta['twitter:image:src']
  let image: string | null = null
  try { if (raw) { const u = new URL(raw, base); if (u.protocol === 'https:') image = u.href } } catch { /* bad URL */ }
  const title = meta['og:title'] ?? decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '')
  return { image, title: title.trim() }
}

async function photoFromPage(uri: string, name: string, f: typeof fetch, ms: number): Promise<string | null> {
  try {
    const res = await f(uri, { redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(ms) })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null
    const { image, title } = pageMeta((await res.text()).slice(0, 400_000), res.url || uri)
    return image && namesProduct(title, name) ? image : null
  } catch { return null }
}

// ---- Amazon Creators API -------------------------------------------------------------------------------

const CREATORS = 'https://creatorsapi.amazon/catalog/v1'
const MARKETPLACE = 'www.amazon.com'
let token: { key: string; value: string; until: number } | null = null

async function creatorsToken(c: CreatorsCreds, f: typeof fetch): Promise<string> {
  if (token && token.key === c.id && Date.now() < token.until) return token.value
  const res = await f(c.tokenUrl || 'https://api.amazon.com/auth/o2/token', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: c.id, client_secret: c.secret, scope: 'creatorsapi::default' }),
  })
  if (!res.ok) throw new Error(`Creators token ${res.status}`)
  const d = await res.json() as { access_token?: string; expires_in?: number }
  if (!d.access_token) throw new Error('Creators token: none returned')
  token = { key: c.id, value: d.access_token, until: Date.now() + ((d.expires_in ?? 3600) - 120) * 1000 }
  return token.value
}

interface CreatorsItem {
  asin?: string; detailPageURL?: string
  itemInfo?: { title?: { displayValue?: string } }
  images?: { primary?: { medium?: { url?: string; URL?: string }; large?: { url?: string; URL?: string } } }
}

/** The Amazon listing for this product, or null when Amazon doesn't carry it. Throws when the check failed. */
export async function amazonLookup(name: string, query: string, c: CreatorsCreds, f: typeof fetch = fetch):
  Promise<{ url: string; image?: string } | null> {
  const res = await f(`${CREATORS}/searchItems`, {
    method: 'POST', signal: AbortSignal.timeout(5000),
    headers: { authorization: `Bearer ${await creatorsToken(c, f)}`, 'content-type': 'application/json', 'x-marketplace': MARKETPLACE },
    body: JSON.stringify({ keywords: query, searchIndex: 'All', itemCount: 3, partnerTag: c.tag, marketplace: MARKETPLACE,
      resources: ['itemInfo.title', 'images.primary.medium', 'images.primary.large'] }),
  })
  if (!res.ok) throw new Error(`Creators searchItems ${res.status}`)
  const items = ((await res.json()) as { searchResult?: { items?: CreatorsItem[] } }).searchResult?.items ?? []
  const hit = items.find((it) => it.detailPageURL?.startsWith('https://') && namesProduct(it.itemInfo?.title?.displayValue ?? '', name))
  if (!hit) return null
  const img = hit.images?.primary?.large ?? hit.images?.primary?.medium
  return { url: hit.detailPageURL!, image: img?.url ?? img?.URL }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Add photos (and, with Creators API credentials, verified Amazon links) to the products in place, finishing
 * by `deadline` (ms epoch). Returns the products Amazon doesn't sell, for the caller to drop.
 */
export async function enrich(products: Enrichable[], opts: { photos?: PhotoSearch; creds?: CreatorsCreds; deadline: number; fetch?: typeof fetch }):
  Promise<Set<Enrichable>> {
  const f = opts.fetch ?? fetch
  const left = () => opts.deadline - Date.now()
  const missing = new Set<Enrichable>()
  if (opts.creds) {
    // New accounts get 1 request per second, so these go one at a time.
    for (const p of products) {
      if (left() < 6000) break
      const t = Date.now()
      try {
        const hit = await amazonLookup(p.name, p.query, opts.creds, f)
        if (hit) Object.assign(p, { url: hit.url, image: hit.image ?? p.image, verified: true })
        else missing.add(p)
      } catch (e) { console.warn('creators api:', (e as Error).message); break }
      await sleep(Math.max(0, 1050 - (Date.now() - t)))
    }
  }
  // Each product: Open Beauty Facts, then a quick search on the cheap model, then once more on the stronger one.
  const g = opts.photos
  if (g) {
    await Promise.all(products.filter((p) => !p.image && !missing.has(p)).map(async (p) => {
      const open = left() > 3000 ? await openBeautyPhoto(p.name, f, Math.min(6000, left() - 1500)) : null
      if (open) { p.image = open; return }
      for (const model of g.models) {
        const ms = Math.min(15000, left() - 1500)
        if (ms < 3000) return
        try {
          const pages = await pagesFor(p.name, g, model, f, ms)
          const found = await Promise.all(pages.map((uri) => photoFromPage(uri, p.name, f, Math.min(5000, left() - 500))))
          const img = found.find((x) => x)
          if (img) { p.image = img; return }
        } catch { /* timed out: try the next model if there's time */ }
      }
    }))
  }
  return missing
}

/** Add photos and Amazon checks; drop products Amazon doesn't sell (refilling an emptied step with the curated
 * picks, which are then checked too). */
export async function finish(res: ShopResponse, req: ShopRequest, opts: { photos?: PhotoSearch; creds?: CreatorsCreds; deadline: number;
  fetch?: typeof fetch; tag?: string }): Promise<ShopResponse> {
  const all = () => res.actions.flatMap((a) => a.products)
  const drop = await enrich(all(), opts)
  if (!drop.size) return res
  const base = curated(req, opts.tag)
  const refilled: ShopProduct[] = []
  for (const a of res.actions) {
    const had = a.products.length
    a.products = a.products.filter((p) => !drop.has(p))
    if (had && !a.products.length) {
      a.products = (base.actions.find((b) => b.id === a.id)?.products ?? []).map((p) => ({ ...p }))
      refilled.push(...a.products)
    }
  }
  if (refilled.length) {
    const again = await enrich(refilled, opts)
    for (const a of res.actions) a.products = a.products.filter((p) => !again.has(p))
  }
  return res
}

export async function POST(request: Request): Promise<Response> {
  const t0 = Date.now()
  let body: unknown
  try { body = await request.json() } catch { return json({ error: 'bad json' }, 400) }
  const req = parseRequest(body)
  if (!req) return json({ error: 'bad request' }, 400)
  const e = env()
  const { GEMINI_API_KEY: key, GEMINI_MODEL: model, GEMINI_SEARCH_MODEL: searchModel, AMAZON_ASSOC_TAG: tag } = e
  const creds: CreatorsCreds | undefined = e.AMAZON_CREDENTIAL_ID && e.AMAZON_CREDENTIAL_SECRET && tag
    ? { id: e.AMAZON_CREDENTIAL_ID, secret: e.AMAZON_CREDENTIAL_SECRET, tag, tokenUrl: e.AMAZON_TOKEN_URL } : undefined
  const deadline = t0 + 55000  // the function may run 60 s (vercel.json)
  // The full model rarely runs a search for these one-line prompts, so only the lite one is used.
  const photos: PhotoSearch | undefined = key ? { key, models: [model || DEFAULT_MODEL] } : undefined
  if (!key) return json(await finish(curated(req, tag), req, { creds, deadline, tag }))
  for (const search of [true, false]) {
    try {
      const out = await askGemini(req, key, model || DEFAULT_MODEL, fetch, search ? searchModel || DEFAULT_SEARCH_MODEL : undefined)
      return json(await finish(validate(out.raw, req, tag, out.searchSuggestions), req, { photos, creds, deadline, tag }))
    } catch (err) {
      console.error(`shop-plan: gemini (${search ? 'with search' : 'schema'}) failed:`, (err as Error).message)
    }
  }
  return json(await finish(curated(req, tag), req, { photos, creds, deadline, tag }))
}
