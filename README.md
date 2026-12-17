# FogShield OS

**North India Winter Rail Corridor Twin & AWS Cedar-Guarded Rescue Co-Pilot**
Built for **WeMakeDevs × AWS Winter Hacks 2026**.

## The problem
Every December and January, dense Indo-Gangetic fog causes cascading train delays along
Varanasi (BSB) → Prayagraj (PRYJ) → Kanpur (CNB) → Ghaziabad (GZB) → New Delhi (NDLS).
FogShield OS targets three failures:

1. **Hidden Fog Creep:** train GPS feeds go dark for 30-60 min in dense fog. We add an uncertainty
   penalty proportional to feed staleness and local visibility.
2. **Same-Fog Domino:** before telling a passenger to give up on Train 2, we check whether Train 2 is
   crawling through the same fog. If it is, the connection survives and the answer is `HOLD`.
3. **Deterministic safety guardrails:** LLMs can give unsafe advice (an elderly passenger sprinting
   across 8 platforms in 60 m fog). Every action the **AWS Strands Agent** proposes is evaluated by
   **AWS Cedar** (`fog_safety.cedar`). Cedar `DENY`s the `SPRINT`, and the co-pilot pivots to
   `UPSTREAM_BAILOUT`: deboard early at Ghaziabad Jn to skip the New Delhi outer-signal crawl.

## How a request flows
```
React (Amplify) ──POST /analyze──▶ API Gateway HTTP API ──▶ Lambda (Python 3.12)
                                                              │ Open-Meteo telemetry
                                                              │ corridor_engine: creep + domino
                                                              │ Cedar baseline decision
                                                              │ Strands Agent (Bedrock) ⇄ Cedar tool
                                                              │ Cedar re-checks the agent's verdict
                                                              └─▶ DynamoDB FogShieldTrips
```
- The agent has two tools: `check_cedar_safety_policy` and `get_upstream_bailout_options`.
- The agent's verdict is only used if Cedar returns `ALLOW` for it. If the agent proposes
  something Cedar denies, `cedar_override: true` is recorded and the Cedar-safe card is returned.
- If Bedrock is unreachable, has no model access, or takes longer than 20 s (API Gateway cuts
  requests at 30 s), the Lambda still returns a Cedar-verified card with
  `agent_mode: "deterministic_fallback"`. A successful agent run shows `agent_mode: "strands_bedrock"`.

## Repository layout
```
amplify.yml                        Amplify Hosting build spec (appRoot: frontend)
backend/
  template.yaml                    SAM: HTTP API + Lambda + DynamoDB (FogShieldTrips)
  src/handler.py                   Lambda entry: OPTIONS, GET /trips, POST /analyze
  src/rescue_agent.py              Strands Agent + Cedar enforcement + bilingual rescue card
  src/corridor_engine.py           Pure physics: telemetry, hidden creep, domino, bail-out
  src/fog_safety.cedar             Cedar policies bundled into the Lambda zip
  policies/fog_safety.cedar        Canonical copy (a test fails if the two drift)
  tests/test_fogshield.py          pytest suite (43 tests)
frontend/
  src/App.jsx                      Command-center UI + app state
  src/components/CorridorVisual.jsx   Corridor twin + Night Fog Time-Lapse (Blender-ready)
  src/components/CorridorBackdrop.jsx Default / .webm backdrop, .glb instructions
  src/components/RescueCard.jsx       2 AM bilingual rescue card + Cedar panel
  src/components/AwsTraceDrawer.jsx   AWS Live Trace bar
  src/lib/fogshieldEngine.js       LOCAL_PREVIEW engine (mirrors the Python engine + Cedar policies)
```

