import { FaceLandmarker, FilesetResolver, type Classifications, type NormalizedLandmark } from '@mediapipe/tasks-vision'

const BASE = import.meta.env.BASE_URL

export async function createLandmarker(maxFaces = 6, mode: 'VIDEO' | 'IMAGE' = 'VIDEO'): Promise<FaceLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(`${BASE}mediapipe`)
  const options = (delegate: 'GPU' | 'CPU') => ({
    baseOptions: { modelAssetPath: `${BASE}models/face_landmarker.task`, delegate },
    runningMode: mode,
    numFaces: maxFaces,
    outputFaceBlendshapes: true,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  })
  try {
    return await FaceLandmarker.createFromOptions(fileset, options('GPU'))
  } catch {
    return FaceLandmarker.createFromOptions(fileset, options('CPU'))
  }
}

export interface FaceHit { landmarks: NormalizedLandmark[]; blendshapes: Classifications | undefined }

/** Smallest tile side. MediaPipe's detector sees a 128 px downscale of its input and needs a face to be roughly
 * 1/8 of that, so 384 px tiles catch faces down to ~45 px. */
const MIN_TILE = 384
const OVERLAP = 0.25
/** Faces narrower than this (px) are skipped: too few pixels for the mesh or the CNN to mean anything. */
export const MIN_FACE_PX = 40

function starts(total: number, tile: number) {
  if (tile >= total) return [0]
  const n = Math.ceil((total - tile) / (tile * (1 - OVERLAP))) + 1
  return Array.from({ length: n }, (_, i) => Math.round((i * (total - tile)) / (n - 1)))
}

type Box = { x0: number; y0: number; x1: number; y1: number }
function overlaps(a: Box, b: Box) {
  const iw = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
  const ih = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
  const inter = iw * ih
  const areaA = (a.x1 - a.x0) * (a.y1 - a.y0), areaB = (b.x1 - b.x0) * (b.y1 - b.y0)
  // Same face if IoU is high, or the smaller box sits mostly inside the bigger one.
  return inter / (areaA + areaB - inter) > 0.3 || inter / Math.min(areaA, areaB) > 0.6
}

/**
 * Every face in a still image, including small, distant ones. MediaPipe looks at the whole frame at once,
 * so a group photo's faces are too small for it; instead run it on overlapping tiles at several scales
 * (whole image, halves, quarters, ... down to MIN_TILE), at native resolution so the mesh gets every pixel,
 * map the landmarks back to the full image, drop faces cut by a tile edge, and merge duplicates.
 */
export async function detectAllFaces(lmk: FaceLandmarker, img: CanvasImageSource, W: number, H: number,
  onProgress?: (done: number) => void): Promise<FaceHit[]> {
  const tiles: { x: number; y: number; w: number; h: number }[] = []
  for (let side = Math.max(W, H); ; side = Math.round(side / 2)) {
    const tw = Math.min(side, W), th = Math.min(side, H)
    for (const y of starts(H, th)) for (const x of starts(W, tw)) tiles.push({ x, y, w: tw, h: th })
    if (side / 2 < MIN_TILE) break
  }

  const canvas = new OffscreenCanvas(1, 1)
  const ctx = canvas.getContext('2d')!
  const found: { hit: FaceHit; box: Box }[] = []
  for (const [i, t] of tiles.entries()) {
    canvas.width = t.w; canvas.height = t.h
    ctx.drawImage(img, t.x, t.y, t.w, t.h, 0, 0, t.w, t.h)
    const res = lmk.detect(canvas)
    res.faceLandmarks.forEach((lm, fi) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const p of lm) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
      // Cut off by an inner tile edge: another (overlapping or larger) tile has the whole face.
      const m = 0.01
      if ((t.x > 0 && x0 < m) || (t.x + t.w < W && x1 > 1 - m) || (t.y > 0 && y0 < m) || (t.y + t.h < H && y1 > 1 - m)) return
      const box = { x0: t.x + x0 * t.w, y0: t.y + y0 * t.h, x1: t.x + x1 * t.w, y1: t.y + y1 * t.h }
      if (box.x1 - box.x0 < MIN_FACE_PX) return
      // Larger tiles come first, so the first copy of a face (the one with most context) is kept.
      if (found.some((f) => overlaps(f.box, box))) return
      const landmarks = lm.map((p) => ({ ...p, x: (t.x + p.x * t.w) / W, y: (t.y + p.y * t.h) / H, z: (p.z * t.w) / W }))
      found.push({ hit: { landmarks, blendshapes: res.faceBlendshapes?.[fi] }, box })
    })
    onProgress?.((i + 1) / tiles.length)
    // Let the page repaint (progress, overlay) between tiles.
    if (i % 4 === 3) await new Promise((r) => setTimeout(r))
  }
  return found.map((f) => f.hit)
}
