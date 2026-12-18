/**
 * Route advisor: given a trip on the Varanasi -> New Delhi line and a visibility forecast for each
 * station, recommend the safest station to change trains or get off at, and say when fog peaks.
 *
 * Pure functions only, so they run in the browser and under `node --test`.
 */
import { CORRIDOR, DENSE_FOG_M, MODERATE_FOG_M, STATION, stationVisibilityAt } from './fogshieldEngine.js'

export const FORECAST_HOURS = 12

/** Station codes in travel order from `from` to `to` (either direction along the line). */
export function routeBetween(from, to) {
  const codes = CORRIDOR.map((s) => s.code)
  const a = codes.indexOf(from)
  const b = codes.indexOf(to)
  if (a < 0 || b < 0) throw new Error(`Unknown station: ${a < 0 ? from : to}`)
  if (a === b) return [from]
  return a < b ? codes.slice(a, b + 1) : codes.slice(b, a + 1).reverse()
}

export function fogBandOf(visibilityM) {
  if (visibilityM < DENSE_FOG_M) return 'dense'
  if (visibilityM < MODERATE_FOG_M) return 'mist'
  return 'clear'
}

/** "2026-12-19T03:00" (already local time) -> "3 AM". */
export function hourLabel(isoLocal) {
  const h = Number(String(isoLocal).slice(11, 13))
  if (Number.isNaN(h)) return '—'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12} ${h < 12 ? 'AM' : 'PM'}`
}

/** One station's forecast: now, the worst hour in the window, and when it happens. */
export function summarizeStation(code, fc) {
  const hours = fc.hourly.map((v, i) => ({ vis: v, time: fc.times[i] }))
  const worst = hours.reduce((w, h) => (h.vis < w.vis ? h : w), { vis: fc.now, time: fc.times[0] })
  return {
    code,
    name: STATION[code].name,
    now: fc.now,
    worst: Math.min(worst.vis, fc.now),
    worstAt: worst.vis < fc.now ? worst.time : fc.times[0],
    band: fogBandOf(Math.min(worst.vis, fc.now)),
  }
}

/** Least fog the passenger needs at a change station: mist is fine only if they can walk fast. */
export function neededVisibility(mobility) {
  return mobility === 'standard' ? DENSE_FOG_M : MODERATE_FOG_M
}

/**
 * Recommend where to change or get off.
 *
 * trip:     { from, to, change, mobility }   change defaults to `to`
 * forecast: { [code]: { now, hourly: number[], times: string[] } }
 */
export function recommendStop(trip, forecast) {
  const route = routeBetween(trip.from, trip.to)
  const stops = route.slice(1)
  const planned = stops.includes(trip.change) ? trip.change : trip.to
  const need = neededVisibility(trip.mobility)
  const stations = route.map((code) => summarizeStation(code, forecast[code]))
  const byCode = Object.fromEntries(stations.map((s) => [s.code, s]))
  const plan = byCode[planned]

  const peak = stations.reduce((p, s) => (s.worst < p.worst ? s : p))
  const runUnsafe = stations.filter((s) => s.worst < DENSE_FOG_M).map((s) => s.code)

  const base = { route, stations, planned, need, peak, runUnsafe }
  const who = trip.mobility === 'standard' ? 'you' : 'an elderly passenger'

  if (plan.worst >= need) {
    return {
      ...base,
      kind: 'ok',
      recommended: planned,
      headline: `Changing at ${plan.name} looks safe tonight.`,
      reasons: [
        `${plan.name} stays above ${need} m all night (lowest ${fmtM(plan.worst)} around ${hourLabel(plan.worstAt)}).`,
      ],
    }
  }

  // Look back along the route (closest to the planned stop first) for a station clear enough.
  const plannedIdx = route.indexOf(planned)
  const earlier = route.slice(1, plannedIdx).reverse().map((c) => byCode[c])
  const clearEnough = earlier.find((s) => s.worst >= need)
  const best = clearEnough ?? earlier.reduce((b, s) => (!b || s.worst > b.worst ? s : b), null)

  // Only move the passenger if the new stop is genuinely safer: out of dense fog, not just less bad.
  if (best && best.worst > plan.worst && best.worst >= DENSE_FOG_M) {
    return {
      ...base,
      kind: 'switch',
      recommended: best.code,
      headline: `Get off or change at ${best.name} instead of ${plan.name}.`,
      reasons: [
        `${plan.name} drops to ${fmtM(plan.worst)} around ${hourLabel(plan.worstAt)}, too thick for ${who} to change platforms safely.`,
        `${best.name} stays at ${fmtM(best.worst)} or better${clearEnough ? '' : ', the clearest stop before it'}.`,
      ],
    }
  }

  return {
    ...base,
    kind: 'stay',
    recommended: planned,
    headline: `Fog is thick all along your route. Stay on the train and don't run for connections.`,
    reasons: [
      `Every stop before ${plan.name} is as foggy or worse (lowest ${fmtM(peak.worst)} at ${peak.name} around ${hourLabel(peak.worstAt)}).`,
    ],
  }
}

export function fmtM(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`
}

/** Open-Meteo multi-location response -> { [code]: { now, hourly, times } }. */
export function parseOpenMeteo(codes, data) {
  const rows = Array.isArray(data) ? data : [data]
  if (rows.length !== codes.length) throw new Error('Open-Meteo returned an unexpected shape')
  return Object.fromEntries(
    codes.map((code, i) => {
      const r = rows[i] ?? {}
      const now = r.current?.visibility
      const hourly = r.hourly?.visibility
      const times = r.hourly?.time
      if (typeof now !== 'number' || !Array.isArray(hourly) || !Array.isArray(times)) {
        throw new Error(`No visibility forecast for ${code}`)
      }
      return [
        code,
        {
          now: Math.round(now),
          hourly: hourly.slice(0, FORECAST_HOURS).map((v) => (typeof v === 'number' ? Math.round(v) : now)),
          times: times.slice(0, FORECAST_HOURS),
          temp_c: r.current?.temperature_2m,
          humidity_pct: r.current?.relative_humidity_2m,
        },
      ]
    }),
  )
}

// How much clearer each station is than New Delhi on the sample night: fog is thickest in the NCR
// and thins out to the east.
const SAMPLE_CLEARER = { NDLS: 1, GZB: 1.4, CNB: 4, PRYJ: 10, BSB: 14 }

/** A foggy night from the built-in model (10 PM onward), for demos when the real night is clear. */
export function sampleFoggyNight() {
  return Object.fromEntries(
    CORRIDOR.map((s) => {
      const hourly = Array.from({ length: FORECAST_HOURS }, (_, h) =>
        Math.min(8000, Math.round(stationVisibilityAt('NDLS', Math.min(12, h * 2)) * SAMPLE_CLEARER[s.code])),
      )
      const times = Array.from({ length: FORECAST_HOURS }, (_, h) => {
        const hour = (22 + h) % 24
        const day = 22 + h >= 24 ? '20' : '19'
        return `2026-12-${day}T${String(hour).padStart(2, '0')}:00`
      })
      return [s.code, { now: hourly[0], hourly, times, temp_c: 6.5, humidity_pct: 95 }]
    }),
  )
}
