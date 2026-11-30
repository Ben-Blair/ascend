import { describe, expect, it } from 'vitest'
import { askGeminiImage, buildPreviewPrompt, parsePreview, POST, PREVIEW_STEPS, PREVIEW_STEPS_M } from '../../api/preview'
import type { GlowUpPlan, PlanItem } from '../scoring/glowup'
import { landmarkDrift, MAX_DRIFT, previewSteps } from './preview'

// A fake 478-point face: points on an ellipse, with the eye corners (33, 263) one IPD (100 px) apart.
const face = Array.from({ length: 478 }, (_, i) => ({ x: 300 + 80 * Math.cos(i), y: 300 + 110 * Math.sin(i * 1.3) }))
face[33] = { x: 250, y: 280 }; face[263] = { x: 350, y: 280 }
const item = (id: string, title = id): PlanItem => ({ id, title, how: '', tip: null, reasons: [], predicted: null, gain: 0.1, success: 0.8 })
const JPEG = 'data:image/jpeg;base64,/9j/AAAA'

describe('AI preview guard', () => {
  it('ignores pose: a moved, rotated and rescaled copy of the same face has ~zero drift', () => {
    const c = Math.cos(0.2) * 1.7, s = Math.sin(0.2) * 1.7
    const moved = face.map((p) => ({ x: c * p.x - s * p.y + 40, y: s * p.x + c * p.y - 25 }))
    expect(landmarkDrift(face, moved)).toBeLessThan(1e-6)
  })
  it('tolerates landmark noise but rejects a reshaped face', () => {
    const noisy = face.map((p, i) => ({ x: p.x + Math.sin(i * 7) * 0.4, y: p.y + Math.cos(i * 5) * 0.4 }))
    expect(landmarkDrift(face, noisy)).toBeLessThan(MAX_DRIFT)
    // Slim the lower face by 5%: the kind of edit that would be false advertising.
    const slim = face.map((p) => (p.y > 330 ? { x: 300 + (p.x - 300) * 0.95, y: p.y } : p))
    expect(landmarkDrift(face, slim)).toBeGreaterThan(MAX_DRIFT)
  })
  it('only previews steps that can be shown honestly in a photo', () => {
    const plan = { items: [item('brows'), item('lean'), item('facialhair', 'Grow even stubble')],
      untested: [item('expression')], failed: [], potential: 0, current: 0 } as unknown as GlowUpPlan
    expect(previewSteps(plan)).toEqual(['brows', 'stubble'])
  })
})

describe('/api/preview', () => {
  it('parses defensively: JPEG data URLs only, known steps only', () => {
    expect(parsePreview({ image: 'data:image/png;base64,AAAA', steps: ['brows'] })).toBeNull()
    expect(parsePreview({ image: JPEG, steps: ['lean', 'jawline_surgery'] })).toBeNull()
    expect(parsePreview({ image: JPEG, steps: ['brows', 'brows', 'evil'] })).toEqual({ image: JPEG, steps: ['brows'] })
  })
  it('prompt lists only the requested steps and forbids reshaping', () => {
    const p = buildPreviewPrompt(['brows'])
    expect(p).toContain(PREVIEW_STEPS.brows)
    expect(p).not.toContain(PREVIEW_STEPS.lips)
    expect(p).toMatch(/Do NOT change anything else/)
    expect(p).toMatch(/face shape, bone structure/)
  })
  it("men's previews show no makeup", () => {
    const p = buildPreviewPrompt(['lips', 'brows'], 'M')
    expect(p).toContain(PREVIEW_STEPS_M.lips)
    expect(p).not.toContain(PREVIEW_STEPS.lips)
    expect(p).toMatch(/no visible makeup/)
    expect(parsePreview({ image: JPEG, steps: ['lips'], sex: 'M' })?.sex).toBe('M')
  })
  it('sends the image and returns the generated one', async () => {
    let body: Record<string, unknown> = {}
    const fake = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(init.body as string)
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' },
        { inlineData: { mimeType: 'image/png', data: 'QUJD' } }] } }] }))
    }) as unknown as typeof fetch
    expect(await askGeminiImage({ image: JPEG, steps: ['brows'] }, 'k', 'm', fake)).toBe('data:image/png;base64,QUJD')
    expect(JSON.stringify(body)).toContain('"data":"/9j/AAAA"')
    expect(JSON.stringify(body)).toContain('"responseModalities":["IMAGE"]')
  })
  it('without a key it reports unavailable instead of failing silently', async () => {
    const res = await POST(new Request('http://x/api/preview', { method: 'POST', body: JSON.stringify({ image: JPEG, steps: ['brows'] }) }))
    expect(res.status).toBe(503)
  })
})
