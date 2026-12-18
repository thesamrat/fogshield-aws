import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Loader2, MapPinned, RefreshCw } from 'lucide-react'
import { CORRIDOR, STATION } from '../lib/fogshieldEngine.js'
import { fetchRouteForecast } from '../lib/api.js'
import { fmtM, fogBandOf, hourLabel, recommendStop, routeBetween, sampleFoggyNight } from '../lib/routeAdvisor.js'

// MapLibre is large; load it only when this section renders.
const FogMap3D = lazy(() => import('./FogMap3D.jsx'))

const BAND = {
  dense: { label: 'Thick fog', className: 'bg-rose-500/15 text-rose-300 ring-rose-500/40' },
  mist: { label: 'Mist', className: 'bg-amber-300/15 text-amber-200 ring-amber-300/40' },
  clear: { label: 'Clear', className: 'bg-emerald-400/15 text-emerald-300 ring-emerald-400/40' },
}

const KIND_STYLE = {
  ok: 'border-emerald-400/40 bg-emerald-400/[0.07]',
  switch: 'border-rose-500/40 bg-rose-500/[0.07]',
  stay: 'border-amber-300/40 bg-amber-300/[0.07]',
}

function Select({ id, label, value, onChange, options }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[12.5px] text-slate-400">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="field !py-2 !font-sans !text-[14px]">
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  )
}

/**
 * Live fog map: the passenger gives their route, FogShield fetches live visibility and the next
 * 12 hours of forecast for every station, and recommends where to change trains or get off.
 */
