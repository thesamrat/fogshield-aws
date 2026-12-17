import React, { useState } from 'react';
import {
  CloudFog, ShieldAlert, ShieldCheck, Train, Clock,
  Copy, Check, Terminal, Sparkles, AlertTriangle, RefreshCw
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '';

const CORRIDOR = [
  { code: 'BSB', name: 'Varanasi Jn', x: 75, y: 155 },
  { code: 'PRYJ', name: 'Prayagraj Jn', x: 185, y: 145 },
  { code: 'CNB', name: 'Kanpur Central', x: 305, y: 120 },
  { code: 'GZB', name: 'Ghaziabad Jn', x: 435, y: 78, bailout: true },
  { code: 'NDLS', name: 'New Delhi', x: 520, y: 65, target: true },
];

export default function App() {
  const [mobility, setMobility] = useState('elderly');
  const [layover, setLayover] = useState(60);
  const [delay, setDelay] = useState(85);
  const [staleness, setStaleness] = useState(40);
  const [visibility, setVisibility] = useState(60);
  const [train2Vis, setTrain2Vis] = useState(400);
  const [nightHour, setNightHour] = useState(2); // 0=10PM .. 6=4AM
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [showTrace, setShowTrace] = useState(true);

  const handleScrubber = (step) => {
    setNightHour(step);
    // Simulate thickening fog wave across the night (10 PM -> 4 AM)
    const visCurve = [450, 300, 180, 95, 55, 45, 70];
    const delayCurve = [20, 40, 65, 85, 105, 115, 95];
    const staleCurve = [10, 15, 25, 40, 50, 55, 35];
    setVisibility(visCurve[step]);
    setDelay(delayCurve[step]);
    setStaleness(staleCurve[step]);
  };

  const loadDominoPreset = () => {
    setMobility('standard');
    setLayover(60);
    setDelay(70);
    setStaleness(15);
    setVisibility(180);
    setTrain2Vis(80); // Train 2 also stuck in dense fog
  };

  const loadBailoutPreset = () => {
    setMobility('elderly');
    setLayover(60);
    setDelay(95);
    setStaleness(45);
    setVisibility(55);
    setTrain2Vis(420); // Train 2 is on time -> connection doomed
  };

  const runAnalysis = async () => {
    setLoading(true);
    const payload = {
      junction_code: 'NDLS',
      passenger_mobility: mobility,
      scheduled_layover_mins: Number(layover),
      train1_delay_mins: Number(delay),
      data_staleness_mins: Number(staleness),
      override_visibility_m: Number(visibility),
      train2_visibility_m: Number(train2Vis),
    };

    try {
      if (!API_URL) throw new Error('NO_API_URL');
      const res = await fetch(`${API_URL}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      let parsedAgent = data.agent_output;
      try {
        const match = String(data.agent_output).match(/\{[\s\S]*\}/);
        if (match) parsedAgent = JSON.parse(match[0]);
      } catch {}
      setResult({ ...data, parsedAgent, mode: 'LIVE_AWS' });
    } catch {
      // Local deterministic preview fallback if VITE_API_URL is not configured yet
      const creep = Math.floor(staleness * (visibility < 150 ? 0.55 : 0.25));
      const t2Delay = train2Vis < 100 ? 55 : train2Vis < 250 ? 30 : 0;
      const buffer = layover + t2Delay - (delay + creep) - 25;
      const prob = Math.max(5, Math.min(98, Math.floor(50 + buffer * 1.5)));
      const cedarSprintDenied = mobility !== 'standard' || buffer < 12 || visibility < 100;
      const verdict = prob >= 55 ? 'HOLD' : cedarSprintDenied ? 'UPSTREAM_BAILOUT' : 'SPRINT';

      setResult({
        mode: 'LOCAL_PREVIEW',
        trip_id: 'FS-DEMO8821',
        live_weather: { station: 'NDLS', name: 'New Delhi', visibility_m: visibility, temp_c: 5.8, humidity_pct: 96 },
        physics: {
          junction: 'NDLS',
          transfer_mins: 25,
          hidden_creep_mins: creep,
          train2_domino_delay_mins: t2Delay,
          effective_buffer_mins: buffer,
          survival_probability: prob,
        },
        aws_trace: {
          trip_id: 'FS-DEMO8821',
          lambda_request_id: 'Set VITE_API_URL to connect live AWS Lambda',
          dynamodb_table: 'FogShieldTrips',
          timestamp_utc: new Date().toISOString(),
        },
        parsedAgent: {
          verdict,
          english_action:
            verdict === 'HOLD'
              ? 'Do NOT cancel Train 2. Dual-train fog telemetry shows your connecting train is also delayed in the same corridor.'
              : 'Deboard early at Ghaziabad Jn (GZB) to bypass New Delhi outer-signal fog congestion and take the 07:15 AM UPSRTC Volvo / Intercity.',
          hindi_action:
            verdict === 'HOLD'
              ? '???? ????? ????? ???? ? ????? ??? ????? ?? ???? ???? ????????? ????? ?? ???? ?? ?? ??? ???'
              : '?? ?????? ?? ????? ?????? ??? ?? ???? ?? ??? ?????????? (GZB) ?? ????? ?? 07:15 AM ??????/???????? ???????',
          family_sms:
            verdict === 'HOLD'
              ? 'FogShield Update: Train is delayed by fog, but my connecting train is also delayed. Staying on board—no need to rush to the station yet.'
              : 'FogShield Update: Dense fog near Delhi. Deboarding early at Ghaziabad Jn (GZB) for a safer connection. Will call once on the bus.',
          cedar_trace: cedarSprintDenied
            ? 'Action::"SPRINT" -> DENY (forbid policy: mobility/visibility/buffer guard) | Action::"UPSTREAM_BAILOUT" -> ALLOW'
            : `Action::"${verdict}" -> ALLOW`,
        },
      });
    } finally {
      setLoading(false);
    }
  };

  const copySms = () => {
    const text = result?.parsedAgent?.family_sms || '';
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const fogOpacity = Math.max(0.1, Math.min(0.85, (500 - visibility) / 500));
  const verdict = result?.parsedAgent?.verdict;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
          <div>
            <div className="flex items-center gap-2 text-cyan-400 text-xs font-semibold uppercase tracking-widest">
              <CloudFog className="w-4 h-4" /> AWS Winter Hacks 2026 • Strands + Cedar + SAM
            </div>
            <h1 className="text-2xl md:text-3xl font-bold mt-1">FogShield OS</h1>
            <p className="text-slate-400 text-sm">
              North India Winter Rail Corridor Twin & Policy-Guarded Rescue Co-Pilot
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={loadDominoPreset}
              className="px-3 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700"
            >
              Demo 1: Same-Fog Domino (HOLD)
            </button>
            <button
              onClick={loadBailoutPreset}
              className="px-3 py-2 text-xs font-medium rounded-lg bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 border border-amber-500/40"
            >
              Demo 2: Elderly Fog Spike (BAIL OUT)
            </button>
          </div>
        </header>

        {/* Main Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Corridor Twin & Controls */}
          <div className="lg:col-span-7 space-y-5">
            {/* Corridor Map */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 relative overflow-hidden">
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm font-semibold flex items-center gap-2">
                  <Train className="w-4 h-4 text-cyan-400" /> Corridor: Varanasi (BSB) ? New Delhi (NDLS)
                </span>
                <span className="text-xs px-2.5 py-1 rounded-full bg-slate-800 text-cyan-300">
                  Visibility: {visibility}m
                </span>
              </div>

              <svg viewBox="0 0 580 210" className="w-full h-48 rounded-xl bg-slate-950 border border-slate-800">
                <defs>
                  <radialGradient id="fogWall" cx="78%" cy="38%" r="48%">
                    <stop offset="0%" stopColor="#94a3b8" stopOpacity={fogOpacity} />
                    <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <rect width="580" height="210" fill="url(#fogWall)" />
                <polyline
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="3"
                  strokeDasharray="6 4"
                  points={CORRIDOR.map((n) => `${n.x},${n.y}`).join(' ')}
                />
                {CORRIDOR.map((node) => (
                  <g key={node.code}>
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={node.target ? 8 : node.bailout ? 7 : 5}
                      fill={node.target ? '#ef4444' : node.bailout ? '#f59e0b' : '#38bdf8'}
                    />
                    <text x={node.x} y={node.y - 13} textAnchor="middle" fill="#e2e8f0" fontSize="11" fontWeight="600">
                      {node.code}
                    </text>
                    <text x={node.x} y={node.y + 20} textAnchor="middle" fill="#94a3b8" fontSize="9">
                      {node.name}
                    </text>
                  </g>
                ))}
              </svg>

              {/* Time-Lapse Scrubber */}
              <div className="mt-4">
                <div className="flex justify-between text-xs text-slate-400 mb-1">
                  <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> Night Fog Time-Lapse</span>
                  <span className="text-cyan-300 font-mono">
                    {['10:00 PM', '11:00 PM', '12:00 AM', '01:00 AM', '02:00 AM', '03:00 AM', '04:00 AM'][nightHour]}
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="6"
                  value={nightHour}
                  onChange={(e) => handleScrubber(Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>
            </div>

            {/* Parameters */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Passenger Mobility</label>
                <select
                  value={mobility}
                  onChange={(e) => setMobility(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs"
                >
                  <option value="elderly">Elderly / Assisted (Cedar Guard)</option>
                  <option value="standard">Standard Mobility</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Train 1 Delay (mins)</label>
                <input type="number" value={delay} onChange={(e) => setDelay(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs" />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">GPS Staleness (mins)</label>
                <input type="number" value={staleness} onChange={(e) => setStaleness(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs" />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Layover (mins)</label>
                <input type="number" value={layover} onChange={(e) => setLayover(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs" />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Junction Visibility (m)</label>
                <input type="number" value={visibility} onChange={(e) => setVisibility(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs" />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Train 2 Corridor Vis (m)</label>
                <input type="number" value={train2Vis} onChange={(e) => setTrain2Vis(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs" />
              </div>

              <button
                onClick={runAnalysis}
                disabled={loading}
                className="col-span-2 md:col-span-3 mt-1 py-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold flex items-center justify-center gap-2 transition"
              >
                {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {loading ? 'Running Strands Agent + AWS Cedar Policy...' : 'Run FogShield Rescue Co-Pilot'}
              </button>
            </div>
          </div>

          {/* Right: 2 AM Rescue Card */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 min-h-[380px] flex flex-col justify-between">
              {!result ? (
                <div className="m-auto text-center text-slate-500 space-y-2 py-12">
                  <ShieldCheck className="w-10 h-10 mx-auto text-slate-70
@'
# FogShield OS ?????

**North India Winter Rail Corridor Twin & AWS Cedar-Guarded Rescue Co-Pilot**  
Built for **WeMakeDevs × AWS Winter Hacks 2026** (Dec 17–20, 2026).

## The Problem
Every December and January, dense Indo-Gangetic fog causes cascading train delays across North India (Varanasi ? Prayagraj ? Kanpur ? Ghaziabad ? New Delhi). Existing rail apps fail travelers in two ways:
1. They ignore **stale GPS feeds** during dense fog, giving false confidence until it is too late.
2. They trigger false-alarm cancellations without checking if **Train 2 is stuck in the same fog corridor**.

## What FogShield OS Does
- **Corridor Fog-Front Telemetry:** Fetches live visibility, temperature, and humidity along the rail corridor via Open-Meteo.
- **Hidden Creep + Dual-Train Domino Engine:** Models hidden delay creep from stale GPS pings and checks whether the connecting train is also fog-delayed (`HOLD`).
- **Upstream Bail-Out Co-Pilot:** When connection survival collapses, recommends deboarding one junction earlier (e.g., Ghaziabad Jn) to bypass terminal fog bottlenecks.
- **Deterministic Safety Guardrails (AWS Cedar + AWS Strands Agents):** Every rescue action proposed by the Strands Agent is evaluated by **AWS Cedar** (`fog_safety.cedar`). If the agent proposes a risky platform `SPRINT` for an elderly passenger or in <100m visibility, Cedar explicitly returns `DENY` and forces an `UPSTREAM_BAILOUT`.
- **2 AM Bilingual Rescue Card:** Delivers English + Hindi instructions and a 1-click Family WhatsApp/SMS update.

## AWS Architecture
- **AWS SAM CLI (`backend/template.yaml`):** Infrastructure as Code for one-command deployment.
- **Amazon API Gateway + AWS Lambda (Python 3.12):** Runs the corridor physics engine, Open-Meteo ingestion, and agent orchestration.
- **Amazon DynamoDB (`FogShieldTrips`):** Persists trip evaluations, weather snapshots, and live traces.
- **AWS Strands Agents (`strands-agents`):** Tool-using AI co-pilot.
- **AWS Cedar (`cedarpy`):** Policy-as-code authorization guardrails.
- **AWS Amplify:** Hosts the interactive React + Vite frontend.

## Quick Deploy
### 1. Backend (AWS CloudShell recommended)
```bash
cd backend
sam build
sam deploy --guided
cd frontend
npm install
# Set VITE_API_URL=[https://your-api-url.execute-api.us-east-1.amazonaws.com](https://your-api-url.execute-api.us-east-1.amazonaws.com)
npm run dev
@'
# FogShield OS

**North India Winter Rail Corridor Twin & AWS Cedar-Guarded Rescue Co-Pilot**
Built for **WeMakeDevs x AWS Winter Hacks 2026** (Dec 17-20, 2026).

## What FogShield OS Does
- **Corridor Fog-Front Telemetry:** Fetches live visibility, temperature, and humidity along the rail corridor via Open-Meteo.
- **Hidden Creep + Dual-Train Domino Engine:** Models hidden delay creep from stale GPS pings and checks whether the connecting train is also fog-delayed (HOLD).
- **Upstream Bail-Out Co-Pilot:** Recommends deboarding one junction earlier (e.g., Ghaziabad Jn) when survival probability collapses.
- **AWS Cedar + AWS Strands Agents:** Every rescue action proposed by the Strands Agent is evaluated by AWS Cedar (`fog_safety.cedar`). Unsafe sprints are denied and redirected to `UPSTREAM_BAILOUT`.
- **2 AM Bilingual Rescue Card:** Delivers English + Hindi instructions and a 1-click Family WhatsApp/SMS update.

## AWS Architecture
- AWS SAM CLI (`backend/template.yaml`)
- Amazon API Gateway + AWS Lambda (Python 3.12)
- Amazon DynamoDB (`FogShieldTrips`)
- AWS Strands Agents (`strands-agents`)
- AWS Cedar (`cedarpy`)
- AWS Amplify (React + Vite frontend)

## Credits, Licenses & AI Tools
See `CREDITS_AND_TOOLS.md` for full attribution of open-source libraries, public APIs, and AI coding assistants used.
