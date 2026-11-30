// POST /api/preview: an AI "after" photo of the person's own routine. A Vercel serverless function.
//
// The browser sends a downscaled JPEG of the photo and the ids of the routine steps. Gemini's image model
// is asked to apply ONLY those cosmetic and grooming steps, subtly, and to leave the face itself alone. The
// browser then re-measures the result with the on-device landmarker and refuses to show it if the face
// shape moved (see consult/preview.ts), so the preview can't promise more than the routine delivers.
// Nothing is stored. Env: GEMINI_API_KEY (required), GEMINI_IMAGE_MODEL (optional, default below).

export const DEFAULT_IMAGE_MODEL = 'gemini-3.1-flash-image'

/** What each step may visibly change. Steps not listed here (weight loss, expression) are never previewed. */
export const PREVIEW_STEPS: Record<string, string> = {
  skincare: 'slightly smoother, more even skin texture and tone (keep pores, freckles and natural skin detail)',
  redness: 'slightly less visible redness on the cheeks and nose',
  undereye: 'slightly brighter under-eye area with less visible dark circles',
  glow: 'a slightly warmer, healthier skin tone, as from a gradual self-tanner (same ethnicity and undertone)',
  jaw: 'a soft, blended contour shadow just under the jawbone, as from bronzer',
  cheeks: 'a soft, blended contour shadow just under the cheekbones, as from bronzer',
  brows: 'eyebrows filled in with a brow pencil or tinted gel: a little darker and fuller, same shape and position',
  lashes: 'a subtly defined upper lash line, as from tightlining and mascara',
  lips: 'a natural tinted lip balm one shade deeper than the natural lip colour, same lip shape and size',
  stubble: 'even, short 3-5 mm stubble with a clean neckline',
  shave: 'a clean shave',
  hair: 'a tidier haircut with a little more volume and texture on top, same hair colour and length range',
  eyes: 'slightly brighter, clearer whites of the eyes',
}

/** For men, the version of a step that matches their routine (no lip colour or eyeliner). */
export const PREVIEW_STEPS_M: Record<string, string> = {
  lips: 'smooth, moisturised lips in their natural colour (no lip colour)',
  lashes: 'very slightly darker lash colour only: same natural male lash length, thickness and curl (no eyeliner or mascara look)',
  jaw: 'a very subtle matte bronzer shadow just under the jawbone, invisible as makeup',
  cheeks: 'a very subtle matte bronzer shadow just under the cheekbones, invisible as makeup',
}

export interface PreviewRequest { image: string; steps: string[]; sex?: 'M' | 'F' }
export interface PreviewResponse { image: string }

const MAX_IMAGE = 3_000_000 // characters of base64, ~2.2 MB; the browser sends ~768 px JPEGs (~100 KB)

export function parsePreview(body: unknown): PreviewRequest | null {
  const b = body as Record<string, unknown>
  if (!b || typeof b.image !== 'string' || !Array.isArray(b.steps)) return null
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(b.image)
  if (!m || m[1].length > MAX_IMAGE) return null
  const steps = [...new Set(b.steps.filter((s): s is string => typeof s === 'string' && s in PREVIEW_STEPS))].slice(0, 8)
  const sex = b.sex === 'M' || b.sex === 'F' ? b.sex : undefined
  return steps.length ? { image: b.image, steps, ...(sex ? { sex } : {}) } : null
}

export function buildPreviewPrompt(steps: string[], sex?: 'M' | 'F'): string {
  return [
    'Edit this photo to show how this same person would look after a simple grooming and skincare routine.',
    'Apply ONLY these changes, subtly and realistically, as they would look in real life after the routine:',
    ...steps.map((s) => `- ${(sex === 'M' && PREVIEW_STEPS_M[s]) || PREVIEW_STEPS[s]}`), '',
    ...(sex === 'M' ? ['This person is a man. He should look naturally well groomed and masculine: no visible makeup, and do not',
      'lengthen, thicken, curl or volumise his eyelashes.', ''] : ['This person is a woman.', '']),
    'Do NOT change anything else. Keep exactly the same face shape, bone structure, jaw, chin, nose, eyes, eye',
    'colour, lips shape, face width, body weight, age, ethnicity and skin colour (beyond the changes listed), and',
    'the same pose, head angle, expression, lighting, camera, background, clothing and image framing. Do not',
    'slim, reshape, enlarge or move any feature, do not add makeup that is not listed, and do not apply beauty',
    'filters or airbrushing. The person must be clearly recognisable as the same person in the same photo.',
  ].join('\n')
}

type Env = Record<string, string | undefined>
const env = (): Env => (globalThis as { process?: { env: Env } }).process?.env ?? {}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export async function askGeminiImage(req: PreviewRequest, key: string, model: string,
  fetchFn: typeof fetch = fetch): Promise<string> {
  const data = req.image.slice(req.image.indexOf(',') + 1)
  const res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: buildPreviewPrompt(req.steps, req.sex) }, { inline_data: { mime_type: 'image/jpeg', data } }] }],
      generationConfig: { responseModalities: ['IMAGE'] },
    }),
    signal: AbortSignal.timeout(60000),
  })
  if (!res.ok) throw new Error(`Gemini image ${res.status}`)
  type Part = { inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }
  const out = await res.json() as { candidates?: { content?: { parts?: Part[] } }[] }
  for (const p of out.candidates?.[0]?.content?.parts ?? []) {
    const d = p.inlineData ?? (p.inline_data && { mimeType: p.inline_data.mime_type, data: p.inline_data.data })
    if (d?.data && /^image\/(png|jpeg|webp)$/.test(d.mimeType ?? '')) return `data:${d.mimeType};base64,${d.data}`
  }
  throw new Error('Gemini image: no image in response')
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown
  try { body = await request.json() } catch { return json({ error: 'bad json' }, 400) }
  const req = parsePreview(body)
  if (!req) return json({ error: 'bad request' }, 400)
  const { GEMINI_API_KEY: key, GEMINI_IMAGE_MODEL: model } = env()
  if (!key) return json({ error: 'preview unavailable' }, 503)
  try {
    return json({ image: await askGeminiImage(req, key, model || DEFAULT_IMAGE_MODEL) } satisfies PreviewResponse)
  } catch (e) {
    console.error('preview: gemini failed:', (e as Error).message)
    return json({ error: 'preview failed' }, 502)
  }
}
