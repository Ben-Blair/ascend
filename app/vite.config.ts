import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Serve api/plan.ts at /api/plan during `npm run dev`, the same way Vercel serves it in production.
 * Reads GEMINI_API_KEY / GEMINI_MODEL / AMAZON_ASSOC_TAG from app/.env.local (never sent to the browser). */
function apiDev(mode: string): Plugin {
  return {
    name: 'mogscan-api-dev',
    configureServer(server) {
      const env = loadEnv(mode, process.cwd(), '')
      for (const k of ['GEMINI_API_KEY', 'GEMINI_MODEL', 'AMAZON_ASSOC_TAG']) if (env[k]) process.env[k] = env[k]
      server.middlewares.use('/api/plan', async (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const chunks: Buffer[] = []
        for await (const c of req) chunks.push(c as Buffer)
        const mod = await server.ssrLoadModule('/api/plan.ts')
        const out: Response = await mod.POST(new Request('http://localhost/api/plan', {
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
