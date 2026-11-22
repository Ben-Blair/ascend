import { describe, expect, it } from 'vitest'
import { amazonUrl, askGemini, buildPrompt, curated, parseRequest, POST, validate, type ShopRequest } from '../../api/plan'

const req: ShopRequest = { sex: 'F', psl: 4.2, items: [
  { id: 'brows', title: 'Fill in your brows', reasons: [{ label: 'Brow contrast', you: '0.12', target: '0.25' }] },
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
        { name: 'Hair growth supplement', why: 'x', query: 'biotin supplement' }] },
      { id: 'nose_job', explanation: 'x', products: [] },
    ] }
    const r = validate(raw, req)
    expect(r.source).toBe('gemini')
    expect(r.actions.map((a) => a.id)).toEqual(['brows', 'skincare'])
    expect(r.actions[0].products.map((p) => p.name)).toEqual(['Tinted brow gel'])
    expect(r.actions[1].explanation).toMatch(/SPF/)
  })
  it('falls back entirely on junk output', () => {
    expect(validate('nope', req).source).toBe('curated')
    expect(validate({ actions: [{ id: 'brows', explanation: 'Try a fat burner', products: [] }] }, req).source).toBe('curated')
  })
  it('parses requests defensively and never forwards unknown ids', () => {
    expect(parseRequest({ sex: 'X', psl: 3, items: [] })).toBeNull()
    const p = parseRequest({ sex: 'M', psl: 99, items: [{ id: 'brows', title: 't', reasons: [] }, { id: 'evil', title: 'e' }] })
    expect(p?.psl).toBe(8)
    expect(p?.items.map((i) => i.id)).toEqual(['brows'])
    expect(buildPrompt(req)).toContain('Brow contrast (you 0.12, top-rated 0.25)')
  })
  it('POST without a key returns curated picks', async () => {
    const res = await POST(new Request('http://x/api/plan', { method: 'POST', body: JSON.stringify(req) }))
    expect(res.status).toBe(200)
    expect((await res.json()).source).toBe('curated')
    expect((await POST(new Request('http://x/api/plan', { method: 'POST', body: '{' }))).status).toBe(400)
  })
  it('askGemini sends the schema request and parses the JSON text part', async () => {
    let sent: { url: string; body: Record<string, unknown>; key: string | null } | null = null
    const fake = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(init.body as string), key: new Headers(init.headers).get('x-goog-api-key') }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"actions":[]}' }] } }] }))
    }) as unknown as typeof fetch
    expect(await askGemini(req, 'k', 'gemini-x', fake)).toEqual({ actions: [] })
    expect(sent!.url).toContain('/models/gemini-x:generateContent')
    expect(sent!.key).toBe('k')
    expect(JSON.stringify(sent!.body)).not.toMatch(/data:image|base64/)
  })
})
