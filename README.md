# FogShield

At 2 AM in winter fog, FogShield tells rail passengers whether to **wait**, **run** or **get off
early**. The advice comes from AI that is checked against safety rules, so it can never tell an
elderly passenger to run in thick fog.

## The problem

Every December, fog makes night trains in North India hours late. A passenger travelling from
Varanasi to New Delhi with a connection at the end has three choices when their train falls behind:

| Answer | When it's right |
|---|---|
| **Wait** | The connecting train is stuck in the same fog, so it is late too |
| **Run** | There is just enough time, the passenger can walk fast, and visibility is safe |
| **Get off early** | The connection is lost; leave one station before (New Delhi → Ghaziabad) and continue by bus or train |

It's hard to choose because train tracking stops updating in fog (the train is later than it
looks), nobody tells you the connecting train is late too, and running across platforms in thick
fog at 2 AM is dangerous for older people.

## Two stories

1. **Your connection is late too → Wait.** The train is 85 min late, but the connecting train is in
   the same fog and about 76 min late as well. Chance of making it: 76%. Don't cancel.
2. **Elderly passenger in thick fog → Get off early.** The train is 95 min late, visibility at New Delhi is
   55 m, and the connecting train is on time. The passenger asks "should I run to Platform 14?". The
   AI may say yes. The safety rule `forbid-unsafe-sprint` blocks that, and the advice becomes: get off
   at Ghaziabad.

## Live fog map

A tilted 3D map of the line (MapLibre GL with free OpenFreeMap tiles, no API key). The browser
fetches live visibility and the next 12 hours of forecast for all five stations from Open-Meteo in
one request. Each station gets a fog column: the thicker the fog, the taller and redder it is, and
a slider moves through the forecast hours.

You give your trip (from, to, where you planned to change, and whether the passenger can walk
fast). FogShield looks at the lowest visibility each station reaches in the next 12 hours and
recommends one of:

- **Change where you planned**, if that station stays clear enough (200 m for an elderly passenger,
  100 m for someone who can walk fast; 100 m is also the Cedar limit for running).
- **Get off or change earlier**, at the nearest station before it that stays clear enough.
- **Stay on the train**, if every earlier station is in thick fog too.

"Get full advice" then runs the normal advice card for the recommended station with its live
visibility. **Sample foggy night** swaps in a modelled night (fog thickest around Delhi) for demos
when the real night is clear. The logic is in `frontend/src/lib/routeAdvisor.js` with tests in
`routeAdvisor.test.js` (`npm test`).

## How the safety check works

The AI (a Strands agent on Amazon Bedrock) suggests an action and writes the advice in English and
Hindi. Before anything is shown, the action is checked against a small rulebook written in Cedar,
an open-source policy language from AWS. If a rule forbids it, FogShield moves to the next safe
option. **The AI suggests, the rules decide.** In the code the three answers are the Cedar actions
`HOLD` (wait), `SPRINT` (run) and `UPSTREAM_BAILOUT` (get off early).

## How the numbers work

**Hidden creep.** Live train positions often stop updating in dense fog. The engine adds extra delay
based on how stale the position is: 55% of the staleness when junction visibility is under 150 m,
25% otherwise.

**Train 2 delay.** If the connecting train is running through the same fog, it is late too, and the
connection may still work. Train 2 is assumed to lose 90% of Train 1's delay in visibility under
100 m, 45% under 200 m, and nothing above that.

```
buffer   = layover - train1_delay - hidden_creep + train2_delay
slack    = buffer - transfer_time_at_junction
survival = 100 / (1 + e^(-slack / 6))        clamped to 2..98 %
```

**Action and Cedar check.** With survival at 55% or more the proposed action is `HOLD`, otherwise
`SPRINT`. The action is evaluated against `fog_safety.cedar`:

| Action | Allowed when |
|---|---|
| `HOLD` | survival ≥ 55 |
| `SPRINT` | standard mobility, buffer ≥ 12 min, junction visibility ≥ 100 m (forbidden otherwise) |
| `UPSTREAM_BAILOUT` | survival < 55 |

If Cedar denies the action, the passenger is told to get off one station earlier (NDLS → GZB,
GZB → CNB, CNB → PRYJ, PRYJ → BSB).

**Decision boundary.** `physics.sensitivity` says what would have to change for the verdict to flip.
For `HOLD` it gives `margin_to_bailout_mins`, the smallest extra Train 1 delay that drops survival
below 55%. This is searched one minute at a time, because extra Train 1 delay also raises the Train 2
delay when both trains share the fog. It also says whether Train 2 leaving the fog would break the
hold. For `SPRINT` and `UPSTREAM_BAILOUT` it gives `needed_domino_delay_mins`, how late Train 2 would
have to run for the connection to reach 55%. The buffer is linear in Train 2 delay, so this is
exact. Story 1 gives "Waiting stays the right call unless your train loses 56+ more min or your
connecting train gets out of the fog." Story 2 gives "Getting off early stays the safer plan unless
your connecting train runs 86+ min late (it is on time now)."

