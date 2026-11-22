// POST /api/plan: "Shop this plan". A Vercel serverless function (Web Request/Response signature).
//
// The browser sends only the glow-up plan: action ids, titles and the person's measurements behind each
// action (numbers and labels). Never the photo, landmarks or any pixels. Gemini writes a short personal
// explanation for each action and picks specific product types; we turn each pick into an Amazon search
// link carrying the Associates tag. Without GEMINI_API_KEY, or when Gemini fails or returns junk, the
// curated FALLBACK picks are returned instead, so the feature always works.
//
// Env: GEMINI_API_KEY (optional), GEMINI_MODEL (default below), AMAZON_ASSOC_TAG (optional, e.g. name-20).
// This file is also imported by the browser (fallback picks + link builder), so it uses no Node APIs.

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite'
export const DISCLOSURE = 'As an Amazon Associate, MogScan earns from qualifying purchases.'

export interface ShopReason { label: string; you: string; target: string }
export interface ShopRequestItem { id: string; title: string; reasons: ShopReason[] }
export interface ShopRequest { sex: 'M' | 'F'; psl: number; items: ShopRequestItem[] }
export interface ShopProduct { name: string; why: string; query: string; url: string }
export interface ShopAction { id: string; explanation: string; products: ShopProduct[] }
export interface ShopResponse { source: 'gemini' | 'curated'; tagged: boolean; actions: ShopAction[]; disclosure: string }

/** Curated picks per action: generic product types, never specific brands (no paid placement). */
export const FALLBACK: Record<string, { explanation: string; products: { name: string; why: string; query: string }[] }> = {
  skincare: { explanation: 'A basic cleanser, moisturiser and daily SPF is the routine dermatologists agree on.',
    products: [
      { name: 'Gentle hydrating cleanser', why: 'Cleans without stripping the skin barrier.', query: 'gentle hydrating facial cleanser fragrance free' },
      { name: 'Broad-spectrum SPF 30+ moisturiser', why: 'Daily SPF prevents uneven tone and texture.', query: 'daily facial moisturizer spf 30 broad spectrum' },
      { name: 'Beginner retinol serum', why: 'Smooths texture over 8 to 12 weeks.', query: 'retinol serum beginner 0.25%' } ] },
  redness: { explanation: 'Niacinamide and azelaic acid calm visible redness; a green primer hides it instantly.',
    products: [
      { name: 'Niacinamide serum', why: 'Reduces redness and evens tone.', query: 'niacinamide 10% serum' },
      { name: 'Green colour-correcting primer', why: 'Neutralises redness on the spot.', query: 'green color correcting primer redness' } ] },
  undereye: { explanation: 'Cooling and a peach corrector brighten dark circles.',
    products: [
      { name: 'Peach colour-corrector concealer', why: 'Cancels blue-purple shadows.', query: 'peach color corrector under eye dark circles' },
      { name: 'Reusable cooling eye mask', why: 'Reduces morning puffiness.', query: 'cooling gel eye mask reusable' } ] },
  glow: { explanation: 'A gradual self-tanner warms skin tone without UV damage.',
    products: [
      { name: 'Gradual self-tanning face lotion', why: 'Builds a natural glow over a few days.', query: 'gradual self tanner face lotion' },
      { name: 'Matte bronzer', why: 'Instant warmth for photos.', query: 'matte bronzer powder natural' } ] },
  jaw: { explanation: 'A soft contour under the jawbone deepens the jaw shadow.',
    products: [
      { name: 'Cream contour stick', why: 'Easy to blend along the jawline.', query: 'cream contour stick' },
      { name: 'Angled contour brush', why: 'Gives a soft, blended line.', query: 'angled contour brush' } ] },
  cheeks: { explanation: 'Contour under the cheekbone adds definition.',
    products: [ { name: 'Cream contour stick', why: 'Blendable shadow under the cheekbone.', query: 'cream contour stick' } ] },
  brows: { explanation: 'Darker, more defined brows frame the eyes; this tested well on most faces.',
    products: [
      { name: 'Tinted brow gel', why: 'Darkens and sets brows in one step.', query: 'tinted eyebrow gel' },
      { name: 'Micro brow pencil', why: 'Hair-like strokes to fill thin areas.', query: 'micro eyebrow pencil' } ] },
  lashes: { explanation: 'A defined lash line makes the eyes read stronger.',
    products: [
      { name: 'Waterproof gel eyeliner pencil', why: 'For tightlining the upper lash line.', query: 'waterproof gel eyeliner pencil black brown' },
      { name: 'Lengthening mascara', why: 'Defines lashes quickly.', query: 'lengthening mascara' } ] },
  lips: { explanation: 'A tinted balm adds definition and colour to the lips.',
    products: [ { name: 'Tinted lip balm', why: 'Subtle colour with moisture.', query: 'tinted lip balm' } ] },
  facialhair: { explanation: 'Even, well-kept facial hair adds definition to the lower face.',
    products: [ { name: 'Adjustable beard trimmer', why: 'Keeps stubble at an even length.', query: 'adjustable beard trimmer stubble' } ] },
  hair: { explanation: 'Texture and volume on top with tidy sides suits most faces.',
    products: [
      { name: 'Matte styling clay', why: 'Holds texture without shine.', query: 'matte hair clay' },
      { name: 'Sea salt texturising spray', why: 'Adds volume before styling.', query: 'sea salt texturizing spray' } ] },
  eyes: { explanation: 'Sleep, hydration and lubricating drops brighten the whites of the eyes.',
    products: [ { name: 'Preservative-free lubricating eye drops', why: 'Relieves dryness and redness from screens.', query: 'preservative free lubricating eye drops' } ] },
  lean: { explanation: 'Less salt and alcohol and more water reduce facial puffiness within days.',
    products: [ { name: 'Large reusable water bottle', why: 'Makes hitting your water target easy.', query: 'large reusable water bottle with time markers' } ] },
  expression: { explanation: 'A relaxed forehead and a slight natural smile score better in photos. Nothing to buy here.', products: [] },
}

