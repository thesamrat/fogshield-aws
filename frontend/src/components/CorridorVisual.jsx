import { useEffect, useMemo, useState } from 'react'
import { Clock, Pause, Play, Train } from 'lucide-react'
import CorridorBackdrop from './CorridorBackdrop.jsx'
import {
  CORRIDOR,
  TIMELAPSE_STEPS,
  fogBand,
  fogSeverityAt,
  stationVisibilityAt,
  stepToLabel,
} from '../lib/fogshieldEngine.js'

// Overlay geometry, normalised 0..1 (shared with any 3D backdrop so pins line up).
const LAYOUT = {
  BSB: { x: 0.08, y: 0.72 },
  PRYJ: { x: 0.29, y: 0.66 },
  CNB: { x: 0.5, y: 0.53 },
  GZB: { x: 0.73, y: 0.36 },
  NDLS: { x: 0.9, y: 0.28 },
}
const W = 1000
const H = 360

const BAND_STYLE = {
  dense: { dot: '#f87171', text: 'text-red-300', label: 'Dense < 100 m' },
  moderate: { dot: '#fbbf24', text: 'text-amber-300', label: 'Moderate < 200 m' },
  clear: { dot: '#22d3ee', text: 'text-cyan-300', label: 'Workable ≥ 200 m' },
}

function pointAlong(points, t) {
  if (points.length === 1) return points[0]
  const segs = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
  const total = segs.reduce((a, b) => a + b, 0)
  let remaining = t * total
  for (let i = 0; i < segs.length; i += 1) {
    if (remaining <= segs[i] || i === segs.length - 1) {
      const k = segs[i] === 0 ? 0 : Math.min(1, remaining / segs[i])
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * k,
        y: points[i].y + (points[i + 1].y - points[i].y) * k,
      }
    }
    remaining -= segs[i]
  }
  return points[points.length - 1]
}

/**
 * Interactive Varanasi -> New Delhi corridor twin with the Night Fog Time-Lapse.
 *
 * Purely presentational: every piece of state lives in the parent and arrives as props.
 * Layers (bottom -> top):
 *   1. backdrop  : `renderBackdrop(ctx)` or <CorridorBackdrop /> (CSS / .webm)
 *   2. overlay   : SVG track, fog halos, station pins, train marker, verdict callouts
 *   3. controls  : time-lapse scrubber
 */
