---
title: 部署与运维（启动 / 环境变量 / 迁移 / 备份 / 排障）
status: ✅ 基线 v1.1（2026-12-30 补模型供应商：`runtime/model_providers.json` 权限/备份/解析优先级/排障）
date: 2026-12-30
related: docs/specs/03_data_and_api_contract.md、docs/specs/05_security_and_identity.md（部署红线）、docs/specs/07_acceptance_and_testing.md、docs/specs/09_model_providers.md（模型供应商契约）
---

# 部署与运维

## 1. 两种运行形态

| 形态 | 怎么起 | 身份 | 存储 |
|---|---|---|---|
| B/S（gateway） | `uvicorn app.main:create_app --factory --host 0.0.0.0 --port 8000`（或 `scripts/dev.sh`）+ nginx 托管 `frontend/dist` | `AUTH_MODE=gateway` + `X-User-Id`（+可选 HMAC） | `PG_DSN` → PostgreSQL；空 → SQLite |
| Desktop（local，形态 1 预留） | Electron 壳 spawn sidecar：`python -m app.server --port 0`（只绑 `127.0.0.1`，stdout 打 `MURRE_READY {"port":N}`；stdin EOF 自杀） | `AUTH_MODE=local`，uid 恒 `local` | SQLite 单文件 `MURRE_DB` |

**单副本假设**：限流、审计、活跃会话表都在进程内；不要多副本（M3）。

## 2. 首次准备

```bash
npm install                              # 仓库根装 pi（@earendil-works/pi-coding-agent）
python3 -m pip install -r backend/requirements.txt
npm --prefix frontend install
cp backend/.env.example backend/.env     # 按需改模型/存储/身份
```

## 3. 本地 / 联调启动

```bash
bash scripts/dev.sh                      # 后端 :8000 + 前端 :5173（自动挑空闲端口）+（无真实端点时）mock 模型
AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh
bash scripts/dev.sh --no-frontend        # 只起后端（自动化用）
```

- 真实端口写 `.dev-logs/endpoints.env`（`BACKEND_URL` / `FRONTEND_URL`）；日志在 `.dev-logs/`。
- `--with-mock-model` 强制假模型（自动化要确定性）；`.env` 配了真实端点时默认不再起 mock。
- 进入控制台：`http://127.0.0.1:5173/?uid=alice`（地址栏 `?uid=` 读取后自动消失，身份存当前标签页 `sessionStorage`；换人开新标签页 `?uid=bob`）。
- 停栈：`Ctrl-C`（脚本一并退出）；孤儿进程 `pkill -f "uvicorn app.main:create_app"`、`pkill -f "vite"`。

## 4. B/S 生产部署要点（nginx + PG）

| 项 | 要求 |
|---|---|
| 反向代理 | `proxy_set_header X-Accel-Buffering no`、`proxy_buffering off`、`proxy_read_timeout > 180s`（SSE 心跳 15s） |
| 身份头 | 网关注入身份时**先剥离客户端自带 `X-User-Id`/`X-Auth-*` 再重写**；不注入则用地址栏 `?uid=`（仅限内网控制台） |
| 暴露面 | 控制台 `/api/*` + dist **只在内网**；公网只放 `/openapi/v1/*` 且必须配 `GATEWAY_HMAC_SECRET`（红线见 05 §7） |
| Host | `PI_ALLOWED_HOSTS=<控制台域名>`；`PI_CORS_ORIGINS` 按需 |
| 源地址 | 后端在 nginx 后面时 `request.client.host` 是 nginx IP；`PI_TRUSTED_NETS` 覆盖它 |
| 启动 | `uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000`（uvicorn 单 worker） |

## 5. 环境变量（`backend/.env` / `PI_CONFIG_ENV_FILE`）