export function amazonUrl(query: string, tag?: string): string {
  const q = encodeURIComponent(query.trim().slice(0, 120))
  const t = tag && /^[A-Za-z0-9-]{3,40}$/.test(tag) ? `&tag=${tag}` : ''
  return `https://www.amazon.com/s?k=${q}${t}`
}

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '')
/** Never let the model point people at drugs, supplements or anything medical. */
const BANNED = /\b(pill|supplement|ozempic|semaglutide|tirzepatide|injection|filler|botox|steroid|minoxidil|finasteride|prescription|surgery|diet pill|fat burner|skin bleach|whitening)\b/i

export function curated(req: ShopRequest, tag?: string): ShopResponse {
  return {
    source: 'curated', tagged: !!tag, disclosure: DISCLOSURE,
    actions: req.items.filter((it) => it.id in FALLBACK).map((it) => ({
      id: it.id, explanation: FALLBACK[it.id].explanation,
      products: FALLBACK[it.id].products.map((p) => ({ ...p, url: amazonUrl(p.query, tag) })),
    })),
  }
}

/** Validate Gemini's JSON against the request: known ids only, bounded lengths, safe products. Anything
 * missing or rejected falls back to the curated pick for that action. */
export function validate(raw: unknown, req: ShopRequest, tag?: string): ShopResponse {
  const base = curated(req, tag)
  const list = (raw as { actions?: unknown })?.actions
  if (!Array.isArray(list)) return base
  const byId = new Map<string, ShopAction>()
  for (const a of list as Record<string, unknown>[]) {
    const id = clip(a?.id, 40)
    if (!req.items.some((it) => it.id === id) || byId.has(id)) continue
    const explanation = clip(a.explanation, 320)
    const products = (Array.isArray(a.products) ? a.products : []).slice(0, 3)
      .map((p: Record<string, unknown>) => ({ name: clip(p?.name, 80), why: clip(p?.why, 160), query: clip(p?.query, 120) }))
      .filter((p) => p.name && p.query && !BANNED.test(`${p.name} ${p.query} ${p.why}`))
      .map((p) => ({ ...p, url: amazonUrl(p.query, tag) }))
    if (!explanation || BANNED.test(explanation)) continue
    byId.set(id, { id, explanation, products: products.length ? products : (base.actions.find((b) => b.id === id)?.products ?? []) })
  }
  if (!byId.size) return base
  const actions = req.items.map((it) => byId.get(it.id) ?? base.actions.find((b) => b.id === it.id)).filter((a): a is ShopAction => !!a)
  return { source: 'gemini', tagged: !!tag, disclosure: DISCLOSURE, actions }
}

