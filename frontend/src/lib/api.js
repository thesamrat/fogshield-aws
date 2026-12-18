import { FORECAST_HOURS, parseOpenMeteo } from './routeAdvisor.js'
import { analyzeLocally } from './fogshieldEngine.js'

export const API_URL = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')

/**
 * POST /analyze on the SAM HTTP API. With no VITE_API_URL the local deterministic
 * engine answers instead (MODE = LOCAL_PREVIEW). If the live call fails, the local
 * engine answers and `api_error` says why, so the UI can show an error banner.
 */
export async function analyzeTrip(payload, { timeoutMs = 35000 } = {}) {
  if (!API_URL) return analyzeLocally(payload)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${API_URL}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.rescue_card) {
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    return { ...data, aws_trace: { ...data.aws_trace, api_url: API_URL } }
  } catch (err) {
    const reason = err.name === 'AbortError' ? 'timeout' : err.message
    return analyzeLocally(payload, { apiError: `POST ${API_URL}/analyze failed: ${reason}` })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Live Open-Meteo telemetry (CC BY 4.0) for every corridor station, fetched from the browser.
 * Returns { BSB: { visibility_m, temp_c, humidity_pct }, ... , fetched_at }.
 */
export async function fetchLiveMeteo(stations, { timeoutMs = 8000 } = {}) {
  const lat = stations.map((s) => s.lat).join(',')
  const lon = stations.map((s) => s.lon).join(',')
  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${lat}&longitude=${lon}&current=temperature_2m,visibility,relative_humidity_2m`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`)
    const data = await res.json()
    const rows = Array.isArray(data) ? data : [data]
    if (rows.length !== stations.length) throw new Error('Open-Meteo returned an unexpected shape')
    const out = { fetched_at: new Date().toISOString() }
    stations.forEach((s, i) => {
      const cur = rows[i]?.current ?? {}
      if (typeof cur.visibility !== 'number') throw new Error(`No visibility reading for ${s.code}`)
      out[s.code] = {
        visibility_m: Math.round(cur.visibility),
        temp_c: cur.temperature_2m,
        humidity_pct: cur.relative_humidity_2m,
      }
    })
    return out
  } catch (err) {
    throw new Error(err.name === 'AbortError' ? 'Open-Meteo timed out' : err.message)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * GET /trips: the newest dispatches the Lambda wrote to DynamoDB (FogShieldTrips).
 * Only meaningful with VITE_API_URL; returns the raw items, newest first.
 */
export async function fetchRecentTrips({ timeoutMs = 10000 } = {}) {
  if (!API_URL) throw new Error('VITE_API_URL not set')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${API_URL}/trips`, { signal: controller.signal })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !Array.isArray(data.trips)) throw new Error(data.error || `HTTP ${res.status}`)
    return data.trips
  } catch (err) {
    throw new Error(err.name === 'AbortError' ? 'GET /trips timed out' : err.message)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Current visibility plus the next 12 hours of forecast for each station (Open-Meteo, CC BY 4.0),
 * in one request from the browser. Times come back in IST.
 */
export async function fetchRouteForecast(stations, { timeoutMs = 10000 } = {}) {
  const lat = stations.map((s) => s.lat).join(',')
  const lon = stations.map((s) => s.lon).join(',')
  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${lat}&longitude=${lon}` +
    '&current=visibility,temperature_2m,relative_humidity_2m&hourly=visibility' +
    `&forecast_hours=${FORECAST_HOURS}&timezone=Asia%2FKolkata`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`)
    return parseOpenMeteo(
      stations.map((s) => s.code),
      await res.json(),
    )
  } catch (err) {
    throw new Error(err.name === 'AbortError' ? 'Open-Meteo timed out' : err.message)
  } finally {
    clearTimeout(timer)
  }
}
