// Ascend Labs consultation: an iMessage-style conversation that asks a few questions, takes a photo,
// examines it on-device, then walks through the result region by region like a clinician would.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { curated, type AgeBand, type ShopRequest, type ShopResponse } from '../../api/plan'
import { loadModels, type Models } from '../engine'
import type { GlowUpPlan } from '../scoring/glowup'
import type { Rating, Sex } from '../scoring/scoring'
import { analyzePhoto, loadImage, type AnalyzeProgress } from './analyze'
import { impact, orderRegions, summarizeRegion, topStrengths, type Focus, type RegionSummary } from './score'
import { featureInfo, GROUP_LABELS, PLAIN_ENDS, PLAIN_LABELS } from '../scoring/features'
import { landmarkDrift, MAX_DRIFT, previewSteps, toJpeg, toPx } from './preview'
import { authEnabled, authError, phoneEnabled, confirmPhoneCode, currentUser, displayName, emailLinkState, finishEmailLink, isEmail,
  nextSignIn, sendEmailLink, sendPhoneCode, signInWithGoogle, signOut, toE164, type User } from './auth'
import { beyondFace, BUILDS, HAIRLINES, HEIGHTS, type BeyondItem, type Build, type Hairline, type HeightBand, type Profile } from './beyond'
import { spotPhoto, spottedItems } from './detect'
import './consult.css'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const TOTAL_STEPS = 11
const RECAPTCHA_ID = 'al-recaptcha'
const REDUCED_MOTION = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

class Cancelled extends Error {}

interface Msg {
  id: number; from: 'bot' | 'user' | 'card'; node: ReactNode
  /** Sent in place of the typing bubble, so it grows out of that bubble's height instead of from nothing. */
  afterTyping?: boolean
}
interface Choice { label: string; value: string; file?: boolean }
interface TextInput { type: 'tel' | 'email' | 'text'; placeholder: string; autoComplete?: string; inputMode?: 'numeric' | 'tel' | 'email'; mask?: boolean }
interface Pending { choices: Choice[]; input?: TextInput; resolve: (v: string | File) => void }

// ---------------------------------------------------------------------------------------------------
// Small presentational pieces

function Logo() {
  return <div className="al-logo">Ascend<span>Labs</span></div>
}

function Typing() {
  return <div className="al-wrap"><div className="al-row bot"><div className="al-bubble bot al-typing"><i /><i /><i /></div></div></div>
}

function StrengthsCard({ items }: { items: string[] }) {
  return (
    <div className="al-card al-strengths">
      <span className="al-card-kicker">What's working for you</span>
      <ul>{items.map((x) => <li key={x}><span className="al-dot good">✓</span><b>{x}</b></li>)}</ul>
    </div>
  )
}