| 变量 | 默认 | 作用 |
|---|---|---|
| `AUTH_MODE` | `local` | `local` 固定 `local`；`gateway` 读 `X-User-Id`（非法值启动报错） |
| `GATEWAY_HMAC_SECRET` | 空 | 配了则 `/openapi/v1/*` 必须验签（只签 `uid+ts`，±300s） |
| `WRITE_USER_IDS` | 空 | gateway 下可写实例配置（skills/MCP）的 uid 白名单；空 = 全禁写；local 恒可写 |
| `PI_TRUSTED_NETS` | `127.0.0.1/32,::1/128` | gateway 下 `/api/*` 受信来源（CIDR，逗号分隔），其余 404 |
| `PI_ALLOWED_HOSTS` | `localhost,127.0.0.1,::1,testserver` | `Host` 白名单（防 DNS rebinding） |
| `PI_CORS_ORIGINS` | `app://murre,app://bundle` | 跨域源（桌面壳）；dev 同源代理不需要 |
| `PG_DSN` | 空 | 非空 → PostgreSQL（`PG_SCHEMA`，默认 `agent_demo`）；空 → SQLite |
| `MURRE_DB` | `<runtime>/murre.db` | SQLite 文件路径 |
| `PI_RUNTIME_DIR` | `<repo>/runtime` | 运行时根：`skills/`、`mcp.json`、`logs/`、`users/<uid>/…` |
| `PI_DRIVER` | `auto` | `live` 必须真起 pi；`mock` 不起；`auto` 先试 live，只有没配真端点或 `PI_ALLOW_DEGRADE=1` 才降级 |
| `PI_ALLOW_DEGRADE` | `0` | 允许降级到内置 Mock 驱动（假回答，排障时慎开） |
| `PI_BIN` | `<repo>/node_modules/.bin/pi` | pi 可执行文件 |
| `PI_MODEL_*` | mock 值 | `PROVIDER/ID/NAME/BASE_URL/API/CONTEXT_WINDOW/MAX_TOKENS`；写进 agent-dir 的 `models.json`。**仅在「模型供应商文件没有有效默认」时生效**（见下 `MURRE_MODEL_PROVIDERS`） |
| `MURRE_MODEL_PROVIDERS` | 空（= `<PI_RUNTIME_DIR>/model_providers.json`） | 模型供应商配置文件路径（0600，含明文 Key）。**有默认则压过 `PI_MODEL_*`**；解析优先级与文件结构见 `docs/specs/09_model_providers.md` §1、§2 |
| `PI_API_KEY` / `PI_API_KEY_ENV` | `mock-key` / `PI_API_KEY` | key 只经子进程 env 注入，`models.json` 只写 `${PI_API_KEY}` |
| `PI_TOOLS` | `mcp__*` | pi 工具白名单（**P0 不给本地文件/命令能力**；放开属 P1） |
| `PI_TIMEOUT_SEC` | 180 | 单轮硬超时 |
| `PI_IDLE_TIMEOUT_SEC` | 900 | 空闲会话回收（0 关闭） |
| `PI_HEARTBEAT_SEC` | 15 | SSE `: ping` 间隔 |
| `PI_MCP_PROBE_TIMEOUT_SEC` | 60 | `pi mcp list --json` 超时 |
| `PI_SESSION_CWD` | 空 | 子进程 cwd（默认会话 agent-dir） |
| `PI_DEFAULT_APP_ID` / `PI_APPS_DIR` | — | **已移除**（业务系统维度 P0 删除） |

## 6. 数据库迁移与升级

| 步骤 | 说明 |
|---|---|
| 1. 留档（老 PG 必做） | `python3 backend/tools/pg_archive_userids.py --out .dev-logs/pg-userids-<ts>.csv`（读 `PG_DSN`，导出 `distinct user_id`；`--dry-run` 可先看） |
| 2. 启动即迁移 | PG：`_init_sync` drop `users`/`tokens`、补 `app_id`、补 `project_id` → 按用户回填默认项目「未归类」→ `set not null` + 外键 → 重建索引；SQLite：补 `project_id` 并回填（**老库列保持可空**，SQLite 不能给已有列加 NOT NULL） |
| 3. 校验 | 重启后 `GET /api/projects` 应见每用户一个「未归类」项目；历史会话挂在其下 |
| 4. 可回滚性 | `users`/`tokens` drop 不可回滚 → 第 1 步是硬前置；项目回填幂等（`ensure_default`） |

> **模型供应商**：文件存储（`runtime/model_providers.json`，0600，契约 `docs/specs/09_model_providers.md` §1）**不涉及库迁移**；文件不存在就是「没配供应商」，行为回落 env `PI_MODEL_*`。首次在设置页保存供应商时自动创建（权限 0600，原子写）。

## 7. 备份与恢复

| 存 | 做法 |
|---|---|
| SQLite | **不要直接拷运行中的 `murre.db`**（WAL 未 checkpoint 时丢最近写入：实测 300 条 events 只拷到 242 条）。用 `sqlite3 app.db ".backup out.db"` 或 `VACUUM INTO 'out.db'`，或停进程后整目录拷（WAL 会合并） |
| PostgreSQL | `pg_dump -n agent_demo` 定时；恢复按 schema 导入 |
| 文件 | 备份 `PI_RUNTIME_DIR`（`skills/`、`mcp.json`、`model_providers.json`、`users/<uid>/projects/` 是用户数据；`pi-sessions/`、`logs/` 是上下文与原始日志，可随备份一起留） |
| 供应商配置（含 Key） | `runtime/model_providers.json` 是**唯一存明文 API Key 的实例配置文件**（0600）：备份必须与库同机、随备份一起加密/限权保管，**不得入库、不得贴进工单/日志**；恢复后确认权限仍是 0600；不备份 = 供应商与默认模型全丢（Key 要重填） |
| 会话数据一致性 | 库与 `pi-sessions/` 同机备份；只恢复库可查历史但 pi 上下文续不上（历史可读、续聊会重建上下文） |

## 8. 日志、审计与排障

