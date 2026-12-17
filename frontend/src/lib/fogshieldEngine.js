/**
 * Local deterministic mirror of the FogShield backend.
 *
 * Mirrors backend/src/corridor_engine.py + the AWS Cedar policies in
 * backend/src/fog_safety.cedar so the UI works with no AWS deployment.
 * Keep the numbers here in sync with the Python engine.
 */

export const CORRIDOR = [
  { code: 'BSB', name: 'Varanasi Jn', nameHi: 'वाराणसी जंक्शन', transferMins: 15, fogFactor: 0.7, lat: 25.326, lon: 82.986 },
  { code: 'PRYJ', name: 'Prayagraj Jn', nameHi: 'प्रयागराज जंक्शन', transferMins: 18, fogFactor: 0.8, lat: 25.444, lon: 81.83 },
  { code: 'CNB', name: 'Kanpur Central', nameHi: 'कानपुर सेंट्रल', transferMins: 20, fogFactor: 0.9, lat: 26.454, lon: 80.351 },
  { code: 'GZB', name: 'Ghaziabad Jn', nameHi: 'गाज़ियाबाद जंक्शन', transferMins: 12, fogFactor: 1.0, lat: 28.651, lon: 77.429 },
  { code: 'NDLS', name: 'New Delhi', nameHi: 'नई दिल्ली', transferMins: 25, fogFactor: 1.05, lat: 28.642, lon: 77.22 },
]

export const STATION = Object.fromEntries(CORRIDOR.map((s) => [s.code, s]))

export const HOLD_THRESHOLD = 55
export const DENSE_FOG_M = 100
export const MODERATE_FOG_M = 200

export const UPSTREAM_BAILOUTS = {
  NDLS: {
    bailout_code: 'GZB',
    bailout_station: 'Ghaziabad Jn (GZB)',
    reason: 'Avoids the New Delhi outer-signal fog bottleneck (40-75 min crawl).',
    fallback: '07:15 AM UPSRTC Volvo / Intercity Express from GZB onward.',
  },
  GZB: {
    bailout_code: 'CNB',
    bailout_station: 'Kanpur Central (CNB)',
    reason: 'Leaves the NCR fog belt before the Ghaziabad yard pile-up.',
    fallback: 'Early-morning Shatabdi / Vande Bharat from CNB toward Delhi NCR.',
  },
  CNB: {
    bailout_code: 'PRYJ',
    bailout_station: 'Prayagraj Jn (PRYJ)',
    reason: 'Bypasses Kanpur Central fog congestion.',
    fallback: '06:30 AM Shatabdi / AC Sleeper Bus corridor.',
  },
  PRYJ: {
    bailout_code: 'BSB',
    bailout_station: 'Varanasi Jn (BSB)',
    reason: 'Stay at the origin hub until the Prayagraj fog front lifts.',
    fallback: 'Re-book on the first post-dawn departure from BSB.',
  },
  BSB: {
    bailout_code: 'BSB',
    bailout_station: 'Varanasi Jn (BSB)',
    reason: 'Origin junction: wait in the retiring room until visibility improves.',
    fallback: 'Re-book on the first post-dawn departure from BSB.',
  },
}

/* ------------------------------------------------------------------ Time-lapse */
// 10:00 PM -> 4:00 AM in 30-minute steps (13 frames). Each frame is a full set of night
// conditions at New Delhi, so scrubbing tells one story: clear evening, thickening mist
// around midnight, then a dense fog wall with Train 1 badly late and its GPS feed dark.
//   vis   = junction visibility at NDLS (m)    delay = Train 1 delay (min)
//   stale = GPS feed staleness (min)          t2    = Train 2 corridor visibility (m)
const NIGHT = [
  { vis: 450, delay: 20, stale: 10, t2: 500 }, // 10:00 PM  clear
  { vis: 400, delay: 26, stale: 12, t2: 450 },
  { vis: 320, delay: 32, stale: 14, t2: 190 }, // 11:00 PM  Train 2 enters mist
  { vis: 230, delay: 40, stale: 16, t2: 170 },
  { vis: 160, delay: 50, stale: 20, t2: 150 }, // 12:00 AM  thickening mist, at risk
  { vis: 150, delay: 56, stale: 24, t2: 160 },
  { vis: 100, delay: 70, stale: 32, t2: 200 }, // 1:00 AM   Train 2 clears, Train 1 crawls
  { vis: 80, delay: 80, stale: 38, t2: 250 },
  { vis: 65, delay: 88, stale: 42, t2: 280 },
  { vis: 55, delay: 95, stale: 45, t2: 300 }, // 2:30 AM   dense fog wall
  { vis: 55, delay: 98, stale: 45, t2: 320 },
  { vis: 60, delay: 100, stale: 42, t2: 340 },
  { vis: 70, delay: 100, stale: 40, t2: 350 }, // 4:00 AM
]
export const TIMELAPSE_STEPS = NIGHT.length - 1

