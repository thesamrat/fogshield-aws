# FogShield OS

**North India Winter Rail Corridor Twin & AWS Cedar-Guarded Rescue Co-Pilot**
Built for **WeMakeDevs x AWS Winter Hacks 2026** (Dec 17-20, 2026).

## The problem
Every December and January, dense Indo-Gangetic fog causes cascading train delays along
Varanasi (BSB) → Prayagraj (PRYJ) → Kanpur (CNB) → Ghaziabad (GZB) → New Delhi (NDLS).
Rail apps fail travellers in two ways:
1. They trust **stale GPS feeds** in dense fog, giving false confidence until it is too late.
2. They raise false "missed connection" alarms without checking whether **Train 2 is stuck in the same fog**.

## What FogShield OS does
- **Corridor fog telemetry:** live visibility, temperature and humidity via Open-Meteo (offline fallback built in).
- **Hidden Creep + Dual-Train Domino engine:** adds hidden delay from stale GPS pings, and credits the
  connecting train's own fog delay. Same fog on both trains → connection survives → `HOLD`.
- **Upstream Bail-Out:** when survival collapses, deboard one junction early (NDLS → Ghaziabad Jn, GZB).
- **AWS Cedar guardrail:** every action (`HOLD`, `SPRINT`, `UPSTREAM_BAILOUT`) is checked against
  `fog_safety.cedar`. A platform `SPRINT` for an elderly passenger or in < 100 m visibility is `DENY`,
  and the co-pilot is forced to `UPSTREAM_BAILOUT`. The Strands Agent writes the narrative, but its verdict
  is only used if Cedar allows it.
- **2 AM Bilingual Rescue Card:** English + Hindi action, 1-click family WhatsApp/SMS update, Cedar decision badge.
- **Night Fog Time-Lapse:** scrub 10 PM → 4 AM and watch the fog front roll over the corridor twin.

## Repository layout
```
backend/
  template.yaml            SAM: HTTP API + Lambda + DynamoDB (FogShieldTrips)
  src/handler.py           Lambda entry: POST /analyze, GET /trips
  src/rescue_agent.py      Strands Agent + Cedar enforcement + rescue card
  src/corridor_engine.py   Pure physics: fog telemetry, domino, bail-out
  src/fog_safety.cedar     Cedar policies bundled with the Lambda (copy of policies/)
  tests/test_fogshield.py  pytest suite
frontend/
  src/App.jsx                         Command-center UI + app state
  src/components/CorridorVisual.jsx   Corridor twin + time-lapse (Blender-ready backdrop slot)
  src/components/CorridorBackdrop.jsx Default / .webm backdrop, .glb instructions
  src/components/RescueCard.jsx       2 AM bilingual rescue card
  src/components/AwsTraceDrawer.jsx   AWS Live Trace drawer
  src/lib/fogshieldEngine.js          Local deterministic mirror of the backend + Cedar policies
```

## Run the tests
```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest -q
```

## Deploy the backend (AWS CloudShell recommended)
```bash
cd backend
sam build --use-container
sam deploy --guided
```
`--use-container` builds `cedarpy` (a compiled wheel) for the Lambda runtime. The Strands Agent calls
Amazon Bedrock: enable model access in your region, or set `FOGSHIELD_AGENT_MODE=deterministic` on the
function to run Cedar-only. `FOGSHIELD_MODEL_ID` optionally overrides the Bedrock model.

## Run the frontend
```bash
cd frontend
npm install
cp .env.example .env.local   # paste the SAM ApiUrl output into VITE_API_URL
npm run dev
```
With `VITE_API_URL` empty, the UI runs the local deterministic engine, which mirrors the Python engine
and the Cedar policies exactly.

### Dropping in Blender assets
`CorridorVisual` takes all state as props and renders a backdrop layer under the SVG overlay:
- **Eevee `.webm`:** put it in `frontend/public/` and set `VITE_CORRIDOR_BG_VIDEO=/corridor-night.webm`.
  The video is scrubbed by the time-lapse (frame = progress × duration).
- **`.glb` via React Three Fiber:** pass `renderBackdrop={(ctx) => <Canvas>…</Canvas>}`; `ctx` has
  `progress`, `fogSeverity`, `verdict` and normalised station positions. See `CorridorBackdrop.jsx`.

## Credits, licenses & AI tools
See [`CREDITS_AND_TOOLS.md`](CREDITS_AND_TOOLS.md).
