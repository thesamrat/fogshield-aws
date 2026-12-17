import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CloudFog, RefreshCw, ShieldCheck, Sparkles, Zap } from 'lucide-react'
import CorridorVisual from './components/CorridorVisual.jsx'
import RescueCard from './components/RescueCard.jsx'
import AwsTraceDrawer from './components/AwsTraceDrawer.jsx'
import { API_URL, analyzeTrip } from './lib/api.js'
import { CORRIDOR, STATION, TWO_AM_STEP, UPSTREAM_BAILOUTS, stationVisibilityAt } from './lib/fogshieldEngine.js'

const PRESETS = {
  domino: {
    label: 'Demo 1: Same-Fog Domino (HOLD)',
    hint: 'Train 2 is stuck in the same dense fog, so the connection survives.',
    step: TWO_AM_STEP,
    inputs: {
      junction_code: 'NDLS',
      passenger_mobility: 'standard',
      scheduled_layover_mins: 60,
      train1_delay_mins: 85,
      data_staleness_mins: 35,
      override_visibility_m: 80,
      train2_visibility_m: 80,
    },
  },
  bailout: {
    label: 'Demo 2: Elderly Fog Spike (BAIL OUT)',
    hint: 'Train 2 is on time and the junction is in 55 m fog. Cedar denies the sprint.',
    step: TWO_AM_STEP,
    inputs: {
      junction_code: 'NDLS',
      passenger_mobility: 'elderly',
      scheduled_layover_mins: 60,
      train1_delay_mins: 95,
      data_staleness_mins: 45,
      override_visibility_m: 55,
      train2_visibility_m: 420,
    },
  },
}

const NUMERIC_FIELDS = [
  { key: 'train1_delay_mins', label: 'Train 1 delay', unit: 'min', min: 0, max: 600 },
  { key: 'scheduled_layover_mins', label: 'Scheduled layover', unit: 'min', min: 0, max: 600 },
  { key: 'data_staleness_mins', label: 'GPS feed staleness', unit: 'min', min: 0, max: 240 },
  { key: 'override_visibility_m', label: 'Junction visibility', unit: 'm', min: 0, max: 5000 },
  { key: 'train2_visibility_m', label: 'Train 2 corridor visibility', unit: 'm', min: 0, max: 5000 },
]

function upstreamOf(code) {
  const i = CORRIDOR.findIndex((s) => s.code === code)
  return CORRIDOR[Math.max(0, i - 1)].code
}

function fogInputsAt(junctionCode, step) {
  return {
    override_visibility_m: stationVisibilityAt(junctionCode, step),
    train2_visibility_m: stationVisibilityAt(upstreamOf(junctionCode), step),
  }
}

