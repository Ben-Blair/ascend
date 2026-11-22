// Runs the existing on-device pipeline (engine.ts) on one still photo and returns the main face's result.
import { Engine, type Models, type PersonSnapshot } from '../engine'
import type { Sex } from '../scoring/scoring'

export type AnalyzeError = 'noface' | 'turned' | 'timeout' | 'badimage'
export interface Analysis { person: PersonSnapshot; faces: number; image: HTMLImageElement }
export interface AnalyzeProgress { faces: number | null; main: PersonSnapshot | null }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const area = (p: PersonSnapshot) => p.box.w * p.box.h

export async function loadImage(url: string): Promise<HTMLImageElement | null> {
  const img = new Image()
  img.src = url
  try { await img.decode(); return img } catch { return null }
}

/**
 * Analyze the largest face in the photo. `sex` overrides the automatic detection when the person chose one.
 * `onProgress` reports faces found and the main face (with landmarks) as soon as they are known, so the UI
 * can draw the examination while the score locks.
 */
export async function analyzePhoto(models: Models, img: HTMLImageElement, sex: Sex | null,
  onProgress: (p: AnalyzeProgress) => void): Promise<Analysis | AnalyzeError> {
  if (!img.naturalWidth) return 'badimage'
  const canvas = document.createElement('canvas')
  const engine = new Engine(models, canvas, () => img, { mirror: false, still: true })
  engine.start()
  const t0 = performance.now()
  try {
    for (;;) {
      await sleep(120)
      const elapsed = performance.now() - t0
      const found = engine.facesFound
      if (found === 0) return 'noface'
      const snap = engine.snapshot()
      const main = snap.length ? snap.reduce((a, b) => (area(b) > area(a) ? b : a)) : null
      onProgress({ faces: found, main })
      if (main) {
        if (sex && main.sex !== sex) { engine.sexOverride.set(main.id, sex); continue }
        if (main.rating && main.plan) return { person: main, faces: found ?? snap.length, image: img }
        if (!main.frontal && elapsed > 4000) return 'turned'
      }
      if (elapsed > 30000) return 'timeout'
    }
  } finally {
    engine.stop()
  }
}
