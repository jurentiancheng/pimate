---
title: 本期 4 条目标 delta 规格 + 38_dual_form_s0s4_impl_review.md P1/P2 定案
status: 待 Forge 实施（本文只出规格，不改业务代码）
date: 2026-12-28
branch: liuxuan/murre
related: ../02_architecture.md (v1.2)、37_desktop_history_storage_eval.md、38_dual_form_s0s4_impl_review.md、32_user-and-history_requirements.md
---

# 本期 4 条目标：delta 规格

> ⚪ **已归档（2026-12-29）**：本文是历史过程/旧形态记录，不再维护；现行基线见 `../README.md` 索引。归档理由见同级 `README.md`（归档索引）。


## 0. 结论表

| 目标 | 现状 | 本期动作 | 判据（可验） |
|---|---|---|---|
| ① 架构双形态，不构建 Electron 产物 | 架构已到位（同 core + `AUTH_MODE` 两态 + SQLite/PG 两 store + sidecar 进程握手）；../02_architecture.md §7/§9 仍写着「Electron GUI 冒烟 + 打包」 | **只改文档口径**：S4 判据降为进程级；§5.2 工作区多区模型标 M2；§3.2 删 `MURRE_WORKSPACE`；不补 `electron-builder`、不跑 GUI 冒烟 | `pytest`、`desktop: node --test`（含真实子进程握手/SIGTERM）、sidecar 进程探针（§7 清单 1/4/4b） |
| ② B/S 地址栏拼接用户身份进入 | 没有。前端不带 `X-User-Id`，完全靠网关头；gateway+HMAC 下控制台也验签（P1-2 冲突） | **新契约**（§2）：`?uid=<uid>` → 校验 → `sessionStorage` → 所有请求带 `X-User-Id`；`/api/*` 免 HMAC，只 `/openapi/v1/*` 验签 | `identity.test.ts` + `gateway_accept.sh` G1–G9 + 人工 1 步（35_m1_manual_verify.md） |
| ③ 会话隔离 + 记忆隔离 | S0–S2 已覆盖（`sessions.user_id` + `users/<uid>/` 目录分层 + 越权 404）；**删除会话不清磁盘原文**（P2-4） | 补 P2-4；补真实 HTTP 跨用户用例（G5/G6/G8）；写死「记忆隔离」本期口径（§3） | G5/G6/G8 + pytest |
| ④ B/S 开放 API：问答 + MCP 管理 | 问答全通（`/openapi/v1/sessions*` + `/chat` SSE）；MCP 只有「只读 + 探针」 | **MCP 管理口径定案：维持只读 + 探针（Q11）**，不开写接口（§4）；修 P2-3（YAML 读取 500）、P2-1（幂等跨用户探测）、P2-6、P2-7 | `openapi_accept.sh` 7/7 + G3/G7/G9 |

---

## 1. 目标① 双形态架构（不要求 Electron 产物）

**已满足**（证据见 38_dual_form_s0s4_impl_review.md §2.1：同 core、`AUTH_MODE` 两态、`main.py:50-52` 存储二选一、`server.py:18-79` sidecar 只绑回环 + `MURRE_READY` 握手 + stdin EOF 自杀 + `desktop/sidecar.js:8-18,68-110`）。

**要改（仅文档口径，`../02_architecture.md` v1.2）：**

| 位置 | 现文 | 改为 |
|---|---|---|
| §7 S4 行 | 「Electron 冒烟：`MURRE_READY`、SSE 流式、退出后无残留进程」 | 「Desktop 形态以**进程级 sidecar** 验收：`desktop: node --test`（握手解析/路径/子进程 SIGTERM/超时）+ `python -m app.server --port 0` 探针（`MURRE_READY` → 建会话/SSE → kill -9 → 重启查历史 → DELETE → stdin EOF 自杀）。**不要求** Electron GUI 冒烟与 `electron-builder` 产物（M2）」 |
| §3.3 | 把 `desktop/` 写成交付物（含 electron-builder） | 标「参考实现（当前不构建产物）」；`main.js`/`preload.js` 保留，不作为本期验收项 |
| §5.2 | 工作区多区模型（`workspaces.json`、`workspace.json`、`root` 白名单、跨工作区历史合并） | 整节标 **M2**；现状说明「单工作区；`desktop/sidecar.js` 注入的 `MURRE_WORKSPACE` 后端当前不读」 |
| §3.2 | `MURRE_WORKSPACE` 一行 | 删除（M2 再启用） |
| §9 判据 12 | Electron 冒烟 | 改为「sidecar 进程级握手：`MURRE_READY`、SSE 流式、stdin EOF 后退出、重启后历史可查」 |

