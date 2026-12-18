import { useEffect, useMemo, useState } from 'react'
import { Pause, Play, Radio } from 'lucide-react'
import CorridorBackdrop from './CorridorBackdrop.jsx'
import {
  CORRIDOR,
  TIMELAPSE_STEPS,
  fogBand,
  fogSeverityAt,
  stationVisibilityAt,
  stepToClock,
  stepToLabel,
} from '../lib/fogshieldEngine.js'

// Overlay geometry, normalised 0..1 (shared with any 3D backdrop so pins line up).
const LAYOUT = {
  BSB: { x: 0.08, y: 0.74 },
  PRYJ: { x: 0.29, y: 0.67 },
  CNB: { x: 0.5, y: 0.55 },
  GZB: { x: 0.73, y: 0.4 },
  NDLS: { x: 0.9, y: 0.33 },
}
const W = 1000
const H = 380

// Indian Railways colour-light signal aspects
const ASPECT = {
  dense: { lamp: '#F43F5E', label: 'RED', desc: '< 100 m' },
  moderate: { lamp: '#FBBF24', label: 'AMBER', desc: '< 200 m' },
  clear: { lamp: '#34D399', label: 'GREEN', desc: '≥ 200 m' },
}

const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'

function pointAlong(points, t) {
  if (points.length === 1) return { ...points[0], angle: -12, seg: 0, k: 0 }
  const segs = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
  const total = segs.reduce((a, b) => a + b, 0)
  let remaining = Math.max(0, Math.min(1, t)) * total
  for (let i = 0; i < segs.length; i += 1) {
    if (remaining <= segs[i] || i === segs.length - 1) {
      const k = segs[i] === 0 ? 0 : Math.min(1, remaining / segs[i])
      const a = points[i]
      const b = points[i + 1]
      return {
        x: a.x + (b.x - a.x) * k,
        y: a.y + (b.y - a.y) * k,
        angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
        seg: i,
        k,
      }
    }
    remaining -= segs[i]
  }
  return { ...points[points.length - 1], angle: 0, seg: 0, k: 0 }
}

/** 0 at 55 m (fog wall) .. 1 at 450 m+ (clear night). */
function clarity(visibilityM) {
  return Math.max(0, Math.min(1, (visibilityM - 55) / (450 - 55)))
}

function FogDensityMeter({ severity }) {
  const pct = Math.round(severity * 100)
  const lit = Math.round(severity * 12)
  return (
    <div className="rounded-lg border border-white/10 bg-obsidian/75 px-3 py-2 backdrop-blur">
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-mono text-[11.5px] font-semibold tracking-[0.18em] text-slate-400">FOG DENSITY</span>
        <span className="font-mono text-sm font-bold tabular-nums text-slate-50">{pct}%</span>
      </div>
      <div className="mt-1.5 flex gap-[3px]" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => (
          <span
            key={i}
            className="h-2.5 w-2 rounded-[2px] transition-colors duration-300 ease-out"
            style={{
              background: i < lit ? (i < 5 ? '#34D399' : i < 9 ? '#FBBF24' : '#F43F5E') : 'rgba(148,163,184,0.14)',
              boxShadow: i < lit ? '0 0 6px currentColor' : 'none',
            }}
          />
        ))}
      </div>
    </div>
  )
}

function HeadlightGauge({ visibilityM }) {
  const c = clarity(visibilityM)
  const angle = -90 + c * 180
  const color = visibilityM < 100 ? '#F43F5E' : visibilityM < 200 ? '#FBBF24' : '#34D399'
  return (
    <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-obsidian/75 px-3 py-2 backdrop-blur">
      <svg viewBox="-50 -50 100 58" className="h-9 w-16" aria-hidden="true">
        <path d="M -40 0 A 40 40 0 0 1 40 0" fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth="7" strokeLinecap="round" />
        <path
          d="M -40 0 A 40 40 0 0 1 40 0"
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          pathLength="100"
          strokeDasharray={`${Math.max(1, c * 100)} 100`}
          style={{ transition: `stroke-dasharray 300ms ${EASE}, stroke 300ms ${EASE}` }}
        />
        <g style={{ transform: `rotate(${angle}deg)`, transition: `transform 300ms ${EASE}` }}>
          <line x1="0" y1="0" x2="0" y2="-33" stroke="#F8FAFC" strokeWidth="2.5" strokeLinecap="round" />
        </g>
        <circle r="4" fill="#F8FAFC" />
      </svg>
      <div>
        <div className="font-mono text-[11.5px] font-semibold tracking-[0.18em] text-slate-400">HEADLIGHT VIS</div>
        <div className="font-mono text-sm font-bold tabular-nums" style={{ color }}>
          {visibilityM} m
        </div>
      </div>
    </div>
  )
}