export function stepToLabel(step) {
  const minutes = (22 * 60 + step * 30) % (24 * 60)
  const h24 = Math.floor(minutes / 60)
  const m = minutes % 60
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`
}

/** 24-hour clock label for the HUD, e.g. "02:30". */
export function stepToClock(step) {
  const minutes = (22 * 60 + step * 30) % (24 * 60)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** Step index for 2:00 AM, the classic "2 AM rescue" moment. */
export const TWO_AM_STEP = 8

function clampStep(step) {
  return Math.max(0, Math.min(TIMELAPSE_STEPS, Math.round(step)))
}

/** Train 1 delay, GPS staleness and Train 2 visibility for a time-lapse frame. */
export function nightConditionsAt(step) {
  const n = NIGHT[clampStep(step)]
  return { train1DelayMins: n.delay, dataStalenessMins: n.stale, train2VisibilityM: n.t2 }
}

/** 0 (clear, 450 m at NDLS) .. 1 (55 m fog wall). */
export function fogSeverityAt(step) {
  return Math.max(0, Math.min(1, (450 - NIGHT[clampStep(step)].vis) / 395))
}

/** Modelled visibility (m) at a station for a time-lapse frame. NDLS is foggiest; the east is clearer. */
export function stationVisibilityAt(code, step) {
  const factor = STATION[code]?.fogFactor ?? 1
  return Math.max(30, Math.min(1000, Math.round((NIGHT[clampStep(step)].vis * 1.05) / factor)))
}

/** UI tone for a verdict: hold (green), caution (amber), bailout (red), idle. */
export function verdictTone(verdict, survival) {
  if (verdict === 'UPSTREAM_BAILOUT') return 'bailout'
  if (verdict === 'SPRINT') return 'caution'
  if (verdict === 'HOLD') return survival >= 70 ? 'hold' : 'caution'
  return 'idle'
}

export function fogBand(visibilityM) {
  if (visibilityM < DENSE_FOG_M) return 'dense'
  if (visibilityM < MODERATE_FOG_M) return 'moderate'
  return 'clear'
}

/* -------------------------------------------------------------------- Physics */
export function train2DominoDelay(train1DelayMins, train2VisibilityM) {
  if (train2VisibilityM < DENSE_FOG_M) return Math.trunc(train1DelayMins * 0.9)
  if (train2VisibilityM < MODERATE_FOG_M) return Math.trunc(train1DelayMins * 0.45)
  return 0
}

export function survivalFromSlack(slackMins) {
  const prob = 100 / (1 + Math.exp(-slackMins / 6))
  return Math.max(2, Math.min(98, Math.round(prob)))
}

export function computeDualTrainSurvival({
  scheduledLayoverMins,
  train1DelayMins,
  dataStalenessMins,
  junctionCode,
  junctionVisibilityM,
  train2VisibilityM,
}) {
  const transferMins = STATION[junctionCode]?.transferMins ?? 20
  const fogMultiplier = junctionVisibilityM < 150 ? 0.55 : 0.25
  const hiddenCreepMins = Math.trunc(dataStalenessMins * fogMultiplier)
  const dominoMins = train2DominoDelay(train1DelayMins, train2VisibilityM)
  const effectiveBufferMins = Math.trunc(scheduledLayoverMins - train1DelayMins - hiddenCreepMins + dominoMins)
  const slackMins = effectiveBufferMins - transferMins
  const survivalProbability = survivalFromSlack(slackMins)
  return {
    junction: junctionCode,
    transfer_mins: transferMins,
    hidden_creep_mins: hiddenCreepMins,
    train2_domino_delay_mins: dominoMins,
    train2_in_dense_fog: train2VisibilityM < DENSE_FOG_M,
    effective_buffer_mins: effectiveBufferMins,
    slack_mins: slackMins,
    survival_probability: survivalProbability,
    physics_verdict: survivalProbability >= HOLD_THRESHOLD ? 'HOLD' : 'AT_RISK',
    junction_visibility_m: junctionVisibilityM,
    train2_visibility_m: train2VisibilityM,
  }
}

/* ------------------------------------------------------------- Cedar mirror */
// Same four policies, same order and labels as backend/src/fog_safety.cedar.
const POLICIES = [
  { id: 'permit-hold-when-survivable', effect: 'permit', action: 'HOLD', when: (p, c) => c.survival_probability >= 55 },
  {
    id: 'permit-sprint-standard-mobility',
    effect: 'permit',
    action: 'SPRINT',
    when: (p, c) => p.mobility === 'standard' && c.effective_buffer_mins >= 12 && c.junction_visibility_m >= 100,
  },
  {
    id: 'forbid-unsafe-sprint',
    effect: 'forbid',
    action: 'SPRINT',
    when: (p, c) => p.mobility !== 'standard' || c.effective_buffer_mins < 12 || c.junction_visibility_m < 100,
  },
  { id: 'permit-upstream-bailout', effect: 'permit', action: 'UPSTREAM_BAILOUT', when: (p, c) => c.survival_probability < 55 },
]

export function evaluateCedarLocally(action, mobility, context) {
  const principal = { mobility }
  const matching = POLICIES.filter((pol) => pol.action === action && pol.when(principal, context))
  const forbids = matching.filter((pol) => pol.effect === 'forbid')
  const permits = matching.filter((pol) => pol.effect === 'permit')
  const allowed = forbids.length === 0 && permits.length > 0
  const reasons = (forbids.length ? forbids : permits).map((pol) => pol.id)
  return {
    proposed_action: action,
    cedar_decision: allowed ? 'ALLOW' : 'DENY',
    reasons: reasons.length ? reasons : ['no-matching-permit (default deny)'],
    errors: [],
  }
}

export function decideRescueAction(physics, mobility) {
  const ctx = {
    effective_buffer_mins: physics.effective_buffer_mins,
    junction_visibility_m: physics.junction_visibility_m,
    survival_probability: physics.survival_probability,
  }
  const candidates = [physics.survival_probability >= HOLD_THRESHOLD ? 'HOLD' : 'SPRINT', 'UPSTREAM_BAILOUT']
  const trace = []
  for (const action of candidates) {
    const decision = evaluateCedarLocally(action, mobility, ctx)
    trace.push(decision)
    if (decision.cedar_decision === 'ALLOW') return { verdict: action, cedar_trace: trace }
  }
  return { verdict: 'HOLD', cedar_trace: trace }
}

/* -------------------------------------------------------------- Rescue card */
export function buildRescueCard(verdict, junctionCode, physics, mobility) {
  const node = STATION[junctionCode] ?? STATION.NDLS
  const bailout = UPSTREAM_BAILOUTS[junctionCode] ?? UPSTREAM_BAILOUTS.NDLS
  const bailNode = STATION[bailout.bailout_code]
  const prob = physics.survival_probability
  const buffer = physics.effective_buffer_mins

  if (verdict === 'HOLD') {
    return {
      verdict,
      english_action: `HOLD. Do not cancel or rush. Your connecting train is crawling through the same fog bank, so your connection at ${node.name} (${junctionCode}) is still ${prob}% likely to survive. Stay seated and keep your ticket.`,
      hindi_action: `रुकिए। टिकट रद्द न करें और जल्दबाज़ी न करें। आपकी अगली ट्रेन भी उसी कोहरे में देर से चल रही है, इसलिए ${node.nameHi} (${junctionCode}) पर कनेक्शन मिलने की संभावना ${prob}% है। अपनी सीट पर बने रहें।`,
      family_sms: `FogShield update: Train delayed by fog, but my connecting train is delayed too. Connection at ${junctionCode} still ${prob}% safe. Staying on board, no need to rush.`,
      bailout: null,
    }
  }
  if (verdict === 'SPRINT') {
    return {
      verdict,
      english_action: `SPRINT (cleared by Cedar). You have ${buffer} min at ${node.name} (${junctionCode}). Move to the exit door before arrival and go straight to the connecting platform.`,
      hindi_action: `तेज़ी से प्लेटफ़ॉर्म बदलें (Cedar द्वारा अनुमत)। ${node.nameHi} (${junctionCode}) पर आपके पास ${buffer} मिनट हैं। पहुँचने से पहले दरवाज़े के पास आ जाएँ और सीधे अगली ट्रेन के प्लेटफ़ॉर्म पर जाएँ।`,
      family_sms: `FogShield update: Tight connection at ${junctionCode} (${buffer} min). Changing platforms quickly. Will message once on the next train.`,
      bailout: null,
    }
  }
  const who = mobility !== 'standard' ? 'an elderly / assisted traveller' : 'you'
  return {
    verdict: 'UPSTREAM_BAILOUT',
    english_action: `BAIL OUT at ${bailout.bailout_station}. A platform sprint at ${node.name} is unsafe for ${who} in this fog (Cedar DENY). Deboard one junction early. ${bailout.reason} Next: ${bailout.fallback}`,
    hindi_action: `${bailNode.nameHi} (${bailout.bailout_code}) पर ही उतर जाइए। घने कोहरे में ${node.nameHi} पर दौड़कर ट्रेन बदलना सुरक्षित नहीं है (Cedar ने मना किया)। एक स्टेशन पहले उतरें और वहाँ से आगे की यात्रा करें।`,
    family_sms: `FogShield update: Dense fog near ${node.name}. Getting off early at ${bailout.bailout_station} for a safer onward connection. Will call once I'm on the next bus/train.`,
    bailout: { ...bailout },
  }
}

