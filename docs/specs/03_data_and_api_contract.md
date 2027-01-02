---
title: 数据模型与接口契约（as-built 基线）
status: ✅ 基线 v2.1（2027-01-02，与代码一致；v1.9 会话列表加最后消息预览，issue #22；v2.0 会话置顶，issue #24；v2.1 会话详情消息分页：`GET /api/sessions/{sid}/detail` 加可选 `limit`/`beforeSeq` 参数，issue #34，向后兼容）
version: v2.1
date: 2027-01-02
scope: 表结构 / 控制台 API / 开放 API / SSE 事件 / 错误码 / 磁盘布局。设计理由见 docs/specs/02_architecture.md；产品口径见 docs/requirements/01_product_framework.md
---

# 数据模型与接口契约

> 本文是**实现契约的唯一基线**：改接口先改本文，再改代码。字段名以代码为准，本文与代码不一致时按「先修文档或先修代码，同一提交内对齐」。

## 1. 数据模型

### 1.1 表（PG schema / SQLite 单文件，两库列集合一致，契约测试守着 `backend/tests/test_store_contract.py`）

| 表 | 列 | 约束 / 索引 |
|---|---|---|
| `projects` | `id text pk`、`user_id text not null`、`name text not null`、`description text not null default ''`、`created_at`、`updated_at`、`archived_at`（issue #21 启用：归档时间，null=未归档） | `idx_projects_user(user_id, updated_at desc)` |
| `sessions` | `id text pk`、`user_id text not null`、`title text not null default '新会话'`、`project_id text not null → projects(id) on delete cascade`、`app_id text not null default 'demo'`（**停写，M2 drop**）、`tenant_id text`（**停写**）、`created_at`、`updated_at`、`message_count int default 0`、`pinned_at`（issue #24 启用：置顶时间，null=未置顶） | `idx_sessions_user(user_id, app_id, updated_at desc)`（保留原索引名） |
| `messages` | `id` 自增、`session_id → sessions(id) on delete cascade`、`seq int`、`role text`（`user`/`assistant`）、`content text`（脱敏后全文）、`created_at` | `unique(session_id, seq)` |
| `runs` | `id text pk`（= SSE `runId`）、`session_id → sessions`、`request_id text`、`started_at`、`ended_at`、`stop_reason`、`model_provider`、`model_id`、`input_tokens`、`output_tokens`、`duration_ms`、`error_code`、`error_message` | `idx_runs_session(session_id, started_at)` |
| `events` | `id` 自增、`run_id → runs(id) on delete cascade`、`seq int`、`type text`、`name`、`status`、`duration_ms`、`payload`（jsonb / TEXT JSON，落库前 64KB 截断）、`created_at` | `unique(run_id, seq)`、`idx_events_run(run_id, seq)` |

**方言差异**（实现集中在 `db_sqlite.py`，查询 SQL 共用）：占位符 `%s`→`?`；时间 `timestamptz`→TEXT ISO8601；`jsonb`→TEXT；`bigserial`→`INTEGER PK AUTOINCREMENT`；级联删除需 `pragma foreign_keys=on`（每连接设置）；SQLite 连接单连接 + `threading.Lock` + WAL + `busy_timeout=5000`。

**迁移**：`users`/`tokens` 已 drop（`db.py` `_init_sync`，顺序：drop FK → drop tokens → drop users；PG 上线前先跑 `backend/tools/pg_archive_userids.py` 留档）。`sessions.project_id`：PG 老库补列→按用户回填默认项目→`set not null`+外键→重建索引；**SQLite 老库因不能给已有列加 NOT NULL，`project_id` 保持可空**，应用层写入一律给值（`db_sqlite.py` `_migrate`）。

### 1.2 业务规则