## 1. Run the tests
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q
```
The tests never call Bedrock or Open-Meteo. Two tests drive the real Strands agent loop with a
scripted model; they are skipped if `strands-agents` is not installed.

## 2. Deploy the backend from AWS CloudShell
Open CloudShell in the region you want (for example `ap-south-1`, Mumbai), then:

```bash
git clone https://github.com/thesamrat/fogshield-aws.git
cd fogshield-aws/backend
```

`sam build` needs a local `python3.12` to match the Lambda runtime. Install it once per CloudShell
environment:

```bash
sudo dnf install -y python3.12 python3.12-pip
```

```bash
sam build && sam deploy --guided
```

Suggested answers for `--guided`:

| Prompt | Answer |
|---|---|
| Stack Name | `fogshield-os` |
| AWS Region | your CloudShell region |
| Parameter BedrockModelId | leave empty for the Strands default (`global.anthropic.claude-sonnet-4-6`), or a model / inference-profile ID you have access to |
| Parameter AgentMode | `strands` (`deterministic` = Cedar only, no Bedrock calls) |
| Confirm changes before deploy | `y` |
| Allow SAM CLI IAM role creation | `y` |
| AnalyzeCorridorFunction has no authentication. Is this okay? | `y` (asked once per route) |
| Save arguments to configuration file | `y` |

Later deploys are just `sam build && sam deploy`.

Get the API URL and smoke-test it:

```bash
API_URL=$(aws cloudformation describe-stacks --stack-name fogshield-os --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text); echo $API_URL
```

```bash
curl -s -X POST "$API_URL/analyze" -H 'Content-Type: application/json' -d '{"junction_code":"NDLS","passenger_mobility":"elderly","scheduled_layover_mins":60,"train1_delay_mins":95,"data_staleness_mins":45,"override_visibility_m":55,"train2_visibility_m":420}' | python3 -m json.tool
```

Look for `"verdict": "UPSTREAM_BAILOUT"` and `aws_trace.agent_mode`. If it says
`deterministic_fallback`, `agent_error` explains why (usually Bedrock model access).

```bash
aws dynamodb scan --table-name FogShieldTrips --max-items 3
```

### Bedrock model access
The Strands Agent calls Amazon Bedrock. In the Bedrock console, make sure your account can invoke the
model you are using. Anthropic models ask for a one-time use-case form. Without access, everything
still works in `deterministic_fallback`.

## 3. Host the frontend on AWS Amplify
1. Amplify console → **Create new app** → GitHub → pick this repo and branch.
2. Tick **My app is a monorepo** and enter `frontend` as the root directory
   (equivalent: environment variable `AMPLIFY_MONOREPO_APP_ROOT=frontend`). Amplify picks up `amplify.yml`.
3. **Advanced settings → Environment variables:** add `VITE_API_URL` = the `ApiUrl` output above,
   with no trailing slash.
4. Save and deploy. `VITE_API_URL` is baked in at build time, so after changing it use
   **Redeploy this version**.

The UI header and the AWS Live Trace bar show `LIVE_AWS` when the response came from Lambda, and
`LOCAL_PREVIEW` when `VITE_API_URL` is empty. If the live API fails, a red banner says why and the
local engine answers instead.

## Run the frontend locally
```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```
Leave `VITE_API_URL` empty in `.env.local` for `LOCAL_PREVIEW`, or paste the `ApiUrl` for live mode.

### Dropping in Blender assets
`CorridorVisual` takes all state as props and renders a backdrop layer under the SVG overlay:
- **Eevee `.webm`:** put it in `frontend/public/` and set `VITE_CORRIDOR_BG_VIDEO=/corridor-night.webm`.
  The time-lapse scrubber moves through the video (frame = progress × duration).
- **`.glb` via React Three Fiber:** pass `renderBackdrop={(ctx) => <Canvas>…</Canvas>}`. `ctx` has
  `progress`, `fogSeverity`, `verdict` and normalised station positions. See `CorridorBackdrop.jsx`.

## Video checklist (Rule 04: judged on video only)
1. **Demo 1** → `HOLD`: Train 2 domino +76 min, Cedar `ALLOW · HOLD`.
2. **Demo 2** → `BAIL OUT`: Cedar `SPRINT → DENY (forbid-unsafe-sprint)`, `DEBOARD HERE` on GZB.
3. Expand the **AWS Live Trace** bar: `MODE=LIVE_AWS`, `trip_id`, `dynamodb_table=FogShieldTrips`,
   `lambda_request_id`, `agent_mode=strands_bedrock`.
4. Cut to the console: the same `trip_id` in DynamoDB, the same `lambda_request_id` in the
   Lambda's CloudWatch logs, the CloudFormation stack, and the Amplify app.
5. Scrub the Night Fog Time-Lapse from 10 PM to 4 AM.

## Credits, licenses & AI tools
See [`CREDITS_AND_TOOLS.md`](CREDITS_AND_TOOLS.md).
