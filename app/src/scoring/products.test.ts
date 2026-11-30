import { describe, expect, it } from 'vitest'
import { amazonLookup, buildPrompt, enrich, finish, namesProduct, pageMeta, type ShopRequest, type ShopResponse } from '../../api/plan'


const creds = { id: 'cid', secret: 'sec', tag: 't-20' }
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
const html = (h: string) => new Response(h, { headers: { 'content-type': 'text/html; charset=utf-8' } })

describe('product photos', () => {
  it('matches page titles to products, not to near misses', () => {
    expect(namesProduct('CeraVe Hydrating Facial Cleanser | Ulta Beauty', 'CeraVe Hydrating Facial Cleanser')).toBe(true)
    expect(namesProduct('NYX Professional Makeup Control Freak Eyebrow Gel - Clear', 'NYX Control Freak Clear Eyebrow Gel')).toBe(true)
    expect(namesProduct('The 12 best brow gels of 2026', 'NYX Control Freak Clear Eyebrow Gel')).toBe(false)
    expect(namesProduct('CeraVe Foaming Cleanser', 'CeraVe Hydrating Facial Cleanser')).toBe(false)
    expect(namesProduct('Neutrogena Hydro Boost Cleanser Water Gel', 'Neutrogena Hydro Boost Water Gel Face Moisturizer')).toBe(false)
    expect(namesProduct('Stryx Concealer Tool - Deep Java', 'Stryx Concealer Tool for Men')).toBe(true)
  })
  it('uses Open Beauty Facts first when it has the product', async () => {
    const p = { name: 'CeraVe Hydrating Facial Cleanser', query: 'q', url: 'u' }
    const fake = (async (u: string) => u.includes('openbeautyfacts')
      ? json({ products: [{ brands: 'CeraVe', product_name: 'Foaming Facial Cleanser', image_front_url: 'https://images.openbeautyfacts.org/wrong.jpg' },
        { brands: 'CeraVe', product_name: 'Hydrating Facial Cleanser', image_front_url: 'https://images.openbeautyfacts.org/right.jpg' }] })
      : json({}, 500)) as unknown as typeof fetch
    await enrich([p], { photos: { key: 'k', models: ['lite'] }, deadline: Date.now() + 20000, fetch: fake })
    expect(p).toMatchObject({ image: 'https://images.openbeautyfacts.org/right.jpg' })
  })
  it('reads og:image (any attribute order, relative URLs) and the title', () => {
    const m = pageMeta('<title>x</title><meta content="/img/p.jpg?a=1&amp;b=2" property="og:image"><meta property="og:title" content="Stryx Concealer Tool">',
      'https://stryx.com/products/concealer')
    expect(m).toEqual({ image: 'https://stryx.com/img/p.jpg?a=1&b=2', title: 'Stryx Concealer Tool' })
    expect(pageMeta('<meta name="twitter:image" content="http://x/p.jpg">', 'https://x').image).toBeNull()  // https only
  })
  it('searches per product and takes the photo from a found page whose title names the product', async () => {
    const p = { name: 'Stryx Concealer Tool', query: 'Stryx Concealer Tool', url: 'u' }
    const models: string[] = []
    const fake = (async (u: string, init?: RequestInit) => {
      if (u.includes('openbeautyfacts')) return json({ products: [] })
      if (u.includes('generativelanguage')) {
        models.push(/models\/([^:]+):/.exec(u)![1])
        expect(JSON.parse(init!.body as string).tools).toEqual([{ google_search: {} }])
        // The cheap model finds only a review; the stronger one finds the product page.
        return json({ candidates: [{ groundingMetadata: { groundingChunks: models.length === 1
          ? [{ web: { uri: 'https://review' } }] : [{ web: { uri: 'https://review' } }, { web: { uri: 'https://stryx' } }] } }] })
      }
      return html(u === 'https://review'
        ? '<meta property="og:title" content="Best concealers for men"><meta property="og:image" content="https://review/hero.jpg">'
        : '<meta property="og:title" content="Stryx Concealer Tool for Men"><meta property="og:image" content="https://stryx/p.jpg">')
    }) as unknown as typeof fetch
    await enrich([p], { photos: { key: 'k', models: ['lite', 'flash'] }, deadline: Date.now() + 40000, fetch: fake })
    expect(models).toEqual(['lite', 'flash'])
    expect(p).toMatchObject({ image: 'https://stryx/p.jpg' })
  })
})