export default function App() {
  const [step, setStep] = useState(TWO_AM_STEP)
  const [inputs, setInputs] = useState(PRESETS.bailout.inputs)
  const [linkFog, setLinkFog] = useState(true)
  const [activePreset, setActivePreset] = useState(null)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState(null)
  const [resultInputs, setResultInputs] = useState(null)
  const requestSeq = useRef(0)

  const payload = useMemo(
    () => ({
      ...inputs,
      ...Object.fromEntries(NUMERIC_FIELDS.map((f) => [f.key, Number(inputs[f.key]) || 0])),
    }),
    [inputs],
  )

  const run = useCallback(async (body) => {
    const seq = ++requestSeq.current
    setLoading(true)
    try {
      const data = await analyzeTrip(body)
      if (seq === requestSeq.current) {
        setResult(data)
        setResultInputs(body)
      }
    } finally {
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [])

  const stale = result && JSON.stringify(resultInputs) !== JSON.stringify(payload)

  // Local engine is instant and free, so keep the card live while scrubbing / editing.
  useEffect(() => {
    if (!API_URL && result && stale) run(payload)
  }, [payload, result, stale, run])

  const updateInput = (key, value) => {
    setActivePreset(null)
    setInputs((prev) => ({ ...prev, [key]: value }))
  }

  const onStepChange = useCallback(
    (next) => {
      setStep(next)
      if (linkFog) {
        setActivePreset(null)
        setInputs((prev) => ({ ...prev, ...fogInputsAt(prev.junction_code, next) }))
      }
    },
    [linkFog],
  )

  const onJunctionChange = (code) => {
    setActivePreset(null)
    setInputs((prev) => ({ ...prev, junction_code: code, ...(linkFog ? fogInputsAt(code, step) : {}) }))
  }

  const loadPreset = (id) => {
    const preset = PRESETS[id]
    setActivePreset(id)
    setStep(preset.step)
    setInputs(preset.inputs)
    run(preset.inputs)
  }

  const verdict = !stale ? result?.rescue_card?.verdict : undefined
  // Mode of the last response; before any run, the configured target.
  const currentMode = result?.aws_trace?.mode ?? (API_URL ? 'LIVE_AWS' : 'LOCAL_PREVIEW')
  const bailoutCode = UPSTREAM_BAILOUTS[inputs.junction_code]?.bailout_code

  return (
    <div className="min-h-screen bg-slate-950 px-4 pb-24 pt-5 text-slate-100 md:px-8 md:pt-7">
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Header */}
        <header className="flex flex-col gap-4 border-b border-slate-800 pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-cyan-300">
              <CloudFog className="h-4 w-4" aria-hidden="true" /> WeMakeDevs × AWS Winter Hacks 2026 · Strands + Cedar + SAM
            </p>
            <h1 className="mt-1 flex items-center gap-3 text-2xl font-black md:text-3xl">
              FogShield OS
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold tracking-wide ${
                  currentMode === 'LIVE_AWS' ? 'bg-emerald-400 text-emerald-950' : 'bg-amber-300 text-amber-950'
                }`}
              >
                {currentMode}
              </span>
            </h1>
            <p className="text-sm text-slate-300">North India Winter Rail Corridor Twin & AWS Cedar-Guarded Rescue Co-Pilot</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row" role="group" aria-label="Demo presets">
            <button
              type="button"
              onClick={() => loadPreset('domino')}
              aria-pressed={activePreset === 'domino'}
              title={PRESETS.domino.hint}
              className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold transition ${
                activePreset === 'domino'
                  ? 'border-emerald-300 bg-emerald-400 text-emerald-950'
                  : 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
              }`}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" /> {PRESETS.domino.label}
            </button>
            <button
              type="button"
              onClick={() => loadPreset('bailout')}
              aria-pressed={activePreset === 'bailout'}
              title={PRESETS.bailout.hint}
              className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold transition ${
                activePreset === 'bailout'
                  ? 'border-amber-300 bg-amber-400 text-amber-950'
                  : 'border-amber-500/60 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
              }`}
            >
              <Zap className="h-4 w-4" aria-hidden="true" /> {PRESETS.bailout.label}
            </button>
          </div>
        </header>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left column: corridor twin + inputs */}
          <div className="space-y-5 lg:col-span-7">
            <CorridorVisual
              step={step}
              onStepChange={onStepChange}
              junctionCode={inputs.junction_code}
              onJunctionChange={onJunctionChange}
              verdict={verdict}
              bailoutCode={bailoutCode}
            />

            <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 md:p-5" aria-labelledby="inputs-title">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 id="inputs-title" className="text-sm font-semibold">
                  Trip telemetry · transfer at {STATION[inputs.junction_code].name} ({inputs.junction_code})
                </h2>
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={linkFog}
                    onChange={(e) => setLinkFog(e.target.checked)}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  Time-lapse drives visibility
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                <div>
                  <label htmlFor="mobility" className="mb-1 block text-xs text-slate-300">Passenger mobility</label>
                  <select
                    id="mobility"
                    value={inputs.passenger_mobility}
                    onChange={(e) => updateInput('passenger_mobility', e.target.value)}
                    className="w-full rounded-lg border border-slate-600 bg-slate-950 px-2.5 py-2 text-sm"
                  >
                    <option value="elderly">Elderly / assisted</option>
                    <option value="standard">Standard</option>
                  </select>
                </div>
                {NUMERIC_FIELDS.map((f) => (
                  <div key={f.key}>
                    <label htmlFor={f.key} className="mb-1 block text-xs text-slate-300">
                      {f.label} <span className="text-slate-500">({f.unit})</span>
                    </label>
                    <input
                      id={f.key}
                      type="number"
                      inputMode="numeric"
                      min={f.min}
                      max={f.max}
                      value={inputs[f.key]}
                      onChange={(e) => updateInput(f.key, e.target.value)}
                      className="w-full rounded-lg border border-slate-600 bg-slate-950 px-2.5 py-2 text-sm tabular-nums"
                    />
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => run(payload)}
                disabled={loading}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 py-3 font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-70"
              >
                {loading ? <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
                {loading ? 'Running Strands Agent + AWS Cedar…' : 'Run FogShield Rescue Co-Pilot'}
              </button>
              <p className="mt-2 text-center text-[11px] text-slate-400">
                {API_URL ? `Live API: ${API_URL}/analyze` : 'VITE_API_URL not set: LOCAL_PREVIEW engine with a mirror of the Cedar policies'}
              </p>

            </section>
          </div>

          {/* Right column: rescue card + trace */}
          <div className="order-first space-y-5 lg:order-none lg:col-span-5" aria-live="polite" aria-busy={loading}>
            {stale && API_URL && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                Inputs changed since this card was generated.
                <button type="button" onClick={() => run(payload)} className="font-bold underline">
                  Re-run
                </button>
              </div>
            )}
            {result?.api_error && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-500/60 bg-red-500/10 px-3 py-2 text-xs text-red-100">
                <AlertTriangle className="mt-px h-4 w-4 shrink-0 text-red-300" aria-hidden="true" />
                <span>
                  <strong className="font-bold">Live AWS API unreachable.</strong> Showing the LOCAL_PREVIEW engine instead.
                  <span className="mt-0.5 block font-mono text-[11px] text-red-200/80">{result.api_error}</span>
                </span>
              </div>
            )}
            {result ? (
              <RescueCard result={result} />
            ) : (
              <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-700 bg-slate-900/60 p-6 text-center">
                <ShieldCheck className="h-10 w-10 text-slate-500" aria-hidden="true" />
                <p className="text-sm text-slate-300">Pick a demo preset or run the co-pilot to get the 2 AM Rescue Card.</p>
              </div>
            )}
          </div>
        </div>

        <footer className="pt-2 text-center text-[11px] text-slate-500">
          Weather: Open-Meteo (CC BY 4.0) · Guardrails: AWS Cedar · Agent: AWS Strands · Infra: AWS SAM, Lambda, DynamoDB
        </footer>
      </div>
      <AwsTraceDrawer result={result} />
    </div>
  )
}
