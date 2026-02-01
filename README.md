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