**P1-3 = 不做**（GUI 冒烟、打包配置）。理由：目标①原文明确「Desktop 模式不需要真实构建出 Electron 壳产物」，架构判据用进程级即可闭合。

---

## 2. 目标② B/S 地址栏拼接用户身份进入（新契约）

### 2.1 语义（一句话）

**gateway 形态下，浏览器打开 `http://<host>:<port>/?uid=alice`，就把自己声明为 `alice`**；前端把 uid 存到标签页的 `sessionStorage`，之后所有同源请求带 `X-User-Id: alice`；后端 `/api/*` 只认这个头（免 HMAC），`/openapi/v1/*` 仍按规定验签。**地址栏 uid 是声明，不是凭证**——安全边界见 §2.4。

### 2.2 前端契约

| 项 | 规定 |
|---|---|
| 参数名 | `uid`，**仅** `uid`（不认 `user`/`userId`/`u`）。接受于任意 SPA 路径（`/?uid=x`、`/chat?uid=x`） |
| 归一化 | 与后端同一函数口径：`strip()` → `lower()` → 必须匹配 `^[a-z0-9][a-z0-9._@-]{0,63}$`（`deps.py:20,24-33`）；`Alice`→`alice`，`%20Alice%20`→`alice` |
| 存储 | `sessionStorage['murre.uid']`（**按标签页**：同浏览器两个标签页可各是 alice / bob，正好做隔离验收）。**不写 `localStorage`**（共享浏览器不残留别人的身份） |
| 地址栏处理 | 读取并校验后 `history.replaceState` 去掉 `uid` 参数（避免刷新/转发链接/截图带着身份；`NavLink` 导航本来也会丢 query，所以必须落 storage）。地址栏再带一个不同 uid = 切身份（覆盖） |
| 携带方式 | `api.ts` 的 `request()`（`api.ts:70-84`）与 `streamChat()`（`api.ts:193-203`）统一加头：`X-User-Id: <uid>`，uid 为空则**不加**。**每次调用现读 `sessionStorage`**，不在模块顶层缓存。local 形态也照发（后端 `deps.py:57-58` 忽略，无害）——一条规则，不做模式分支 |
| 非法 uid | 不写入 storage（并清掉已有值）、不发带身份的请求、页面顶部阻断横幅「地址栏 uid 非法：<原因>」；不自动跳转、不静默 |
| gateway 且无 uid | 顶部横幅「请在地址栏附带 ?uid=<用户标识> 进入（或由网关透传 X-User-Id）」；不得静默空白（当前 `App.tsx:50-56` 把 `listApps` 的 401 吞成空列表，要改） |
| 展示 | 侧栏「身份」行（`App.tsx:72-73,132-133`）：local → `本地模式（local）`；gateway → `uid：<uid>` 或 `未带身份` |
| 首屏顺序 | `main.tsx` 渲染前调用 `captureUidFromUrl()`；`api.ts` 调用时才读 uid，所以顺序只影响首帧 |

落点：新 `frontend/src/identity.ts`（`normalizeUid(raw): string|null`、`captureUidFromUrl(search, storage, replaceUrl)`、`currentUid()`）+ 新 `frontend/src/identity.test.ts`（`node --test`，零新依赖，node ≥22.6 用 `--experimental-strip-types`）+ 改 `api.ts` / `App.tsx` / `main.tsx`。

### 2.3 后端契约

