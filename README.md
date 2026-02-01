# md-software
Simple local markdown viewer/editor with an LLM chat that can search/read/write notes (optional) and logs usage for later Lago metering.

## Quickstart
```bash
npm ci
cp .env.example .env
npm run dev
```

- Web UI: `http://localhost:5173`
- API: `http://localhost:8787`
- Notes folder (default): `./notes`

## Env
- `GEMINI_API_KEY` (required for chat)
- `GEMINI_MODEL` (optional, default: `gemini-3-flash-preview`)
- `GEMINI_API_VERSION` (optional, default: `v1beta`)
- `GEMINI_BASE_URL` (optional, default: `https://generativelanguage.googleapis.com`)
- `NOTES_ROOT` (optional, default: `./notes`)
- `PORT` (optional, default: `8787`)
- `USAGE_LOG_PATH` (optional, default: `apps/api/usage.jsonl`)

## Reproducibility
- Node version is pinned in `.nvmrc` (recommended: use `nvm use`).

## Usage logging
- Chat usage is appended as JSON Lines to `apps/api/usage.jsonl` (or `USAGE_LOG_PATH`).
  This is the file to translate into Lago meter events later.

## Lago integration (usage-based billing)
This app can optionally POST usage events to a locally running Lago instance after each `/api/chat`.

1) In Lago, create Billable Metrics:
- `llm_requests` (aggregation: `count`) (or pick your own code)
- `llm_tokens` (aggregation: `sum`, field/property: `tokens`) (or pick your own code)
- `note_writes` (aggregation: `sum`, field/property: `count`) (optional, or pick your own code)

2) Create a Plan that charges on those metrics, then create a Customer + Subscription.
Set the subscription **external id** to something like `mdsw-sub-1`.

3) Configure env vars in `.env`:
- `LAGO_URL` (ex: `http://localhost:3000`)
- `LAGO_API_KEY`
- `LAGO_EXTERNAL_SUBSCRIPTION_ID` (must match your Lago subscription external id)
- If your Billable Metric codes differ, set `LAGO_EVENT_CODE_REQUESTS`, `LAGO_EVENT_CODE_TOKENS`, `LAGO_EVENT_CODE_WRITES` to match.

Events are sent to `POST /api/v1/events` and should show up in Lago’s Events/Usage views.