**Strands agent.** The Lambda also runs a Strands agent on Amazon Bedrock with two tools,
`check_cedar_safety_policy` and `get_upstream_bailout_options`. The agent writes the rescue text in
English and Hindi, and answers the passenger's own question when one is sent (`passenger_message`,
handled as untrusted text). Its proposed action is checked with Cedar again, and its text is only used if
Cedar allows that action and it matches the Cedar result. Otherwise the Cedar result stands. The agent has 20 seconds; on a timeout, a Bedrock error, or a reply with
no JSON, the Cedar result is returned on its own. `aws_trace.agent_mode` shows which happened:
`strands_bedrock` or `deterministic_fallback`.

Weather comes from Open-Meteo. If it can't be reached, the station is treated as 150 m visibility.

## Architecture

```
React app (Amplify) ── POST /analyze ──> API Gateway HTTP API ──> Lambda (Python 3.12)
                                                                    ├─ Open-Meteo
                                                                    ├─ Cedar (cedarpy)
                                                                    ├─ Strands agent -> Bedrock
                                                                    └─ DynamoDB: FogShieldTrips
```

| Path | Contents |
|---|---|
| `backend/template.yaml` | SAM template: HTTP API, Lambda, DynamoDB table |
| `backend/src/handler.py` | Lambda entry point: `OPTIONS`, `GET /trips`, `POST /analyze` |
| `backend/src/corridor_engine.py` | Weather, hidden creep, Train 2 delay, decision boundary, bail-out stations |
| `backend/src/rescue_agent.py` | Cedar checks, Strands agent, rescue text |
| `backend/src/fog_safety.cedar` | Policies packaged with the Lambda; must match `backend/policies/fog_safety.cedar` |
| `backend/tests/test_fogshield.py` | pytest suite |
| `frontend/src/App.jsx` | Page layout and state |
| `frontend/src/components/` | Corridor map, rescue card, passenger message box, dispatch log, trace bar |
| `frontend/src/lib/fogshieldEngine.js` | Browser copy of the engine and policies, used when no API URL is set |
| `frontend/src/lib/routeAdvisor.js` | Live fog map recommendation: safest station to change or get off |
| `frontend/src/components/FogMap3D.jsx` | 3D map (MapLibre GL, lazy-loaded) |
| `amplify.yml` | Amplify build settings for `frontend/` |

## API

`POST /analyze`

```json
{
  "junction_code": "NDLS",
  "passenger_mobility": "elderly",
  "scheduled_layover_mins": 60,
  "train1_delay_mins": 95,
  "data_staleness_mins": 45,
  "override_visibility_m": 55,
  "train2_visibility_m": 420,
  "passenger_message": "68yo, knee pain, 55m fog: should I run to Platform 14?"
}
```

`junction_code` is one of `BSB`, `PRYJ`, `CNB`, `GZB`, `NDLS`. `passenger_mobility` is `standard` or
`elderly`. Leave out the two visibility fields to use live weather. `passenger_message` is optional
free text: whitespace is collapsed and it is cut at 500 characters.

The response contains `physics` (including `sensitivity`), `rescue_card` (`verdict`, `english_action`,
`hindi_action`, `family_sms`, `passenger_reply`, `cedar_trace`, `bailout`), `cedar_audit`,
`agent_rejected` (what the agent proposed and said when Cedar overruled it, otherwise `null`),
`passenger_message`, `live_weather` and `aws_trace` (`mode`, `agent_mode`,
`trip_id`, `dynamodb_table`, `lambda_request_id`, `lambda_function`, `region`, `sam_stack`,
`api_gateway`, `bedrock_model_id`, `timestamp_utc`, `dynamodb_status`). Every request
is saved to DynamoDB. `GET /trips` returns up to 20 saved trips, newest first.

`cedar_audit` is the single Cedar evaluation that explains the card. It is a DENY raised against
the agent if there was one, otherwise a DENY from the rule pipeline, otherwise the ALLOW for the
action that was enforced:

```json
{
  "principal": "Passenger::\"traveler\"",
  "principal_attrs": {"mobility": "elderly"},
  "action_proposed": "SPRINT",
  "proposed_by": "deterministic-pipeline",
  "resource": "Trip::\"active_trip\"",
  "context": {"effective_buffer_mins": -59, "junction_visibility_m": 55, "survival_probability": 2},
  "decision": "DENY",
  "policy_id": "forbid-unsafe-sprint",
  "enforced_action": "UPSTREAM_BAILOUT",
  "policy_set": "fog_safety.cedar",
  "evaluations": 2
}
```