| 面 | 规定 | 现状 → 改动 |
|---|---|---|
| `/api/*`（控制台） | `gateway`：必须带合法 `X-User-Id`，缺失/非法 → 401 `UNAUTHORIZED`；**不验 HMAC**；非受信来源仍 404（`main.py:112-118`）；写接口仍只看 `WRITE_USER_IDS`（`deps.py:67-75`） | `deps.py:60-61` 现在对所有路由验签 → **把验签从 `current_user` 移出**，只留在 openapi 依赖里（P1-2） |
| `/openapi/v1/*`（对外） | 同上身份；**配了 `GATEWAY_HMAC_SECRET` 必须带 `X-Auth-Ts` + `X-Auth-Sign: v1=<hex>`**，错/缺/过期 → 401 `GATEWAY_SIG_INVALID`；`v1=` 前缀**必填**（裸 hex 拒，P2-6）；local 形态恒 `local`、不验签、忽略任何身份头 | `openapi.py:112-121` 的 `openapi_user` 里加验签调用（`auth_mode == "gateway" and secret` 才验）；`request.state.hmac_ok` 只在验签通过时置 true（审计字段 `openapi.py:103` 语义不变） |
| 错误形状 | 不变：`{error:{code,message,retryable}}`；401 用 `UNAUTHORIZED` / `GATEWAY_SIG_INVALID` | — |

### 2.4 安全边界（写死，防「改地址栏就冒充」被当成 bug）

1. **谁能用这个入口 = 谁能触达 `/api/*`**：`PI_TRUSTED_NETS`（按 TCP 对端 IP 判，不读 `X-Forwarded-For`，`deps.py:78-96`）+ 部署侧网络。默认仅回环（`config.py:207`）。
2. **有 nginx 时**：后端看到的对端是 nginx（回环/内网），「受信来源」实质放行 → **控制台（`/api/*` + 静态 dist）只能在内网/白名单 IP 开放；对公网只放 `/openapi/v1/*` 且必须配 `GATEWAY_HMAC_SECRET`**。nginx 必须剥离客户端自带的 `X-User-Id`/`X-Auth-*` 再按需重写（R2 原口径不变；此时地址栏 uid 无效，这是 SSO/透传场景的正确用法）。
3. **不是鉴权**：受信来源内任何人改地址栏即可声明为任意合法 uid —— 与现状「网关头透传」是同等级信任，只是载体从网关头变成地址栏。**不做 uid 白名单**（自报身份下白名单不增加安全性，只增配置面）。
4. **uid 不落访问日志**：前端读完即 `replaceState` 移除，只有第一条带 `?uid=` 的请求可能进 access log；文档写明，不承诺擦除。
5. 未来的真鉴权（签名/SSO/票据）= M2，不在本期。

### 2.5 负例表（每条都要有自动化用例或人工步骤）

| # | 输入 | 期望 | 载体 |
|---|---|---|---|
| U1 | gateway，`/?uid=alice` | storage=alice；地址栏 uid 消失；`GET /api/sessions` 带 `X-User-Id: alice` → 200，只含 alice 会话 | 人工（35_m1_manual_verify.md）+ identity.test.ts |
| U2 | `?uid=Alice` / `?uid=%20Alice%20` | 归一化 `alice`（与 alice 同一目录同一份历史） | identity.test.ts + G4 |
| U3 | `?uid=../etc`、`?uid=a/b`、`?uid=`、`?uid=<65 字符>`、`?uid=张三` | 前端拒存 + 横幅 + 不发身份；直连 `curl -H 'X-User-Id: ../etc'` → 401 `UNAUTHORIZED` 且磁盘无新目录 | identity.test.ts + G4 |
| U4 | gateway 无 uid | `/api/sessions` → 401；页面横幅提示，不空白 | 人工 + G1 |
| U5 | local 带 `?uid=alice` | 后端仍 `local`（`sessions.user_id='local'`）；侧栏显示本地模式 | G-local（pytest） |
| U6 | gateway + 配了 `GATEWAY_HMAC_SECRET`：`GET /api/sessions`（仅 `X-User-Id`，无签名） | **200**（新口径）；`GET /openapi/v1/sessions`（仅 `X-User-Id`）→ 401 `GATEWAY_SIG_INVALID`；带合法签名 → 200；签 bob 头写 alice → 401；±301s → 401；裸 hex → 401 | G2 + G3 |
| U7 | 两个标签页 alice / bob，bob 拿 alice 的 sessionId 打 `GET/POST /api/chat/DELETE` 与 `/openapi/v1/sessions/{id}` | 全 404 `SESSION_NOT_FOUND`；bob 列表不含它 | G5 |
| U8 | gateway 非受信来源（对端 IP 不在 `PI_TRUSTED_NETS`）打 `/api/sessions`（带头） | 404 `NOT_FOUND`（不暴露控制台） | pytest（TestClient 对端非 IP，现有覆盖） |
| U9 | 同浏览器 alice 已保存 uid，再打开 `?uid=bob` | 覆盖为 bob；刷新仍 bob | identity.test.ts |

