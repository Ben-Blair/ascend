import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Serve api/plan.ts and api/preview.ts at /api/plan and /api/preview during `npm run dev`, the same way Vercel serves it in production.
 * Reads GEMINI_API_KEY / GEMINI_MODEL / AMAZON_ASSOC_TAG from app/.env.local (never sent to the browser). */
function apiDev(mode: string): Plugin {
  return {
    name: 'mogscan-api-dev',
    configureServer(server) {
      // Tests stay offline: never hand them the real key.
      const env = process.env.VITEST ? {} as Record<string, string> : loadEnv(mode, process.cwd(), '')
      for (const k of ['GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_SEARCH_MODEL', 'GEMINI_IMAGE_MODEL', 'AMAZON_ASSOC_TAG']) if (env[k]) process.env[k] = env[k]
      server.middlewares.use(async (req, res, next) => {
        // Exact match: the browser also imports /api/plan.ts as a module (curated fallback), which must pass.
        const path = req.url?.split('?')[0]
        if (path !== '/api/plan' && path !== '/api/preview') return next()
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const chunks: Buffer[] = []
        for await (const c of req) chunks.push(c as Buffer)
        const mod = await server.ssrLoadModule(`${path}.ts`)
        const out: Response = await mod.POST(new Request(`http://localhost${path}`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: Buffer.concat(chunks) }))
        res.statusCode = out.status
        out.headers.forEach((v, k) => res.setHeader(k, v))
        res.end(await out.text())
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), apiDev(mode)],
  optimizeDeps: { exclude: ['onnxruntime-web'] },
}))
