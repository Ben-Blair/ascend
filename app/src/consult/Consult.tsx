// Ascend Labs consultation: an iMessage-style conversation that asks a few questions, takes a photo,
// examines it on-device, then walks through the result region by region like a clinician would.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { curated, type ShopRequest, type ShopResponse } from '../../api/plan'
import { loadModels, type Models } from '../engine'
import type { GlowUpPlan } from '../scoring/glowup'
import type { Rating, Sex } from '../scoring/scoring'
import { analyzePhoto, loadImage, type AnalyzeProgress } from './analyze'
import { band, gainToTen, orderRegions, PILLAR_LABEL, summarizeRegion, toTen, topShare, verdict, type Focus,
  type RegionSummary } from './score'
import { featureInfo, GROUP_LABELS } from '../scoring/features'
import './consult.css'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const TOTAL_STEPS = 7

class Cancelled extends Error {}

interface Msg { id: number; from: 'bot' | 'user' | 'card'; node: ReactNode }
interface Choice { label: string; value: string; file?: boolean }
interface Pending { choices: Choice[]; resolve: (v: string | File) => void }

// ---------------------------------------------------------------------------------------------------
// Small presentational pieces

function Logo() {
  return <div className="al-logo">Ascend<span>Labs</span></div>
}

function Typing() {
  return <div className="al-row bot"><div className="al-bubble bot al-typing"><i /><i /><i /></div></div>
}

function ScoreCard({ r }: { r: Rating }) {
  const ten = toTen(r.psl)
  const pillars = r.pillars.filter((p) => p.name !== 'Expression')
  return (
    <div className="al-card al-score">
      <div className="al-score-top">
        <div className="al-score-num">{ten.toFixed(1)}<small>/10</small></div>
        <div className="al-score-meta">
          <b>{band(r.percentile)}</b>
          <span>Higher than {Math.round(r.percentile)}% of reference faces · top {topShare(r.percentile)}%</span>
        </div>
      </div>
      <div className="al-pillars">
        {pillars.map((p) => (
          <div key={p.name} className="al-pillar">
            <span>{PILLAR_LABEL[p.name] ?? p.name}</span>
            <span className="al-bar"><i style={{ width: `${p.rating * 10}%` }} /></span>
            <b>{p.rating.toFixed(1)}</b>
          </div>
        ))}
      </div>
    </div>
  )
}