---

## 3. 目标③ 会话隔离 + 记忆隔离

**已满足**（本期不改，只补洞）：

| 面 | 已实现证据 |
|---|---|
| 会话归属 | `sessions.user_id`；列表/详情/消息/删除/恢复全部带 `user_id`（`services/history.py:293-410`、`services/sessions.py:88-135`）；越权与不存在同 404（`services/sessions.py:83-85`） |
| 记忆/上下文 | pi 会话文件与 agent-dir 按 uid 分层：`users/<uid>/{agents/<sid>,pi-sessions,logs}`（`config.py:225-246`）；跨用户共用一个目录=不可能，因为路径唯一生成点是 `Settings.user_runtime(uid)` |
| 长期记忆 | 本期不做（../02_architecture.md 决策 6，M2） |

**本期补：**

1. **P2-4 删除会话清磁盘原文**：`services/sessions.py:122-135` 的 `delete()` 收尾（库行删除后）加清理：`users/<uid>/pi-sessions/*_<sid>.jsonl`（glob，文件名 `<ts>_<sid>.jsonl`）+ `users/<uid>/logs/<sid>.jsonl`；`agent_dir` 已由 `session.close()` 删（`pi/session.py:283-286`），不在内存中的会话也要删目录。uid 用 `user_id or "local"`（与 `sessions.py:134` 现状同口径）。路径一律走 `settings.user_runtime(uid)`，不要手拼。
2. **真实 HTTP 跨用户用例**：G5/G6/G8（gateway_accept）。pytest 里已有的 404 断言保留。
3. **口径写死**：「记忆隔离」= 会话历史（库按 `user_id`）+ 每会话磁盘文件（`users/<uid>/`）+ pi 上下文续聊按 uid 目录。**平台级共享**（`skills/`、`mcp.json`、`apps/`）是设计，不是隔离缺陷；长期记忆/向量/偏好 = M2。

**新增口径（../02_architecture.md §5.5）**：文件权限 0600 只覆盖平台自己写的文件（`logs/<sid>.jsonl` 等）；pi 自建的 `pi-sessions/*.jsonl` 权限由 pi 决定，跨用户不可读靠目录 0700（P2-9，文档写明不改代码）。

---

## 4. 目标④ 开放 API：问答 + MCP 管理

### 4.1 问答（已满足，✅ 不改契约）

`POST /openapi/v1/sessions` → `POST /openapi/v1/chat`（SSE，事件同 `/api/chat`）→ `GET /openapi/v1/sessions/{id}/messages` → `DELETE /openapi/v1/sessions/{id}`，另 `GET /openapi/v1/sessions`、`/sessions/{id}`（`api/openapi.py:135-160`）。限流 60 req/min + 并发 SSE ≤4、body 64KB、message 16KB、幂等 409、审计 JSONL（`openapi.py:28-120`）。

本期只修 4 个洞（都已在 §6 定性）：P2-1（幂等查重加 `user_id` 过滤）、P2-6（`v1=` 前缀必填）、P2-7（`record_audit` 异常不拖垮响应）、P2-3（MCP 配置读取口径）。

### 4.2 MCP 管理（**定案：维持 Q11「只读 + 探针」，不开写接口**）

