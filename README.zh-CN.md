# Murre

[English](README.md) | **简体中文**

Murre 是一个自部署的智能体工作台：用户提问 → Pi（编码智能体运行时）规划 → 技能 / MCP 调用 → 流式回答，右侧「调用轨迹」把技能卡与 MCP 卡按 `callId` 合并展示。
产品主线：**我的项目 → 项目会话 → 文档 / 文件**；多用户按 `uid` 隔离（项目、会话、文档、文件、磁盘目录各自独立）。

同一套 core 支撑两种形态：

- **桌面 App** —— Electron 壳 + 本机 sidecar，单用户免登录（`AUTH_MODE=local`）。
- **网关服务** —— 同一后端多用户形态（`AUTH_MODE=gateway`），uid 由网关透传或控制台地址栏 `?uid=` 给出。

> `docs/` 下的详细文档以中文书写，索引见 [`docs/README.md`](docs/README.md)。

## 功能

- **项目**：项目下挂会话、文档（Markdown 文件）与文件树（根 = 项目目录）；项目也可以绑定到一个本地目录，文件留在原地，删项目不删用户目录。
- **流式对话**（SSE）+ 调用轨迹：技能卡与 MCP 卡按 `callId` 合并。
- **技能与 MCP 服务**：实例级管理（`runtime/skills/`、`runtime/mcp.json`）；只给模型 `mcp__*` 工具，不下发本地终端 / 文件工具。
- **模型供应商**：支持 OpenAI 兼容与 Anthropic 协议，4 个内置预设 + 自定义端点，在「设置」页配置；密钥只落 `runtime/model_providers.json`（权限 `0600`），接口出参一律脱敏。
- **存储**：默认 SQLite；设了 `PG_DSN` 走 PostgreSQL（同一套表结构与迁移，启动时自动建/补列）。
- **桌面 App（macOS）**：自带 FastAPI sidecar、首启模型引导、sidecar 崩溃恢复、可切换工作区、日志与脱敏诊断包、关于页。
- **开放 API**：`/openapi/v1/*`，机器调用走 HMAC 验签（`GATEWAY_HMAC_SECRET`）。

## 分层

| 层 | 技术 | 入口 |
|---|---|---|
| 前端 | React 18 + Vite 5 + TypeScript（零 UI 库，手写 CSS） | [`frontend/README.md`](frontend/README.md) |
| 后端 | FastAPI + `pi --mode rpc` 子进程（JSONL），SQLite / PostgreSQL 双存储 | [`backend/README.md`](backend/README.md) |
| 桌面壳 | Electron + sidecar | [`desktop/README.md`](desktop/README.md) |
| 文档 | 规约 / 需求 / 契约 / UI / 安全 / 运维 / 验收 | [`docs/README.md`](docs/README.md) |

环境要求：Python 3.11+、Node.js 22（Pi 1.8 运行时要求 22，桌面打包脚本会校验）、构建桌面 App 需 macOS。

## 快速开始

```bash
# 首次
npm install                                  # 装 Pi 运行时（@earendil-works/pi-coding-agent）
python3 -m pip install -r backend/requirements.txt
npm --prefix frontend install
cp backend/.env.example backend/.env         # 模型 / 存储 / 身份，逐项见 docs/specs/06_deploy_and_ops.md

# local（单机，uid 恒 local）
bash scripts/dev.sh

# gateway（多用户：uid 由地址栏 ?uid= 或网关头 X-User-Id 给出）
AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh
```

浏览器打开 `http://127.0.0.1:5173/`（实际端口以 `dev.sh` 输出与 `.dev-logs/endpoints.env` 为准）→ `/projects` → 新建项目 → 项目内「会话 / 文档 / 文件」。gateway 形态换用户：新开标签页 `?uid=bob`（uid 存在该标签页的 `sessionStorage`，两标签页互不可见）。实例级技能与 MCP 在「设置」页管理。

默认配置下 `dev.sh` 会自动起一个本机 mock 模型，零配置即可跑通。

### 接真实模型

改 `backend/.env`（`PI_DRIVER=live` + `PI_MODEL_*` + `PI_API_KEY`，模型必须支持 tool calling），或在「设置」页加一个供应商。`PI_API_KEY` 只经子进程 env 注入，`models.json` 只写 `${PI_API_KEY}`。对照 `/api/health` 的 `model.baseUrl` / `baseUrlSource` 确认端点生效。

### 桌面 App（macOS）

```bash
cd desktop && npm install
npm run prep:runtime    # 打 sidecar（需 pyinstaller）并把 node + pi 装进 .build/runtime
npm run dist            # 构建前端并产出 desktop/dist/*.dmg（未签名）
```

## 验收

```bash
cd backend && python3 -m pytest            # 有 PG_DSN 时 SQLite + PG 双跑
cd frontend && npm run typecheck && npm run build && npm run test:identity && npm run test:format
cd desktop && node --test test/*.test.js
bash scripts/e2e.sh                        # 端到端链路（依赖 runtime/mcp.json 里配好的 MCP 服务）
bash scripts/accept.sh                     # 实例级 A1–A8（默认 PG；--store sqlite 跑 SQLite）
bash scripts/openapi_accept.sh             # 开放 API O1–O6
bash scripts/gateway_accept.sh             # 网关形态 G1–G9（HMAC / 隔离）
python3 scripts/verify_real_llm.py         # 真模型检查（会真实调用模型、消耗 token）
```

逐条判据、人工步骤与最近实测数字见 [`docs/specs/07_acceptance_and_testing.md`](docs/specs/07_acceptance_and_testing.md)。

## 目录

```
├── backend/    FastAPI：health / projects / sessions / chat(SSE) / skills / mcp / openapi + pi RPC 适配
├── frontend/   React：/projects · /projects/:pid/{chat,docs,files} · /settings
├── desktop/    Electron 壳 + sidecar（macOS 打包）
├── scripts/    dev.sh · e2e.sh · accept.sh · openapi_accept.sh · gateway_accept.sh · build_sidecar.sh · verify_real_llm.py
├── docs/       conventions.md 规约 + README.md 索引 + requirements/ specs/ design/ acceptance/ _inbox/ archive/
└── runtime/    运行时数据（不入库）：skills / mcp.json / logs / users/<uid>/{projects,agents,pi-sessions,logs}
```

## 安全须知

- 控制台（`/api/*` + 静态前端）**不得对公网开放**；需要公网访问时只放 `/openapi/v1/*` 并配 `GATEWAY_HMAC_SECRET`；gateway 形态下控制台只对 `PI_TRUSTED_NETS` 开放。
- `/api/*` 上的 `?uid=` 与 `X-User-Id` 是声明不是凭证——多用户部署请在前面放真正的认证网关。
- 网关注入身份前必须先剥离客户端自带的 `X-User-Id` / `X-Auth-*` 再重写。
- 运行时数据（`runtime/`、`pi-sessions/`、`logs/`）含未脱敏原文；模型供应商密钥只在 `runtime/model_providers.json`（`0600`）。详见 [`docs/specs/05_security_and_identity.md`](docs/specs/05_security_and_identity.md)。
