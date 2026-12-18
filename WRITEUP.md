# FogShield OS: writeup

## The problem

Every winter, dense fog across the Indo-Gangetic plain slows trains between Varanasi and New Delhi
by hours. Passengers with a connection get stuck making a decision at 2 AM with almost no
information: the live position of their train stops updating in fog, the station announcements say
nothing about the connecting train, and the obvious move, running across platforms to try to make
it, is the dangerous one for an elderly traveller in 55 m visibility.

FogShield is for that passenger, and for the family member on the phone with them. It answers one
question: stay on the train, change platforms quickly, or get off one station early.

## What we built

- **Corridor model.** Five junctions (BSB, PRYJ, CNB, GZB, NDLS) with transfer times. It adds hidden
  delay when GPS data goes stale in fog and accounts for the connecting train being stuck in the same
  fog. That second effect is why "don't cancel, wait" is often the right answer.
- **Cedar safety policies.** Four rules in `fog_safety.cedar`. The important one forbids a platform
  sprint for elderly passengers, below 100 m visibility, or with less than 12 minutes to spare.
- **AI agent with a hard limit.** A Strands agent on Amazon Bedrock reads the trip and the
  passenger's own question, and writes the answer in English and Hindi. Whatever action it proposes
  is checked against Cedar. If Cedar denies it, the agent is overruled and the screen shows what it
  said and which policy blocked it.
- **Decision boundary.** Each verdict says what would have to change for it to flip, for example
  "HOLD holds unless Train 1 loses 56+ more min or Train 2 clears the fog."
- **Passenger-facing output.** A bilingual rescue card, a voice readout in English or Hindi, and a
  one-tap WhatsApp/SMS update for family.

## Where AWS fits

| Piece | Role |
|---|---|
| AWS SAM | One template for the API, function and table (`backend/template.yaml`) |
| Amazon API Gateway (HTTP API) | `POST /analyze`, `GET /trips` |
| AWS Lambda (Python 3.12) | Runs the corridor model, Cedar and the agent |
| Strands Agents + Amazon Bedrock | The agent and its two tools (Cedar check, bail-out lookup) |
| Cedar (open source, by AWS) | Policy evaluation inside Lambda via `cedarpy` |
| Amazon DynamoDB | Every dispatch saved to `FogShieldTrips`; the app lists recent ones |
| AWS Amplify | Hosts the React app |

The app's trace bar shows the trip ID, Lambda request ID, function, region, SAM stack, API, Bedrock
model and DynamoDB status for each request. The same IDs appear in the function's CloudWatch log.

## AI tools used

Claude Code, Gemini and OpenAI Codex helped write code and docs. See `CREDITS_AND_TOOLS.md` for all
third-party data, libraries and fonts.