describe('Amazon Creators API', () => {
  it('gets a token, searches the catalog and returns the matching listing', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      if (url.includes('/auth/o2/token')) return json({ access_token: 'tok', expires_in: 3600, token_type: 'bearer' })
      return json({ searchResult: { items: [
        { asin: 'B1', detailPageURL: 'https://www.amazon.com/dp/B1?tag=t-20', itemInfo: { title: { displayValue: 'Some Other Cream' } } },
        { asin: 'B2', detailPageURL: 'https://www.amazon.com/dp/B2?tag=t-20', itemInfo: { title: { displayValue: 'CeraVe Hydrating Facial Cleanser, 16 oz' } },
          images: { primary: { large: { url: 'https://m.media-amazon.com/B2.jpg' } } } },
      ] } })
    }) as unknown as typeof fetch
    expect(await amazonLookup('CeraVe Hydrating Facial Cleanser', 'CeraVe Hydrating Facial Cleanser', { ...creds, id: 'a' }, fake))
      .toEqual({ url: 'https://www.amazon.com/dp/B2?tag=t-20', image: 'https://m.media-amazon.com/B2.jpg' })
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ grant_type: 'client_credentials', client_id: 'a', client_secret: 'sec', scope: 'creatorsapi::default' })
    expect(calls[1].url).toBe('https://creatorsapi.amazon/catalog/v1/searchItems')
    const h = new Headers(calls[1].init.headers)
    expect(h.get('authorization')).toBe('Bearer tok')
    expect(h.get('x-marketplace')).toBe('www.amazon.com')
    expect(JSON.parse(calls[1].init.body as string)).toMatchObject({ keywords: 'CeraVe Hydrating Facial Cleanser', partnerTag: 't-20' })
  })
  it('drops picks Amazon does not sell and refills an emptied step with checked curated picks', async () => {
    const req: ShopRequest = { sex: 'F', items: [{ id: 'brows', title: 'b', reasons: [] }] }
    const res: ShopResponse = { source: 'gemini', tagged: true, disclosure: '', actions: [{ id: 'brows', explanation: 'x',
      products: [{ name: 'Glossier Boy Brow', why: '', query: 'Glossier Boy Brow', url: 'u' }] }] }
    const fake = (async (url: string, init: RequestInit) => {
      if (url.includes('/auth/o2/token')) return json({ access_token: 'tok2', expires_in: 3600 })
      const q = JSON.parse(init.body as string).keywords as string
      return json({ searchResult: { items: q.startsWith('e.l.f.') ? [{ detailPageURL: 'https://www.amazon.com/dp/E', itemInfo: { title: { displayValue: 'e.l.f. Wow Brow Gel' } } }] : [] } })
    }) as unknown as typeof fetch
    const out = await finish(res, req, { creds: { ...creds, id: 'b' }, deadline: Date.now() + 30000, fetch: fake, tag: 't-20' })
    expect(out.actions[0].products.map((p) => [p.name, p.verified, p.url])).toEqual([['e.l.f. Wow Brow', true, 'https://www.amazon.com/dp/E']])
  }, 10000)
  it('asks Gemini for products Amazon itself sells', () => {
    expect(buildPrompt({ sex: 'M', items: [{ id: 'brows', title: 'b', reasons: [] }] })).toMatch(/official Amazon store/)
  })
})