export function parseRequest(body: unknown): ShopRequest | null {
  const b = body as Record<string, unknown>
  if (!b || (b.sex !== 'M' && b.sex !== 'F') || typeof b.psl !== 'number' || !Array.isArray(b.items)) return null
  const items = (b.items as Record<string, unknown>[]).slice(0, 12).map((it) => ({
    id: clip(it?.id, 40), title: clip(it?.title, 80),
    reasons: (Array.isArray(it?.reasons) ? it.reasons : []).slice(0, 3).map((r: Record<string, unknown>) => ({
      label: clip(r?.label, 60), you: clip(r?.you, 24), target: clip(r?.target, 24) })),
  })).filter((it) => it.id in FALLBACK)
  return items.length ? { sex: b.sex, psl: Math.max(1, Math.min(8, b.psl)), items } : null
}

export function buildPrompt(req: ShopRequest): string {
  const lines = req.items.map((it) => `- id=${it.id} "${it.title}"; measurements: ` +
    (it.reasons.length ? it.reasons.map((r) => `${r.label} (you ${r.you}, top-rated ${r.target})`).join('; ') : 'none'))
  return [
    'You are the shopping assistant inside MogScan, a face-analysis app. The app has already measured the',
    `person (scored as ${req.sex === 'M' ? 'male' : 'female'}, PSL ${req.psl.toFixed(1)} on a 1-8 scale) and chose`,
    'these non-surgical glow-up actions from their measurements:', ...lines, '',
    'For EACH action id, write "explanation": 1-2 friendly, specific sentences that tie the action to their',
    'measurements (mention the numbers; no insults, no body shaming, no claims about attractiveness or worth).',
    'Then pick 1-3 "products": generic product TYPES available on Amazon (no brand names), each with a short',
    '"name", a one-sentence "why" tied to their measurements, and an Amazon search "query" (3-8 words) that',
    'would find a good, well-reviewed, in-stock option, including shade or finish hints when relevant.',
    'Rules: over-the-counter cosmetics, skincare and grooming tools only. Never suggest medication, supplements,',
    'diet products, injections, fillers, hair-loss drugs, skin bleaching or surgery. For "expression", return an',
    'empty products list. Use only the ids given.',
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

export async function askGemini(req: ShopRequest, key: string, model: string, fetchFn: typeof fetch = fetch): Promise<unknown> {
  const res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: buildPrompt(req) }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.4, maxOutputTokens: 2048 },
    }),
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok) throw new Error(`Gemini ${res.status}`)
  const data = await res.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  return JSON.parse(text)
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown
  try { body = await request.json() } catch { return json({ error: 'bad json' }, 400) }
  const req = parseRequest(body)
  if (!req) return json({ error: 'bad request' }, 400)
  const { GEMINI_API_KEY: key, GEMINI_MODEL: model, AMAZON_ASSOC_TAG: tag } = env()
  if (!key) return json(curated(req, tag))
  try {
    return json(validate(await askGemini(req, key, model || DEFAULT_MODEL), req, tag))
  } catch (e) {
    console.error('shop-plan: gemini failed, using curated picks:', (e as Error).message)
    return json(curated(req, tag))
  }
}
