# AGENTS.md — Murre 项目入口（给 AI 编码 agent）

> 任何自动化编码助手进本仓库先读本文，再按任务读 `docs/`。**单一事实源的详细规则在 `docs/`（文档落盘规约：`docs/conventions.md`）**，本文只做入口与红线索引；两者冲突以 `docs/` 为准。

## 项目一句话

**Murre** —— B/S 架构的个人智能体工作台：用户提问 → Pi（`pi --mode rpc` 子进程）规划 → 技能 / MCP 调用 → SSE 流式回答；产品主线「我的项目 → 项目会话 → 文档 / 文件」；多用户按 `uid` 隔离。同一套 core 支撑两种产品形态（个人智能体助理 = Electron 壳，本期不打包；智能体微服务 = 远程多用户，每个业务系统一个实例）。

**当前阶段**：P0「B/S 基本产品形态」已交付（2026-12-29）。P1（终端/编程执行、代码文件编辑）与 M2（长期记忆、Desktop 打包、gateway/SSO 接入、多副本）未做。

## 必读文档（`docs/`，索引 `docs/README.md`）

| 任务 | 先读 |
|---|---|
| 任何改动 | `docs/specs/03_data_and_api_contract.md`（接口/表/SSE/错误码）+ `docs/specs/05_security_and_identity.md` |
| 产品范围 / 分期 / 验收判据 | `docs/requirements/01_product_framework.md`、`docs/specs/07_acceptance_and_testing.md` |
| 架构决策与风险 | `docs/specs/02_architecture.md` |
| 页面 / 路由 / 组件 / 走查判据 | `docs/design/04_ui_ux_design.md` |
| 环境变量 / 启动 / 迁移 / 排障 | `docs/specs/06_deploy_and_ops.md` |
| 文档落盘规则（谁写哪、命名、引用） | `docs/conventions.md` |
| 迭代流程 | `docs/specs/08_iteration_process.md` |
| 历史文档（M1 需求、评审、旧报告） | `docs/archive/README.md`（含旧编号→现位置映射） |

## 目录地图

| 目录 | 内容 | 关键文件 |
|---|---|---|
| `backend/app/` | FastAPI：身份、路由、服务、pi 适配、双存储 | `main.py`(create_app)、`server.py`(sidecar)、`config.py`、`db.py`/`db_sqlite.py`、`api/{deps,health,projects,sessions,chat,skills,mcp,openapi}.py`、`services/{projects,sessions,history,skills,mcp}.py`、`pi/{proc,translator,session}.py` |
| `backend/tools/` + `backend/tests/` | 验收工具（accept/openapi/gateway/pg_archive_userids/probe_live）与 pytest | `accept_chain.py`、`openapi_accept.py`、`gateway_accept.py` |
| `frontend/src/` | React 18 + Vite 5 + TS，零 UI 库 | `identity.ts`（`?uid=` 入口）、`api.ts`（REST/SSE 客户端）、`App.tsx`（shell）、`pages/{Projects,Chat,Docs,Files,Settings,NotFound}Page.tsx`、`mock/server.mjs` |
| `scripts/` | 一键启动与验收脚本 | `dev.sh`、`e2e.sh`、`accept.sh`、`openapi_accept.sh`、`gateway_accept.sh`、`verify_real_llm.py` |
| `desktop/` | Electron 壳 + sidecar（形态 1 预留，**本期不打包**） | `main.js`、`sidecar.js`、`test/sidecar.test.js` |
| `docs/` | **`conventions.md` 规约（唯一事实源）+ `README.md` 索引**；`requirements/` 需求、`specs/` 契约与架构、`design/` UI、`acceptance/e2e/` 验收产物、`_inbox/` 过程文档、`archive/` 归档 | — |
| `runtime/` | 运行时数据（不入库）：`skills/`、`mcp.json`、`logs/`、`users/<uid>/{projects,agents,pi-sessions,logs}` | — |

## 命令（均已实测可跑）

```bash
# 启动（仓库根）
bash scripts/dev.sh                                         # local：后端 :8000 + 前端 :5173 +（无真实端点时）mock 模型
AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh
bash scripts/dev.sh --no-frontend                           # 只起后端（自动化用）
# 端口以 .dev-logs/endpoints.env 为准；控制台：http://127.0.0.1:5173/?uid=alice

# 验收（按 docs/specs/07_acceptance_and_testing.md §1；数字必须来自本次实跑）
cd backend && python3 -m pytest                             # sqlite + PG 双参数
cd frontend && npm run typecheck && npm run build
cd frontend && npm run test:identity && npm run test:format
cd desktop && node --test test/*.test.js
bash scripts/e2e.sh                                         # 27 条（依赖上游 guanlang-kb）
bash scripts/accept.sh                                      # A1–A8（默认 PG；--store sqlite 跑 SQLite）
bash scripts/openapi_accept.sh                              # O1–O6
bash scripts/gateway_accept.sh                              # G1–G9（HMAC / 隔离）
python3 scripts/verify_real_llm.py                          # 22 项真模型（会真实调用模型、烧 token）
```