| 位置 | 内容 |
|---|---|
| `GET /api/health` | 第一现场：`status`、`driver/effectiveDriver`、`model.{provider,providerId,id,baseUrl,baseUrlSource,source,mockEndpoint,realModelConfigured}`、`auth.{mode,hmac,schema,canWrite}`、`skills/mcp` 计数、`env` 脱敏预览 |
| `<runtime>/users/<uid>/logs/<sid>.jsonl` | 该会话原始 RPC 帧（模型/工具/错误真相） |
| `<runtime>/logs/openapi-audit-YYYYMMDD.jsonl` | 开放 API 每请求一行（含 `status`/`runId`/`hmacOk`/`latencyMs`/`ip`；`appId` 键名遗留=projectId） |
| `.dev-logs/`（dev.sh） | 后端/前端/mock 模型日志；`endpoints.env` 端口 |
| `docs/acceptance/e2e/` | 验收产物（`.log` 已 gitignore，不入库） |

| 症状 | 排查顺序 |
|---|---|
| 页面顶部「未带身份」/401 | 是否 gateway；地址栏带 `?uid=`；`X-User-Id` 是否合法（`^[a-z0-9][a-z0-9._@-]{0,63}$`） |
| 403 写被拒 | 是否 `WRITE_USER_IDS`；`/api/health` 的 `auth.canWrite` |
| 404 访问被挡 | Host 不在 `PI_ALLOWED_HOSTS`；或 gateway 下对端不在 `PI_TRUSTED_NETS` |
| 直连 `/api/chat` 报 `MODEL_UNAVAILABLE` | 先看 `health.model.source`：`provider`=供应商文件默认生效（查 `runtime/model_providers.json` 的 `defaultProviderId/defaultModelId` 与该供应商 Key）；`env`=走 `PI_MODEL_*`；`default`=mock。再看 `health.model.baseUrl` 是否等于 `agents/<sid>/models.json` 里的 baseUrl（`baseUrlSource=env` 压过 `dotenv` 是常态坑；`mockEndpoint=true` 说明还在打假模型） |
| 设置页改了默认供应商/Key，会话还是旧模型 | 供应商变更是按 `pendingRestart` 生效：空闲会话自动重启、**busy 会话本轮结束才重启**（`docs/specs/09_model_providers.md` §2）；急用就新建会话。核对 `GET /api/sessions/{sid}` 的 `pendingRestart` 与 `health.model.providerId` |
| 供应商测试返回 401/超时 | 在设置页点「测试」（8s 超时，不写库）：401 多为 Key 错或协议选错（MiniMax 走 `anthropic-messages`，DeepSeek/Qwen 走 `openai-completions`）；端点以 `docs/specs/09_model_providers.md` §4 为准；`PROVIDERS_UNAVAILABLE` 则是 `runtime/model_providers.json` 读写失败（看权限 0600/目录可写） |
| e2e 26/27（MCP 工具 isError） | 上游 `guanlang-kb` 健康度（`runtime/mcp.json`）；本仓只转发 |
| 端口被占 | `dev.sh` 自动找空闲端口，以 `.dev-logs/endpoints.env` 为准 |
| pi 起不来 | `PI_BIN` 是否存在；`PI_DRIVER=live` 不降级（`allowDegrade=0`）→ 503 `PI_UNAVAILABLE` |

## 9. 运维脚本一览

| 脚本 | 用途 |
|---|---|
| `scripts/dev.sh` | 起/停本地栈（见 §3） |
| `scripts/e2e.sh` | 端到端联调（27 条断言，见 07） |
| `scripts/accept.sh [--store pg|sqlite]` | 实例级验收 A1–A8 |
| `scripts/openapi_accept.sh` | 开放 API 验收 O1–O6 |
| `scripts/gateway_accept.sh` | gateway 形态（HMAC + 隔离）验收 G1–G9 |
| `scripts/verify_real_llm.py` | 真模型 22 项验收（真调一次模型） |
| `scripts/build_sidecar.sh` | PyInstaller 打 sidecar 单文件（形态 1 预留，本期不要求） |
| `backend/tools/pg_archive_userids.py` | 老 PG 留档 `distinct user_id` |
| `scripts/accept.sh` 等产物 | `docs/acceptance/e2e/*.log`（不入库）；`gateway_accept` 写 `.dev-logs/` |

## 10. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-29 | v1.0 | 首版：两形态、起服务、B/S 生产要点、环境变量全表、迁移、备份、日志排障、脚本索引 |
| 2026-12-30 | v1.1 | 模型供应商（`docs/specs/09_model_providers.md` v1.1）：env 表补 `MURRE_MODEL_PROVIDERS` 并写明「有默认时压过 `PI_MODEL_*`」；§6 注明供应商不涉及库迁移；§7 文件备份补 `model_providers.json` 与含明文 Key 的备份红线；§8 health 字段补 `model.providerId/source`，排障加 3 行（source 判定 / pendingRestart 生效时机 / 连通性测试报错） |