| 规则 | 说明 |
|---|---|
| 默认项目「未归类」 | `POST /api/sessions` 不传 `projectId` 时落到当前用户的默认项目；id = `p_` + `sha256("<uid>:default")[:12]`，幂等（改名不重建）。`ProjectService.ensure_default` |
| 归属 | 所有查询/写入都带 `user_id`（项目、会话、文档、文件）；越权与不存在同 `404 SESSION_NOT_FOUND` / `PROJECT_NOT_FOUND` / `FILE_NOT_FOUND` |
| 项目删除 | 级联删会话（库）+ 关闭内存会话 + 删 `users/<uid>/projects/<pid>/` 目录 |
| 项目归档 | `PATCH /api/projects/{pid}` `{archived: true/false}`（issue #21）：归档写 `archived_at=now()`、取消归档置 null；归档项目从 `GET /api/projects` 与 `GET /api/projects/{pid}` 隐藏（与不存在同 404），**不删数据**（会话/文档/目录保留，恢复后仍在）；默认项目「未归类」拒绝归档（400 `BAD_REQUEST`，`ensure_default` 兜底依赖它）；越权归档/恢复同 404 `PROJECT_NOT_FOUND` |
| 会话置顶 | `PATCH /api/sessions/{sid}` `{pinned: true/false}`（issue #24）：置顶写 `pinned_at=now()`、取消置 null；置顶会话在 `GET /api/sessions` 排最前（组内 `pinned_at desc`），其余按 `updated_at desc`；只更新库与内存，不重启会话；越权置顶/取消同 404 `SESSION_NOT_FOUND` |
| 会话删除 | 删库行（级联 messages/runs/events）+ 删磁盘三处：`pi-sessions/*_<sid>.jsonl`、`logs/<sid>.jsonl`、`agents/<sid>/`（失败只打日志，不回滚库里已删） |
| 文档 / 文件 | **不建表**：`users/<uid>/projects/<pid>/docs/*.md` 即文档，其他文件是只读项目文件（文件即事实源） |
| 文档名 | trim 1–80 字符，自动补 `.md`，拒 `/`、`\`、`..`、以 `.` 开头（`DOC_NAME_INVALID`）；重名 `DOC_EXISTS`（409） |
| 路径安全 | 文件读写一律在项目目录内解析：越界/绝对路径/`..` → `400 PATH_INVALID`，符号链接逃逸 → `403 PATH_FORBIDDEN`；写只允许 `.md`（`FILE_NOT_WRITABLE` 403）；读 >512KB 或非 UTF-8 → `isText:false, content:null`；文件树隐藏 `.` 开头条目 |
| 文件上传 | `POST /api/projects/{pid}/files/upload`（multipart，issue #16）：单文件 ≤2MB（`UPLOAD_MAX_SIZE` 可配，超限 413 `PAYLOAD_TOO_LARGE`）；目标目录走 `resolve` 同款校验（`..`/绝对路径 400，符号链接逃逸 403）；文件名服务端清理（去控制字符与路径分隔符、限 120 字符、重名追加 `-n`）；上传文件落项目目录 0600，之后按只读项目文件浏览/预览 |
| 项目说明 | `AGENTS.md` 由 `name`/`description` 生成；建/改说明后空闲会话就地重启，busy 会话 `pendingRestart` |
| 会话恢复 | 进程内无会话时从库恢复（`load_session`）；所属项目已被删则 404；pi 上下文靠 `--session-id`/`--session-dir` 续 |

### 1.3 磁盘布局（路径唯一生成点 `Settings.user_runtime(uid)`）

```text
<PI_RUNTIME_DIR>/
  skills/  skills-disabled/  skills.registry.json  mcp.json    # 实例级（全 uid 共享，写权限看 WRITE_USER_IDS）
  model_providers.json                                         # 模型供应商（实例级，0600，含明文 Key；契约 docs/specs/09_model_providers.md §1）
  logs/openapi-audit-YYYYMMDD.jsonl                            # 开放 API 审计（跨用户账本）
  users/<uid>/                                                  # 目录 0700
    projects/<pid>/{AGENTS.md, docs/*.md, …}                   # 项目目录（文件根）
    agents/<sid>/{models.json, mcp.json, skills/, AGENTS.md}   # 每会话配置（close/删除时清理）
    pi-sessions/<ts>_<sid>.jsonl                               # pi 原生上下文（含原文，不脱敏）
    logs/<sid>.jsonl                                           # 原始 RPC 帧（排障第一现场）
```

## 2. 控制台 API（`/api/*`）

身份：`gateway` 必须带 `X-User-Id`（`/api/health` 例外，身份可选）；`local` 恒 `local`。缺失/非法 uid → 401 `UNAUTHORIZED`。写实例配置（skills / mcp / 模型供应商）需 `WRITE_USER_IDS`（local 恒可写），否则 403 `FORBIDDEN`。非受信来源在 gateway 下 404（`PI_TRUSTED_NETS`）。

> **模型供应商端点不在下表重复**：`/api/model-providers*` 共 7 个端点（CRUD + `/{id}/default` + `/{id}/test` + `/presets`）、请求/响应字段、打码与 `PATCH *** = 不改` 语义、连通性测试超时，全部见 `docs/specs/09_model_providers.md` §3；存储是文件 `runtime/model_providers.json`（0600，不建表，见本文 §1.3 与 09 §1）。

| 方法 | 路径 | 请求 | 响应 / 说明 |
|---|---|---|---|
| GET | `/api/health` | — | `{status,version,driver,effectiveDriver,pi,model,sessions,auth:{mode,hmac,schema,canWrite},skills,mcp,env,mcpErrors,piNote}`。`canWrite`：带合法 uid 时是否在写白名单，不带身份 `false`。`version` = 后端版本，取 `request.app.version`（与 `backend/app/main.py` 的 FastAPI 常量同源，不另存字符串），Desktop 关于页与诊断包 `meta.backendVersion` 用它 |
| GET | `/api/projects` | — | `{items:[{id,name,description,createdAt,updatedAt,sourceDir,archivedAt}]}`（当前用户的；**隐藏归档项目**，issue #21） |
| POST | `/api/projects` | `{name, description?}` | 201 单对象；`PROJECT_NAME_INVALID` 400 |
| GET | `/api/projects/{pid}` | — | 单对象；404 `PROJECT_NOT_FOUND`（归档项目同 404） |
| PATCH | `/api/projects/{pid}` | `{name?, description?, archived?}` | 单对象；改说明会重启空闲会话；`archived` 归档/取消归档（issue #21）：true 写 `archivedAt=now()`、false 置 null；归档项目从列表与单查隐藏但**可恢复**（PATCH 能读到归档行）；默认项目「未归类」归档 400 `BAD_REQUEST` |
| DELETE | `/api/projects/{pid}` | — | 204（删库 + 内存会话 + 目录） |
| GET | `/api/projects/{pid}/files` | — | `{items:[{path,name,kind:'dir'|'file',size?,children?}]}`（嵌套树，跳过 `.` 开头） |
| POST | `/api/projects/{pid}/files/upload` | `multipart/form-data`：`file`（必填，≤2MB，默认 `UPLOAD_MAX_SIZE` 可配）+ `path`（可选，项目内相对目录，默认项目根；只收目录名，不收文件名） | 201 `{path,name,size}`；文件名服务端清理（去控制字符/路径分隔符、限 120 字符、重名追加 `-n`）；越界 400 `PATH_INVALID`；超 2MB 413 `PAYLOAD_TOO_LARGE`；空文件 400 `BAD_REQUEST` |
| GET | `/api/projects/{pid}/file?path=` | — | `{path,name,size,isText,content}`；越界 400/403 |
| PUT | `/api/projects/{pid}/file?path=` | `{content}` | 仅 `.md`；否则 403 `FILE_NOT_WRITABLE`；越界 400 |
| GET | `/api/projects/{pid}/docs` | — | `{items:[{name}]}` |
| POST | `/api/projects/{pid}/docs` | `{name, content?}` | 201 `{name}`；重名 409 `DOC_EXISTS` |
| GET / PUT / DELETE | `/api/projects/{pid}/docs/{name}` | GET —；PUT `{content}`；DELETE — | `{name,content}` / `{name,content}` / 204 |
| POST | `/api/sessions` | `{projectId?, title?, clientId?}` | 201 `SessionInfo`（含 `projectId`，**无 `appId`**）；不传 `projectId` 落用户默认项目「未归类」（B/S 模式即用此路径，id=`p_`+sha256(uid:default) 幂等，`services/sessions.py:50-52`） |
| GET | `/api/sessions?projectId=&q=` | — | `{items:[SessionSummary]}`；带 `projectId` 时先校验归属（不是自己的 → 404）；**不传 `projectId` 返回该用户全部会话**（B/S 模式用，`api/sessions.py:36-66`）；`q` 为会话搜索词（issue #15）：按**标题 + 消息全文**过滤（`title like / ilike` 或 `exists messages.content`），**大小写不敏感**（PG `ILIKE`，SQLite `LOWER` 等价），`%`/`_` 按字面匹配（参数化 + escape），空串/纯空白视为不过滤；搜索仍受 `user_id` 隔离（bob 搜不到 alice 的会话）；无库模式（`db=None`）只按标题过滤；每项另含 `lastMessagePreview`（issue #22）：该会话 `seq` 最大消息的**纯文本**内容（Markdown 代码块/行内代码剥离、折叠空白）截断至 ≤80 字符（超出加 `…`），无消息 / 无内容 / 无库模式为 `null`，与 `q`、`projectId`、用户隔离叠加；**排序（issue #24）**：置顶会话在前（组内按 `pinned_at desc`），其余按 `updated_at desc`；每项另含 `pinnedAt`（置顶时间 ISO，null=未置顶） |
| GET | `/api/sessions/{sid}` | — | `SessionInfo` |
| PATCH | `/api/sessions/{sid}` | `{title?, pinned?}` | 200 `SessionInfo`；`title` trim 后 1–60 字符，否则 400 `BAD_REQUEST`；`pinned` 可选（issue #24）：true 置顶写 `pinnedAt=now()`、false 取消置 null；两者都可选、至少改一项，空 body 返回当前状态（幂等）；越权/不存在 404 `SESSION_NOT_FOUND`；只更新库与内存，**不重启会话**（`services/sessions.py`） |
| GET | `/api/sessions/{sid}/detail` | `?limit=&beforeSeq=`（均可选） | `{sessionId,title,projectId,createdAt,updatedAt,messages[],runs:[RunRecord]}`（历史时间轴）。**消息分页（issue #34，向后兼容）**：不传参数 = 全量返回（与历史一致）；`limit`（1–200）= 最多返回多少条消息（按 seq 升序）；`beforeSeq`（≥1）= 只取 `seq < beforeSeq` 的消息；两者可组合（向前翻页：`beforeSeq` + `limit`）。分页时响应附带 `page:{hasMore,total}`（`hasMore`=本页之前还有更早消息；`total`=会话全部消息数）。`limit ≤ 0` / `> 200` / `beforeSeq < 1` → 400 `BAD_REQUEST`；越权/不存在同 404 `SESSION_NOT_FOUND`；**`runs`/`events` 始终全量返回**（时间轴不随页裁剪）；无库模式（`db=None`）内存会话同语义分页（直接切片） |
| GET | `/api/sessions/{sid}/messages` | — | `{messages:[{seq,role,content,at}]}` |
| POST | `/api/sessions/{sid}/reset` | `{}` | 清空对话（保留配置） |
| POST | `/api/sessions/{sid}/fork` | `{upToSeq, projectId?}` | 201 `SessionInfo`（issue #28，控制台端点）：复制原会话中 `seq <= upToSeq` 的消息到新会话；**只复制 messages 表消息，不复制 pi 运行时文件**（`pi-sessions/*.jsonl`）——新会话首条消息时 pi 以新 `--session-id` 重建上下文，模型不继承旧上下文是预期行为；运行中会话可 fork，只取已落库消息；原会话不受影响、可继续运行。`upToSeq` ≤0 或超出现有最大 seq → 400 `BAD_REQUEST`；越权/不存在 → 404 `SESSION_NOT_FOUND`；无库模式 → 500 `INTERNAL_ERROR`。**复制到另一项目（issue #39，向后兼容）**：`projectId` 可选——不传 = 同项目分支（现状语义），新会话归属原会话同项目、同用户，标题 `源标题 · 分支`（源标题空/`新会话`/`未命名会话` 时用 `新会话 · 分支`，总长截断至 60 字符）；传入 = 把 `seq <= upToSeq` 的消息复制到**目标项目**成新会话，目标项目必须属于当前用户（不存在/越权 → 404 `PROJECT_NOT_FOUND`，不泄露存在性），与源项目相同 → 409 `BAD_REQUEST`（消息「目标项目与源会话相同」）；副本**沿用源标题**（空/占位名用 `新会话`，截断至 60 字符），**不加「 · 分支」后缀**；源会话不变。复制语义下建议 `upToSeq` = 会话当前最大 seq（全部已落库消息） |
| DELETE | `/api/sessions/{sid}` | — | 204（库 + 磁盘三处） |
| POST | `/api/chat` | `{sessionId, message, requestId?}` | **SSE**（§4）；运行中 / 会话忙 409 `SESSION_BUSY` |
| GET | `/api/skills` | — | `{items:[SkillItem]}` |
| POST | `/api/skills` | `{name, description, body?, files?}` | 201；`SKILL_INVALID` 400 / `SKILL_EXISTS` 409 |
| PATCH | `/api/skills/{name}` | `{enabled}` | `{item, appliedToSessions, deferredSessions}` |
| DELETE | `/api/skills/{name}` | — | 204 |
| GET | `/api/mcp/servers` | — | `{items:[McpServerItem], errors?, piNote?}`（状态来自 `pi mcp list --json`） |
| POST | `/api/mcp/servers` | `{name, transport?…}` 见 `schemas.McpServerCreateRequest` | 201；**强制 `exposure=direct`**；`MCP_INVALID` 400 |
| PATCH / DELETE | `/api/mcp/servers/{name}` | `{enabled?, exposure?, description?…}` | `MCP_NOT_FOUND` 404 |
| POST | `/api/mcp/servers/{name}/reconnect` | `{}` | 重启会话子进程重连 |

> **会话导出 Markdown 不新增端点**（issue #13，2026-12-31）：前端取 `GET /api/sessions/{sid}`（标题）+ `GET /api/sessions/{sid}/messages`（消息，已按 seq 排序、已脱敏），在浏览器内拼 Markdown 并经 Blob 触发下载；文件名 = 会话标题清理非法字符（`[\\/:*?"<>|]` 与首尾空白/点 → `-`，空则 `会话`）+ `.md`。空会话导出为仅含标题与元信息头的文件，不报错。规格见 `docs/design/04_ui_ux_design.md` §2.2。

> **文档导出 Markdown 不新增端点**（issue #42，2027-01-02）：文档页「导出 Markdown」按钮把当前文档的原始 Markdown 文本（读取接口已返回的内容）经 Blob 下载为 `<文档名>.md`，文件名后缀不重复追加（`format.ts docExportFileName`）；纯前端行为，不改文档 CRUD 语义与表结构。规格见 `docs/design/04_ui_ux_design.md` §2.3。

## 3. 开放 API（`/openapi/v1/*`，对外部业务系统）

鉴权：`X-User-Id` 必填；配了 `GATEWAY_HMAC_SECRET` 时必须带 `X-Auth-Ts` + `X-Auth-Sign: v1=<hex(hmac_sha256(secret, "<uid>\n<ts>"))>`（±300s，`v1=` 前缀必填），否则 401 `GATEWAY_SIG_INVALID`。限流：每 uid 60 req/min + 并发 SSE ≤4（进程内滑动窗口，单副本依赖）；体积：`message` ≤16KB、body ≤64KB（`Content-Length` 判定）；审计：`<runtime>/logs/openapi-audit-YYYYMMDD.jsonl` 每请求一行（`ts,requestId,userId,appId,method,path,status,runId,hmacOk,latencyMs,ip`；`appId` 键名遗留，值现为 projectId，M2 改名）。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/openapi/v1/sessions` | `{title?, projectId?, clientId?}` → 201（`projectId` 缺省落默认项目） |
| GET | `/openapi/v1/sessions`、`/sessions/{sid}`、`/sessions/{sid}/messages` | 列表 / 详情 / 消息（越权 404） |
| DELETE | `/openapi/v1/sessions/{sid}` | 204（同控制台语义，含清盘） |
| POST | `/openapi/v1/chat` | `{sessionId, message, requestId?}` SSE（同 §4 事件）；同 `(sessionId, requestId)` 已落 `runs` → 409 `DUPLICATE_REQUEST`（查重带 `sessions.user_id` 过滤）；会话忙 409；超限 413/429 |
| GET | `/openapi/v1/mcp-servers` | 实例级 MCP 清单：`{items:[{name,transport,url,state,exposure,tools:[name],error}], errors}`；**凭据 `env`/`headers` 永不回显** |
| POST | `/openapi/v1/mcp-servers/{name}/probe` | 单条强制探针 → `{item, errors}`；不存在 404 `MCP_NOT_FOUND` |

**已删除**：`/api/apps*`、`/openapi/v1/apps*`（业务系统维度已移除，2026-12-29 P0）。**未开放**：`/sessions/{sid}/detail`（runs/events 时间轴，M2 按需加）。

## 4. SSE 事件契约（`POST /api/chat` 与 `POST /openapi/v1/chat` 共用）

帧格式：`event: <name>\ndata: <json>\n\n`；每条 data 带 `seq`（从 1 递增，仅该流内）与 `runId`（`session_ready` 不带）；心跳帧是注释行 `: ping\n\n`（`PI_HEARTBEAT_SEC` 默认 15s），不占 seq。响应头 `Cache-Control: no-cache`、`X-Accel-Buffering: no`。

| 事件 | data（除 `seq`/`runId`） | 何时 |
|---|---|---|
| `session_ready` | `{sessionId, model:{provider,id}, skills:[{name}], mcpServers:[{name,state}], driver, projectId, instructionsHash}` | 每流第一帧（不带 `runId`） |
| `run_started` | `{requestId?, at}`（`runId` = `runs.id`） | 本轮开始 |
| `skill_invoked` | `{skill:{name,…}, via}` | 技能被触发（只对真实加载的技能发） |
| `mcp_call_started` | `{callId, server, tool, fullName, args}` | MCP 工具调用开始 |
| `mcp_call_finished` | `{callId, isError, durationMs, outputText?, structuredContent?, server?, tool?, args?}` | 调用结束 |
| `text_delta` | `{delta}` | 正文流式片段 |
| `thinking_delta` | `{delta}` | 思考流式片段（模型开 thinking 时） |
| `final_answer` | `{messageId, text, stopReason, truncated, usage:{input,output,totalTokens}}` | 回答定稿（历史落库映射为 `events.type=agent_call` + 一条 assistant message） |
| `assistant` | `{usage, model, durationMs, stopReason, responseId, text}` | ⚪ 历史兼容：录制器能收（映射 `agent_call`），当前翻译层不发射 |
| `run_error` | `{code, message, retryable}`（同错误码表，无 HTTP 语义） | 运行中出错 |
| `done` | `{stopReason, messageCount}` | 每流最后一帧（`stopReason`: `stop` / `aborted` / `error`） |

## 5. 错误码（`backend/app/errors.py`，统一体 `{"error":{"code","message","retryable"}}`）

| code | HTTP | retryable | 场景 |
|---|---|---|---|
| `UNAUTHORIZED` / `GATEWAY_SIG_INVALID` | 401 | false | 缺/非法 `X-User-Id`；HMAC 缺头/过期/错签/前缀不是 `v1=` |
| `FORBIDDEN` | 403 | false | gateway 非 `WRITE_USER_IDS` 写实例配置 |
| `PATH_FORBIDDEN` / `FILE_NOT_WRITABLE` | 403 | false | 符号链接逃逸；写非 `.md` 文件 |
| `PATH_INVALID` / `PROJECT_NAME_INVALID` / `DOC_NAME_INVALID` | 400 | false | 越界或绝对路径；名称校验失败 |
| `SESSION_NOT_FOUND` / `PROJECT_NOT_FOUND` / `DOC_NOT_FOUND` / `FILE_NOT_FOUND` / `SKILL_NOT_FOUND` / `MCP_NOT_FOUND` | 404 | false | 不存在或越权（同码，不泄露存在性） |
| `SESSION_BUSY` | 409 | true | 会话正在跑 |
| `DUPLICATE_REQUEST` / `DOC_EXISTS` / `SKILL_EXISTS` | 409 | false | 幂等命中 / 重名 |
| `SKILL_INVALID` / `MCP_INVALID` / `BAD_REQUEST` | 400 | false | 参数不合法 |
| `PROVIDER_INVALID` | 400 | false | 供应商字段非法（id 正则 / baseUrl 协议 / api 枚举 / models 空或重复 / `modelId` 不属于该供应商 / 给停用供应商设默认）；字段语义见 `docs/specs/09_model_providers.md` §1、§3 |
| `PROVIDER_NOT_FOUND` | 404 | false | 供应商不存在 |
| `PROVIDER_EXISTS` | 409 | false | 供应商 `id` 重复 |
| `PROVIDERS_UNAVAILABLE` | 500 | true | 供应商文件（`runtime/model_providers.json`）读写失败；**不静默回落 env** |
| `PAYLOAD_TOO_LARGE` | 413 | false | 超 16KB/64KB；项目文件上传超 `UPLOAD_MAX_SIZE`（默认 2MB，issue #16） |
| `RATE_LIMITED` | 429 | true | openapi 频率/并发超限 |
| `MODEL_UNAVAILABLE` / `PI_PROTOCOL_ERROR` | 502 | true | 模型侧不可用 / pi 协议错误 |
| `PI_UNAVAILABLE` | 503 | true | pi 起不来或不可用 |
| `INTERNAL_ERROR` | 500 | true | 兜底 |

## 6. 前端契约类型

`frontend/src/types.ts` 是控制台侧的字段真值来源：`Health`、`ProjectItem`、`ProjectFileNode`、`DocItem`、`ProjectFileContent`、`SessionInfo`、`SessionSummary`、`SessionDetail`、`RunRecord`/`RunEvent`、`SkillItem`、`McpServerItem`、`ModelProvider`/`ProviderPreset`/`ProviderModel`/`ModelProvidersResponse`/`ProviderTestResult`（字段语义见 `docs/specs/09_model_providers.md` §3）、`ChatEvent`（`seq`/`runId` + 自由字段）。`frontend/mock/server.mjs` 的响应形状与真实后端一致（含 `health.auth.canWrite`），前端独立联调用 `npm run mock`。

## 7. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-29 | v1.0 | 首版：5 表、`/api/*` 与 `/openapi/v1/*`、SSE 事件、错误码、磁盘布局（P0 as-built） |
| 2026-12-29 | v1.1 | 「界面布局与交互调整」：**无端点/字段变化**；补两条语义注记（`POST /api/sessions` 不传 `projectId`=默认项目= B/S 模式用；`GET /api/sessions` 不传 `projectId`=用户全部会话= B/S 模式用）。原因：B/S 视图隐藏项目概念但复用同一接口（`docs/archive/2026-12-29_布局交互调整_方案.md`） |
| 2026-12-30 | v1.2 | 模型供应商迭代（as-built）：§1.3 磁盘布局加 `model_providers.json`（0600，不建表）；§2 加指向 `docs/specs/09_model_providers.md` §3 的说明（7 个 `/api/model-providers*` 端点不在此重复）；§5 加 4 个错误码（`PROVIDER_INVALID`/`PROVIDER_NOT_FOUND`/`PROVIDER_EXISTS`/`PROVIDERS_UNAVAILABLE`）；§6 加前端类型 `ModelProvider` 等 5 个；写入权限说明补「模型供应商」 |
| 2026-12-30 | v1.3 | Desktop 第一期 as-built：`GET /api/health` 响应加 `version`（= `request.app.version`，与 `backend/app/main.py` 同源），供关于页与诊断包 `meta.backendVersion` 使用（`docs/specs/10_desktop_packaging.md` §10 C10、`backend/app/api/health.py:87`）；其余端点/表/SSE 无变化 |
| 2026-12-31 | v1.4 | 项目文件上传（issue #16）：§2 加 `POST /api/projects/{pid}/files/upload`（multipart，单文件 ≤2MB `UPLOAD_MAX_SIZE`，201 `{path,name,size}`）；§1.2 加「文件上传」业务规则（文件名清理/重名追加/0600）；§5 `PAYLOAD_TOO_LARGE` 补上传超限场景；安全说明见 `docs/specs/05_security_and_identity.md` §5 |
| 2026-12-31 | v1.5 | 会话搜索（issue #15）：`GET /api/sessions` 加可选参数 `q`，按标题 + 消息全文过滤（大小写不敏感；PG `ILIKE` / SQLite `LOWER`；`%`/`_` 字面匹配、参数化）；空串/纯空白不过滤；`user_id` 隔离不变；无库模式只按标题过滤。表结构无变化 |
| 2026-12-31 | v1.6 | 会话导出 Markdown（issue #13）：**无端点/字段变化**；§2 加导出注记——前端取 `GET /api/sessions/{sid}` + `/messages` 在浏览器内拼 Markdown 并 Blob 下载，文件名 = 标题清理非法字符 + `.md`；规格见 `docs/design/04_ui_ux_design.md` §2.2（v1.7） |
| 2026-12-31 | v1.7 | 会话重命名（issue #12）：§2 加 `PATCH /api/sessions/{sid}`（`{title}`，trim 后 1–60 字符，400 `BAD_REQUEST` / 404 `SESSION_NOT_FOUND`；只更新库与内存标题，不重启会话）；表结构/SSE 无变化 |
| 2027-01-01 | v1.8 | 项目归档（issue #21）：`PATCH /api/projects/{pid}` 加 `archived?: boolean`（true 归档写 `archived_at=now()`、false 取消归档置 null）；`GET /api/projects` 响应加 `sourceDir`/`archivedAt` 并保持隐藏归档项目；§1.1 `archived_at` 列改为启用；§1.2 加「项目归档」业务规则（归档不删数据、可恢复、默认项目拒绝归档 400 `BAD_REQUEST`、越权同 404）；不新增端点/错误码 |
| 2027-01-01 | v1.9 | 会话列表最后消息预览（issue #22）：`GET /api/sessions` 的 `SessionSummary` 加 `lastMessagePreview?: string \| null`——该会话 `seq` 最大消息的纯文本预览（Markdown 代码剥离、折叠空白），截断至 ≤80 字符（超出加 `…`）；无消息/无内容/无库模式为 `null`。同一条聚合 SQL 内取每会话最后一条消息（相关子查询，无 N+1；PG 与 SQLite 双方言）；表结构/SSE/错误码无变化 |
| 2027-01-01 | v2.0 | 会话置顶（issue #24）：`PATCH /api/sessions/{sid}` 加 `pinned?: boolean`（true 置顶写 `pinned_at=now()`、false 取消置 null；`title` 同步改为可选，两者至少改一项，空 body 幂等返回当前状态）；`GET /api/sessions` 排序改为置顶优先（组内 `pinned_at desc`，其余 `updated_at desc`），`SessionSummary`/`SessionInfo` 加 `pinnedAt`；§1.1 `sessions` 表加 `pinned_at` 列（老库补列，PG 与 SQLite 启动自动迁移）；§1.2 加「会话置顶」业务规则；不新增端点/错误码 |
| 2027-01-01 | pending | 从历史消息分支新会话（issue #28）：§2 加 `POST /api/sessions/{sid}/fork`（`{upToSeq}`，201 `SessionInfo`；只复制 messages 表消息、不复制 pi 运行时文件；新会话同项目同用户、标题 `源标题 · 分支`；`upToSeq` ≤0 或超最大 seq → 400 `BAD_REQUEST`，越权/不存在 → 404 `SESSION_NOT_FOUND`）；表结构/SSE/错误码无变化；前端类型不变（复用 `SessionInfo`） |
| 2027-01-02 | v2.1 | 长会话消息分页（issue #34）：`GET /api/sessions/{sid}/detail` 加可选 `limit`（1–200）/`beforeSeq`（≥1）参数，**向后兼容**（不传 = 全量，响应与历史一致）；`beforeSeq` 返回 `seq < beforeSeq` 的最近 N 条（按 seq 升序）；分页响应附带 `page:{hasMore,total}`；`runs`/`events` 始终全量返回；非法参数 400 `BAD_REQUEST`，越权/不存在 404 `SESSION_NOT_FOUND`；无库模式内存会话同语义分页；聊天页首屏只取最近 50 条 + 「加载更早消息」入口（`docs/design/04_ui_ux_design.md` §2.2/§7.1 V21/§7.2 W25）；表结构/SSE/错误码无变化；前端类型 `SessionDetail` 加可选 `page` |
| 2027-01-02 | v2.2 | 会话复制到另一项目（issue #39）：`POST /api/sessions/{sid}/fork` body 加可选 `projectId`——不传 = 同项目分支（现状语义不变，向后兼容）；传入 = 把 `seq <= upToSeq` 的消息复制到目标项目成新会话（副本沿用源标题、不加「 · 分支」后缀；目标项目不存在/越权 → 404 `PROJECT_NOT_FOUND`；与源项目相同 → 409 `BAD_REQUEST`）；表结构/SSE/错误码集合无变化（409 `BAD_REQUEST` 复用现有码，仅状态码覆盖）；前端 `forkSession` 加可选第三参 |
| 2027-01-02 | pending | 文档导出 Markdown（issue #42）：**无端点/字段/表结构/SSE/错误码变化**；§2 加导出注记——文档页把当前文档原始 Markdown 经 Blob 下载为 `<文档名>.md`（后缀不重复追加，`format.ts docExportFileName`）；规格见 `docs/design/04_ui_ux_design.md` §2.3/§7.1 V24 |

