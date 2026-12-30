# Murre

**English** | [简体中文](README.zh-CN.md)

Murre is a self-hosted agent workbench: you ask a question, a coding-agent runtime (Pi) plans, skills and MCP tools run, and the answer streams back while a call trace shows every tool invocation. Content is organised as **projects → project sessions → docs / files**, with data isolated per user (`uid`).

One core, two shapes:

- **Desktop app** — Electron shell + local sidecar, single user, no login (`AUTH_MODE=local`).
- **Gateway service** — the same backend in multi-user mode (`AUTH_MODE=gateway`), uid supplied by your gateway or `?uid=` on the console URL.

> Detailed documentation under [`docs/`](docs/README.md) is written in Chinese.

## Features

- **Projects** with sessions, docs (Markdown files) and a file browser rooted in the project directory; a project can also be bound to a local directory (files stay where they are, deleting the project keeps the directory).
- **Streaming chat** over SSE with a call trace: skill cards and MCP tool cards merged by `callId`.
- **Skills and MCP servers** managed per runtime (`runtime/skills/`, `runtime/mcp.json`); the model only ever gets `mcp__*` tools — no local shell or file tools are enabled.
- **Model providers**: OpenAI-compatible and Anthropic protocols, four presets plus custom endpoints, configured in Settings; keys live only in `runtime/model_providers.json` (mode `0600`) and are redacted in API responses.
- **Storage**: SQLite by default; PostgreSQL when `PG_DSN` is set (same schema, migrations run at startup).
- **Desktop app (macOS)**: bundled FastAPI sidecar, first-run model onboarding, sidecar crash recovery, switchable workspaces, log files and a redacted diagnostics bundle, About page.
- **Open API** under `/openapi/v1/*` with HMAC-signed requests (`GATEWAY_HMAC_SECRET`) for machine callers.

## Stack

| Layer | Tech | Entry |
|---|---|---|
| Frontend | React 18 + Vite 5 + TypeScript, hand-written CSS (no UI library) | [`frontend/README.md`](frontend/README.md) |
| Backend | FastAPI + `pi --mode rpc` subprocess (JSONL), SQLite / PostgreSQL | [`backend/README.md`](backend/README.md) |
| Desktop shell | Electron + bundled sidecar | [`desktop/README.md`](desktop/README.md) |
| Docs | conventions, requirements, contracts, UI, security, ops, acceptance | [`docs/README.md`](docs/README.md) |

Requirements: Python 3.11+, Node.js 22 (Pi 1.8 runs on Node 22; desktop packaging checks this), macOS for building the desktop app.

## Getting started

```bash
# install once
npm install                                  # installs the Pi runtime (@earendil-works/pi-coding-agent)
python3 -m pip install -r backend/requirements.txt
npm --prefix frontend install
cp backend/.env.example backend/.env         # model / storage / identity — see docs/specs/06_deploy_and_ops.md

# local mode (single user, uid is always "local")
bash scripts/dev.sh

# gateway mode (multi-user: uid from ?uid= or the gateway's X-User-Id header)
AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh
```

Open `http://127.0.0.1:5173/` (the actual port is printed by `dev.sh` and written to `.dev-logs/endpoints.env`) → `/projects` → create a project → sessions, docs and files live inside it. In gateway mode pass the user in the URL, e.g. `http://127.0.0.1:5173/?uid=alice`; each tab keeps its own uid. Global skills and MCP servers are managed under **Settings**.

With the default configuration, `dev.sh` starts a local mock model so the app works with no credentials.

### Connect a real model

Either edit `backend/.env` (`PI_DRIVER=live`, `PI_MODEL_*`, `PI_API_KEY` — the model must support tool calling) or add a provider on the Settings page. `PI_API_KEY` is passed to the subprocess via environment only; `models.json` contains `${PI_API_KEY}`, never the key. Check `/api/health` (`model.baseUrl`, `model.baseUrlSource`) to confirm which endpoint is in effect.

### Desktop app (macOS)

```bash
cd desktop && npm install
npm run prep:runtime    # builds the sidecar (needs pyinstaller) and bundles node + pi into .build/runtime
npm run dist            # builds the frontend and produces desktop/dist/*.dmg (unsigned)
```

## Tests

```bash
cd backend && python3 -m pytest              # SQLite + PostgreSQL when PG_DSN is available
cd frontend && npm run typecheck && npm run build && npm run test:identity && npm run test:format
cd desktop && node --test test/*.test.js
bash scripts/e2e.sh                          # end-to-end chain (needs an MCP server configured in runtime/mcp.json)
bash scripts/accept.sh                       # instance checks A1–A8 (PostgreSQL by default; --store sqlite for SQLite)
bash scripts/openapi_accept.sh               # open API O1–O6
bash scripts/gateway_accept.sh               # gateway mode G1–G9 (HMAC / isolation)
python3 scripts/verify_real_llm.py           # real-model checks (calls a real model and consumes tokens)
```

Per-check criteria, manual steps and the latest measured numbers: [`docs/specs/07_acceptance_and_testing.md`](docs/specs/07_acceptance_and_testing.md).

## Layout

```
├── backend/    FastAPI: health / projects / sessions / chat (SSE) / skills / mcp / openapi + Pi RPC adapter
├── frontend/   React: /projects · /projects/:pid/{chat,docs,files} · /settings
├── desktop/    Electron shell + bundled sidecar (macOS packaging)
├── scripts/    dev.sh · e2e.sh · accept.sh · openapi_accept.sh · gateway_accept.sh · build_sidecar.sh · verify_real_llm.py
├── docs/       conventions.md + README.md index + requirements/ specs/ design/ acceptance/ _inbox/ archive/
└── runtime/    runtime data (gitignored): skills / mcp.json / logs / users/<uid>/{projects,agents,pi-sessions,logs}
```

## Security notes

- The console (`/api/*` and the built frontend) is not meant to be exposed to the public internet. If you need public access, expose only `/openapi/v1/*` and set `GATEWAY_HMAC_SECRET`; in gateway mode the console is restricted to `PI_TRUSTED_NETS`.
- `?uid=` and `X-User-Id` on `/api/*` are assertions, not credentials — put a real auth gateway in front for multi-user deployments.
- A gateway must strip client-supplied `X-User-Id` / `X-Auth-*` headers before injecting its own.
- Runtime data (`runtime/`, `pi-sessions/`, `logs/`) contains unredacted conversation content; model-provider keys are stored only in `runtime/model_providers.json` (`0600`). Details: [`docs/specs/05_security_and_identity.md`](docs/specs/05_security_and_identity.md).