export default function CorridorVisual({
  step,
  onStepChange,
  junctionCode,
  onJunctionChange,
  verdict,
  bailoutCode,
  renderBackdrop,
  backgroundVideoSrc = import.meta.env.VITE_CORRIDOR_BG_VIDEO,
}) {
  const [playing, setPlaying] = useState(false)
  const progress = step / TIMELAPSE_STEPS
  const fogSeverity = fogSeverityAt(step)

  useEffect(() => {
    if (!playing) return undefined
    if (step >= TIMELAPSE_STEPS) {
      setPlaying(false)
      return undefined
    }
    const id = setTimeout(() => onStepChange(step + 1), 650)
    return () => clearTimeout(id)
  }, [playing, step, onStepChange])

  const stations = useMemo(
    () =>
      CORRIDOR.map((s) => {
        const visibilityM = stationVisibilityAt(s.code, step)
        return { ...s, ...LAYOUT[s.code], px: LAYOUT[s.code].x * W, py: LAYOUT[s.code].y * H, visibilityM }
      }),
    [step],
  )

  const junctionIndex = Math.max(0, CORRIDOR.findIndex((s) => s.code === junctionCode))
  const routePoints = stations.slice(0, junctionIndex + 1).map((s) => ({ x: s.px, y: s.py }))
  const train = pointAlong(routePoints, progress)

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

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 md:p-5" aria-labelledby="corridor-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="corridor-title" className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Train className="h-4 w-4 text-cyan-300" aria-hidden="true" />
          Corridor Twin: Varanasi (BSB) → New Delhi (NDLS)
        </h2>
        <ul className="flex flex-wrap gap-3 text-[11px]" aria-label="Fog legend">
          {Object.entries(BAND_STYLE).map(([band, s]) => (
            <li key={band} className="flex items-center gap-1.5 text-slate-300">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.dot }} aria-hidden="true" />
              {s.label}
            </li>
          ))}
        </ul>
      </div>

      {/* Layered stage: backdrop slot + SVG overlay */}
      <div className="relative w-full overflow-hidden rounded-xl border border-slate-800" style={{ aspectRatio: `${W} / ${H}` }}>
        <div className="absolute inset-0 z-0">
          {renderBackdrop ? (
            renderBackdrop(backdropCtx)
          ) : (
            <CorridorBackdrop progress={progress} fogSeverity={fogSeverity} videoSrc={backgroundVideoSrc} />
          )}
        </div>

        <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 z-10 h-full w-full" role="group" aria-label="Rail corridor stations">
          <defs>
            <radialGradient id="fs-fog-halo">
              <stop offset="0%" stopColor="#e2e8f0" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#e2e8f0" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Fog halos */}
          {stations.map((s) => {
            const density = 1 - Math.min(1, s.visibilityM / 800)
            return (
              <circle
                key={`fog-${s.code}`}
                cx={s.px}
                cy={s.py}
                r={40 + density * 110}
                fill="url(#fs-fog-halo)"
                opacity={0.15 + density * 0.75}
                style={{ transition: 'r 400ms, opacity 400ms' }}
              />
            )
          })}

          {/* Track */}
          <polyline
            points={stations.map((s) => `${s.px},${s.py}`).join(' ')}
            fill="none"
            stroke="#334155"
            strokeWidth="10"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points={stations.map((s) => `${s.px},${s.py}`).join(' ')}
            fill="none"
            stroke="#67e8f9"
            strokeWidth="2.5"
            strokeDasharray="10 8"
            strokeLinecap="round"
          />

          {/* Train 1 */}
          <g transform={`translate(${train.x} ${train.y})`} style={{ transition: 'transform 500ms ease-out' }}>
            <circle r="13" fill="#0891b2" stroke="#ecfeff" strokeWidth="2.5" />
            <text textAnchor="middle" dy="4" fontSize="11" fontWeight="700" fill="#ecfeff">T1</text>
          </g>

          {/* Stations */}
          {stations.map((s) => {
            const band = fogBand(s.visibilityM)
            const isJunction = s.code === junctionCode
            const isBailout = verdict === 'UPSTREAM_BAILOUT' && s.code === bailoutCode
            const isHold = verdict === 'HOLD' && isJunction
            return (
              <g
                key={s.code}
                role="button"
                tabIndex={0}
                aria-pressed={isJunction}
                aria-label={`${s.name} (${s.code}), visibility ${s.visibilityM} metres${isJunction ? ', selected transfer junction' : ''}${isBailout ? ', recommended bail-out station' : ''}`}
                onClick={() => onJunctionChange(s.code)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onJunctionChange(s.code)
                  }
                }}
                className="cursor-pointer outline-none [&:focus-visible>circle.fs-pin]:stroke-cyan-200"
              >
                <circle cx={s.px} cy={s.py} r="26" fill="transparent" />
                {isJunction && (
                  <circle className="fs-pin" cx={s.px} cy={s.py} r="20" fill="none" stroke={isHold ? '#4ade80' : '#f1f5f9'} strokeWidth="2.5" strokeDasharray={isHold ? '0' : '5 4'} />
                )}
                {isBailout && (
                  <circle cx={s.px} cy={s.py} r="22" fill="none" stroke="#fbbf24" strokeWidth="3">
                    <animate attributeName="r" values="18;28;18" dur="1.8s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="1;0.35;1" dur="1.8s" repeatCount="indefinite" />
                  </circle>
                )}
                <circle className="fs-pin" cx={s.px} cy={s.py} r="10" fill={BAND_STYLE[band].dot} stroke="#020617" strokeWidth="3" />
                <text x={s.px} y={s.py - 30} textAnchor="middle" fontSize="20" fontWeight="700" fill="#f8fafc">
                  {s.code}
                </text>
                <text x={s.px} y={s.py + 36} textAnchor="middle" fontSize="15" fill="#e2e8f0">
                  {s.name}
                </text>
                <text x={s.px} y={s.py + 55} textAnchor="middle" fontSize="15" fontWeight="700" fill={BAND_STYLE[band].dot}>
                  {s.visibilityM} m
                </text>
                {isBailout && (
                  <g transform={`translate(${s.px} ${s.py - 66})`}>
                    <rect x="-62" y="-14" width="124" height="24" rx="6" fill="#f59e0b" />
                    <text textAnchor="middle" dy="3" fontSize="12" fontWeight="800" fill="#1c1917">DEBOARD HERE</text>
                  </g>
                )}
                {isHold && (
                  <g transform={`translate(${s.px} ${s.py - 66})`}>
                    <rect x="-46" y="-14" width="92" height="24" rx="6" fill="#22c55e" />
                    <text textAnchor="middle" dy="3" fontSize="12" fontWeight="800" fill="#052e16">HOLD</text>
                  </g>
                )}
              </g>
            )
          })}
        </svg>
      </div>

      {/* Night Fog Time-Lapse scrubber */}
      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-cyan-200 hover:bg-slate-700"
          aria-label={playing ? 'Pause fog time-lapse' : 'Play fog time-lapse'}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        <div className="flex-1">
          <div className="mb-1 flex justify-between text-xs text-slate-300">
            <label htmlFor="fog-scrubber" className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Night Fog Time-Lapse
            </label>
            <span className="font-mono font-semibold text-cyan-200" aria-live="polite">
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
            className="w-full accent-cyan-400"
          />
          <div className="mt-0.5 flex justify-between font-mono text-[10px] text-slate-400" aria-hidden="true">
            <span>10 PM</span>
            <span>12 AM</span>
            <span>2 AM</span>
            <span>4 AM</span>
          </div>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-slate-400">Tap a station to make it the transfer junction.</p>
    </section>
  )
}