| 项 | 本期口径 |
|---|---|
| 业务系统能做什么 | ① `GET /openapi/v1/apps/{id}/mcp-servers` → `{items:[{name,transport,url,state,exposure,tools,error}], errors}`（凭据 `env`/`headers` **永不回显**，`openapi.py:227-237`）；② `POST /openapi/v1/apps/{id}/mcp-servers/{name}/probe` → 单条强制探针（实时连通性 + 工具列表）；③ `GET /openapi/v1/apps`、`/apps/{id}` 看 app 声明的 `mcp` 清单 |
| 不能做什么 | 新增/修改/删除 MCP server、改 `exposure`、改 `limits` —— **不开放**。理由：写配置 = 外部指定 URL 出网或 stdio 起任意进程，且 `exposure=direct` 是安全边界（`../02_architecture.md` §6.2、`mcp.py:148`） |
| 接新 MCP 的路径 | 平台侧运维改 `apps/<id>/app.yaml` + `apps/<id>/mcp.json`，重启后端（`apps_svc.load()` 启动时加载，`main.py:68`）→ 已开会话按 `apply_config_change` 热生效（`sessions.py:146-160`）。写进运维清单，不写成 API |
| 主数据源 | 平台侧文件是唯一事实源（决策 5/§6.2），本期不变 |
| 将来的写接口（M2） | 必须：只写 app 根内文件、需要 HMAC/白名单、禁 stdio 或命令白名单 —— 记 M2，不在本期 |
| 本期要修 | **P2-3**：`openapi.py:221-223` 用 `json.loads`，`services/apps.py:139-141` 用 `yaml.safe_load` → 声明 `.yaml` mcp 文件的 app 走 openapi 会 500。统一用 `yaml.safe_load`（JSON 是 YAML 子集，一行改完，不引新依赖） |

`/openapi/v1/sessions/{id}/detail`（runs/events 时间轴）本期**不开放**（⚪ M2，业务侧未提需求；需要时直接复用 `history.session_detail`，加薄路由即可）。

---

## 5. 38_dual_form_s0s4_impl_review.md P1/P2 逐条定性

| # | 问题 | 定性 | 本期动作 | 受影响文件 |
|---|---|---|---|---|
| P1-1 | 工作区多区模型缺、`MURRE_WORKSPACE` 后端不读 | **M2（文档改，不实现）** | ../02_architecture.md §5.2 标 M2、§3.2 删 `MURRE_WORKSPACE` 行；`sidecar.js` 注入保留但文档注明当前不生效 | ../02_architecture.md；`desktop/README.md` 补一句现状 |
| P1-2 | gateway 配 HMAC 后控制台也挂 | **本期修**（与目标②合并定案） | 见 §2.3：验签移出 `current_user`，只留 /openapi/v1 | `api/deps.py`、`api/openapi.py`、`tests/test_auth_gateway.py` |
| P1-3 | Electron GUI 冒烟/打包缺 | **不做**（目标①明确不要产物） | ../02_architecture.md §7 S4、§9-12 改判据 | ../02_architecture.md |
| P1-4 | drop `users`/`tokens` 前无留档 | **本期修（脚本）** | 新增 `backend/tools/pg_archive_userids.py`：连 `PG_DSN` 读 `select distinct user_id from sessions where user_id is not null`，CSV 写到 `.dev-logs/pg-userids-<ts>.csv`；只读、不自动跑；写进上线清单「首次新代码启动前必须先跑」。`_init_sync` 的 drop 逻辑不动 | 新增脚本 + ../02_architecture.md §4.5 补一句 |
| P2-1 | 幂等查重无 `user_id` 过滤；无唯一索引 | **本期修一半** | 查重 SQL 加 `join sessions s on s.id=r.session_id and s.user_id=%s`（`openapi.py:171-177`）；**唯一索引不做**：同会话并发已被 `reserve_run()` 409 `SESSION_BUSY` 串行化（`chat.py:41`），再加索引要捕获两驱动不同的冲突异常，收益为 0 | `api/openapi.py`、`tests/test_openapi.py` |
| P2-2 | body 上限只认 Content-Length | **不做（保持 shortcut）** | 文档已写条件；`message` ≤16KB 在解析后另判（`openapi.py:166-167`）兜住问答体 | ../02_architecture.md §6.3 已含 |
| P2-3 | app mcp 文件 json/yaml 读取口径不一致 | **本期修** | `openapi.py:222` 改 `yaml.safe_load(...) or {}` | `api/openapi.py` |
| P2-4 | 删除会话不删磁盘原文 | **本期修**（目标③） | 见 §3 第 1 条 | `services/sessions.py`、`tests/test_auth_history.py`（或新用例） |
| P2-5 | 三个开关没进 `.env.example`/§3.2 | **本期修** | `.env.example` 加 `PI_TRUSTED_NETS`/`PI_ALLOWED_HOSTS`/`PI_CORS_ORIGINS`/`MURRE_DB`；../02_architecture.md §3.2 补 `PI_ALLOWED_HOSTS`、`PI_CORS_ORIGINS`（`PI_TRUSTED_NETS` 已有） | `backend/.env.example`、../02_architecture.md |
| P2-6 | 签名接受裸 hex | **本期修** | `deps.py:49`：`if not sign.startswith("v1="): raise GATEWAY_SIG_INVALID`；`v2=` 同样拒 | `api/deps.py`、`tests/test_auth_gateway.py` |
| P2-7 | `record_audit` 异常把成功响应变 500 | **本期修** | `record_audit` 函数体包 `try/except Exception`（打印一行到 stderr） | `api/openapi.py` |
| P2-8 | 重启后未收尾 run 不记 `interrupted` | **本期修** | `main.py` lifespan 在 `await db.init()` 后：`update runs set ended_at = now(), stop_reason = 'interrupted' where ended_at is null`（单副本假设，决策 8） | `app/main.py` |
| P2-9 | pi 自建 jsonl 权限不受控 | **文档写明** | ../02_architecture.md §5.5 补口径（§3 已给原文） | ../02_architecture.md |
| P2-10 | 根 `dist/` 未 gitignore | **本期修** | `.gitignore` 加 `/dist/` | `.gitignore` |

