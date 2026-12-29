# Murre —— B/S 智能体工作台

一个**能跑通完整链路**的 Web 智能体工作台：用户提问 → Pi 规划 → 技能 / MCP 调用 → 流式回答，右侧「调用轨迹」把技能卡与 MCP 卡按 `callId` 合并展示。
产品主线：「我的项目 → 项目会话 → 文档 / 文件」；多用户按 uid 隔离（项目、会话、文档、文件、磁盘目录各自独立）。

| 层 | 技术 | 入口 |
|---|---|---|
| 前端 | React 18 + Vite 5 + TypeScript（零 UI 库，手写 CSS） | [`frontend/README.md`](frontend/README.md) |
| 后端 | FastAPI + `pi --mode rpc` 子进程（JSONL），SQLite / PostgreSQL 双存储 | [`backend/README.md`](backend/README.md) |
| 桌面壳 | Electron + sidecar（形态 1 预留，本期不构建产物） | [`desktop/README.md`](desktop/README.md) |
| **文档基线** | 规约 `docs/conventions.md`；产品 / 架构 / 契约 / UI / 安全 / 运维 / 验收 / 流程 | **[`docs/README.md`](docs/README.md)** |

## 快速开始

```bash
# 首次
npm install                                  # 装 Pi 运行时（@earendil-works/pi-coding-agent）
python3 -m pip install -r backend/requirements.txt
npm --prefix frontend install
cp backend/.env.example backend/.env         # 模型 / 存储 / 身份，逐项见 docs/specs/06_deploy_and_ops.md

# local（单机，uid 恒 local）
bash scripts/dev.sh

# gateway（B/S 多用户：uid 由地址栏 ?uid= 或网关头 X-User-Id 给出）
AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh
```

浏览器打开 `http://127.0.0.1:5173/?uid=alice`（实际端口以 `.dev-logs/endpoints.env` 为准）→ `/projects` → 新建项目 → 项目内「会话 / 文档 / 文件」；左下「设置」管理实例级技能与 MCP。
换用户：新开标签页 `?uid=bob`（uid 存在该标签页的 `sessionStorage`，两标签页互不可见）。
接真实模型：改 `backend/.env` 的 `PI_DRIVER=live` + `PI_MODEL_*` + `PI_API_KEY`（模型必须支持 tool calling）；对照 `/api/health` 的 `model.baseUrl` / `baseUrlSource` 确认端点生效。`PI_API_KEY` 只经子进程 env 注入，`models.json` 只写 `${PI_API_KEY}`。

## 目录

```
├── backend/            FastAPI：health / projects / sessions / chat(SSE) / skills / mcp / openapi + pi RPC 适配
├── frontend/           React：/projects · /projects/:pid/{chat,docs,files} · /settings
├── desktop/            Electron 壳 + sidecar（形态 1 预留，不打包）
├── scripts/            dev.sh · e2e.sh · accept.sh · openapi_accept.sh · gateway_accept.sh · verify_real_llm.py
├── docs/               ★ conventions.md 规约 + README.md 索引 + requirements/ specs/ design/ acceptance/ _inbox/ archive/
└── runtime/            运行时：skills / mcp.json / logs / users/<uid>/{projects,agents,pi-sessions,logs}
```

## 验收

```bash
cd backend && python3 -m pytest            # sqlite + PG 双参数
cd frontend && npm run typecheck && npm run build && npm run test:identity && npm run test:format
cd desktop && node --test test/*.test.js
bash scripts/e2e.sh                        # 端到端 27 条（依赖 runtime/mcp.json 的 guanlang-kb）
bash scripts/accept.sh                     # 实例级 A1–A8（默认 PG；--store sqlite 跑 SQLite）
bash scripts/openapi_accept.sh             # 开放 API O1–O6
bash scripts/gateway_accept.sh             # 网关形态 G1–G9（HMAC / 隔离）
python3 scripts/verify_real_llm.py         # 真模型 22 项（会真实调用一次模型）
```

逐条判据、人工步骤与最近实测数字见 [`docs/specs/07_acceptance_and_testing.md`](docs/specs/07_acceptance_and_testing.md)。