启动/迁移/备份/排障细节与全部环境变量见 `docs/specs/06_deploy_and_ops.md`。

## 开发规则

1. **先契约、后代码**：改接口字段 / 端点 / SSE 事件 / 错误码 / 表结构 → 先改 `docs/specs/03_data_and_api_contract.md` 并写影响面，再改代码，同一提交对齐。
2. **docs 按角色分目录、规约唯一**：落盘位置与读写权限见 `docs/conventions.md`（需求→`docs/requirements/`，契约/架构/验收判据→`docs/specs/`，UI→`docs/design/`，验收产物→`docs/acceptance/e2e/`，过程文档→`docs/_inbox/`，归档→`docs/archive/`）；基线原地更新（只改 `01`–`08`），新主题接 `09_` 起、编号不复用，新文档禁用旧编号（`docs/36` 这类只在归档里出现）；仓库根不再建 `01_Requirements/` 等四层目录。
3. **改完即验**：每改一个文件立刻过语法/类型（`python3 -m compileall` / `npm run typecheck`），交付前跑对应验收命令；没跑就写明「跳过」，**不复用旧日志数字**。
4. **不主动 commit / push / 开 PR、不动暂存区**，须 owner 明确指示。
5. **范围克制**：不加新依赖、不引 UI 组件库；业务系统（apps）维度已删除，**不要复活** `/api/apps*`、`sessions.app_id` 写入、app 选择器；不放开 pi 本地工具（`PI_TOOLS=mcp__*`，终端/编程属 P1）。
6. **写作风格**：中文、结论先行、表格 + 状态标识（✅ 已实现 / 🟡 部分 / ⚪ 计划·M2 / ❄ 新建 / ⚠️ 风险）、关键依据带 `file:line`；文末写清「跳过/未验证 + 风险」。
7. **新功能必带用例**：后端 → `backend/tests/test_*.py`（sqlite + PG 自动双跑）；身份/权限 → `gateway_accept.py` 新 G 断言；页面 → `docs/design/04_ui_ux_design.md` §7 加可量测判据；纯函数 → `frontend/src/*.test.ts`。

## 安全红线（`docs/specs/05_security_and_identity.md` §7）

- 控制台（`/api/*` + 静态 dist）**不得对公网开放**；公网只放 `/openapi/v1/*` 且必须配 `GATEWAY_HMAC_SECRET`。
- 地址栏 `?uid=` 与 `X-User-Id` 是**声明不是凭证**；`/api/*` 不验 HMAC，HMAC 只作用于 `/openapi/v1/*`，`v1=` 前缀必填。
- 写实例配置（技能 / MCP）仅 `WRITE_USER_IDS`（local 恒可写）；`auth.canWrite` 供界面禁用按钮。
- 用户数据（项目/会话/文档/文件）一律带 `user_id` 过滤，越权与不存在同 404；文件路径只在项目目录内解析（`PATH_INVALID` / `PATH_FORBIDDEN`）。
- 网关注入身份必须**先剥离客户端自带的 `X-User-Id`/`X-Auth-*` 再重写**。
- 老 PG 首次用新代码启动前必须跑 `python3 backend/tools/pg_archive_userids.py`（`users`/`tokens` drop 不可回滚）。
- 删除会话要清磁盘三处（`pi-sessions/*_<sid>.jsonl`、`logs/<sid>.jsonl`、`agents/<sid>`）；`pi-sessions` 与 `logs` 含未脱敏原文。

## 已知事项（不要当成 bug 重查）

| 项 | 说明 |
|---|---|
| `verify_real_llm.py` | 真调一次模型并消耗 token；无真实端点环境标注跳过 |
| `e2e.sh` 依赖上游 | 27 条里 MCP 断言依赖 `runtime/mcp.json` 的 `guanlang-kb`；上游 ReadTimeout 时 26/27，非本仓代码 |
| 存储与 schema | 有 `PG_DSN` → PostgreSQL（`PG_SCHEMA` 默认 `agent_demo`）；无 → SQLite（`MURRE_DB` 默认 `<runtime>/murre.db`） |
| 不入库 | `.env`、`runtime/`、`.dev-logs/`、`frontend/dist/`、根 `dist/`、`docs/acceptance/e2e/**/*.log`（`.png` 入库） |
| 历史遗留（M2） | `sessions.app_id`/`tenant_id` 列保留不写；SQLite 老库 `sessions.project_id` 可空；审计 JSONL 键名 `appId`（值已是 projectId）；`/api/health` 身份可选（存活探针） |
| 目前不做 | 终端/编程执行、代码文件编辑、Desktop 打包、gateway/SSO、长期记忆、`/openapi/v1/sessions/{id}/detail` |
| 单副本假设 | 限流/审计/活跃会话都在进程内，不要横向扩多副本 |

## 参考

- 文档索引：`docs/README.md`
- 入口代码：后端 `backend/app/main.py`（`create_app`）、`backend/app/api/deps.py`（身份）；前端 `frontend/src/App.tsx`、`frontend/src/identity.ts`、`frontend/src/api.ts`
- 起/停服务与排障：`docs/specs/06_deploy_and_ops.md`