**提交前两件事（一并定案）：**

1. **33 个新增实现文件进本次 commit**（`backend/app/db_sqlite.py`、`api/openapi.py`、`server.py`、`desktop/`、`docs/36-39`、相关 tests/tools/scripts）。
2. **验收日志不入库**：`.gitignore` 加 `../e2e/**/*.log`；已跟踪的 4 份旧 `.log` 用 `git rm --cached` 取消跟踪（工作区文件保留）；`../e2e/**/*.png` 保留跟踪。e2e 脚本继续写本地。

---

## 6. Forge 文件级改动清单

| 文件 | 改什么 | 对应 |
|---|---|---|
| `backend/app/api/deps.py` | `_verify_signature` 改公有（供 openapi 调用）；`current_user` 不再验签；前缀 `v1=` 必填 | P1-2、P2-6 |
| `backend/app/api/openapi.py` | `openapi_user`：`auth_mode=="gateway"` 且配了 secret 时验签并置 `hmac_ok`；幂等 SQL join `sessions.user_id`；`_app_mcp_config` 改 `yaml.safe_load`；`record_audit` 包 try/except | P1-2、P2-1、P2-3、P2-7 |
| `backend/app/main.py` | lifespan 启动时 `update runs ... 'interrupted'` | P2-8 |
| `backend/app/services/sessions.py` | `delete()` 清 `pi-sessions/*_<sid>.jsonl` + `logs/<sid>.jsonl`（走 `settings.user_runtime(uid)`） | P2-4 |
| `frontend/src/identity.ts`（新） | `normalizeUid` / `captureUidFromUrl` / `currentUid` | 目标② |
| `frontend/src/identity.test.ts`（新） | U2/U3/U9 纯函数用例 | 目标② |
| `frontend/src/api.ts` | `request()`、`streamChat()` 注入 `X-User-Id` | 目标② |
| `frontend/src/main.tsx` | 渲染前 `captureUidFromUrl()` | 目标② |
| `frontend/src/App.tsx` | 身份行显示 uid；gateway 无/非法 uid 横幅；`listApps` 401 不再吞成空列表 | 目标②、U4 |
| `frontend/package.json` |（可选）`"test:identity": "node --experimental-strip-types --test src/identity.test.ts"` | 目标② |
| `backend/tests/test_auth_gateway.py` | HMAC 用例移到 `/openapi/v1/*`；新增：配了 secret 时 `/api/*` 仅带头 200、裸 hex 401 | P1-2、P2-6 |
| `backend/tests/test_openapi.py` | 新增：跨用户幂等不泄露（bob 打 alice sessionId+requestId → 404）、yaml mcp 不 500 | P2-1、P2-3 |
| `backend/tests/test_auth_history.py` | 新增：删除会话后磁盘三处均消失 | P2-4 |
| `backend/tools/gateway_accept.py`（新）+ `scripts/gateway_accept.sh`（新） | 起 `AUTH_MODE=gateway` + `GATEWAY_HMAC_SECRET` + `WRITE_USER_IDS=e2e` + SQLite 临时库 + `PI_DRIVER=mock` 的真实 HTTP 服务，跑 G1–G9；产物写 `.dev-logs/`，不入库 | 验收 |
| `backend/tools/pg_archive_userids.py`（新） | distinct user_id 留档 CSV | P1-4 |
| `backend/.env.example` | 补 4 个变量 | P2-5 |
| `.gitignore` | `/dist/`、`../e2e/**/*.log` | P2-10、提交规则 |
| `35_m1_manual_verify.md` | 加 1 条 URL uid 人工验证步骤（打开 `/?uid=alice` → 侧栏显示 alice、Network 带 `X-User-Id`、地址栏 uid 消失、两个标签页 alice/bob 互不可见） | U1 |
| `desktop/README.md` | 一句现状：单工作区，`MURRE_WORKSPACE` 后端暂不读（M2） | P1-1 |
| `../02_architecture.md` → v1.2 | 见 §1 表 + §2/§3/§4 口径（HMAC 范围、§4.6 URI 身份入口、§5.2 M2、§5.5 清理与权限口径、§7 S4、§9-3/§9-12、§10 R1） | 全部 |