function RegionCard({ s }: { s: RegionSummary }) {
  return (
    <div className="al-card al-region">
      <div className="al-region-head"><b>{s.region.title}</b></div>
      <p className="al-verdict">{s.intro}</p>
      <ul>
        {s.strengths.map((x) => (
          <li key={x}><span className="al-dot good">✓</span><div><div className="al-row-head"><b>{x}</b></div></div></li>
        ))}
        {s.tips.map((t) => (
          <li key={t.id}>
            <span className="al-dot tip">→</span>
            <div>
              <div className="al-row-head"><b>{t.title}</b><span>{t.impact}</span></div>
              <p>{t.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function BeyondCard({ items, title = 'Beyond your face' }: { items: BeyondItem[]; title?: string }) {
  return (
    <div className="al-card al-plan">
      <div className="al-plan-head"><span>{title}</span></div>
      <ol>
        {items.map((it, i) => (
          <li key={it.id}>
            <div className="al-step"><span>{i + 1}</span><b>{it.title}</b><em>{it.kind === 'product' ? 'Product pick' : 'Free'}</em></div>
            <p>{it.how}</p>
            <small>{it.why}</small>
          </li>
        ))}
      </ol>
    </div>
  )
}

function PlanCard({ plan }: { plan: GlowUpPlan }) {
  return (
    <div className="al-card al-plan">
      <div className="al-plan-head"><span>Your personalized routine</span></div>
      <ol>
        {plan.items.map((it, i) => (
          <li key={it.id}>
            <div className="al-step"><span>{i + 1}</span><b>{it.title}</b><em>{impact(it.gain)}</em></div>
            {it.tip && <p className="al-tip">{it.tip}</p>}
            <p>{it.how}</p>
            <small>Helped {Math.round(it.success! * 100)}% of 300 test faces when simulated</small>
          </li>
        ))}
        {plan.untested.map((it) => (
          <li key={it.id} className="untested">
            <div className="al-step"><span>+</span><b>{it.title}</b><em>{impact(null)}</em></div>
            {it.tip && <p className="al-tip">{it.tip}</p>}
            <p>{it.how}</p>
            <small>Chosen from your measurements; can't be simulated on a photo</small>
          </li>
        ))}
      </ol>
    </div>
  )
}

function BeforeAfter({ before, after, steps, faithful }: { before: string; after: string; steps: string[]; faithful: boolean }) {
  return (
    <div className="al-card al-preview">
      <div className="al-ba">
        <figure><img src={before} alt="Your photo now" /><figcaption>Now</figcaption></figure>
        <figure><img src={after} alt="AI preview after your routine" /><figcaption>With your routine</figcaption></figure>
      </div>
      <p className="al-fine">AI preview of: {steps.join(' · ')}.
        {faithful ? ' Your features were checked and left unchanged.' : ''} It's an illustration, not a guarantee: real
        results vary and take weeks.</p>
    </div>
  )
}

/** The product's photo, or its initial when there is none (or it fails to load). */
function ProductPhoto({ src, name }: { src?: string; name: string }) {
  const [ok, setOk] = useState(!!src)
  return (
    <div className="al-thumb">
      {ok ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setOk(false)} />
        : <span>{name.trim()[0]?.toUpperCase()}</span>}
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
              <ProductPhoto src={p.image} name={p.name} />
              <span><b>{p.name}</b><small>{p.why}</small></span><em>{p.verified ? 'View on Amazon ↗' : 'Amazon ↗'}</em>
            </a>
          ))}
        </section>
      ))}
      <p className="al-fine">{res.source === 'gemini'
        ? 'Picked by Gemini with Google Search for your face, gender and age.'
        : 'Curated picks for your gender and age.'} Check reviews and patch-test new skincare. {res.disclosure}
        {res.actions.some((a) => a.products.some((p) => p.image?.includes('openbeautyfacts.org'))) &&
          <> Some product photos from <a href="https://world.openbeautyfacts.org" target="_blank" rel="noopener noreferrer">Open Beauty Facts</a> (CC BY-SA).</>}</p>
      {res.searchSuggestions && (
        <iframe className="al-search" title="Related Google searches" sandbox="allow-popups allow-popups-to-escape-sandbox"
          srcDoc={`<base target="_blank">${res.searchSuggestions}`} />
      )}
    </div>
  )
}

/** A measurement as a position on a line between its two plain-language ends, with the typical range shaded. */
function Scale({ name, z }: { name: string; z: number }) {
  const raw = featureInfo(name)
  const [low, high] = PLAIN_ENDS[name] ?? [raw.low, raw.high]
  const info = { ...raw, low, high }
  const pos = 50 + (Math.max(-2.2, Math.min(2.2, z)) / 2.2) * 46  // -2.2 SD .. +2.2 SD -> 4% .. 96%
  const where = Math.abs(z) < 0.6 ? 'Typical' : Math.abs(z) < 1.5 ? `Toward ${z < 0 ? info.low : info.high}` : (z < 0 ? info.low : info.high)
  return (
    <li className="al-scale">
      <div className="al-scale-head"><b>{PLAIN_LABELS[name] ?? info.label}</b><span>{where}</span></div>
      <div className="al-scale-track"><i className="al-scale-band" /><i className="al-scale-dot" style={{ left: `${pos}%` }} /></div>
      <div className="al-scale-ends"><span>{info.low}</span><span>{info.high}</span></div>
    </li>
  )
}