export default function RoutePlanner({ onUsePlan }) {
  const [trip, setTrip] = useState({ from: 'BSB', to: 'NDLS', change: 'NDLS', mobility: 'elderly' })
  const [source, setSource] = useState('live')
  const [live, setLive] = useState({ status: 'idle', data: null, error: null, at: null })
  const [hour, setHour] = useState(0)

  const load = useCallback(async () => {
    setLive((l) => ({ ...l, status: 'loading', error: null }))
    try {
      const data = await fetchRouteForecast(CORRIDOR)
      setLive({ status: 'ok', data, error: null, at: new Date() })
    } catch (err) {
      setLive({ status: 'error', data: null, error: err.message, at: null })
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const sample = useMemo(() => sampleFoggyNight(), [])
  const usingSample = source === 'sample' || live.status === 'error'
  const forecast = usingSample ? sample : live.data

  const route = useMemo(() => routeBetween(trip.from, trip.to), [trip.from, trip.to])
  const stops = route.slice(1)

  const setField = (key, value) =>
    setTrip((t) => {
      const next = { ...t, [key]: value }
      const nextStops = next.from === next.to ? [] : routeBetween(next.from, next.to).slice(1)
      if (!nextStops.includes(next.change)) next.change = next.to
      return next
    })

  const advice = useMemo(
    () => (forecast && trip.from !== trip.to ? recommendStop(trip, forecast) : null),
    [forecast, trip],
  )

  const times = forecast?.[CORRIDOR[0].code]?.times ?? []
  const h = Math.min(hour, Math.max(0, times.length - 1))
  const shown = useMemo(
    () =>
      forecast
        ? CORRIDOR.map((s) => {
            const vis = h === 0 ? forecast[s.code].now : forecast[s.code].hourly[h]
            return { code: s.code, name: s.name, vis, band: fogBandOf(vis) }
          })
        : [],
    [forecast, h],
  )

  const usePlan = () => {
    if (!advice) return
    const code = advice.recommended
    const i = CORRIDOR.findIndex((s) => s.code === code)
    const upstream = CORRIDOR[Math.max(0, i - 1)].code
    const vis = Object.fromEntries(shown.map((s) => [s.code, s.vis]))
    onUsePlan({ junction: code, junctionVis: vis[code], train2Vis: vis[upstream], mobility: trip.mobility })
  }

  const stationOptions = CORRIDOR.map((s) => [s.code, `${s.name} (${s.code})`])

  return (
    <section aria-labelledby="planner-title" className="space-y-4 pt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="planner-title" className="flex items-center gap-2 text-xl font-bold text-slate-50">
            <MapPinned className="h-5 w-5 text-signal-cyan" aria-hidden="true" /> Live fog map: plan your route
          </h2>
          <p className="mt-1 max-w-3xl text-[14.5px] leading-snug text-slate-400">
            Tell FogShield your trip. It fetches live visibility and the next 12 hours of forecast for every station
            on the line, and recommends the safest place to change trains or get off. Taller, redder columns mean
            thicker fog.
          </p>
        </div>
        <div role="radiogroup" aria-label="Weather source" className="flex rounded-xl border border-white/[0.08] bg-obsidian p-1 text-sm font-bold">
          {[
            ['live', 'Live weather now'],
            ['sample', 'Sample foggy night'],
          ].map(([v, text]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={source === v}
              onClick={() => setSource(v)}
              className={`rounded-lg px-3 py-1.5 transition duration-300 ease-out ${
                source === v ? 'bg-signal-cyan text-obsidian' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {text}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          <Suspense
            fallback={<div className="flex h-[420px] items-center justify-center rounded-xl border border-white/[0.07] bg-obsidian text-sm text-slate-400 md:h-[520px]">Loading the 3D map…</div>}
          >
            {forecast && (
              <FogMap3D
                stations={shown}
                route={route}
                recommended={advice?.recommended}
                planned={advice?.planned}
                kind={advice?.kind}
              />
            )}
          </Suspense>
          {!forecast && (
            <div className="flex h-[420px] items-center justify-center rounded-xl border border-white/[0.07] bg-obsidian text-sm text-slate-400 md:h-[520px]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Fetching live fog for 5 stations…
            </div>
          )}

          {times.length > 0 && (
            <div className="panel flex flex-wrap items-center gap-3 px-4 py-3">
              <label htmlFor="forecast-hour" className="text-[13.5px] font-bold text-slate-200">
                Fog at
              </label>
              <span className="w-[86px] font-mono text-[15px] font-bold tabular-nums text-signal-cyan">
                {h === 0 ? 'Now' : hourLabel(times[h])}
              </span>
              <input
                id="forecast-hour"
                type="range"
                min={0}
                max={times.length - 1}
                value={h}
                onChange={(e) => setHour(Number(e.target.value))}
                className="night-scrubber min-w-[160px] flex-1"
                aria-valuetext={h === 0 ? 'now' : hourLabel(times[h])}
              />
              <span className="font-mono text-[12px] text-slate-500">next 12 h</span>
            </div>
          )}
        </div>

        <div className="space-y-4 lg:col-span-4">
          <div className="panel space-y-3 p-4">
            <h3 className="text-base font-bold text-slate-100">Your trip</h3>
            <div className="grid grid-cols-2 gap-3">
              <Select id="plan-from" label="From" value={trip.from} onChange={(v) => setField('from', v)} options={stationOptions} />
              <Select id="plan-to" label="To" value={trip.to} onChange={(v) => setField('to', v)} options={stationOptions} />
              <Select
                id="plan-change"
                label="Planned change at"
                value={trip.change}
                onChange={(v) => setField('change', v)}
                options={(stops.length ? stops : [trip.to]).map((c) => [c, STATION[c].name])}
              />
              <Select
                id="plan-mobility"
                label="Passenger"
                value={trip.mobility}
                onChange={(v) => setField('mobility', v)}
                options={[
                  ['elderly', 'Elderly / needs help'],
                  ['standard', 'Can walk fast'],
                ]}
              />
            </div>
          </div>

          {trip.from === trip.to ? (
            <p className="panel p-4 text-sm text-slate-400">Pick two different stations.</p>
          ) : advice ? (
            <div className={`space-y-3 rounded-2xl border p-4 ${KIND_STYLE[advice.kind]}`} aria-live="polite">
              <p className="text-[12.5px] font-bold uppercase tracking-[0.12em] text-slate-400">Recommendation</p>
              <p className="text-[17px] font-bold leading-snug text-slate-50">{advice.headline}</p>
              <ul className="space-y-1.5 text-[14px] leading-snug text-slate-300">
                {advice.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
                {advice.peak.worst < 200 && (
                  <li>
                    Fog peaks at {advice.peak.name} around {hourLabel(advice.peak.worstAt)} ({fmtM(advice.peak.worst)}).
                  </li>
                )}
              </ul>
              <button
                type="button"
                onClick={usePlan}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-signal-cyan py-2.5 text-sm font-bold text-obsidian transition duration-300 ease-out hover:shadow-[0_0_24px_-4px_rgba(94,234,212,0.6)] active:scale-[0.99]"
              >
                Get full advice for {STATION[advice.recommended].name} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <p className="panel p-4 text-sm text-slate-400">Waiting for the forecast…</p>
          )}

          {advice && (
            <div className="panel p-4">
              <h3 className="text-base font-bold text-slate-100">Stations on your route</h3>
              <ul className="mt-2 divide-y divide-white/[0.06]">
                {advice.stations.map((s) => {
                  const b = BAND[s.band]
                  return (
                    <li key={s.code} className="flex items-center gap-2 py-2 text-[13.5px]">
                      <span className="min-w-0 flex-1 truncate font-semibold text-slate-100">{s.name}</span>
                      <span className="font-mono text-[12.5px] tabular-nums text-slate-400" title="now">
                        {fmtM(s.now)}
                      </span>
                      <span className="text-slate-600" aria-hidden="true">
                        →
                      </span>
                      <span className="font-mono text-[12.5px] tabular-nums text-slate-200" title="worst in the next 12 hours">
                        {fmtM(s.worst)} <span className="text-slate-500">{hourLabel(s.worstAt)}</span>
                      </span>
                      <span className={`rounded px-1.5 py-px text-[11.5px] font-bold ring-1 ${b.className}`}>{b.label}</span>
                    </li>
                  )
                })}
              </ul>
              <p className="mt-2 text-[12px] text-slate-500">Now → lowest in the next 12 hours, and when.</p>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-[12px] text-slate-500">
            <span>
              {usingSample
                ? live.status === 'error'
                  ? `Live weather unavailable (${live.error}). Showing the sample night.`
                  : 'Sample foggy night from the built-in model.'
                : live.at
                  ? `Live from Open-Meteo (CC BY 4.0), fetched ${live.at.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST.`
                  : 'Fetching live weather…'}
            </span>
            {source === 'live' && (
              <button
                type="button"
                onClick={load}
                disabled={live.status === 'loading'}
                aria-label="Refresh live weather"
                className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-100 disabled:cursor-wait"
              >
                <RefreshCw className={`h-4 w-4 ${live.status === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