不做：`db.py` / `db_sqlite.py` DDL 不动（不加唯一索引）；不给 `/openapi/v1` 加写接口；不动 `desktop/main.js|preload.js|sidecar.js` 的 Electron 部分。

---

## 7. e2e 验收清单（按命令，Forge 交付前逐条跑并贴真实输出）

| # | 命令 | 期望 |
|---|---|---|
| 1 | `cd backend && .venv/bin/python -m pytest -q` | 全绿（现有 124 + 新增用例；sqlite/PG 两套参数） |
| 2 | `cd frontend && npm run typecheck && npm run build` | 通过 |
| 3 | `cd frontend && node --experimental-strip-types --test src/identity.test.ts` | U2/U3/U9 全绿 |
| 4 | `cd desktop && node --test test/*.test.js` | 5/5（架构层 sidecar 握手，含真实子进程握手 + SIGTERM） |
| 4b | sidecar 进程探针（../02_architecture.md §9-12，同 scripts 风格）：`PI_RUNTIME_DIR=$(mktemp -d) PI_DRIVER=mock python -m app.server --port 0` → 读 `MURRE_READY` → 建会话 + `/api/chat` SSE 有 `session_ready`..`done` → `kill -9` 重启后查历史 → `DELETE` 后查盘三处无残留 → 关 stdin 进程自行退出 | 全过；无需 Electron |
| 5 | `bash scripts/e2e.sh` | 27/27（local） |
| 6 | `E2E_USER=u1 WRITE_USER_IDS=u1 AUTH_MODE=gateway bash scripts/e2e.sh --backend-only` | 27/27（gateway，带 `X-User-Id`） |
| 7 | `bash scripts/accept.sh demo && bash scripts/accept.sh qingpu` | 各 A1–A8 8/8 |
| 8 | `bash scripts/openapi_accept.sh` | O1–O6 7/7 |
| 9 | `bash scripts/gateway_accept.sh` | G1–G9 全绿 |
| 10 | `python3 backend/tools/verify_real_llm.py` | 22/22（真模型；无端点则跳过并注明） |
| 11 | 人工 1 步（35_m1_manual_verify.md 新增） | U1 截图 + devtools 网络头 |

**G 系列（gateway_accept，真实 HTTP，`AUTH_MODE=gateway` + `GATEWAY_HMAC_SECRET=test-secret` + `WRITE_USER_IDS=e2e` + `PI_TRUSTED_NETS=127.0.0.1/32` + SQLite 临时 `MURRE_DB` + `PI_DRIVER=mock`）：**

