import { useState } from 'react'
import type { PersonSnapshot } from '../engine'
import { featureInfo, GROUP_LABELS } from '../scoring/features'
import { strengthsWeaknesses, tierName, type FeatureResult } from '../scoring/scoring'
import type { GlowUpPlan, PlanItem } from '../scoring/glowup'
import type { Rating } from '../scoring/scoring'
import { tierColor } from './draw'
import { curated, type ShopRequest, type ShopResponse } from '../../api/plan'

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function FeatureList({ title, items, kind }: { title: string; items: FeatureResult[]; kind: 'good' | 'bad' }) {
  if (!items.length) return null
  return (
    <section className={`traits ${kind}`}>
      <h3>{title}</h3>
      <ul>
        {items.map((f) => (
          <li key={f.name}>
            <span className="trait-name">{featureInfo(f.name).label}</span>
            <span className="trait-desc">{sentence(f.description)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Plain list of every measurement: your value next to the top-rated average. */
function Measurements({ features }: { features: FeatureResult[] }) {
  const groups = [...new Set(features.map((f) => f.group))].filter((g) => g !== 'expression')
  return (
    <div className="measure">
      <div className="measure-row measure-head"><span /><span>You</span><span>Top-rated</span></div>
      {groups.map((g) => (
        <section key={g}>
          <h4>{GROUP_LABELS[g] ?? g}</h4>
          {features.filter((f) => f.group === g && !f.name.startsWith('shape_pc')).map((f) => {
            const info = featureInfo(f.name)
            return (
              <div key={f.name} className="measure-row">
                <span>{info.label}</span>
                <span className={`measure-val ${f.psl >= 0.02 ? 'good' : f.psl <= -0.02 ? 'bad' : ''}`}>{info.fmt(f.value)}</span>
                <span className="measure-ref">{info.fmt(f.target)}</span>
              </div>
            )
          })}
        </section>
      ))}
    </div>
  )
}

/** Compact weight: two decimals, no leading zero (−.05). */
const w2 = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(2).replace(/^0/, '')}`
const signed = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}`

/** Every model input, grouped, with its value, learned weights and effect on this face. */
function AllFeatures({ features }: { features: FeatureResult[] }) {
  const groups = [...new Set(features.map((f) => f.group))]
  return (
    <div className="all-wrap">
      <p className="muted small">
        Weights are learned per sex. <i>w</i> = linear weight, <i>q</i> = ideal-range (quadratic) weight, both in
        rating points per SD. <i>imp</i> = how far this input moves a typical face (PSL). <i>effect</i> = what it
        does to your score.
      </p>
      <table className="all">
        <thead><tr><th>Input</th><th>You</th><th>Top</th><th>z</th><th>w</th><th>q</th><th>imp</th><th>effect</th></tr></thead>
        {groups.map((g) => {
          const fs = features.filter((f) => f.group === g).sort((a, b) => b.importance - a.importance)
          const total = fs.reduce((t, f) => t + f.psl, 0)
          return (
            <tbody key={g}>
              <tr className="group-row"><th colSpan={7}>{GROUP_LABELS[g] ?? g} <span className="muted">({fs.length})</span></th>
                <th className={total >= 0 ? 'pos' : 'neg'}>{signed(total)}</th></tr>
              {fs.map((f) => {
                const info = featureInfo(f.name)
                return (
                  <tr key={f.name} className={f.measured ? '' : 'unmeasured'}>
                    <td>{info.label}</td>
                    <td>{f.measured ? info.fmt(f.value) : '…'}</td>
                    <td>{info.fmt(f.target)}</td>
                    <td>{f.z.toFixed(1)}</td>
                    <td>{w2(f.lin)}</td>
                    <td>{w2(f.quad)}</td>
                    <td>{w2(f.importance)}</td>
                    <td className={f.psl >= 0 ? 'pos' : 'neg'}>{signed(f.psl)}</td>
                  </tr>
                )
              })}
            </tbody>
          )
        })}
      </table>
    </div>
  )
}

const STRUCTURAL = new Set(['eyes', 'brows', 'nose', 'mouth', 'jaw', 'proportions', 'depth', 'symmetry', 'shape'])

function Reasons({ it }: { it: PlanItem }) {
  if (!it.reasons.length) return null
  return (
    <ul className="plan-why">
      {it.reasons.map((rs) => (
        <li key={rs.name}><span>{rs.label}</span><span>you {rs.you} · top-rated {rs.target}</span></li>
      ))}
    </ul>
  )
}

function Plan({ plan, features, sex }: { plan: GlowUpPlan; features: FeatureResult[]; sex: 'M' | 'F' }) {
  // Weaknesses that are bone structure: no non-surgical action changes these, so say so.
  const structural = strengthsWeaknesses(features).weaknesses.filter((f) => STRUCTURAL.has(f.group))
  return (
    <div className="plan">
      {plan.items.length > 0 ? (
        <ol>
          {plan.items.map((it) => (
            <li key={it.id}>
              <div className="plan-head">
                <span className="plan-title">{it.title}</span>
                <span className="plan-gain">+{it.gain!.toFixed(2)}</span>
              </div>
              <Reasons it={it} />
              {it.tip && <p className="plan-tip">{it.tip}</p>}
              <p className="plan-how">{it.how}</p>
              <span className="plan-pred">
                Predicted {plan.current.toFixed(2)} → {it.predicted!.toFixed(2)} · raised the score for
                {' '}{Math.round(it.success! * 100)}% of test faces
              </span>
            </li>
          ))}
        </ol>
      ) : <p className="hint plan-empty">None of the tested actions would raise your score noticeably.</p>}

      {plan.untested.length > 0 && (
        <section className="plan-extra">
          <h4>Also worth trying</h4>
          <p className="plan-sub">Based on your measurements, but these can't be simulated on a photo, so there's no prediction.</p>
          <ul>
            {plan.untested.map((it) => (
              <li key={it.id}>
                <span className="plan-title">{it.title}</span>
                <Reasons it={it} />
                {it.tip && <p className="plan-tip">{it.tip}</p>}
                <p className="plan-how">{it.how}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Shop plan={plan} sex={sex} />

      {structural.length > 0 && (
        <p className="plan-note">
          Not covered: {structural.map((f) => featureInfo(f.name).label.toLowerCase()).join(', ')}. These come from bone
          structure, and the plan doesn't suggest surgery.
        </p>
      )}
      <p className="plan-note">
        How predictions work: each action was simulated on 300 held-out photos and the full score was measured
        before and after. Predictions use those results, adjusted for your measurements. Rescan in the same light
        after a change to see your real result.
        {plan.failed.length > 0 && <> Tested but didn't raise the score: {plan.failed.join(', ').toLowerCase()}.</>}
      </p>
    </div>
  )
}

/** "Shop this plan": opt-in. Gemini (server-side) explains each action and picks product types; we link
 * them to Amazon search. Only the plan and measurements are sent, never the photo. Falls back to curated
 * picks when the server or Gemini is unavailable. */
function Shop({ plan, sex }: { plan: GlowUpPlan; sex: 'M' | 'F' }) {
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle')
  const [res, setRes] = useState<ShopResponse | null>(null)
  const all = [...plan.items, ...plan.untested]
  if (!all.length) return null
  const req: ShopRequest = { sex, psl: plan.current, items: all.map((it) => ({ id: it.id, title: it.title,
    reasons: it.reasons.map((r) => ({ label: r.label, you: r.you, target: r.target })) })) }
  const go = async () => {
    setState('loading')
    try {
      const r = await fetch('/api/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) })
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error(String(r.status))
      setRes(await r.json() as ShopResponse)
    } catch {
      setRes(curated(req))
    }
    setState('done')
  }
  const title = (id: string) => all.find((it) => it.id === id)?.title ?? id
  if (state !== 'done' || !res) {
    return (
      <section className="shop">
        <button className="shop-btn" onClick={go} disabled={state === 'loading'}>
          {state === 'loading' ? 'Finding products…' : 'Shop this plan ✨'}
        </button>
        <p className="plan-sub">Uses Gemini to explain each step and pick products. Sends only your measurements, never your photo.</p>
      </section>
    )
  }
  return (
    <section className="shop">
      <h4>Shop this plan</h4>
      <ul>
        {res.actions.map((a) => (
          <li key={a.id}>
            <span className="plan-title">{title(a.id)}</span>
            <p className="plan-how">{a.explanation}</p>
            {a.products.length > 0 && (
              <ul className="shop-products">
                {a.products.map((p) => (
                  <li key={p.query}>
                    <a href={p.url} target="_blank" rel="sponsored noopener noreferrer">{p.name} ↗</a>
                    <span>{p.why}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <p className="plan-note">
        {res.source === 'gemini' ? 'Explanations and picks written by Gemini from your measurements.'
          : 'Curated picks (AI suggestions unavailable right now).'} Links search Amazon; check reviews and
        patch-test new skincare. {res.disclosure}
      </p>
    </section>
  )
}

/** Developer view: model split and every input's learned weights. */
function Technical({ r }: { r: Rating }) {
  return (
    <>
      <p className="tech-line">
        CNN {r.cnn?.toFixed(2) ?? '—'} ({signed(r.cnnPsl ?? 0)} PSL) · feature model {r.geo.toFixed(2)}
        {' '}({signed(r.geoPsl)} PSL) · fused {r.fused.toFixed(2)}/5
      </p>
      <AllFeatures features={r.features} />
    </>
  )
}

export function PersonCard({ p, showId, still = false, onToggleSex, onRescan }: {
  p: PersonSnapshot; showId: boolean
  /** Uploaded photo: there is no live scan to prompt for, so explain instead. */
  still?: boolean
  onToggleSex: () => void; onRescan: () => void
}) {
  const [view, setView] = useState<'summary' | 'plan' | 'measurements' | 'technical'>('summary')
  const r = p.rating
  const id = showId ? <span className="pid">{p.id}</span> : null
  if (!r && still) {
    return (
      <article className="card pending">
        <header>{id}<span>{p.frontal ? 'Scoring' : 'Turned away'}</span></header>
        {p.frontal && <div className="progress"><span style={{ width: `${p.progress * 100}%` }} /></div>}
        <p className="hint">{p.frontal ? 'Measuring this face…'
          : 'This face is turned too far from the camera to score reliably. Try a photo where they face the camera.'}</p>
      </article>
    )
  }
  if (!r) {
    return (
      <article className="card pending">
        <header>{id}<span>{p.frontal ? 'Scanning' : 'Face the camera'}</span></header>
        <div className="progress"><span style={{ width: `${p.progress * 100}%` }} /></div>
        <p className="hint">{p.frontal ? 'Hold still and keep a neutral expression.'
          : 'Look straight at the camera to start the scan.'}</p>
      </article>
    )
  }
  const { strengths, weaknesses } = strengthsWeaknesses(r.features)
  const color = tierColor(r.psl)
  const pillars = r.pillars.filter((pl) => pl.name !== 'Expression')
  return (
    <article className="card" style={{ ['--tier' as string]: color }}>
      <header>{id}</header>
      <div className="score">
        <div className="score-num">{r.psl.toFixed(1)}</div>
        <div className="score-meta">
          <div className="tier">{r.tier}</div>
          <div className="pct">{tierName(r.tier)} · top {Math.max(1, Math.round(100 - r.percentile))}%</div>
        </div>
      </div>

      <div className="pillars">
        {pillars.map((pl) => (
          <div key={pl.name} className="pillar">
            <span className="pillar-name">{pl.name}</span>
            <span className="pillar-bar"><span style={{ width: `${pl.rating * 10}%` }} /></span>
            <span className="pillar-score">{pl.rating.toFixed(1)}</span>
          </div>
        ))}
      </div>

      <FeatureList title="Strengths" items={strengths} kind="good" />
      <FeatureList title="To improve" items={weaknesses} kind="bad" />

      {p.plan && p.plan.potential - r.psl >= 0.05 && (
        <button className="potential" onClick={() => setView(view === 'plan' ? 'summary' : 'plan')}>
          <span>
            <span className="potential-label">Your potential</span>
            <span className="potential-score">{r.psl.toFixed(2)} → <b>{p.plan.potential.toFixed(2)}</b></span>
          </span>
          <span className="potential-cta">{view === 'plan' ? 'Hide plan' : 'See glow-up plan'}</span>
        </button>
      )}
      {view === 'plan' && p.plan && <Plan plan={p.plan} features={r.features} sex={p.sex} />}

      <nav className="card-tabs">
        <button className={view === 'measurements' ? 'active' : ''}
          onClick={() => setView(view === 'measurements' ? 'summary' : 'measurements')}>All measurements</button>
        <button className={view === 'technical' ? 'active' : ''}
          onClick={() => setView(view === 'technical' ? 'summary' : 'technical')}>Model weights</button>
      </nav>
      {view === 'measurements' && <Measurements features={r.features} />}
      {view === 'technical' && <Technical r={r} />}

      <footer>
        <button className="text" onClick={onToggleSex} title="Scores are calibrated separately for men and women">
          Scored as {p.sex === 'M' ? 'male' : 'female'} · change</button>
        <button className="text" onClick={onRescan}>Rescan</button>
      </footer>
    </article>
  )
}
