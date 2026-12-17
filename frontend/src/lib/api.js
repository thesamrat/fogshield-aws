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