function RegionCard({ s, rank }: { s: RegionSummary; rank: 'best' | 'worst' | 'other' }) {
  return (
    <div className="al-card al-region">
      <div className="al-region-head">
        <b>{s.region.title}</b>
        <span className={`al-chip ${s.rating >= 5.4 ? 'good' : s.rating < 4.6 ? 'bad' : ''}`}>{s.rating.toFixed(1)}/10</span>
      </div>
      <p className="al-verdict">{verdict(s, rank)}</p>
      <ul>
        {s.rows.map((row) => (
          <li key={row.name}>
            <span className={`al-dot ${row.good ? 'good' : 'bad'}`}>{row.good ? '✓' : '!'}</span>
            <div>
              <div className="al-row-head"><b>{row.label}</b><span>you {row.you} · top-rated {row.target}</span></div>
              <p>{row.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PlanCard({ plan }: { plan: GlowUpPlan }) {
  return (
    <div className="al-card al-plan">
      <div className="al-plan-head">
        <span>Your potential</span>
        <b>{toTen(plan.current).toFixed(1)} → <em>{toTen(plan.potential).toFixed(1)}</em></b>
      </div>
      <ol>
        {plan.items.map((it, i) => (
          <li key={it.id}>
            <div className="al-step"><span>{i + 1}</span><b>{it.title}</b><em>+{gainToTen(it.gain!).toFixed(2)}</em></div>
            {it.tip && <p className="al-tip">{it.tip}</p>}
            <p>{it.how}</p>
            <small>Raised the score for {Math.round(it.success! * 100)}% of 300 test faces when simulated</small>
          </li>
        ))}
        {plan.untested.map((it) => (
          <li key={it.id} className="untested">
            <div className="al-step"><span>+</span><b>{it.title}</b></div>
            {it.tip && <p className="al-tip">{it.tip}</p>}
            <p>{it.how}</p>
            <small>Based on your measurements; can't be simulated on a photo, so no prediction</small>
          </li>
        ))}
      </ol>
    </div>
  )
}

function ShopCard({ res, titles }: { res: ShopResponse; titles: Record<string, string> }) {
  return (
    <div className="al-card al-shop">
      {res.actions.filter((a) => a.products.length).map((a) => (
        <section key={a.id}>
          <b>{titles[a.id] ?? a.id}</b>
          <p>{a.explanation}</p>
          {a.products.map((p) => (
            <a key={p.query} href={p.url} target="_blank" rel="sponsored noopener noreferrer" className="al-product">
              <span><b>{p.name}</b><small>{p.why}</small></span><em>Amazon ↗</em>
            </a>
          ))}
        </section>
      ))}
      <p className="al-fine">{res.source === 'gemini' ? 'Picks written by Gemini from your measurements (never your photo).'
        : 'Curated picks.'} Check reviews and patch-test new skincare. {res.disclosure}</p>
    </div>
  )
}

function AllMeasurements({ r }: { r: Rating }) {
  const groups = [...new Set(r.features.map((f) => f.group))].filter((g) => g !== 'expression')
  return (
    <div className="al-card al-all">
      {groups.map((g) => (
        <details key={g}>
          <summary>{GROUP_LABELS[g] ?? g}</summary>
          <table><tbody>
            {r.features.filter((f) => f.group === g && f.measured && !f.name.startsWith('shape_pc')).map((f) => {
              const info = featureInfo(f.name)
              return (
                <tr key={f.name}>
                  <td>{info.label}</td><td>{info.fmt(f.value)}</td><td className="muted">{info.fmt(f.target)}</td>
                  <td className={f.psl >= 0 ? 'good' : 'bad'}>{f.psl >= 0 ? '+' : ''}{gainToTen(f.psl).toFixed(2)}</td>
                </tr>
              )
            })}
          </tbody></table>
        </details>
      ))}
      <p className="al-fine">Columns: your value · average of top-rated faces · effect on your 1–10 score.</p>
    </div>
  )
}

/** The photo with the 478-point mesh drawn over the face, and a scan line while the score locks. */
function Examine({ img, progress, done }: { img: HTMLImageElement; progress: AnalyzeProgress | null; done: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')!
    const W = 640
    const main = progress?.main
    let sx = 0, sy = 0, side = Math.min(img.naturalWidth, img.naturalHeight)
    if (main) {
      const b = main.box
      side = Math.min(Math.max(b.w, b.h) * 1.7, img.naturalWidth, img.naturalHeight)
      sx = Math.max(0, Math.min(img.naturalWidth - side, b.x + b.w / 2 - side / 2))
      sy = Math.max(0, Math.min(img.naturalHeight - side, b.y + b.h / 2 - side / 2))
    } else {
      sx = (img.naturalWidth - side) / 2
      sy = (img.naturalHeight - side) / 2
    }
    c.width = W; c.height = W
    ctx.drawImage(img, sx, sy, side, side, 0, 0, W, W)
    if (main) {
      ctx.fillStyle = done ? 'rgba(192,127,0,0.55)' : 'rgba(255,255,255,0.85)'
      const k = W / side, rad = Math.max(1, W / 400)
      for (const p of main.landmarks) {
        ctx.beginPath()
        ctx.arc((p.x * img.naturalWidth - sx) * k, (p.y * img.naturalHeight - sy) * k, rad, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }, [img, progress, done])
  return (
    <div className={`al-examine ${done ? 'done' : ''}`}>
      <canvas ref={ref} />
      {!done && <div className="al-scanline" />}
    </div>
  )
}

/** In-chat selfie camera. Resolves with an object URL of the captured frame, or null on cancel/failure. */
function Camera({ onDone }: { onDone: (url: string | null) => void }) {
  const vid = useRef<HTMLVideoElement>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let stream: MediaStream | null = null
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } } })
      .then((s) => { stream = s; if (vid.current) { vid.current.srcObject = s; vid.current.play() } })
      .catch((e) => setErr(e?.name === 'NotAllowedError' ? 'Camera permission was denied.' : 'No camera available.'))
    return () => stream?.getTracks().forEach((t) => t.stop())
  }, [])
  const capture = () => {
    const v = vid.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth; c.height = v.videoHeight
    c.getContext('2d')!.drawImage(v, 0, 0)
    c.toBlob((b) => onDone(b ? URL.createObjectURL(b) : null), 'image/jpeg', 0.92)
  }
  return (
    <div className="al-card al-camera">
      {err ? <p>{err} You can upload a photo instead.</p> : <video ref={vid} playsInline muted />}
      {!err && <div className="al-oval" />}
      <div className="al-camera-btns">
        {!err && <button className="al-shutter" onClick={capture} aria-label="Take photo" />}
        <button className="al-link" onClick={() => onDone(null)}>{err ? 'Back' : 'Cancel'}</button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------

export default function Consult() {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [typing, setTyping] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [step, setStep] = useState(0)
  const [menu, setMenu] = useState(false)
  const [run, setRun] = useState(0)
  const gen = useRef(0)
  const nextId = useRef(0)
  const bottom = useRef<HTMLDivElement>(null)
  const models = useRef<Promise<Models> | null>(null)

  useEffect(() => {
    document.documentElement.classList.add('al-mode')
    document.title = 'Ascend Labs · AI facial analysis'
    return () => document.documentElement.classList.remove('al-mode')
  }, [])

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [msgs, typing, pending])

  const restart = useCallback(() => { setMenu(false); setRun((r) => r + 1) }, [])

  useEffect(() => {
    const g = ++gen.current
    const check = () => { if (gen.current !== g) throw new Cancelled() }
    const push = (from: Msg['from'], node: ReactNode) => {
      check()
      const id = nextId.current++
      setMsgs((m) => [...m, { id, from, node }])
      return id
    }
    const replace = (id: number, node: ReactNode) => setMsgs((m) => m.map((x) => (x.id === id ? { ...x, node } : x)))
    const bot = async (node: ReactNode, ms = 650, from: 'bot' | 'card' = 'bot') => {
      check(); setTyping(true); await sleep(ms); check(); setTyping(false); return push(from, node)
    }
    const card = (node: ReactNode, ms = 650) => bot(node, ms, 'card')
    const choose = (choices: Choice[]) => new Promise<string | File>((resolve) => {
      check(); setPending({ choices, resolve })
    })
    const pick = async (choices: Choice[], echo = true) => {
      const v = await choose(choices)
      check()
      setPending(null)
      if (echo && typeof v === 'string') push('user', choices.find((c) => c.value === v)?.label ?? v)
      return v
    }
    const getModels = () => (models.current ??= loadModels(() => {}))

    async function photoStep(sex: Sex | null, focus: Focus): Promise<void> {
      setStep(5)
      await bot(<>Now send me a clear, <b>front-facing photo</b> of just your face.</>)
      await bot(<span className="al-tips">☀️ Light from the front&nbsp; · &nbsp;😐 Neutral expression&nbsp; · &nbsp;
        💇 Hair off your forehead&nbsp; · &nbsp;🚫 No filters or glasses</span>, 500)
      for (;;) {
        const v = await pick([{ label: '📷  Take a selfie', value: 'camera' },
          { label: '🖼️  Upload a photo', value: 'upload', file: true }], false)
        let url: string | null = null
        if (v instanceof File) url = URL.createObjectURL(v)
        else {
          url = await new Promise<string | null>((resolve) => { push('card', <Camera onDone={resolve} />) })
          check()
          setMsgs((m) => m.slice(0, -1))
          if (!url) { await bot('No problem. Pick whichever works for you.', 300); continue }
        }
        const img = await loadImage(url)
        check()
        if (!img) { await bot("I couldn't open that file. Could you try a JPG or PNG photo?"); continue }
        push('user', <img className="al-sent-photo" src={url} alt="Your photo" />)
        setStep(6)
        await bot('Got it. Give me a moment to take a careful look.', 700)
        let mdl: Models
        setTyping(true)  // models are usually loaded by now; on a slow connection the dots cover the wait
        try { mdl = await getModels() } catch {
          models.current = null
          setTyping(false)
          await bot('Sorry, the analysis models failed to load. Check your connection and try again.')
          await pick([{ label: 'Start over', value: 'restart' }]); restart(); return
        }
        check()
        setTyping(false)
        let prog: AnalyzeProgress | null = null
        const examId = push('card', <Examine img={img} progress={null} done={false} />)
        const statusId = push('bot', <span className="al-status">Mapping 478 facial landmarks…</span>)
        const status = (t: string) => replace(statusId, <span className="al-status">{t}</span>)
        const t0 = performance.now()
        const result = await analyzePhoto(mdl, img, sex, (p) => {
          if (gen.current !== g) return
          prog = p
          replace(examId, <Examine img={img} progress={p} done={false} />)
          const dt = performance.now() - t0
          if (p.main) status(dt < 1200 ? 'Mapping 478 facial landmarks…' : 'Measuring 143 features…')
        })
        check()
        // Pace the examination so each stage can be read.
        status('Measuring 143 features: eyes, brows, nose, lips, jaw, skin…')
        await sleep(Math.max(0, 1400 - (performance.now() - t0)))
        check()
        status('Comparing with 5,500 faces rated by 60 people…')
        await sleep(1100)
        check()
        if (typeof result === 'string') {
          setMsgs((m) => m.filter((x) => x.id !== statusId))
          const why: Record<string, string> = {
            noface: "I couldn't find a face in that photo. Try one where your face is larger and well lit.",
            turned: 'Your face is turned too far from the camera for accurate measurements. Look straight at the lens and try again.',
            timeout: 'That took longer than expected. Try a smaller or clearer photo.',
            badimage: "I couldn't read that image. Try a JPG or PNG.",
          }
          await bot(why[result])
          continue
        }
        replace(examId, <Examine img={img} progress={prog ?? { faces: result.faces, main: result.person }} done />)
        replace(statusId, <span className="al-status done">✓ Analysis complete</span>)
        await results(result.person.rating!, result.person.plan!, result.faces, focus, result.person.sex)
        return
      }
    }

    async function results(r: Rating, plan: GlowUpPlan, faces: number, focus: Focus, sex: Sex) {
      setStep(7)
      if (faces > 1) await bot(`I found ${faces} faces in this photo, so I analyzed the largest one.`)
      await bot("Here's your result.", 500)
      await card(<ScoreCard r={r} />, 400)
      const pct = Math.round(r.percentile)
      await bot(<>You scored <b>{toTen(r.psl).toFixed(1)} out of 10</b>, which places you higher than {pct}% of the
        reference faces{sex === 'M' ? ' for men' : ' for women'}.</>, 900)
      await bot("Let's go through it area by area, starting with what you asked about.", 800)

      const summaries = orderRegions(focus).map((reg) => summarizeRegion(reg, r.features)).filter((s): s is RegionSummary => !!s)
      const ratings = summaries.map((s) => s.rating)
      const best = Math.max(...ratings), worst = Math.min(...ratings)
      for (let i = 0; i < summaries.length; i++) {
        const s = summaries[i]
        const rank = s.rating === best ? 'best' : s.rating === worst ? 'worst' : 'other'
        await card(<RegionCard s={s} rank={rank} />, 900)
        if (i < summaries.length - 1) {
          const v = await pick([{ label: `Next: ${summaries[i + 1].region.title}`, value: 'next' },
            { label: 'Skip to my plan', value: 'skip' }])
          if (v === 'skip') break
        }
      }

      if (plan.items.length || plan.untested.length) {
        await bot(<>Here's what I'd work on. Everything is <b>non-surgical</b>, and each step was tested by simulating
          it on 300 real faces.</>, 1000)
        await card(<PlanCard plan={plan} />, 500)
        const structural = r.features.filter((f) => f.measured && f.psl < -0.05 &&
          ['eyes', 'nose', 'jaw', 'proportions', 'depth', 'symmetry'].includes(f.group)).slice(0, 2)
        if (structural.length) {
          await bot(<>Some of your gaps, like {structural.map((f) => featureInfo(f.name).label.toLowerCase()).join(' and ')},
            come from bone structure. Grooming won't change those, and I don't recommend procedures.</>, 900)
        }
        const all = [...plan.items, ...plan.untested]
        const v = await pick([{ label: '🛍️  Show me products for this plan', value: 'shop' }, { label: 'No thanks', value: 'no' }])
        if (v === 'shop') {
          const req: ShopRequest = { sex, psl: plan.current, items: all.map((it) => ({ id: it.id, title: it.title,
            reasons: it.reasons.map((x) => ({ label: x.label, you: x.you, target: x.target })) })) }
          setTyping(true)
          let res: ShopResponse
          try {
            const resp = await fetch('/api/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) })
            if (!resp.ok || !(resp.headers.get('content-type') ?? '').includes('json')) throw new Error(String(resp.status))
            res = await resp.json() as ShopResponse
          } catch { res = curated(req) }
          check(); setTyping(false)
          const titles = Object.fromEntries(all.map((it) => [it.id, it.title]))
          await card(<ShopCard res={res} titles={titles} />, 200)
        }
      } else {
        await bot("None of the tested grooming steps would move your score noticeably. You're already getting most of what's possible from skin and grooming.", 1000)
      }
      await bot('That completes your analysis. Re-take your photo in the same light after a few weeks to track your progress.', 900)

      for (;;) {
        const v = await pick([{ label: 'Analyze another photo', value: 'again' }, { label: 'See all 143 measurements', value: 'all' },
          { label: 'How does this work?', value: 'how' }])
        if (v === 'again') return photoStep(sex, focus)
        if (v === 'all') await card(<AllMeasurements r={r} />, 500)
        if (v === 'how') await howItWorks()
      }
    }

    async function howItWorks() {
      await bot(<>I map <b>478 points</b> on your face, correct for head tilt, and take <b>143 measurements</b>: canthal tilt,
        facial thirds, jaw and chin ratios, symmetry, skin texture, contrast and more.</>, 1000)
      await bot(<>Two models score them: one you can fully inspect (every measurement's weight is shown), and a neural
        network. Together they match how a panel of 60 people rated 5,500 faces with a <b>0.92 correlation</b>.</>, 1100)
      await bot("It's an estimate of one panel's judgement, not a measure of your worth, and it was trained mostly on Asian and Caucasian faces.", 900)
    }

    async function script() {
      setMsgs([]); setPending(null); setTyping(false); setStep(0)
      await bot(<>👋 Welcome to <b>Ascend Labs</b>. Let's begin your facial analysis.</>, 500)
      await bot('First, are you 18 or older?', 600)
      setStep(1)
      const age = await pick([{ label: "Yes, I'm 18+", value: 'yes' }, { label: "No, I'm under 18", value: 'no' }])
      if (age === 'no') {
        await bot("Thanks for being honest. Ascend Labs is only for adults, so we can't continue.")
        await pick([{ label: 'Start over', value: 'restart' }]); restart(); return
      }
      getModels().catch(() => { models.current = null })
      await bot(<>Your photo is analyzed <b>privately on your device</b>. It's never uploaded or stored.</>)
      setStep(2)
      const how = await pick([{ label: 'Sounds good', value: 'ok' }, { label: 'How does it work?', value: 'how' }])
      if (how === 'how') { await howItWorks(); await pick([{ label: 'Got it, continue', value: 'ok' }]) }
      setStep(3)
      await bot('Which should I calibrate your results for?')
      const sx = await pick([{ label: 'Male', value: 'M' }, { label: 'Female', value: 'F' }, { label: 'Detect automatically', value: 'auto' }])
      const sex = sx === 'auto' ? null : (sx as Sex)
      setStep(4)
      await bot('What would you most like to improve?')
      const focus = await pick([{ label: 'My overall look', value: 'overall' }, { label: 'Skin', value: 'skin' },
        { label: 'Eyes & brows', value: 'eyes' }, { label: 'Jawline & structure', value: 'jaw' }]) as Focus
      await photoStep(sex, focus)
    }

    script().catch((e) => { if (!(e instanceof Cancelled)) console.error('[Ascend]', e) })
    // A plain counter, not a DOM ref: bumping it cancels this run's pending steps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { gen.current++ }
  }, [run, restart])

  const choose = (c: Choice, file?: File) => {
    if (!pending) return
    pending.resolve(file ?? c.value)
  }

  return (
    <div className="al">
      <header className="al-head">
        <button className="al-circle" onClick={restart} aria-label="Start over" title="Start over">
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <div className="al-progress"><i style={{ width: `${Math.max(4, (step / TOTAL_STEPS) * 100)}%` }} /></div>
        <button className="al-circle" onClick={() => setMenu((m) => !m)} aria-label="More">
          <svg viewBox="0 0 24 24" width="18" height="18"><circle cx="5" cy="12" r="1.6" fill="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><circle cx="19" cy="12" r="1.6" fill="currentColor" /></svg>
        </button>
        {menu && (
          <div className="al-menu" onClick={() => setMenu(false)}>
            <button onClick={restart}>Start over</button>
            <a href="?classic">Advanced view (live camera, groups)</a>
          </div>
        )}
      </header>

      <main className="al-chat">
        <div className="al-spacer" />
        <Logo />
        {msgs.map((m) => (
          <div key={m.id} className={`al-row ${m.from === 'user' ? 'user' : 'bot'}`}>
            {m.from === 'card' ? m.node : <div className={`al-bubble ${m.from === 'user' ? 'user' : 'bot'}`}>{m.node}</div>}
          </div>
        ))}
        {typing && <Typing />}
        {pending && (
          <div className="al-choices">
            {pending.choices.map((c) => c.file ? (
              <label key={c.value} className="al-pill">{c.label}
                <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) choose(c, f) }} />
              </label>
            ) : (
              <button key={c.value} className="al-pill" onClick={() => choose(c)}>{c.label}</button>
            ))}
          </div>
        )}
        <div ref={bottom} className="al-bottom" />
      </main>
      <footer className="al-foot">Cosmetic analysis for self-improvement, not medical advice. Processed on your device.</footer>
    </div>
  )
}
