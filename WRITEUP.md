# FogShield: writeup

**At 2 AM in winter fog, FogShield tells rail passengers whether to wait, run or get off early. The
advice comes from AI that is checked against safety rules, so it can never tell an elderly passenger
to run in thick fog.**

## The problem

Every December, thick fog makes night trains in North India hours late. Picture someone travelling
overnight from Varanasi to New Delhi with a connecting train at the end. At 2 AM their train is 1.5
hours behind, and they have three choices: wait and hope the connection is late too, run across
platforms the moment they arrive, or get off one station early at Ghaziabad and continue from there.

It's a hard call. Train tracking stops updating in fog, so the train is later than it looks. Nobody
tells you that the connecting train is stuck in the same fog, which often means waiting is the right
answer. And running across platforms in thick fog at 2 AM is dangerous, especially for an older
person.

## What we built

- **Two stories that show the idea.** "Your connection is late too → Wait" and "Elderly passenger in
  thick fog → Get off early".
- **A question box.** A passenger can ask in their own words, such as "68yo, knee pain, 55m fog:
  should I run to Platform 14?".
- **AI with a safety check.** A Strands agent on Amazon Bedrock suggests what to do and writes the
  answer in English and Hindi. Every suggestion is checked against four safety rules written in Cedar.
  If a rule forbids it, for example running for an elderly passenger in fog under 100 m, the AI is
  overruled and the screen shows what it said and which rule blocked it.
- **Live fog map.** A tilted 3D map of the line with a fog column at each station, built from live
  Open-Meteo visibility and the next 12 hours of forecast. Give it your trip and it recommends the
  safest station to change trains or get off at, and when the fog peaks.
- **The numbers behind it.** The chance of making the connection, the extra delay that tracking
  misses, how late the connecting train is, and what would change the answer.
- **For the family.** A voice readout in English or Hindi, and a ready-made WhatsApp or SMS update.

## Where AWS fits

| Piece | Role |
|---|---|
| AWS SAM | One template for the API, function and table (`backend/template.yaml`) |
| Amazon API Gateway (HTTP API) | `POST /analyze`, `GET /trips` |
| AWS Lambda (Python 3.12) | Runs the corridor model, Cedar and the agent |
| Strands Agents + Amazon Bedrock | The agent and its two tools (Cedar check, bail-out lookup) |
| Cedar (open source, by AWS) | The safety rules, checked inside Lambda with `cedarpy` |
| Amazon DynamoDB | Every dispatch saved to `FogShieldTrips`; the app lists recent ones |
| AWS Amplify | Hosts the React app |

The app's trace bar shows the trip ID, Lambda request ID, function, region, SAM stack, API, Bedrock
model and DynamoDB status for each request. The same IDs appear in the function's CloudWatch log.

## AI tools used

Claude Code, Gemini and OpenAI Codex helped write code and docs. See `CREDITS_AND_TOOLS.md` for all
third-party data, libraries and fonts.
