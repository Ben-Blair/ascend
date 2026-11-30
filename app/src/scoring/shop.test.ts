import { describe, expect, it } from 'vitest'
import { amazonUrl, askGemini, buildPrompt, buildStructurePrompt, curated, parseRequest, POST, validate, type ShopRequest } from '../../api/plan'

const req: ShopRequest = { sex: 'F', items: [
  { id: 'brows', title: 'Fill in your brows', reasons: [{ label: 'Brow contrast', you: '0.12' }] },
  { id: 'skincare', title: 'Start a simple skincare routine', reasons: [] },
] }

describe('shop plan', () => {
  it('builds Amazon links with and without a tag', () => {
    expect(amazonUrl('tinted brow gel', 'mogscan-20')).toBe('https://www.amazon.com/s?k=tinted%20brow%20gel&tag=mogscan-20')
    expect(amazonUrl('tinted brow gel')).toBe('https://www.amazon.com/s?k=tinted%20brow%20gel')
    expect(amazonUrl('x', 'bad tag&evil=1')).toBe('https://www.amazon.com/s?k=x')
  })
  it('curated fallback covers every requested action', () => {
    const r = curated(req, 't-20')
    expect(r.source).toBe('curated')
    expect(r.actions.map((a) => a.id)).toEqual(['brows', 'skincare'])
    expect(r.actions[0].products[0].url).toContain('&tag=t-20')
  })
  it('validates model output: drops unknown ids and banned products, fills gaps from curated', () => {
    const raw = { actions: [
      { id: 'brows', explanation: 'Your brow contrast is 0.12 vs 0.25.', products: [
        { name: 'Tinted brow gel', why: 'darker', query: 'tinted brow gel ash brown' },
        { name: 'Hair growth supplement', why: 'x', query: 'biotin supplement' },
        { name: 'Glossier Boy Brow', why: 'x', query: 'Glossier Boy Brow' }] },
      { id: 'nose_job', explanation: 'x', products: [] },
    ] }
    const r = validate(raw, req)
    expect(r.source).toBe('gemini')
    expect(r.actions.map((a) => a.id)).toEqual(['brows', 'skincare'])
    expect(r.actions[0].products.map((p) => p.name)).toEqual(['Tinted brow gel'])
    expect(r.actions[1].explanation).toMatch(/SPF/)
  })
  it('never puts dye near the eyes', () => {
    const raw = { actions: [{ id: 'brows', explanation: 'Darker brows.', products: [{ name: 'Just for Men Brush-In Color Gel', why: 'x', query: 'just for men beard dye' }] }] }
    expect(validate(raw, req).actions[0].products[0].name).not.toMatch(/Just for Men/)
    expect(buildPrompt(req)).toMatch(/product type: a tinted brow gel/)
  })
  it('falls back entirely on junk output', () => {
    expect(validate('nope', req).source).toBe('curated')
    expect(validate({ actions: [{ id: 'brows', explanation: 'Try a fat burner', products: [] }] }, req).source).toBe('curated')
  })
  it('parses requests defensively and never forwards unknown ids', () => {
    expect(parseRequest({ sex: 'X', items: [] })).toBeNull()
    const p = parseRequest({ sex: 'M', psl: 99, items: [{ id: 'brows', title: 't', reasons: [{ label: 'a', you: '1', target: '2' }] },
      { id: 'evil', title: 'e' }] })
    expect(p).not.toHaveProperty('psl')
    expect(p?.items.map((i) => i.id)).toEqual(['brows'])
    expect(p?.items[0].reasons[0]).toEqual({ label: 'a', you: '1' })
  })
  it('prompt is positive: no scores and no comparisons with other faces', () => {
    const prompt = buildPrompt(req)
    expect(prompt).toContain('Brow contrast (0.12)')
    expect(prompt).not.toMatch(/PSL|top-rated|1-8/)
    expect(prompt).toMatch(/Never describe a flaw/)
  })
  it('POST without a key returns curated picks', async () => {
    const res = await POST(new Request('http://x/api/plan', { method: 'POST', body: JSON.stringify(req) }))
    expect(res.status).toBe(200)
    expect((await res.json()).source).toBe('curated')
    expect((await POST(new Request('http://x/api/plan', { method: 'POST', body: '{' }))).status).toBe(400)
  })
  it('askGemini searches with one model in plain text, then structures with another', async () => {
    const sent: { url: string; body: Record<string, unknown>; key: string | null }[] = []
    const fake = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(init.body as string), key: new Headers(init.headers).get('x-goog-api-key') })
      return new Response(JSON.stringify({ candidates: [sent.length === 1
        ? { content: { parts: [{ text: 'brows: e.l.f. Wow Brow' }] }, groundingMetadata: { searchEntryPoint: { renderedContent: '<div>chips</div>' } } }
        : { content: { parts: [{ text: '{"actions":[]}' }] } }] }))
    }) as unknown as typeof fetch
    expect(await askGemini(req, 'k', 'lite', fake, 'flash')).toMatchObject({ raw: { actions: [] }, searchSuggestions: '<div>chips</div>' })
    expect(sent[0].url).toContain('/models/flash:generateContent')
    expect(sent[0].body.tools).toEqual([{ google_search: {} }])
    expect(JSON.stringify(sent[0].body)).not.toMatch(/responseSchema|data:image|base64/)
    expect(sent[1].url).toContain('/models/lite:generateContent')
    expect(sent[1].body.tools).toBeUndefined()
    expect(JSON.stringify(sent[1].body)).toContain('responseSchema')
    expect(JSON.stringify(sent[1].body)).toContain('e.l.f. Wow Brow')
    expect(sent.every((x) => x.key === 'k')).toBe(true)
  })
  it('askGemini without search answers under the JSON schema in one call', async () => {
    let calls = 0, body: Record<string, unknown> = {}
    const fake = (async (_u: string, init: RequestInit) => {
      calls++; body = JSON.parse(init.body as string)
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"actions":[]}' }] } }] }))
    }) as unknown as typeof fetch
    expect((await askGemini(req, 'k', 'm', fake)).raw).toEqual({ actions: [] })
    expect(calls).toBe(1)
    expect(body.tools).toBeUndefined()
    expect(JSON.stringify(body)).toContain('responseSchema')
  })
  it('structure step must not invent products', () => {
    expect(buildStructurePrompt(req, 'x')).toMatch(/do not add, invent or change products/)
  })
  it('is smart about gender and age', () => {
    const m: ShopRequest = { sex: 'M', items: [{ id: 'redness', title: 'Calm redness', reasons: [] },
      { id: 'lashes', title: 'Define your lash line', reasons: [] }] }
    const names = curated(m).actions.flatMap((a) => a.products.map((p) => p.name)).join(' ')
    expect(names).toMatch(/Niacinamide/)
    expect(names).toMatch(/Clear lash and brow gel/)
    expect(names).not.toMatch(/primer|mascara|eyeliner/i)
    expect(buildPrompt(m)).toMatch(/without reading as makeup/)
    const old: ShopRequest = { sex: 'F', age: '65+', items: [{ id: 'skincare', title: 's', reasons: [] }] }
    expect(curated(old).actions[0].products.map((p) => p.name).join(' ')).toMatch(/Olay Regenerist/)
    expect(buildPrompt(old)).toMatch(/aged 65 or older/)
    expect(buildPrompt(old)).toMatch(/mature skin/)
    expect(parseRequest({ sex: 'F', age: '65+', items: [{ id: 'brows' }] })?.age).toBe('65+')
    expect(parseRequest({ sex: 'F', age: '12', items: [{ id: 'brows' }] })).not.toHaveProperty('age')
  })
  it('curated links search for the exact product name', () => {
    const b = curated({ sex: 'F', items: [{ id: 'brows', title: 'b', reasons: [] }] }).actions[0].products[0]
    expect(b.url).toBe(amazonUrl('e.l.f. Wow Brow'))
  })
})
