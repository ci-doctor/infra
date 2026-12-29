# telemetry: `telemetry.cidoc.dev`

The only address ci-doctor sends usage events to, and only after a person said yes
([ci-doctor invariant #13](https://github.com/ci-doctor/ci-doctor/blob/master/GUIDELINES.md)).
It speaks the PostHog SDK's capture protocol and forwards to PostHog Cloud EU.

```
ci-doctor (posthog SDK) ──HTTPS──> telemetry.cidoc.dev (this Worker) ──> eu.i.posthog.com
```

## What it does

- Accepts `POST /i/v1/analytics/events` only, at most 100 events and 256 KB. `GET /health`
  answers `ok`.
- Keeps an event only if its name and **every** field are in [`contract.json`](contract.json),
  and every value is a bool, a number or a short word (no paths, no URLs, no sentences). Any
  other event is dropped, so a leak shows up as missing data, never as stored data.
- Marks every event personless and without location, drops the sender's IP and cookies, and
  swaps the SDK's placeholder token for the real one.
- Rate limit: 60 requests a minute per IP (Cloudflare's rate-limit binding, nothing stored).
  Request logs are off: they would hold IP addresses.

## `contract.json`

ci-doctor's own list of events and fields, never edited by hand. When ci-doctor's event list
changes, regenerate it in the same breath as that release:

```sh
uvx --from ci-doctorr ci-doctor telemetry schema > contract.json   # or `uv run ...` in a checkout
```

The Worker reads `events` and `properties`.

**Keep `contract` in `properties` while 1.0.0rc1 to rc4 are in use.** Newer versions don't send it, so a
regenerated file lacks it, and the Worker drops every event with a field it doesn't know. Until
those versions are gone from PostHog, add it back after regenerating.

## Secrets and settings

| What | Where | Why |
|---|---|---|
| `POSTHOG_PROJECT_TOKEN` | `npx wrangler secret put POSTHOG_PROJECT_TOKEN` | The PostHog project token. Only the Worker holds it |
| Bot Fight Mode **off** for `cidoc.dev` | Security → Bots | On the Free plan it can't be skipped for one host, and it challenges the Python SDK |
| PostHog: discard client IP, GeoIP off, person profiles "identified only" | PostHog project settings | Belt and braces with what the Worker already does |

## Local

```sh
npm install
npm test          # node --test worker.test.ts
npm run build     # bundle into dist/, deploy nothing
```