/**
 * Live rail-signal schematic of the Varanasi -> New Delhi corridor with the Night Fog Time-Lapse.
 *
 * Purely presentational: all state arrives as props.
 * Layers (bottom -> top):
 *   1. backdrop  : `renderBackdrop(ctx)` or <CorridorBackdrop /> (CSS / Eevee .webm / R3F .glb)
 *   2. radar grid
 *   3. track + Train 1 locomotive with headlight cone (SVG)
 *   4. drifting fog curtains (CSS)
 *   5. signal lamps, labels, verdict callouts (SVG)
 *   6. HUD: fog density meter, headlight gauge, clock
 */
export default function CorridorVisual({
  step,
  onStepChange,
  junctionCode,
  onJunctionChange,
  verdict,
  tone = 'idle',
  bailoutCode,
  liveVisibility,
  liveMeteoActive = false,
  conditions,
  renderBackdrop,
  backgroundVideoSrc = import.meta.env.VITE_CORRIDOR_BG_VIDEO,
}) {
  const [playing, setPlaying] = useState(false)
  const progress = step / TIMELAPSE_STEPS

  useEffect(() => {
    if (!playing) return undefined
    if (step >= TIMELAPSE_STEPS) {
      setPlaying(false)
      return undefined
    }
    const id = setTimeout(() => onStepChange(step + 1), 700)
    return () => clearTimeout(id)
  }, [playing, step, onStepChange])

  const stations = useMemo(
    () =>
      CORRIDOR.map((s) => {
        const visibilityM = liveVisibility?.[s.code] ?? stationVisibilityAt(s.code, step)
        return { ...s, ...LAYOUT[s.code], px: LAYOUT[s.code].x * W, py: LAYOUT[s.code].y * H, visibilityM }
      }),
    [step, liveVisibility],
  )

  // Fog severity: modelled night, or from live readings when LIVE METEO is on.
  const fogSeverity = liveVisibility
    ? 1 - stations.reduce((a, s) => a + clarity(s.visibilityM), 0) / stations.length
    : fogSeverityAt(step)

  const junctionIndex = Math.max(0, CORRIDOR.findIndex((s) => s.code === junctionCode))
  const route = stations.slice(0, junctionIndex + 1).map((s) => ({ x: s.px, y: s.py }))
  // Train 1 runs BSB -> junction over the night, approaching GZB around 2:30 AM.
  const train = pointAlong(route, 0.03 + progress * 0.9)
  const segA = stations[Math.min(train.seg, junctionIndex)]
  const segB = stations[Math.min(train.seg + 1, junctionIndex)]
  const trainVisibility = Math.round(segA.visibilityM + (segB.visibilityM - segA.visibilityM) * train.k)
  const beam = clarity(trainVisibility)
  const beamLength = 0.35 + beam * 2.65 // x100 px
  const beamSpread = 0.35 + beam * 0.65
  const beamOpacity = 0.18 + beam * 0.62

  const track = stations.map((s) => `${s.px},${s.py}`).join(' ')

  const backdropCtx = {
    step,
    progress,
    fogSeverity,
    junctionCode,
    verdict,
    stations: stations.map(({ code, x, y, visibilityM }) => ({ code, x, y, visibilityM })),
  }

  const togglePlay = () => {
    if (!playing && step >= TIMELAPSE_STEPS) onStepChange(0)
    setPlaying((p) => !p)
  }

  // Fog curtains roll in from the west (NDLS end) as severity rises.
  const curtains = [
    { width: 62, top: -18, height: 120, shift: 58, opacity: 0.85, anim: 'animate-fog-drift', blur: 22 },
    { width: 78, top: 10, height: 100, shift: 72, opacity: 0.6, anim: 'animate-fog-drift-rev', blur: 30 },
    { width: 95, top: -30, height: 150, shift: 90, opacity: 0.35, anim: 'animate-fog-drift', blur: 40 },
  ]

  return (
    <section className="panel p-4 md:p-5" aria-labelledby="corridor-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div>
          <p className="eyebrow">Corridor twin · NR fog-control</p>
          <h2 id="corridor-title" className="mt-0.5 text-lg font-bold text-slate-50">
            <span className="font-mono">BSB</span> → <span className="font-mono">NDLS</span> live signal schematic
          </h2>
        </div>
        <ul className="flex flex-wrap gap-3" aria-label="Signal aspect legend">
          {Object.values(ASPECT).map((a) => (
            <li key={a.label} className="flex items-center gap-1.5 font-mono text-[11.5px] text-slate-300">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: a.lamp, boxShadow: `0 0 8px ${a.lamp}` }} aria-hidden="true" />
              {a.label} <span className="text-slate-500">{a.desc}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Layered stage */}
      <div
        className="relative w-full overflow-hidden rounded-xl border border-white/[0.08] bg-obsidian"
        style={{ aspectRatio: `${W} / ${H}` }}
      >
        <div className="absolute inset-0 z-0">
          {renderBackdrop ? (
            renderBackdrop(backdropCtx)
          ) : (
            <CorridorBackdrop progress={progress} fogSeverity={fogSeverity} videoSrc={backgroundVideoSrc} />
          )}
        </div>
        <div className="radar-grid pointer-events-none absolute inset-0 z-[1]" aria-hidden="true" />

        {/* Track + locomotive */}
        <svg viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute inset-0 z-[2] h-full w-full" aria-hidden="true">
          <defs>
            <linearGradient id="fs-beam" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="#FFF7D6" stopOpacity="0.95" />
              <stop offset="55%" stopColor="#FDE68A" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#FDE68A" stopOpacity="0" />
            </linearGradient>
            <filter id="fs-soft" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="6" />
            </filter>
          </defs>
          {/* ballast glow */}
          <polyline points={track} fill="none" stroke="#5EEAD4" strokeOpacity="0.08" strokeWidth="22" strokeLinejoin="round" strokeLinecap="round" filter="url(#fs-soft)" />
          {/* sleepers */}
          <polyline points={track} fill="none" stroke="#334155" strokeWidth="12" strokeDasharray="2 7" strokeLinejoin="round" />
          {/* twin rails */}
          <polyline points={track} fill="none" stroke="#94A3B8" strokeOpacity="0.85" strokeWidth="7" strokeLinejoin="round" strokeLinecap="round" />
          <polyline points={track} fill="none" stroke="#06090F" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
          {/* travelled section */}
          <polyline
            points={route.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke="#5EEAD4"
            strokeOpacity="0.55"
            strokeWidth="1.5"
            strokeDasharray="6 6"
          />

          {/* Train 1: headlight cone narrows and dims with visibility */}
          <g transform={`translate(${train.x} ${train.y}) rotate(${train.angle})`} style={{ transition: `transform 500ms ${EASE}` }}>
            <g
              style={{
                transform: `scale(${beamLength}, ${beamSpread})`,
                transformOrigin: '0px 0px',
                opacity: beamOpacity,
                transition: `transform 300ms ${EASE}, opacity 300ms ${EASE}`,
              }}
            >
              <path d="M 14 -4 L 100 -34 Q 112 0 100 34 L 14 4 Z" fill="url(#fs-beam)" />
            </g>
            <ellipse cx="18" cy="0" rx="10" ry="7" fill="#FFF7D6" opacity={0.25 + beam * 0.5} filter="url(#fs-soft)" />
            <rect x="-20" y="-9" width="36" height="18" rx="5" fill="#0B1220" stroke="#5EEAD4" strokeWidth="2" />
            <rect x="-14" y="-4" width="12" height="8" rx="1.5" fill="#5EEAD4" opacity="0.35" />
            <circle cx="13" cy="0" r="3.2" fill="#FFF7D6" />
            <text x="-1" y="22" textAnchor="middle" fontFamily="JetBrains Mono, monospace" fontSize="11" fontWeight="700" fill="#99F6E4" transform={`rotate(${-train.angle} -1 22)`}>
              T1
            </text>
          </g>
        </svg>

        {/* Drifting fog curtains rolling in over the NDLS end */}
        <div className="pointer-events-none absolute inset-0 z-[3]" aria-hidden="true">
          <div
            className="absolute inset-0 bg-slate-300"
            style={{ opacity: fogSeverity * 0.08, transition: `opacity 300ms ${EASE}` }}
          />
          {curtains.map((c, i) => (
            <div
              key={i}
              className="absolute"
              style={{
                right: 0,
                top: `${c.top}%`,
                width: `${c.width}%`,
                height: `${c.height}%`,
                transform: `translateX(${(1 - fogSeverity) * c.shift}%)`,
                opacity: Math.min(1, fogSeverity * 1.15) * c.opacity,
                transition: `transform 300ms ${EASE}, opacity 300ms ${EASE}`,
              }}
            >
              <div
                className={`h-full w-full ${c.anim}`}
                style={{
                  background:
                    'radial-gradient(ellipse 60% 55% at 65% 50%, rgba(226,232,240,0.55), rgba(203,213,225,0.22) 45%, transparent 72%)',
                  filter: `blur(${c.blur}px)`,
                  animationDelay: `${i * -5}s`,
                }}
              />
            </div>
          ))}
        </div>

        {/* Signal lamps, labels, callouts */}
        <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 z-[4] h-full w-full" role="group" aria-label="Rail corridor stations">
          <defs>
            <filter id="fs-glow" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation="5" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          {stations.map((s) => {
            const aspect = ASPECT[fogBand(s.visibilityM)]
            const isJunction = s.code === junctionCode
            const isBailout = verdict === 'UPSTREAM_BAILOUT' && s.code === bailoutCode
            const isHold = verdict === 'HOLD' && isJunction
            const tagColor = isBailout ? '#FBBF24' : tone === 'hold' ? '#34D399' : '#FBBF24'
            return (
              <g
                key={s.code}
                role="button"
                tabIndex={0}
                aria-pressed={isJunction}
                aria-label={`${s.name} (${s.code}), visibility ${s.visibilityM} metres, ${aspect.label.toLowerCase()} aspect${isJunction ? ', selected transfer junction' : ''}${isBailout ? ', recommended bail-out station' : ''}`}
                onClick={() => onJunctionChange(s.code)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onJunctionChange(s.code)
                  }
                }}
                className="group cursor-pointer outline-none"
              >
                <circle cx={s.px} cy={s.py} r="30" fill="transparent" />
                {isBailout && (
                  <>
                    {[0, 0.6, 1.2].map((d) => (
                      <circle
                        key={d}
                        cx={s.px}
                        cy={s.py}
                        r="14"
                        fill="none"
                        stroke="#FBBF24"
                        strokeWidth="2.5"
                        className="animate-beacon"
                        style={{ transformBox: 'fill-box', transformOrigin: 'center', animationDelay: `${d}s` }}
                      />
                    ))}
                  </>
                )}
                {isJunction && (
                  <rect
                    x={s.px - 21}
                    y={s.py - 21}
                    width="42"
                    height="42"
                    rx="8"
                    fill="none"
                    stroke={isHold ? '#34D399' : '#E2E8F0'}
                    strokeOpacity="0.8"
                    strokeWidth="1.5"
                    strokeDasharray="5 4"
                    className="group-focus-visible:stroke-signal-cyan"
                  />
                )}
                {/* concentric signal lamp */}
                <circle cx={s.px} cy={s.py} r="16" fill={aspect.lamp} opacity="0.12" style={{ transition: `fill 300ms ${EASE}` }} />
                <circle cx={s.px} cy={s.py} r="13" fill="#05070C" stroke={aspect.lamp} strokeOpacity="0.55" strokeWidth="1.5" style={{ transition: `stroke 300ms ${EASE}` }} />
                <circle cx={s.px} cy={s.py} r="9.5" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
                <circle cx={s.px} cy={s.py} r="6.5" fill={aspect.lamp} filter="url(#fs-glow)" style={{ transition: `fill 300ms ${EASE}` }} />
                <circle cx={s.px - 2} cy={s.py - 2} r="1.8" fill="#fff" opacity="0.75" />

                {/* code plate */}
                <g transform={`translate(${s.px} ${s.py - 40})`}>
                  <rect x="-30" y="-13" width="60" height="22" rx="4" fill="#06090F" fillOpacity="0.85" stroke="rgba(255,255,255,0.14)" />
                  <text textAnchor="middle" y="3.5" fontFamily="JetBrains Mono, monospace" fontSize="14" fontWeight="800" letterSpacing="1.5" fill="#F8FAFC">
                    {s.code}
                  </text>
                </g>
                <text x={s.px} y={s.py + 35} textAnchor="middle" fontFamily="Space Grotesk, sans-serif" fontSize="15" fontWeight="600" fill="#E2E8F0" stroke="#06090F" strokeWidth="4" strokeOpacity="0.85" paintOrder="stroke" strokeLinejoin="round">
                  {s.name}
                </text>
                <text x={s.px} y={s.py + 54} textAnchor="middle" fontFamily="JetBrains Mono, monospace" fontSize="14" fontWeight="800" fill={aspect.lamp} stroke="#06090F" strokeWidth="4" strokeOpacity="0.9" paintOrder="stroke" strokeLinejoin="round">
                  {s.visibilityM} m
                </text>

                {(isBailout || isHold) && (
                  <g transform={`translate(${s.px} ${s.py - 74})`}>
                    <rect x="-64" y="-14" width="128" height="26" rx="5" fill={tagColor} />
                    <path d={`M -6 12 L 0 19 L 6 12 Z`} fill={tagColor} />
                    <text textAnchor="middle" y="4.5" fontFamily="JetBrains Mono, monospace" fontSize="12.5" fontWeight="800" letterSpacing="1" fill="#0B0F17">
                      {isBailout ? 'DEBOARD HERE' : 'HOLD · STAY'}
                    </text>
                  </g>
                )}
              </g>
            )
          })}
        </svg>

        {/* HUD */}
        <div className="pointer-events-none absolute left-3 top-3 z-[5] flex flex-col items-start gap-2">
          <div className="hidden sm:block">
            <FogDensityMeter severity={fogSeverity} />
          </div>
          <div className="flex items-center gap-2">
            <div className="rounded-lg border border-white/10 bg-obsidian/75 px-2.5 py-1 backdrop-blur">
              <div className="font-mono text-[11.5px] font-semibold tracking-[0.18em] text-slate-400">SIM NIGHT · IST</div>
              <div className="font-mono text-base font-bold leading-none tabular-nums text-slate-50 sm:text-2xl">{stepToClock(step)}</div>
            </div>
            {liveMeteoActive && (
              <span className="flex items-center gap-1.5 rounded-md border border-signal-cyan/40 bg-obsidian/80 px-2 py-1 font-mono text-[11px] font-bold tracking-widest text-signal-cyan">
                <span className="h-1.5 w-1.5 animate-live-dot rounded-full bg-signal-cyan" />
                LIVE METEO
              </span>
            )}
          </div>
        </div>
        <div className="pointer-events-none absolute bottom-3 right-3 z-[5] hidden sm:block">
          <HeadlightGauge visibilityM={trainVisibility} />
        </div>
      </div>

      {/* Compact HUD on phones */}
      <div className="mt-2 flex items-center justify-between gap-3 font-mono text-[11px] text-slate-300 sm:hidden">
        <span>FOG {Math.round(fogSeverity * 100)}%</span>
        <span>HEADLIGHT {trainVisibility} m</span>
      </div>

      {/* Night Fog Time-Lapse scrubber */}
      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 bg-obsidian-700 text-slate-100 transition duration-300 ease-out hover:border-signal-cyan/60 hover:text-signal-cyan hover:shadow-[0_0_18px_rgba(94,234,212,0.25)] active:scale-95"
          aria-label={playing ? 'Pause fog time-lapse' : 'Play fog time-lapse'}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-px" />}
        </button>
        <div className="flex-1">
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="fog-scrubber" className="eyebrow flex items-center gap-1.5 !text-slate-300">
              <Radio className="h-3.5 w-3.5 text-signal-cyan" aria-hidden="true" /> Night fog time-lapse
            </label>
            <span className="font-mono text-sm font-bold text-slate-50" aria-live="polite">
              {stepToLabel(step)}
            </span>
          </div>
          <input
            id="fog-scrubber"
            type="range"
            min="0"
            max={TIMELAPSE_STEPS}
            step="1"
            value={step}
            onChange={(e) => {
              setPlaying(false)
              onStepChange(Number(e.target.value))
            }}
            aria-valuetext={stepToLabel(step)}
            className="night-scrubber"
          />
          <div className="mt-1 flex justify-between font-mono text-[11px] text-slate-500" aria-hidden="true">
            <span>22:00</span>
            <span>00:00</span>
            <span>02:00</span>
            <span>04:00</span>
          </div>
        </div>
      </div>
      {conditions && (
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Conditions at this time">
          {conditions.map(([k, v, color]) => (
            <div key={k} className="rounded-lg border border-white/[0.06] bg-obsidian/60 px-2.5 py-1.5">
              <dt className="font-mono text-[11.5px] tracking-[0.14em] text-slate-500">{k}</dt>
              <dd className="font-mono text-sm font-bold tabular-nums transition-colors duration-300 ease-out" style={{ color: color || '#F1F5F9' }}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-2 text-[11px] text-slate-500">Tap a signal to make it the transfer junction.</p>
    </section>
  )
}