## Tests

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q
```

Tests run offline. Two of them use the real Strands agent loop with a scripted model, and are
skipped if `strands-agents` isn't installed.

## Deploy the backend (AWS CloudShell)

```bash
git clone https://github.com/thesamrat/fogshield-aws.git
cd fogshield-aws/backend
```

`sam build` needs Python 3.12 to match the Lambda runtime:

```bash
sudo dnf install -y python3.12 python3.12-pip
```

### Bedrock access (do this first)

Anthropic models on Bedrock need a one-time use-case form (Bedrock console → Model catalog → pick
the Claude model → request access). The first call to the model also sets up its AWS Marketplace
subscription. The Lambda role is not allowed to do that, so make the first call yourself from
CloudShell, in the region you will deploy to.

See which Claude inference profiles the region offers:

```bash
aws bedrock list-inference-profiles --query "inferenceProfileSummaries[?contains(inferenceProfileId,'claude')].inferenceProfileId" --output table
```

Then call the model once:

```bash
aws bedrock-runtime converse --model-id global.anthropic.claude-haiku-4-5-20251001-v1:0 --messages '[{"role":"user","content":[{"text":"hi"}]}]'
```

If the `global.` ID isn't listed, use the regional one (for example `apac.` in ap-south-1) here and
in `samconfig.toml`.

### Build and deploy

```bash
sam build && sam deploy
```

`samconfig.toml` sets the stack name (`fogshield-os`), the S3 bucket, the IAM capability and the
parameters, so no prompts are needed. Use `sam deploy --guided` to change them. Parameters:

- `BedrockModelId`: set to Claude Haiku 4.5 in `samconfig.toml`. Empty uses the Strands default
  (`global.anthropic.claude-sonnet-4-6`), which is slower; the agent has 15 seconds.
- `AgentMode`: `strands` (default) or `deterministic` to skip Bedrock.

The function has 1024 MB and a 29 s timeout, under the API Gateway limit of 30 s. Strands retries
a throttled model call once; a second failure returns the Cedar result with the error in
`agent_error`.

Get the API URL and try a request:

```bash
API_URL=$(aws cloudformation describe-stacks --stack-name fogshield-os --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text); echo $API_URL
```

```bash
curl -s -X POST "$API_URL/analyze" -H 'Content-Type: application/json' -d '{"junction_code":"NDLS","passenger_mobility":"elderly","scheduled_layover_mins":60,"train1_delay_mins":95,"data_staleness_mins":45,"override_visibility_m":55,"train2_visibility_m":420,"passenger_message":"68yo, knee pain, 55m fog: should I run to Platform 14?"}' | python3 -m json.tool
```

Check that `aws_trace.agent_mode` is `strands_bedrock`. If it is `deterministic_fallback`, the
`agent_error` field says why. Each request writes one JSON line to the function's CloudWatch log
with the same `trip_id` and `lambda_request_id` shown in the app:

```bash
sam logs -n AnalyzeCorridorFunction --stack-name fogshield-os --tail
```

The first request after a deploy is a cold start; send one before recording.

## Frontend

Local development:

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Set `VITE_API_URL` in `.env.local` to the API URL (no trailing slash). Without it, the app uses the
browser copy of the engine and labels results `LOCAL_PREVIEW`. If the API call fails, the browser
copy answers and the page shows the error.

The time slider (10:00 PM to 4:00 AM) sets Train 1 delay, GPS staleness, junction visibility and
Train 2 visibility together, from a clear evening (HOLD) through mist at midnight (at risk) to a 55 m
fog wall at 2:30 AM (bail out at GZB). **Use real weather now** replaces the modelled
visibility with current readings for all five stations, fetched from the browser; editing a
visibility field turns it off again.

The page has three parts. The top is the story: two story buttons, a box for the passenger's own
question, and the answer card. The card shows the answer, the safety check (for example "AI
suggested: Run → Safety rules: NOT ALLOWED (forbid-unsafe-sprint) → Final advice: Get off early at
GZB"), the AI's blocked reply if there was one, the advice in English and Hindi with **Speak alert**
buttons (`en-IN` / `hi-IN`), a message for family, and a "Why this advice" section with the numbers,
what would change the answer, and the Cedar evaluation (`cedar_audit`). The middle, "How FogShield
worked it out", has the route map, the night slider and the trip details. The bottom, "Running on
AWS", shows which AWS pieces the last request used and the recent advice saved in DynamoDB
(`GET /trips`). Without an API URL, or if that call fails, it lists the runs from the current
browser session.

AWS Amplify: connect the repository, mark it as a monorepo with `frontend` as the app root, and add
`VITE_API_URL` under environment variables. The value is read at build time, so redeploy after
changing it.

### Background art for the corridor map

The map draws on top of a replaceable background layer and doesn't hold any state of its own.

- Video: put a `.webm` in `frontend/public/` and set `VITE_CORRIDOR_BG_VIDEO=/your-file.webm`. The
  time slider seeks through the video.
- 3D model: pass `renderBackdrop` to `CorridorVisual` and render a React Three Fiber `<Canvas>`. It
  receives `progress`, `fogSeverity`, `verdict` and station positions. See `CorridorBackdrop.jsx`.

## Credits

See [`CREDITS_AND_TOOLS.md`](CREDITS_AND_TOOLS.md).