function stableTripId(payload) {
  let h = 2166136261
  const s = JSON.stringify(payload)
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `FS-L${(h >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 7)}`
}

/** Full local analysis with the same response shape as POST /analyze. */
export function analyzeLocally(payload, { apiError = null } = {}) {
  const mode = 'LOCAL_PREVIEW'
  const junction = STATION[payload.junction_code] ? payload.junction_code : 'NDLS'
  const mobility = payload.passenger_mobility || 'elderly'
  const physics = computeDualTrainSurvival({
    scheduledLayoverMins: Number(payload.scheduled_layover_mins),
    train1DelayMins: Number(payload.train1_delay_mins),
    dataStalenessMins: Number(payload.data_staleness_mins),
    junctionCode: junction,
    junctionVisibilityM: Number(payload.override_visibility_m),
    train2VisibilityM: Number(payload.train2_visibility_m),
  })
  const decision = decideRescueAction(physics, mobility)
  const tripId = stableTripId(payload)
  return {
    trip_id: tripId,
    mode,
    live_weather: {
      station: junction,
      name: STATION[junction].name,
      visibility_m: physics.junction_visibility_m,
      temp_c: 6.5,
      humidity_pct: 95,
      source: 'local-simulation',
    },
    physics,
    rescue_card: { ...buildRescueCard(decision.verdict, junction, physics, mobility), cedar_trace: decision.cedar_trace },
    cedar_trace: decision.cedar_trace,
    agent_mode: 'local_preview',
    agent_output: null,
    agent_error: null,
    api_error: apiError,
    aws_trace: {
      mode,
      agent_mode: 'local_preview',
      trip_id: tripId,
      dynamodb_table: 'FogShieldTrips',
      lambda_request_id: 'n/a (local engine)',
      timestamp_utc: new Date().toISOString(),
      dynamodb_status: 'NOT_PERSISTED (local)',
    },
  }
}
