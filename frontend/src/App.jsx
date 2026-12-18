import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CloudFog, Loader2, Radar, RefreshCw, Satellite, ShieldCheck, Sparkles, Zap } from 'lucide-react'
import CorridorVisual from './components/CorridorVisual.jsx'
import RescueCard, { TONE } from './components/RescueCard.jsx'
import AwsTraceDrawer from './components/AwsTraceDrawer.jsx'
import PassengerMessageBox from './components/PassengerMessageBox.jsx'
import DispatchLog, { toDispatchRow } from './components/DispatchLog.jsx'
import AwsServiceStrip from './components/AwsServiceStrip.jsx'
import { API_URL, analyzeTrip, fetchLiveMeteo, fetchRecentTrips } from './lib/api.js'
import {
  CORRIDOR,
  STATION,
  TWO_AM_STEP,
  UPSTREAM_BAILOUTS,
  analyzeLocally,
  nightConditionsAt,
  stationVisibilityAt,
  verdictTone,
} from './lib/fogshieldEngine.js'

const PRESETS = {
  domino: {
    label: 'Same-Fog Domino',
    expect: 'HOLD',
    index: '01',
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
    label: 'Elderly Fog Spike',
    expect: 'BAIL OUT',
    index: '02',
    hint: 'Train 2 is on time and the junction is in 55 m fog. Cedar denies the sprint.',
    step: 9,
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
  { key: 'override_visibility_m', label: 'Junction visibility', unit: 'm', min: 0, max: 5000, weather: true },
  { key: 'train2_visibility_m', label: 'Train 2 corridor visibility', unit: 'm', min: 0, max: 5000, weather: true },
]

function upstreamOf(code) {
  const i = CORRIDOR.findIndex((s) => s.code === code)
  return CORRIDOR[Math.max(0, i - 1)].code
}

/** Everything the time-lapse controls for a junction at a given frame. */
function nightInputsAt(junctionCode, step, { includeVisibility = true } = {}) {
  const n = nightConditionsAt(step)
  return {
    train1_delay_mins: n.train1DelayMins,
    data_staleness_mins: n.dataStalenessMins,
    ...(includeVisibility
      ? { override_visibility_m: stationVisibilityAt(junctionCode, step), train2_visibility_m: n.train2VisibilityM }
      : {}),
  }
}

function liveVisibilityInputs(meteo, junctionCode) {
  return {
    override_visibility_m: meteo[junctionCode].visibility_m,
    train2_visibility_m: meteo[upstreamOf(junctionCode)].visibility_m,
  }
}

const GLOW = {
  hold: 'radial-gradient(60% 50% at 25% 0%, rgba(16,185,129,0.20), transparent 70%), radial-gradient(50% 45% at 90% 100%, rgba(45,212,191,0.10), transparent 70%)',
  caution: 'radial-gradient(60% 50% at 25% 0%, rgba(245,158,11,0.20), transparent 70%), radial-gradient(50% 45% at 90% 100%, rgba(251,191,36,0.08), transparent 70%)',
  bailout: 'radial-gradient(60% 50% at 25% 0%, rgba(244,63,94,0.20), transparent 70%), radial-gradient(55% 50% at 90% 100%, rgba(245,158,11,0.14), transparent 70%)',
  idle: 'radial-gradient(60% 50% at 25% 0%, rgba(45,212,191,0.10), transparent 70%)',
}

export default function App() {
  const [step, setStep] = useState(PRESETS.bailout.step)
  const [inputs, setInputs] = useState(PRESETS.bailout.inputs)
  const [linkNight, setLinkNight] = useState(true)
  const [activePreset, setActivePreset] = useState(null)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState(null)
  const [resultInputs, setResultInputs] = useState(null)
  const [meteo, setMeteo] = useState({ status: 'off', data: null, error: null })
  const [passengerMessage, setPassengerMessage] = useState('')
  const [sessionRuns, setSessionRuns] = useState([])
  const [trips, setTrips] = useState({ status: 'idle', rows: [], error: null })
  const requestSeq = useRef(0)
  const cardRef = useRef(null)
  const liveMeteo = meteo.status === 'live'

  const payload = useMemo(
    () => ({
      ...inputs,
      ...Object.fromEntries(NUMERIC_FIELDS.map((f) => [f.key, Number(inputs[f.key]) || 0])),
      ...(passengerMessage ? { passenger_message: passengerMessage } : {}),
    }),
    [inputs, passengerMessage],
  )

  const refreshTrips = useCallback(async () => {
    if (!API_URL) return
    setTrips((t) => ({ ...t, status: 'loading', error: null }))
    try {
      const items = await fetchRecentTrips()
      setTrips({ status: 'ok', rows: items.map(toDispatchRow), error: null })
    } catch (err) {
      setTrips((t) => ({ ...t, status: 'error', error: `GET ${API_URL}/trips failed: ${err.message}` }))
    }
  }, [])

  useEffect(() => {
    refreshTrips()
  }, [refreshTrips])

  // `log` marks a deliberate dispatch (button, scenario, passenger question); the silent
  // re-runs while scrubbing the time-lapse are not logged.
  const run = useCallback(
    async (body, { log = true } = {}) => {
      const seq = ++requestSeq.current
      setLoading(true)
      try {
        const data = await analyzeTrip(body)
        if (seq === requestSeq.current) {
          setResult(data)
          setResultInputs(body)
          // Bring the verdict and the Cedar decision into view after a deliberate dispatch.
          if (log) {
            requestAnimationFrame(() => {
              const el = cardRef.current
              if (!el) return
              const top = el.getBoundingClientRect().top
              if (top < 0 || top > window.innerHeight * 0.35) {
                const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
                window.scrollTo({ top: window.scrollY + top - 12, behavior: reduce ? 'auto' : 'smooth' })
              }
            })
          }
        }
        if (log) {
          setSessionRuns((prev) => [toDispatchRow({ ...data, input: body }), ...prev].slice(0, 12))
          if (data.aws_trace?.mode === 'LIVE_AWS') refreshTrips()
        }
      } finally {
        if (seq === requestSeq.current) setLoading(false)
      }
    },
    [refreshTrips],
  )

  const stale = result && JSON.stringify(resultInputs) !== JSON.stringify(payload)

  // Local engine is instant and free, so keep the card live while scrubbing / editing.
  useEffect(() => {
    if (!API_URL && result && stale) run(payload, { log: false })
  }, [payload, result, stale, run])

  // Instant Cedar-mirror projection drives the map + ambient light while scrubbing,
  // even before the live API has answered.
  const projection = useMemo(() => analyzeLocally(payload), [payload])
  const shown = result && !stale ? result : projection
  const verdict = shown.rescue_card.verdict
  const tone = verdictTone(verdict, shown.physics.survival_probability)
  const cardTone = result ? verdictTone(result.rescue_card.verdict, result.physics.survival_probability) : 'idle'

  const updateInput = (key, value) => {
    setActivePreset(null)
    setPassengerMessage('') // the question was about the old conditions
    if (NUMERIC_FIELDS.find((f) => f.key === key)?.weather && liveMeteo) {
      setMeteo({ status: 'off', data: null, error: null }) // manual override ends live mode
    }
    setInputs((prev) => ({ ...prev, [key]: value }))
  }

  const onStepChange = useCallback(
    (next) => {
      setStep(next)
      if (linkNight) {
        setActivePreset(null)
        setPassengerMessage('')
        setInputs((prev) => ({ ...prev, ...nightInputsAt(prev.junction_code, next, { includeVisibility: !liveMeteo }) }))
      }
    },
    [linkNight, liveMeteo],
  )

  const onJunctionChange = (code) => {
    setActivePreset(null)
    setPassengerMessage('')
    setInputs((prev) => ({
      ...prev,
      junction_code: code,
      ...(liveMeteo
        ? liveVisibilityInputs(meteo.data, code)
        : linkNight
          ? { override_visibility_m: stationVisibilityAt(code, step) }
          : {}),
    }))
  }

  const loadPreset = (id, message = '') => {
    const preset = PRESETS[id]
    setMeteo({ status: 'off', data: null, error: null })
    setActivePreset(id)
    setStep(preset.step)
    setInputs(preset.inputs)
    setPassengerMessage(message)
    run(message ? { ...preset.inputs, passenger_message: message } : preset.inputs)
  }

  const askPassenger = (message) => {
    setPassengerMessage(message)
    run({ ...payload, passenger_message: message })
  }

  const clearPassenger = () => {
    setPassengerMessage('')
    run(Object.fromEntries(Object.entries(payload).filter(([k]) => k !== 'passenger_message')), { log: false })
  }

  // Live DynamoDB rows when the API answers GET /trips; otherwise this session's runs.
  const dispatchFromDb = Boolean(API_URL) && trips.status !== 'error' && trips.status !== 'idle'
  const dispatchRows = dispatchFromDb ? trips.rows : sessionRuns

  const toggleLiveMeteo = async () => {
    if (liveMeteo) {
      setMeteo({ status: 'off', data: null, error: null })
      setInputs((prev) => ({ ...prev, ...nightInputsAt(prev.junction_code, step) }))
      return
    }
    setMeteo((m) => ({ ...m, status: 'loading', error: null }))
    try {
      const data = await fetchLiveMeteo(CORRIDOR)
      setMeteo({ status: 'live', data, error: null })
      setActivePreset(null)
      setInputs((prev) => ({ ...prev, ...liveVisibilityInputs(data, prev.junction_code) }))
    } catch (err) {
      setMeteo({ status: 'error', data: null, error: err.message })
    }
  }

  const liveVisibility = liveMeteo
    ? Object.fromEntries(CORRIDOR.map((s) => [s.code, meteo.data[s.code].visibility_m]))
    : undefined
  const junctionMeteo = liveMeteo ? meteo.data[inputs.junction_code] : null
  const currentMode = result?.aws_trace?.mode ?? (API_URL ? 'LIVE_AWS' : 'LOCAL_PREVIEW')
  const bailoutCode = UPSTREAM_BAILOUTS[inputs.junction_code]?.bailout_code
  const p = shown.physics

  const conditions = [
    ['T1 DELAY', `+${payload.train1_delay_mins} min`, payload.train1_delay_mins >= 70 ? '#FB7185' : payload.train1_delay_mins >= 45 ? '#FBBF24' : '#6EE7B7'],
    ['GPS DARK', `${payload.data_staleness_mins} min`, payload.data_staleness_mins >= 35 ? '#FB7185' : payload.data_staleness_mins >= 20 ? '#FBBF24' : '#6EE7B7'],
    [`${inputs.junction_code} VIS`, `${payload.override_visibility_m} m`, payload.override_visibility_m < 100 ? '#FB7185' : payload.override_visibility_m < 200 ? '#FBBF24' : '#6EE7B7'],
    ['SURVIVAL', `${p.survival_probability}%`, TONE[tone].accent],
  ]

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-obsidian px-4 pb-28 pt-5 text-slate-100 md:px-8 md:pt-7">
      {/* Ambient light that follows the verdict */}
      <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
        {Object.entries(GLOW).map(([k, bg]) => (
          <div key={k} className="absolute inset-0 transition-opacity duration-300 ease-out" style={{ background: bg, opacity: tone === k ? 1 : 0 }} />
        ))}
      </div>

      <div className="relative z-10 mx-auto max-w-[1600px] space-y-5">
        {/* Header */}
        <header className="flex flex-col gap-5 border-b border-white/[0.07] pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="eyebrow flex items-center gap-2 !text-signal-cyan">
              <CloudFog className="h-3.5 w-3.5" aria-hidden="true" /> Northern Railway · Fog-control cockpit
            </p>
            <h1 className="mt-1.5 flex flex-wrap items-center gap-3 text-3xl font-bold tracking-[-0.03em] text-slate-50 md:text-4xl">
              FogShield OS
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold tracking-wider transition-colors duration-300 ease-out ${
                  currentMode === 'LIVE_AWS' ? 'bg-emerald-400 text-emerald-950' : 'bg-amber-300 text-amber-950'
                }`}
              >
                {currentMode}
                {!result && API_URL ? ' · READY' : ''}
              </span>
            </h1>
            <p className="mt-1.5 max-w-2xl text-[15px] leading-snug text-slate-300">
              Winter fog makes night trains hours late. At 2 AM, FogShield tells a passenger whether to wait, run for the
              connection, or get off a station early. An AI agent suggests; Cedar policies decide what is safe.
            </p>
          </div>

          <div role="group" aria-label="Demo scenarios" className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
            <span className="eyebrow mr-1 hidden lg:inline">Scenario</span>
            <div className="flex flex-col gap-2 rounded-2xl border border-white/[0.08] bg-obsidian-900/70 p-1.5 sm:flex-row">
              {Object.entries(PRESETS).map(([id, preset]) => {
                const active = activePreset === id
                const color = id === 'domino' ? '#34D399' : '#FBBF24'
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => loadPreset(id)}
                    aria-pressed={active}
                    aria-label={`Demo ${Number(preset.index)}: ${preset.label} (${preset.expect})`}
                    title={preset.hint}
                    className="group flex items-center gap-3 rounded-xl px-3.5 py-2 text-left transition duration-300 ease-out hover:bg-white/[0.05] active:scale-[0.98]"
                    style={active ? { background: `${color}1f`, boxShadow: `inset 0 0 0 1px ${color}80, 0 0 24px -6px ${color}` } : undefined}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full transition duration-300 ease-out"
                      style={{ background: active ? color : 'rgba(148,163,184,0.35)', boxShadow: active ? `0 0 10px ${color}` : 'none' }}
                      aria-hidden="true"
                    />
                    <span>
                      <span className="block whitespace-nowrap font-mono text-[11px] tracking-[0.16em] text-slate-500">
                        DEMO {Number(preset.index)} · <span style={{ color }}>{preset.expect}</span>
                      </span>
                      <span className="block whitespace-nowrap text-[15px] font-bold leading-tight text-slate-100">{preset.label}</span>
                    </span>
                    {id === 'domino' ? (
                      <ShieldCheck className="h-4 w-4 shrink-0 text-slate-500 transition-colors duration-300 group-hover:text-emerald-300" aria-hidden="true" />
                    ) : (
                      <Zap className="h-4 w-4 shrink-0 text-slate-500 transition-colors duration-300 group-hover:text-amber-300" aria-hidden="true" />
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        </header>

        <AwsServiceStrip result={result} apiUrl={API_URL} />

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left column: corridor twin + console */}
          <div className="space-y-5 lg:col-span-7">
            <CorridorVisual
              step={step}
              onStepChange={onStepChange}
              junctionCode={inputs.junction_code}
              onJunctionChange={onJunctionChange}
              verdict={verdict}
              tone={tone}
              bailoutCode={bailoutCode}
              liveVisibility={liveVisibility}
              liveMeteoActive={liveMeteo}
              conditions={conditions}
            />

            <section className="panel p-4 md:p-5" aria-labelledby="inputs-title">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="eyebrow">Trip telemetry console</p>
                  <h2 id="inputs-title" className="mt-0.5 text-lg font-bold">
                    Transfer at {STATION[inputs.junction_code].name}{' '}
                    <span className="font-mono text-signal-cyan">{inputs.junction_code}</span>
                  </h2>
                </div>
                <label className="flex items-center gap-2 font-mono text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={linkNight}
                    onChange={(e) => setLinkNight(e.target.checked)}
                    className="h-4 w-4 accent-teal-300"
                  />
                  TIME-LAPSE DRIVES CONDITIONS
                </label>
              </div>

              {/* Station controls + live weather */}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <div role="radiogroup" aria-label="Transfer junction" className="flex flex-wrap gap-1 rounded-xl border border-white/[0.08] bg-obsidian p-1">
                  {CORRIDOR.map((s) => {
                    const active = s.code === inputs.junction_code
                    return (
                      <button
                        key={s.code}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onJunctionChange(s.code)}
                        className={`rounded-lg px-2.5 py-1.5 font-mono text-xs font-bold tracking-wider transition duration-300 ease-out ${
                          active ? 'bg-signal-cyan text-obsidian shadow-[0_0_14px_rgba(94,234,212,0.35)]' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
                        }`}
                      >
                        {s.code}
                      </button>
                    )
                  })}
                </div>
                <button
                  type="button"
                  onClick={toggleLiveMeteo}
                  aria-pressed={liveMeteo}
                  disabled={meteo.status === 'loading'}
                  className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-bold transition duration-300 ease-out active:scale-[0.98] disabled:cursor-wait ${
                    liveMeteo
                      ? 'border-signal-cyan/60 bg-signal-cyan/10 text-signal-cyan shadow-[0_0_20px_-4px_rgba(94,234,212,0.5)]'
                      : 'border-white/15 text-slate-200 hover:border-signal-cyan/50 hover:text-signal-cyan'
                  }`}
                >
                  {meteo.status === 'loading' ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Satellite className="h-4 w-4" aria-hidden="true" />
                  )}
                  Live Open-Meteo Telemetry
                  {liveMeteo && (
                    <span className="ml-1 flex items-center gap-1.5 rounded bg-signal-cyan/15 px-1.5 py-0.5 font-mono text-[11px] tracking-widest">
                      <span className="h-1.5 w-1.5 animate-live-dot rounded-full bg-signal-cyan" aria-hidden="true" />
                      LIVE METEO
                    </span>
                  )}
                </button>
              </div>
              {junctionMeteo && (
                <p className="mt-2 font-mono text-[11px] text-slate-300" aria-live="polite">
                  <span className="text-signal-cyan">{inputs.junction_code}</span> · vis {junctionMeteo.visibility_m} m · {junctionMeteo.temp_c}°C ·{' '}
                  {junctionMeteo.humidity_pct}% RH <span className="text-slate-500">· Open-Meteo {meteo.data.fetched_at.slice(11, 16)} UTC</span>
                </p>
              )}
              {meteo.status === 'error' && (
                <p role="alert" className="mt-2 font-mono text-[11px] text-rose-300">
                  Live weather unavailable: {meteo.error}. Using modelled night fog.
                </p>
              )}

              <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
                <div>
                  <label htmlFor="mobility" className="mb-1 block font-mono text-[11.5px] tracking-[0.12em] text-slate-400">
                    PASSENGER MOBILITY
                  </label>
                  <select
                    id="mobility"
                    value={inputs.passenger_mobility}
                    onChange={(e) => updateInput('passenger_mobility', e.target.value)}
                    className="field"
                  >
                    <option value="elderly">Elderly / assisted</option>
                    <option value="standard">Standard</option>
                  </select>
                </div>
                {NUMERIC_FIELDS.map((f) => (
                  <div key={f.key}>
                    <label htmlFor={f.key} className="mb-1 flex items-center justify-between font-mono text-[11.5px] tracking-[0.12em] text-slate-400">
                      <span>
                        {f.label.toUpperCase()} <span className="text-slate-600">({f.unit})</span>
                      </span>
                      {f.weather && liveMeteo && <span className="text-[11.5px] text-signal-cyan">LIVE</span>}
                    </label>
                    <input
                      id={f.key}
                      type="number"
                      inputMode="numeric"
                      min={f.min}
                      max={f.max}
                      value={inputs[f.key]}
                      onChange={(e) => updateInput(f.key, e.target.value)}
                      className={`field ${f.weather && liveMeteo ? '!border-signal-cyan/40 !text-signal-cyan' : ''}`}
                    />
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => run(payload)}
                disabled={loading}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-signal-cyan py-3.5 font-display text-base font-bold text-obsidian transition duration-300 ease-out hover:shadow-[0_0_30px_-4px_rgba(94,234,212,0.6)] active:scale-[0.99] disabled:cursor-wait disabled:opacity-70"
              >
                {loading ? <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
                {loading ? 'Running Strands agent + Cedar check…' : 'Run FogShield Rescue Co-Pilot'}
              </button>
              <p className="mt-2 text-center font-mono text-[11.5px] text-slate-500">
                {API_URL ? `POST ${API_URL}/analyze` : 'VITE_API_URL not set · LOCAL_PREVIEW engine with a mirror of the Cedar policies'}
              </p>
            </section>

            <DispatchLog
              rows={dispatchRows}
              source={dispatchFromDb ? 'dynamodb' : 'session'}
              status={trips.status}
              error={API_URL && trips.status === 'error' ? `${trips.error} · showing this session's runs` : null}
              onRefresh={refreshTrips}
              newestId={result?.trip_id}
            />
          </div>

          {/* Right column: rescue card */}
          <div className="order-first space-y-4 lg:order-none lg:col-span-5" aria-live="polite" aria-busy={loading}>
            {result?.api_error && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
                <AlertTriangle className="mt-px h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
                <span>
                  <strong className="font-bold">Live AWS API unreachable.</strong> Showing the LOCAL_PREVIEW engine instead.
                  <span className="mt-0.5 block font-mono text-[11px] text-rose-200/80">{result.api_error}</span>
                </span>
              </div>
            )}
            {stale && API_URL && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-2 font-mono text-[11px] text-amber-100">
                Conditions changed since this dispatch.
                <button type="button" onClick={() => run(payload)} className="font-bold underline underline-offset-2">
                  Re-run
                </button>
              </div>
            )}
            <PassengerMessageBox
              sentMessage={passengerMessage}
              onSend={askPassenger}
              onPanicPill={(message) => loadPreset('bailout', message)}
              onClear={clearPassenger}
              loading={loading}
            />
            {result ? (
              <div ref={cardRef} className="scroll-mt-3">
                <RescueCard result={result} tone={cardTone} />
              </div>
            ) : (
              <div className="panel flex min-h-[360px] flex-col items-center justify-center gap-4 p-8 text-center">
                <div className="relative h-16 w-16" aria-hidden="true">
                  <span className="absolute inset-0 rounded-full border border-signal-cyan/30" />
                  <span className="absolute inset-3 rounded-full border border-signal-cyan/20" />
                  <Radar className="absolute inset-0 m-auto h-7 w-7 text-signal-cyan" />
                </div>
                <div>
                  <p className="font-display text-lg font-bold text-slate-100">Awaiting dispatch</p>
                  <p className="mt-1 text-sm text-slate-400">
                    Tap the passenger question above, or pick Demo 1 or Demo 2, to issue the 2 AM rescue card.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        <footer className="pt-2 text-center font-mono text-[11.5px] text-slate-500">
          Weather: Open-Meteo (CC BY 4.0) · Policies: Cedar (open source, by AWS) · Agent: Strands Agents on Amazon Bedrock · Infra: AWS SAM, API Gateway, Lambda, DynamoDB, Amplify
        </footer>
      </div>
      <AwsTraceDrawer result={result} />
    </div>
  )
}