/** Technical or whole-face numbers that mean nothing without context, and duplicates of other rows. */
const HIDDEN = new Set(['averageness', 'dimorphism', 'mouth_ipd', 'nose_face', 'neck_width'])

function AllMeasurements({ r }: { r: Rating }) {
  const shown = r.features.filter((f) => f.measured && f.group !== 'expression' && !f.name.startsWith('shape_pc') && !HIDDEN.has(f.name))
  const groups = [...new Set(shown.map((f) => f.group))]
  return (
    <div className="al-card al-all">
      <p className="al-all-intro">Where each feature of yours sits compared with typical faces. The shaded band is the
        typical range, and neither end is better or worse: these are just what make your face yours.</p>
      {groups.map((g, i) => (
        <details key={g} open={i === 0}>
          <summary>{GROUP_LABELS[g] ?? g}</summary>
          <ul>{shown.filter((f) => f.group === g).map((f) => <Scale key={f.name} name={f.name} z={f.z} />)}</ul>
        </details>
      ))}
    </div>
  )
}

/** The photo with the 478-point mesh drawn over the face, and a scan line while the analysis runs. */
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
  const [user, setUser] = useState<User | null>(null)
  const [text, setText] = useState('')
  const gen = useRef(0)
  const nextId = useRef(0)
  const bottom = useRef<HTMLDivElement>(null)
  const models = useRef<Promise<Models> | null>(null)

  useEffect(() => {
    document.documentElement.classList.add('al-mode')
    document.title = 'Ascend Labs · AI facial analysis'
    return () => document.documentElement.classList.remove('al-mode')
  }, [])

  // Follow the conversation down, and once more after a new message has finished growing into place.
  useEffect(() => {
    const go = () => bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    go()
    const t = setTimeout(go, 480)
    return () => clearTimeout(t)
  }, [msgs, typing, pending])

  const restart = useCallback(() => { setMenu(false); setRun((r) => r + 1) }, [])
  const logOut = useCallback(async () => { await signOut(); setUser(null); restart() }, [restart])

  useEffect(() => {
    const g = ++gen.current
    const check = () => { if (gen.current !== g) throw new Cancelled() }
    const push = (from: Msg['from'], node: ReactNode, afterTyping = false) => {
      check()
      const id = nextId.current++
      setMsgs((m) => [...m, { id, from, node, afterTyping }])
      return id
    }
    const replace = (id: number, node: ReactNode) => setMsgs((m) => m.map((x) => (x.id === id ? { ...x, node } : x)))
    /** Type for a while, then send. Chat lines take longer than they need to, like a person typing a reply. */
    const bot = async (node: ReactNode, ms = 650, from: 'bot' | 'card' = 'bot') => {
      const wait = REDUCED_MOTION ? ms : from === 'bot' ? Math.max(1100, ms * 1.6) : ms * 1.2
      check(); setTyping(true); await sleep(wait); check(); setTyping(false); return push(from, node, true)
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
    /** Ask for typed text (phone number, email, code). Choices can sit beside the box, e.g. "Go back". */
    const ask = async (input: TextInput, choices: Choice[] = []) => {
      const v = await new Promise<string | File>((resolve) => { check(); setText(''); setPending({ choices, input, resolve }) })
      check()
      setPending(null)
      const typed = !choices.some((c) => c.value === v)
      if (typeof v === 'string') push('user', typed ? (input.mask ? '•'.repeat(v.length) : v) : choices.find((c) => c.value === v)!.label)
      return { value: String(v), typed }
    }
    const getModels = () => (models.current ??= loadModels(() => {}))

    /** Google, phone or email. Returns once someone is signed in (or right away when sign-in isn't set up). */
    async function signIn(): Promise<void> {
      if (!authEnabled) return
      let u: User | null = null
      try {
        const link = await emailLinkState()
        if (link === 'need-email') {
          await bot('Welcome back! To finish signing in, confirm the email address you used.')
          for (;;) {
            const { value } = await ask({ type: 'email', placeholder: 'you@example.com', autoComplete: 'email', inputMode: 'email' })
            try { u = await finishEmailLink(value); break } catch (e) { check(); await bot(authError(e)); if (!isEmail(value)) continue; break }
          }
        }
        u ??= await currentUser()
      } catch (e) { if (e instanceof Cancelled) throw e; console.error('[Ascend] auth', e) }
      check()
      if (u) { setUser(u); await bot(`Good to see you, ${displayName(u)}. 👋`, 500); return }

      await bot('First, sign in to get started.', 500)
      for (;;) {
        const how = await pick([{ label: 'Continue with Google', value: 'google' },
          ...(phoneEnabled ? [{ label: '📱  Phone number', value: 'phone' }] : []), { label: '✉️  Email', value: 'email' }], false)
        try {
          if (how === 'google') {
            push('user', 'Continue with Google')
            u = await signInWithGoogle()
          } else if (how === 'phone') {
            push('user', 'Phone number')
            u = await phoneSignIn()
          } else {
            push('user', 'Email')
            u = await emailSignIn()
          }
        } catch (e) {
          if (e instanceof Cancelled) throw e
          check()
          console.warn('[Ascend] sign-in failed:', (e as { code?: string }).code ?? e)
          await bot(authError(e))
          continue
        }
        check()
        if (!u) { await bot('No problem. How would you like to sign in?', 300); continue }
        setUser(u)
        await bot(`You're in, ${displayName(u)}. 🎉`, 400)
        return
      }
    }

    async function phoneSignIn(): Promise<User | null> {
      await bot("What's your mobile number? I'll text you a 6-digit code.", 400)
      const back: Choice[] = [{ label: 'Use another way', value: '__back' }]
      let phone: string | null = null
      while (!phone) {
        const { value, typed } = await ask({ type: 'tel', placeholder: '+1 555 123 4567', autoComplete: 'tel', inputMode: 'tel' }, back)
        if (!typed) return null
        phone = toE164(value)
        if (!phone) await bot("That doesn't look like a full number. Include the area code (and country code outside the US).", 300)
      }
      setTyping(true)
      const conf = await sendPhoneCode(phone, RECAPTCHA_ID).finally(() => setTyping(false))
      check()
      await bot(<>I texted a code to <b>{phone}</b>. Type it below.</>, 300)
      for (;;) {
        const { value, typed } = await ask({ type: 'text', placeholder: '6-digit code', autoComplete: 'one-time-code', inputMode: 'numeric' }, back)
        if (!typed) return null
        try { return await confirmPhoneCode(conf, value.replace(/\D/g, '')) } catch (e) {
          check()
          if ((e as { code?: string }).code !== 'auth/invalid-verification-code') throw e
          await bot(authError(e), 300)
        }
      }
    }

    async function emailSignIn(): Promise<User | null> {
      await bot("What's your email? I'll send you a link that signs you in, no password needed.", 400)
      const back: Choice[] = [{ label: 'Use another way', value: '__back' }]
      let email = ''
      while (!email) {
        const { value, typed } = await ask({ type: 'email', placeholder: 'you@example.com', autoComplete: 'email', inputMode: 'email' }, back)
        if (!typed) return null
        if (isEmail(value)) email = value.trim()
        else await bot("That doesn't look like an email address. Could you check it?", 300)
      }
      setTyping(true)
      await sendEmailLink(email).finally(() => setTyping(false))
      check()
      await bot(<>Sent! Open the email to <b>{email}</b> and tap the link. I'll carry on here as soon as you do.</>, 300)
      await bot(<>Don't see it within a minute? Check your <b>spam or junk</b> folder. It comes from Ascend Labs.</>, 600)
      // Firebase shares the session between tabs, so this tab continues when the link's tab signs in.
      const done = nextSignIn()
      const v = await Promise.race([done, choose([{ label: 'Use another way', value: '__back' }])])
      check()
      setPending(null)
      if (typeof v === 'string' || v instanceof File) { push('user', 'Use another way'); return null }
      return v
    }

    async function photoStep(sex: Sex, age: AgeBand, profile: Profile, focus: Focus): Promise<void> {
      setStep(9)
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
        setStep(10)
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
        status('Finding the changes that suit your face…')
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
        await results(result.person.rating!, result.person.plan!, result.faces, focus, sex, age, profile, img,
          toPx(result.person.landmarks, img.naturalWidth, img.naturalHeight))
        return
      }
    }

    async function results(r: Rating, plan: GlowUpPlan, faces: number, focus: Focus, sex: Sex, age: AgeBand, profile: Profile,
      img: HTMLImageElement, landmarks: { x: number; y: number }[]) {
      setStep(11)
      if (faces > 1) await bot(`I found ${faces} faces in this photo, so I looked at the largest one.`)
      const steps = [...plan.items, ...plan.untested]
      const beyond = beyondFace(profile, r, sex)
      let spotted: BeyondItem[] = []
      try { spotted = spottedItems(spotPhoto(img, landmarks), sex) } catch (e) { console.warn('[Ascend] spot checks failed', e) }
      // Start the product search now: it takes a while, and it runs while the person reads their results.
      const shoppable = [...steps.map((it) => ({ id: it.id, title: it.title, reasons: it.reasons.map((x) => ({ label: x.label, you: x.you })) })),
        ...[...spotted, ...beyond].filter((b) => b.kind === 'product').map((b) => ({ id: b.id, title: b.title, reasons: b.reasons }))]
      const req: ShopRequest = { sex, age, items: shoppable }
      const shop: Promise<ShopResponse> = !shoppable.length ? Promise.resolve(curated(req)) : fetch('/api/plan', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) })
        .then(async (resp) => {
          if (!resp.ok || !(resp.headers.get('content-type') ?? '').includes('json')) throw new Error(String(resp.status))
          return await resp.json() as ShopResponse
        }).catch(() => curated(req))
      const strengths = topStrengths(r.features, steps)
      if (strengths.length) {
        await bot("Here's what's already working for you.", 500)
        await card(<StrengthsCard items={strengths} />, 400)
      }
      await bot("Now let's go through your face area by area, starting with what you asked about.", 800)

      const used = new Set<string>()
      const summaries = orderRegions(focus).map((reg) => summarizeRegion(reg, r.features, steps, used))
        .filter((s): s is RegionSummary => !!s)
      for (let i = 0; i < summaries.length; i++) {
        await card(<RegionCard s={summaries[i]} />, 900)
        if (i < summaries.length - 1) {
          const v = await pick([{ label: `Next: ${summaries[i + 1].region.title}`, value: 'next' },
            { label: 'Skip to my routine', value: 'skip' }])
          if (v === 'skip') break
        }
      }

      if (plan.items.length || plan.untested.length) {
        await bot(<>Here's your <b>personalized routine</b>, most impactful first. Everything is <b>non-surgical</b>,
          and each step was tested by simulating it on 300 real faces.</>, 1000)
        await card(<PlanCard plan={plan} />, 500)
        await preview(img, landmarks, plan, sex)
      } else {
        await bot("Honestly, your face is already in great shape: none of the grooming steps I test would add much for you.", 1000)
      }
      if (spotted.length) {
        await bot(<>I also <b>spotted a few things</b> in your photo that are easy to fix:</>, 800)
        await card(<BeyondCard items={spotted} title="Also spotted in your photo" />, 500)
      }
      if (beyond.length) {
        await bot(<>And <b>beyond your face</b>: here's what fits your height, build and style.</>, 900)
        await card(<BeyondCard items={beyond} />, 500)
      }
      if (shoppable.length) {
        await bot("I've also picked one product for each step, matched to you.", 700)
        const v = await pick([{ label: '🛍️  Show products picked for me', value: 'shop' }, { label: 'Maybe later', value: 'no' }])
        if (v === 'shop') {
          setTyping(true)  // the typing dots stay up for as long as the search is still running
          const res = await shop
          check(); setTyping(false)
          const titles = Object.fromEntries([...steps, ...spotted, ...beyond].map((it) => [it.id, it.title]))
          await card(<ShopCard res={res} titles={titles} />, 200)
        }
      }
      await bot("That's your routine. Re-take your photo in the same light after a few weeks and I'll update your recommendations.", 900)

      for (;;) {
        const v = await pick([{ label: 'Analyze another photo', value: 'again' }, { label: 'See my measurements', value: 'all' },
          { label: 'How does this work?', value: 'how' }])
        if (v === 'again') return photoStep(sex, age, profile, focus)
        if (v === 'all') await card(<AllMeasurements r={r} />, 500)
        if (v === 'how') await howItWorks()
      }
    }

    /** Optional AI "after" photo of the routine. Retried once if the AI reshaped the face; the most faithful one is shown. */
    async function preview(img: HTMLImageElement, landmarks: { x: number; y: number }[], plan: GlowUpPlan, sex: Sex) {
      const ids = previewSteps(plan)
      if (!ids.length) return
      await bot(<>Want to see what this routine could look like on you? I'll use AI to apply <b>only these steps</b> to
        your photo.</>, 900)
      const v = await pick([{ label: '✨  Show my preview', value: 'yes' }, { label: 'Skip', value: 'no' }])
      if (v !== 'yes') return
      await bot('On it! Give me a few seconds to put it together.', 600)
      // The typing bubble stays up for the whole generation, like someone working on a reply.
      setTyping(true)
      const fail = async (text: string) => { setTyping(false); await bot(text) }
      const before = toJpeg(img)
      const generate = async () => {
        const resp = await fetch('/api/preview', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ image: before, steps: ids, sex }) })
        if (!resp.ok || !(resp.headers.get('content-type') ?? '').includes('json')) throw new Error(String(resp.status))
        return ((await resp.json()) as { image: string }).image
      }
      /** How far the generated face moved from the real one (lower is more faithful; Infinity if unreadable). */
      const measure = async (url: string) => {
        const out = await loadImage(url)
        const res = out && await analyzePhoto(await getModels(), out, sex, () => {})
        return res && typeof res !== 'string' ? landmarkDrift(landmarks, toPx(res.person.landmarks, out.naturalWidth, out.naturalHeight)) : Infinity
      }
      let best: { url: string; drift: number } | null = null
      // Up to two tries: if the first one reshaped the face, make another and keep the more faithful one.
      for (let attempt = 0; attempt < 2 && !(best && best.drift <= MAX_DRIFT); attempt++) {
        try {
          const url = await generate()
          check(); setTyping(true)  // measuring the result runs the face models, which can clear the dots
          const drift = await measure(url)
          check(); setTyping(true)
          console.info('[Ascend] preview landmark drift (IPD, p98):', drift.toFixed(4))
          if (!best || drift < best.drift) best = { url, drift }
        } catch (e) { if (e instanceof Cancelled) throw e; check() }
      }
      if (!best) { await fail("Sorry, the preview isn't available right now. Your routine above is unchanged."); return }
      setTyping(false)
      await card(<BeforeAfter before={before} after={best.url} faithful={best.drift <= MAX_DRIFT}
        steps={[...plan.items, ...plan.untested].filter((it) => ids.includes(it.id) || it.id === 'facialhair').map((it) => it.title)} />, 300)
    }

    async function howItWorks() {
      await bot(<>I map <b>478 points</b> on your face, correct for head tilt, and take <b>143 measurements</b>: canthal tilt,
        facial thirds, jaw and chin ratios, symmetry, skin texture, contrast and more.</>, 1000)
      await bot(<>Two models trained on <b>5,500 faces</b> rated by 60 people work out which measurements matter. I then
        simulate each grooming and skincare step on your measurements and only recommend the ones that actually help.</>, 1100)
      await bot("I never show a score or list flaws: just what's working and what you can do. The models were trained mostly on Asian and Caucasian faces.", 900)
    }

    async function script() {
      setMsgs([]); setPending(null); setTyping(false); setStep(0)
      await bot(<>👋 Welcome to <b>Ascend Labs</b>. Let's build your personalized routine.</>, 500)
      setStep(1)
      await signIn()
      getModels().catch(() => { models.current = null })
      setStep(2)
      await bot('Are you a man or a woman? I tailor your routine and products to it.')
      const sex = await pick([{ label: "👨  I'm a man", value: 'M' }, { label: "👩  I'm a woman", value: 'F' }]) as Sex
      setStep(3)
      await bot("And how old are you? Skin needs change a lot with age, so I'll match products to yours.")
      const age = await pick([{ label: 'Under 18', value: 'minor' }, { label: '18–24', value: '18-24' }, { label: '25–34', value: '25-34' },
        { label: '35–44', value: '35-44' }, { label: '45–54', value: '45-54' }, { label: '55–64', value: '55-64' }, { label: '65+', value: '65+' }])
      if (age === 'minor') {
        await bot("Thanks for being honest! Ascend Labs is built for adults, so I can't analyze photos for under-18s.")
        await pick([{ label: 'Start over', value: 'restart' }]); restart(); return
      }
      // A face photo can't show these, and they open up height, frame, hair and style advice.
      setStep(4)
      await bot('How tall are you?')
      const height = await pick(HEIGHTS) as HeightBand
      setStep(5)
      await bot('How would you describe your build?')
      const build = await pick(BUILDS) as Build
      setStep(6)
      await bot('Do you wear glasses?')
      const glasses = (await pick([{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }])) === 'yes'
      setStep(7)
      await bot('Is your hair thinning or receding at all?')
      const hair = await pick(HAIRLINES) as Hairline
      setStep(8)
      await bot('What would you like help with most?')
      const focus = await pick([{ label: 'My overall look', value: 'overall' }, { label: 'Skin', value: 'skin' },
        { label: 'Eyes & brows', value: 'eyes' }, { label: 'Jawline & structure', value: 'jaw' }]) as Focus
      await photoStep(sex, age as AgeBand, { height, build, glasses, hair }, focus)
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
            {user && <span className="al-menu-who">Signed in as {user.email ?? user.phoneNumber ?? user.displayName}</span>}
            <button onClick={restart}>Start over</button>
            {user && <button onClick={logOut}>Sign out</button>}
          </div>
        )}
      </header>

      <main className="al-chat">
        <div className="al-spacer" />
        <Logo />
        {msgs.map((m) => (
          <div key={m.id} className={`al-wrap${m.afterTyping ? ' from-typing' : ''}`}>
            <div className={`al-row ${m.from === 'user' ? 'user' : 'bot'}`}>
              {m.from === 'card' ? m.node : <div className={`al-bubble ${m.from === 'user' ? 'user' : 'bot'}`}>{m.node}</div>}
            </div>
          </div>
        ))}
        {typing && <Typing />}
        {pending?.input && (
          <form className="al-compose" onSubmit={(e) => { e.preventDefault(); if (text.trim()) pending.resolve(text.trim()) }}>
            <input autoFocus type={pending.input.type} placeholder={pending.input.placeholder} value={text}
              autoComplete={pending.input.autoComplete} inputMode={pending.input.inputMode} onChange={(e) => setText(e.target.value)} />
            <button type="submit" aria-label="Send" disabled={!text.trim()}>
              <svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </form>
        )}
        {pending && pending.choices.length > 0 && (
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
        <div id={RECAPTCHA_ID} />
        <div ref={bottom} className="al-bottom" />
      </main>
      <footer className="al-foot">Cosmetic analysis for self-improvement, not medical advice.</footer>
    </div>
  )
}