| # | 断言 |
|---|---|
| G1 | 无 `X-User-Id`：`GET /api/sessions` → 401 `UNAUTHORIZED`；`GET /openapi/v1/sessions` → 401 |
| G2 | 仅 `X-User-Id: alice`、无签名：`GET /api/sessions` → **200**；`POST /api/sessions` → 201（`sessions.user_id='alice'`） |
| G3 | 仅 `X-User-Id: alice` 打 `/openapi/v1/sessions` → 401 `GATEWAY_SIG_INVALID`；对签 → 200；签 bob 头写 alice → 401；ts±301 → 401；裸 hex（无 `v1=`）→ 401 |
| G4 | `X-User-Id: ../etc` / `a/b` / 65 字符 / 空 → 401 且 `runtime/users/` 下无新目录；`Alice` → 200，落 `users/alice` |
| G5 | alice 建会话 + chat（mock）→ bob 用 `X-User-Id: bob` 打 `GET /api/sessions/{id}`、`/detail`、`/messages`、`POST /api/chat`、`DELETE /api/sessions/{id}`、`GET /openapi/v1/sessions/{id}`（带签）→ 全 404 `SESSION_NOT_FOUND`；bob `GET /api/sessions` 不含该会话 |
| G6 | alice 的 `users/alice/{pi-sessions,logs}` 有文件（mock 无 pi-sessions 时只断言 `logs/` 或 `agents/`）；`users/bob/` 下无 alice 任何文件；uid 目录权限 0700 |
| G7 | `GET /openapi/v1/apps/demo/mcp-servers` → 200，item 字段恰为 `name/transport/url/state/exposure/tools/error`（无 `env`/`headers`）；`POST .../probe` → 200；不存在名 → 404 `MCP_NOT_FOUND` |
| G8 | alice `DELETE /api/sessions/{id}` → 204；`users/alice/pi-sessions/*_<sid>.jsonl`、`users/alice/logs/<sid>.jsonl`、`users/alice/agents/<sid>` 均不存在（直接查盘） |
| G9 | alice 用 `requestId=R` 跑完一轮 → bob 用同一 `sessionId` + `requestId=R` → 404 `SESSION_NOT_FOUND`（不是 409）；alice 重发同 R → 409 `DUPLICATE_REQUEST` |

非受信来源 404（U8）与 local 忽略头（U5）放在 `tests/test_auth_gateway.py`（TestClient 能控对端地址），不进 G 系列。

---

## 8. 明确不做（M2 / 不做）

| 项 | 定性 |
|---|---|
| Electron GUI 冒烟、`electron-builder` 打包 | 不做（目标①） |
| 工作区多区模型、`MURRE_WORKSPACE` 生效 | M2 |
| `/openapi/v1` MCP 写接口 | 不做（Q11 维持） |
| `/openapi/v1/sessions/{id}/detail` | M2（业务侧未提） |
| uid 白名单 / 地址栏身份签名 / SSO | M2 |
| 长期记忆（偏好/事实/向量） | M2（决策 6） |
| chunked body 体积限制 | 不做（P2-2 shortcut） |
| 唯一索引防并发同 requestId 双写 | 不做（`SESSION_BUSY` 已串行化） |

## 9. 风险与未验证

| # | 项 | 说明 |
|---|---|---|
| 1 | 地址栏 uid = 自报身份 | 受信来源内人人可冒充（§2.4）。若部署到非隔离内网即等于无鉴权——上线前必须由运维确认 `/api/*` 不可从公网达 |
| 2 | 浏览器层自动化缺位 | 本机无 Playwright/jsdom；「URL→sessionStorage→请求头」只有纯函数测试 + 后端 HTTP 契约 + 1 步人工。若要求浏览器级自动化要新装依赖，未做 |
| 3 | gateway e2e 要新起一套服务 | `gateway_accept.sh` 自己拉起带 gateway 环境变量的后端（不与 `scripts/dev.sh` 的 local 栈共用），端口用随机；对 `scripts/dev.sh` 无改动 |
| 4 | 删除会话清盘是尽力而为 | 删文件失败（权限/占用）不应让 DELETE 500：清理失败打印日志即可（库行必须删成功）。未定重试 |
| 5 | 未复核 38_dual_form_s0s4_impl_review.md 的逐条代码细节 | 本规格基于 38_dual_form_s0s4_impl_review.md + 本目录 6 个文件的直读；38_dual_form_s0s4_impl_review.md 的 P1/P2 结论未逐条复跑 |
| 6 | `MURRE_WORKSPACE` 死注入 | 本次文档删行不改 `desktop/sidecar.js`，壳层仍注入该 env（后端不读，无副作用） |

## 10. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-28 | v1.0 | 首版：4 条目标 delta + 目标② 契约与负例 + MCP 管理定案 + 38_dual_form_s0s4_impl_review.md P1/P2 逐条定性 + 文件级清单 + e2e 清单 |
