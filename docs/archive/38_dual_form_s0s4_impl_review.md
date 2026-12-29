---
title: 双形态 S0–S4 未提交实现评审
status: 🟡 结论：S0–S3 可交；S4 只到「最小壳 + 单工作区」，§5.2 工作区模型与打包未做
date: 2026-12-28
branch: liuxuan/murre（HEAD c9a0314 + 未提交工作树）
contract: ../02_architecture.md
storage_eval: 37_desktop_history_storage_eval.md
scope: 只评审；不改业务代码、不 commit、不 push；唯一写入的仓库文件是本文件
---

# 双形态 S0–S4 未提交实现评审

> ⚪ **已归档（2026-12-29）**：本文是历史过程/旧形态记录，不再维护；现行基线见 `../README.md` 索引。归档理由见同级 `README.md`（归档索引）。


评审对象：`/Users/liuxuan/orca/workspaces/agent-simple/murre` 工作树里 **36 个已改（33 M + 3 D）+ 32 个未跟踪条目**
（`AUTH_MODE`、账号体系删除、SQLite 存储、按用户磁盘分层、`/openapi/v1`、Electron 壳）。
基线：`c9a0314`；契约：`../02_architecture.md`（下称 **D36**）；存储选型：`37_desktop_history_storage_eval.md`（下称 **D37**）。

## 0. 结论（先给）

| 阶段 | 判定 | 一句话 |
|---|---|---|
| **S0 身份与账号移除** | ✅ 可交 | 代码删净、grep 零命中、gateway 负例 401/403/404 真实 HTTP 实测过 |
| **S1 存储双栈** | ✅ 可交 | 契约测试 sqlite + PG 双绿；无 `PG_DSN` 时 kill -9 后历史仍在（真进程实测） |
| **S2 磁盘按用户分层** | ✅ 可交 | `users/<uid>/{agents,pi-sessions,logs}` 实测生成，目录 0700、配置文件 0600 |
| **S3 开放 API** | ✅ 可交 | O1–O6 7/7；e2e 27/27、accept demo/qingpu 8/8 均不回归 |
| **S4 Desktop 壳** | 🟡 部分 | sidecar 握手 / SSE / 退出可达（实测）；**§5.2 工作区模型与 electron-builder 打包未做**，Electron GUI 冒烟未跑 |

**没有 P0**。有 4 条 P1（见 §6），其中 **P1-2（gateway 开 HMAC 后控制台不可用）** 与 **P1-4（drop users/tokens 前无留档脚本）** 必须在网关上线前定案；其余是「别把 S4 说成完整」的口径问题。

---

## 1. 本次复跑的真实校验（本机 2026-12-28 15:4x–16:2x，全部本次新跑，未复用 `.dev-logs` 旧结果）

| # | 命令 | 结果 | 说明 |
|---|---|---|---|
| 1 | `cd backend && python3 -m pytest` | **124 passed**, 1 warning, 15.62s | 含 `test_store_contract` 的 sqlite+PG 双参数（本机 `backend/.env` 有 `PG_DSN`，PG 侧真跑了，用完 drop 临时 schema） |
| 2 | `cd frontend && npx tsc --noEmit` | exit 0 | 无类型错误 |
| 3 | `cd frontend && npm run build` | ✅ 292 modules, 1.25s | `dist/index.html` 0.40kB / js 376.86kB(gzip 119.6kB) |
| 4 | `cd desktop && node --test test/*.test.js` | **5 passed** | 握手解析 / 工作区路径映射 / sidecar 解析 / 真实子进程握手+SIGTERM / 超时拒绝 |
| 5 | `bash scripts/e2e.sh`（默认栈，PG 后端） | **27/27** 通过，4.4s；尾部 `accept.sh demo` **8/8**（A8=pg） | 技能调用、MCP 调用、启停影响全绿 |
| 6 | `PG_DSN= ACCEPT_STORE=sqlite bash scripts/e2e.sh --backend-only` | **27/27**，4.6s；`accept.sh demo --store sqlite` **8/8** | 走 SQLite 的真实栈 |
| 7 | `ACCEPT_STORE=sqlite bash scripts/accept.sh qingpu --store sqlite` | **8/8** | A1–A8 全绿（A7 查 `users/local/agents/<sid>/AGENTS.md`） |
| 8 | `bash scripts/openapi_accept.sh`（sqlite 栈） | **7/7**（O1–O6 + 审计含 requestId） | 产物 `../e2e/openapi/openapi-accept-20261228-162448.log`，评审结束已删（见 §4.2 注） |
| 9 | gateway 形态真实 HTTP（`AUTH_MODE=gateway WRITE_USER_IDS=u1`） | 无头 `/api/sessions` **401**、只带 `Authorization` **401**、`../etc` **401**、`u1` 读 **200**、非白名单写 `/api/skills` **403**、`/openapi/v1` 无头 **401**、`health.auth={"mode":"gateway","hmac":false}` | 同一栈上 `E2E_USER=u1 bash scripts/e2e.sh` 仍 **27/27 + 8/8** |
| 10 | `python3 scripts/verify_real_llm.py` | **22/22** | 真模型 babelark，`driver=live`、`output>0`（usage 1947/2）、mock 未参与 |
| 11 | 自写真实进程探针（`~/.hermes/cache/scratch/sidecar_probe.py`，不入库） | **15/16**，见下 | `python -m app.server --port 0` 起 sidecar → `MURRE_READY` → 建会话/SSE → **kill -9** → 重启查历史 → DELETE → stdin EOF |
| — | Electron GUI（`npm --prefix desktop start`） | **未跑** | 需要图形会话与真实窗口，本任务只评审、不改环境；壳层逻辑已由 4、11 两项覆盖 |

探针第 11 项的 15/16 明细（唯一「失败」是预期行为，非缺陷）：

| 检查 | 结果 |
|---|---|
| `MURRE_READY {"port":N}` 握手 | ✅ port=62014 |
| health 200 / 建会话 201 / SSE 200 且含 `session_ready`..`done` | ✅ |
| 消息落库 ≥2 条 | ✅ 2 条 |
| kill -9 后重启，会话列表仍含该会话、消息仍在、DELETE 204 | ✅ |
| `pragma journal_mode=wal`、`pragma user_version=1` | ✅ |
| `users/local` 及 `agents/pi-sessions/logs` 目录 0700 | ✅ 实测全 0700 |
| `agents/<sid>/models.json` 存在且 0600 | ✅ 0o600 |
| `logs/<sid>.jsonl` 0600 | ❌ **0 个文件**——mock 驱动不起 pi 子进程，`_spawn()` 未执行，属预期；live 模式才有该文件 |
| 关闭 stdin 后 sidecar 自动退出 | ✅ 0.3s |

---

## 2. 对照 D36 的核对表

状态含义：✅ 已实现并验证 / 🟡 部分实现或与文档有偏差 / ⚪ 未做 / ⚠️ 与文档冲突。
「文档」列给出 D36 行号。

### 2.1 §3 双形态运行时

| # | 契约条目 | 状态 | 实现证据（file:line） | 文档 |
|---|---|---|---|---|
| 1 | `AUTH_MODE` 两态，取值非法**启动即报错** | ✅ | `backend/app/config.py:201,213-215`；`tests/test_auth_gateway.py:233-235` | D36:75,334 |
| 2 | `PG_DSN` 非空→PG，空→SQLite（与 AUTH_MODE 解耦） | ✅ | `backend/app/main.py:52-57` | D36:76 |
| 3 | `MURRE_DB` 指定 SQLite 文件，默认 `<runtime>/murre.db` | ✅ | `config.py:198,216-217,353`；`desktop/sidecar.js:34` | D36:77 |
| 4 | `MURRE_WORKSPACE`「决定 runtime / db / apps 根」 | 🟡 | 壳层注入 `MURRE_WORKSPACE`+`MURRE_DB`+`PI_RUNTIME_DIR`（`sidecar.js:29-38`），但**后端从不读 `MURRE_WORKSPACE`**（`config.py:324-370` 无此项）；apps 根仍是全局 `PI_APPS_DIR` | D36:78 |
| 5 | sidecar 只绑 127.0.0.1 + 随机端口 + `MURRE_READY` 握手 | ✅ | `backend/app/server.py:18-64`；`desktop/sidecar.js:8-18,68-110`；探针实测 | D36:86,60 |
| 6 | Electron：`main.js` spawn sidecar、`preload.js` 注入 `window.murre.apiBase`、单实例 | ✅ | `desktop/main.js:47-93,108-116`；`desktop/preload.js:1-9` | D36:85 |
| 7 | 生命周期：stdin EOF 自杀、SIGTERM→5s→SIGKILL | ✅ | `server.py:66-79`；`sidecar.js:113-122`；`main.js:155-162`；探针实测 0.3s 退出 | D36:87 |
| 8 | electron-builder 打包 dist + sidecar 二进制 | ⚪ | `desktop/package.json:1-14` 只有 `electron` devDep 与 `start/test` 脚本，**无 build 配置**；仅有 `scripts/build_sidecar.sh`（PyInstaller onefile） | D36:85 |
| 9 | local 收紧：只绑回环 + `Host` 白名单 + CORS 只放 Electron 源 | ✅ | `main.py:104-110`（Host）、`133-139`（CORS）；`config.py:209-211`；`tests/test_openapi.py:176-183`、`tests/test_auth_gateway.py:225-232` | D36:89 |
| 10 | 切换工作区 = 重启 sidecar | ✅ | `desktop/main.js:95-106,134-140`（IPC `murre:switch-workspace`） | D36:88 |
| 11 | 单副本；重启中 run 记 `interrupted` | ⚪ | 全仓 `grep interrupted backend/app` 零命中；`db.py`/`history.py` 无启动 sweep | D36:93 |

### 2.2 §4 身份、鉴权与隔离

| # | 契约条目 | 状态 | 实现证据 | 文档 |
|---|---|---|---|---|
| 12 | `local` 恒 `"local"`，忽略任何身份头 | ✅ | `api/deps.py:54-58`；`tests/test_auth_gateway.py:80-110`（带 `X-User-Id`+`Authorization` 仍落 `user_id=local`） | D36:101 |
| 13 | `gateway` 读 `X-User-Id`，缺失/非法 401；**永不看 Authorization** | ✅ | `deps.py:59,24-33`；实测「只带 Bearer」→401 | D36:102 |
| 14 | uid 归一化：`strip`→`lower`→`^[a-z0-9][a-z0-9._@-]{0,63}$` | ✅ | `deps.py:20-33`；`tests/test_auth_gateway.py:129-148`（`../etc`/`a/b`/空/65 字符/`.hidden`/中文全 401 且不建目录；`Alice`→`alice`；`A_b`→`a_b`） | D36:103 |
| 15 | HMAC：`X-Auth-Ts`+`X-Auth-Sign: v1=<hex>`，签 `uid\n<ts>`，±300s，错签 401 `GATEWAY_SIG_INVALID` | ✅（口径偏宽，见 P2-6） | `deps.py:36-51`；`tests/test_auth_gateway.py:149-184`（对签/错签/±301s/签 bob 写 alice/v2= 前缀） | D36:104-108,323 |
| 16 | 签名同时覆盖 `/api/*` 与 `/openapi/v1/*`，一个密钥 | ✅（引出 P1-2） | `deps.py:60-61` 在依赖层对所有路由生效；测试两条路径都覆盖 | D36:107 |
| 17 | `require_writer` 替代 `require_admin`：local 恒可写，gateway 仅 `WRITE_USER_IDS` | ✅ | `deps.py:67-75`；`config.py:219-223`；`tests/test_auth_gateway.py:191-214`；实测非白名单写 403 且配置未变 | D36:110-112 |
| 18 | 端点×形态矩阵；外部来源一律 404 | ✅ | `main.py:112-117`；`tests/test_auth_gateway.py:215-224`（TestClient 非回环地址）；外网真实来源未实测（环境无法伪造 TCP 对端） | D36:114-124 |
| 19 | `/api/auth/*` 删除（404） | ✅ | `backend/app/api/auth.py`、`services/auth.py` 已删；`LoginPage.tsx` 已删；`tests` 断言 404 | D36:121,146 |
| 20 | 会话查询/恢复/删除都带 `user_id`；越权=404 同码 | ✅ | `api/sessions.py:31-49,47-67,110-118`；`services/history.py:293-306,322-330`；`services/sessions.py:79-95`；**删除补了归属**`services/sessions.py:132-135` | D36:128 |
| 21 | 磁盘统一布局 `users/<uid>/{agents/<sid>,pi-sessions,logs}`，路径唯一生成点 `Settings.user_runtime()` | ✅ | `config.py:225-245`；`pi/session.py:74-75,106-107,224-232,248-254`；探针实测目录结构 | D36:129-140 |
| 22 | 目录 0700、文件 0600 | 🟡 | 目录 0700（`config.py:238-244`，探针实测）；`models.json`/`mcp.json`/`AGENTS.md`/技能副本/`logs/<sid>.jsonl` 均 0600（`pi/session.py:145-152,214-217,251-254`、`services/mcp.py:55,200`、`services/skills.py:251-255`）；**pi 自建 `pi-sessions/*.jsonl` 权限不受控**（代码注释承认，`pi/session.py:227-228`），技能目录本身仍 0755 | D36:201,284 |
| 23 | 旧平铺文件不搬迁 | ✅ | 无迁移代码；`runtime/pi-sessions/*` 原样留 | D36:140 |
| 24 | 内建账号移除清单（config/schemas/errors/main/frontend/scripts/.env/README/docs32） | ✅ | 逐条落实；`grep -r "ADMIN_USERNAMES\|Bearer \|/api/auth"` 仅命中测试与注释；`32_user-and-history_requirements.md:131` 加了取代声明 | D36:142-151 |
| 25 | `sessions.user_id` 去 FK、去默认；local 显式写 | ✅ | `db.py:19`；`services/sessions.py:70-75` | D36:153 |
| 26 | `users`/`tokens` drop，顺序 constraint→tokens→users | ✅ | `db.py:91-93` | D36:153,321 |
| 27 | 上线前 `select distinct user_id from sessions` 留档 | ⚪ | 无脚本、无记录 | D36:153 |

### 2.3 §5 存储抽象、工作区与记忆隔离

| # | 契约条目 | 状态 | 实现证据 | 文档 |
|---|---|---|---|---|
| 28 | Store 三方法协议 + PG/SQLite 两实现；SQL 留 services（`history.py` 零改动） | ✅ | `db.py`（PG）/ `db_sqlite.py:145-152`；`git diff --stat` 无 `services/history.py` | D36:157-163 |
| 29 | SQLite：WAL、`foreign_keys=on`、单连接+Lock、`busy_timeout=5000`、autocommit | ✅ | `db_sqlite.py:106-122`；探针 `pragma journal_mode=wal` | D36:160,184 |
| 30 | 方言集中翻译：`%s`→`?`、自定义 `now()`、去 `::jsonb`、时间转 `datetime`、payload→`dict` | ✅ | `db_sqlite.py:87-99,119`；`tests/test_store_contract.py:139-165` | D36:161;D37:29 |
| 31 | `import psycopg2` 只在 PG store | ✅ | 仅 `backend/app/db.py:13-14` | D36:163 |
| 32 | SQLite 4 表字段/索引与 PG 一致（含 `app_id`/`tenant_id`） | ✅ | `db_sqlite.py:24-77`；`tests/test_store_contract.py:16-33`（列集合断言，本次 sqlite+PG 双跑） | D36:175-187;D37:28 |
| 33 | `pragma user_version=1`；PG 沿用增量补列 | ✅ | `db_sqlite.py:121`；`db.py:96-120` | D36:191 |
| 34 | `store` fixture 参数化 + 契约用例（列/时间/payload/upsert/级联/重开） | ✅ | `tests/test_store_contract.py:50-98,132-215` | D36:193 |
| 35 | `accept_chain --store`（sqlite 直读库）、A7 路径改 `users/<uid>/…`、登录步骤删除 | ✅ | `backend/tools/accept_chain.py:138-176,195,283,306-320`；实测 8/8（sqlite / pg 各一轮） | D36:194 |
| 36 | 工作区模型：`workspace.json`（root）、`workspaces.json` 列表、判等归一化、`isPathWithinRoots`、跨工作区合并历史 | ⚪ | `desktop/sidecar.js:21-39` 只做 `id → <userData>/workspaces/<id>/{db,runtime}` 映射；无 workspace.json / 列表 / root 校验 / 合并；`desktop/README.md:6-28` 也如实只写「一次一个工作区」 | D36:165-171,346-347 |
| 37 | 长期记忆 | ⚪（本期不做，符合） | 无 | D36:203 |

### 2.4 §6 开放 API

| # | 契约条目 | 状态 | 实现证据 | 文档 |
|---|---|---|---|---|
| 38 | 8 个端点（sessions CRUD/messages/chat/apps/apps-mcp-servers/probe） | ✅ | `api/openapi.py:135-262`；`tests/test_openapi.py`；O1–O6 实测 7/7 | D36:211-219 |
| 39 | 复用 service，不重复业务；SSE 生成段提成函数共用 | ✅ | `api/chat.py:32-84`（`start_chat_stream`），`openapi.py:197` 复用；会话端点直接调 `sessions_api.*` | D36:221-222 |
| 40 | 只给「读 + 探针」，不开放技能/MCP 写 | ✅ | 无 `/openapi/v1/skills` 路由；`tests/test_openapi.py:126-129` | D36:228 |
| 41 | 体积：message ≤16KB、body ≤64KB，413 `PAYLOAD_TOO_LARGE` | 🟡 | message 按 UTF-8 字节精确（`openapi.py:166-167`）；body 只看 `Content-Length`，chunked 可绕（`openapi.py:117-120`，代码已标 `shortcut:`） | D36:234 |
| 42 | 限流：60 req/min/uid、并发 SSE ≤4、app 级 `limits`、429 | ✅ | `openapi.py:28-31,49-82,127-131,186-189`；`tests/test_openapi.py:185-215`（含 app rpm=2） | D36:236 |
| 43 | 审计 JSONL 字段集，SSE 由流结束写（带 runId） | ✅ | `openapi.py:85-109,192-203`；`tests/test_openapi.py:46-50,107-110` 断言字段集合；O4 实测 | D36:237;D37:20 |
| 44 | 幂等 `(sessionId,requestId)` → 409 `DUPLICATE_REQUEST` | 🟡 | 生效（`openapi.py:170-177`），但查重**不带 `user_id`**（跨用户可探测 requestId 是否存在），且 `runs.request_id` 无唯一索引（并发双写无保护） | D36:238 |
| 45 | 新增错误码 `GATEWAY_SIG_INVALID`/`DUPLICATE_REQUEST`/`PAYLOAD_TOO_LARGE` | ✅ | `errors.py:11-12,22` | D36:255 |
| 46 | MCP 方向：平台文件唯一事实源、整份 `sync_to`、只读+探针、降级 state=error | ✅ | `services/mcp.py:188-203`；`openapi.py:218-262` | D36:225-230 |
| 47 | §8 两个 M1 存量缺陷（全局探针串 app 声明、app mcp 未归一化 exposure） | ⚪ | 均未动：`api/apps.py:36` 仍用 `settings.probe_agent_dir`；`services/mcp.py:196-198` 仍整份复制 | D36:269-272 |

### 2.5 §7 S0–S4 验收判据（逐条，来自 §9 的 12 条）

| 判据 | 状态 | 证据 |
|---|---|---|
| 1. local 免头可读写、`user_id=local`、`/api/auth/*`=404、`/openapi/v1` 可达、grep 零命中 | ✅ | 单测 + 探针（`user_id=local` 落库）；grep 仅测试/注释命中 |
| 2. gateway 无头 401、仅 Bearer 401 | ✅ | 实测 401/401 |
| 3. HMAC 对签 200 / 错签 / 过期 ±301s / 签 bob 写 alice → 401；未配密钥 200 且 `auth.hmac=false` | ✅（单测级） | `tests/test_auth_gateway.py:149-184`；真实 HTTP 只验证了「未配密钥」分支 |
| 4. 非法 uid 401 且磁盘无新目录 | ✅ | `tests/test_auth_gateway.py:128-141` |
| 5. 跨用户全 404 | ✅ | 单测（`test_auth_history.py` 跨用户段）+ `history` 全查询带 uid |
| 6. 写权限：非白名单 403 且配置未变；local 201 | ✅ | 单测 + 实测 403 |
| 7. 外部来源 `/api/*` 404、同源 `/openapi/v1` 200 | 🟡 | TestClient 伪造 `client=("203.0.113.5",…)` 通过；真实外网来源未实测 |
| 8. 无 DSN 建会话→对话→重启→历史/删除全通；`journal_mode=wal`；kill -9 数据仍在 | ✅ | 探针（真进程、真 kill -9） |
| 9. alice/bob 各自目录不交叉；目录 0700、文件 0600 | 🟡 | 目录 0700 + `models.json` 0600 实测；`pi-sessions` 文件权限未控 |
| 10. `openapi_accept.sh` O1–O6 + 审计含 requestId | ✅ | 7/7 |
| 11. `e2e.sh` 27/27、`accept.sh demo|qingpu` 8/8 | ✅ | 27/27 + 8/8×3（sqlite 与 pg 各一轮） |
| 12. Desktop 冒烟：`MURRE_READY`、SSE 流式、退出无残留 | 🟡 | sidecar 级实测全通（握手/SSE/EOF 退出）；Electron 窗口级未跑 |

### 2.6 §12 pi-web 借鉴点的落地情况

| 借鉴点 | 状态 | 证据 |
|---|---|---|
| `projectIdentityKey` 工作区判等 | ⚪ | 无 |
| `allowed-roots` + `isPathWithinRoots` | ⚪ | 无（当前无「文件访问根」概念） |
| `request-security` 的 Host 白名单 + loopback 判定 | ✅（简化版） | `main.py:104-110` + `config.py:209` |
| `auth-throttle` 窗口限流思路 → openapi 限流 | ✅ | `openapi.py:49-82` |
| 凭据脱敏（`mcp-secrets`） | 🟡 | openapi 不回显 `env`/`headers`（`openapi.py:227-237`），MCP 页沿用 `MASKED_SECRET`（`services/mcp.py`），未做文件级脱敏 |
| 「不换引擎 / 不换存储 / 不用 Basic Auth」等 4 条不采纳 | ✅ | 与文档一致 |

---

## 3. 对照 D37（Desktop 历史存储选型）的一致性

| D37 结论 | 实现现状 | 判定 |
|---|---|---|
| 产品层历史走 SQLite 4 表（`sessions/messages/runs/events`），事实源 | `db_sqlite.py:24-77` + `services/history.py` 不改 | ✅ 一致（注意：是 **4 张表**，任务描述里的「三张表」少了 `runs`） |
| pi 自身 JSONL 保留、平台不解析 | `pi/session.py:224-232` 只传 `--session-id/--session-dir`；全仓无解析 pi 会话文件的代码 | ✅ |
| 审计 / RPC 帧日志保留 JSONL | `openapi.py:107`（`openapi-audit-YYYYMMDD.jsonl`）；`pi/session.py:248-254`（`logs/<sid>.jsonl`） | ✅ |
| 「S0–S4 存储层不改」 | `services/history.py` 无改动 | ✅ |
| 缺口 1：WAL 备份口径（无 checkpoint 钩子） | 仍无 `wal_checkpoint` 调用；正常 `close()` 会 checkpoint，kill -9 后靠 WAL 恢复（探针已验证可读） | 🟡 仍是缺口，属 D37 自己列的待补项 |
| 缺口 2：删除会话不删磁盘原文 | `services/sessions.py:122-135` 只删库行 + agent-dir；无 `pi-sessions/*_<sid>.jsonl`、`logs/<sid>.jsonl` 清理 | 🟡 未闭环（P2-4） |
| 缺口 3：列表无分页（`limit 50`） | `history.py:293` 仍 50 | ✅ 按 D37「留到 M2」 |
| D37 引用的行号 | `db_sqlite.py:24-77` ✅、`desktop/sidecar.js:27-40` → 实际 `21-39`、`accept_chain.py:129-152` → 实际 `138-176`、`api/openapi.py:92-107`（审计）→ 实际 `85-109` | 🟡 行号漂移 ~2–9 行，结论不变 |

---

## 4. 未提交 / 未跟踪范围：哪些该进 commit

### 4.1 该进本次 commit（实现本体）

| 分类 | 文件 |
|---|---|
| 新增后端 | `backend/app/api/openapi.py`、`backend/app/db_sqlite.py`、`backend/app/server.py` |
| 新增测试 | `backend/tests/test_auth_gateway.py`、`test_openapi.py`、`test_store_contract.py` |
| 新增工具/脚本 | `backend/tools/openapi_accept.py`、`scripts/openapi_accept.sh`、`scripts/build_sidecar.sh` |
| Desktop | `desktop/{README.md,main.js,preload.js,sidecar.js,package.json,package-lock.json,test/sidecar.test.js}` |
| 文档 | `../02_architecture.md`、`37_desktop_history_storage_eval.md`、`38_dual_form_s0s4_impl_review.md`（本文件），以及已跟踪的 `32_user-and-history_requirements.md`、`35_m1_manual_verify.md` 修改 |
| 已跟踪修改 | 其余 33 个 `M`/`D`（auth 删除、config/deps/main、sessions/skills/mcp、tests、frontend 3 文件、scripts 4 文件、`.env.example`、README） |

### 4.2 不该进 commit（运行产物）

| 文件 | 建议 |
|---|---|
| `../e2e/demo/accept-20261228-1544/154919/154938/155824/155959/160031/160144.log`（7 份，评审前就在）+ `…162323.log` | 不提交；或只留最后一份作验收证据 |
| `../e2e/qingpu/accept-20261228-154503/155827/155841/160013/160146.log`（5 份） | 同上 |
| `../e2e/openapi/openapi-accept-20261228-154510/155908.log`（2 份，评审前就在） | 同上 |
| **评审自己跑出来的 6 份日志**（`162323`/`162444`/`162446`/`162448`/`162527`/`162605`） | 评审结束已删除，不在工作树留产物 |
| `desktop/node_modules/`、`scripts/__pycache__/`、`backend/app/__pycache__/`、`frontend/dist/`、`.dev-logs/` | 已被 `.gitignore` 覆盖 ✅ |
| **根 `dist/murre-server`**（`build_sidecar.sh` 产物） | **当前未被忽略**（`.gitignore` 只有 `node_modules/` 等），建议加 `/dist/` |

补充口径问题：仓库**已经跟踪**了 `../e2e/demo/accept-20261228-132017.log`、`132338`、`qingpu/131548`、`132003`，
所以「日志不入库」不是现状约定。建议二选一并写进 `docs/`：要么 `.gitignore` 加 `../e2e/**/accept-*.log`、
`../e2e/openapi/*.log` 并 `git rm --cached` 旧 4 份；要么每次只提交最终一次验收日志。

---

## 5. 结论：这份实现能不能交

**能交，但要按阶段说，不能整体说「S0–S4 完成」。**
S0–S3 的证据链是完整的（124 单测 + 三套脚本 + gateway 负例真实 HTTP + 无库重启真进程实测 + 真模型 22/22），
代码层面没有发现会丢数据或串用户的问题。S4 交付的是「Electron 壳 + sidecar + 单工作区目录」，
D36 §5.2 的工作区模型（`workspaces.json`/`workspace.json`/root 校验/跨区合并）与 electron-builder 打包都还没做，
文档也没有把 S4 降级，这是本次唯一的「实现范围 vs 文档承诺」缺口。

---

## 6. 阻塞项

### P0

无。

### P1（上线/验收前必须定案）

| # | 问题 | 位置 | 为什么阻塞 | 最小修法 |
|---|---|---|---|---|
| P1-1 | S4 只到单工作区：`workspaces.json`、`workspace.json`、`root` 白名单、跨工作区历史合并、工作区私有 `apps/` 全缺；`MURRE_WORKSPACE` 后端根本没读 | `desktop/sidecar.js:21-39`；`backend/app/config.py:324-370`；D36:78,165-171 | 文档 §3.2/§5.2 已把它写成契约，评审按契约判定就是未完成；`MURRE_WORKSPACE` 是死开关，运维按文档配会以为生效 | 二选一：①壳层实现 `workspaces.json` 并注入 `PI_APPS_DIR`，同 root 判重；②把 D36 §5.2 标 M2、§3.2 删掉 `MURRE_WORKSPACE` 行，`desktop/README.md` 现状即为说明 |
| P1-2 | gateway 一旦配 `GATEWAY_HMAC_SECRET`，**控制台也不可用了**：验签在依赖层对所有路由生效，而 nginx 无法生成 `X-Auth-Sign` | `api/deps.py:60-61`（`current_user` 全局验签）；D36:107,3.4 nginx 部署 | 生产「强制配密钥」（R1 的应对）与控制台可用性互相排斥，部署即挂 | 三选一并在文档定案：①控制台必须经可签名代理（写明）；②`/api/*` 且来源命中 `trusted_nets` 时免签、只对 `/openapi/v1` 验签；③控制台走独立内部端口 |
| P1-3 | Electron GUI 冒烟没跑、`electron-builder` 打包配置不存在 → §7 S4 验收（D36:287）未闭合 | `desktop/package.json:1-14`；D36:265,287 | 验收判据 12 打不了勾，交付物无法安装 | 跑一次 `MURRE_DEV_URL=http://127.0.0.1:5173 npm --prefix desktop start` 并截图日志；打包要么补 `build` 段要么显式排 M2 |
| P1-4 | `users`/`tokens` 一旦 drop 不可回滚，但「先 `select distinct user_id` 留档」没有任何脚本或记录 | `backend/app/db.py:91-93`；D36:153,296 | 老 PG 首次用新代码启动就删表；没留档则旧会话归属永久对不上账 | 加 `backend/tools/pg_archive_userids.py`（连 DSN 打一份 CSV 到 `.dev-logs/`）或在部署清单写死命令并提交一份留档 |

### P2（可带病上线，M2 前修）

| # | 问题 | 位置 | 修法 |
|---|---|---|---|
| P2-1 | 幂等查重无 `user_id` 过滤（跨用户可探测 requestId 是否存在）；`runs.request_id` 无唯一索引（并发同 requestId 双写） | `api/openapi.py:170-177` | 查重加 `sessions.user_id` join；或加 `(session_id,request_id)` 唯一索引 + 捕获冲突 |
| P2-2 | body 64KB 只认 `Content-Length`，chunked 请求可绕 | `api/openapi.py:117-120` | 已标 `shortcut:`，M2 若对外暴露流式上传再改；当前可只写在文档里 |
| P2-3 | app 的 mcp 文件读法不一致：openapi 用 `json.loads`，apps 服务用 `yaml.safe_load` → 声明 YAML 的 app 走 `/openapi/v1/apps/{id}/mcp-servers` 会 500 | `api/openapi.py:221-223` vs `services/apps.py:139-141` | 统一走 `mcp_svc` 的加载函数（一处） |
| P2-4 | 删除会话不删磁盘原文（D37 缺口 2） | `services/sessions.py:122-135` | 按 `<ts>_<sid>.jsonl` + `<sid>.jsonl` 清理；D36 §5.5 的明文边界要跟着改口径 |
| P2-5 | 三个新运维开关没进 `.env.example`/D36 §3.2：`PI_ALLOWED_HOSTS`、`PI_CORS_ORIGINS`、`PI_TRUSTED_NETS`（最后一项文档有、示例没有） | `config.py:359-369` | 补 `.env.example` 与 D36 §3.2 表 |
| P2-6 | 签名接受裸 hex（无 `v1=`），比 D36「值形如 v1=<hex>」宽；`v2=` 前缀被拒 | `api/deps.py:49` | 要么只收 `v1=`，要么文档写「前缀可选，非 v1 前缀一律拒」 |
| P2-7 | `record_audit` 写在中间件 `finally` 里且无 try/except：`runtime/logs` 不可写会让已经成功的响应变 500 | `api/openapi.py:85-109`（`main.py:128-131` 调用） | 包一层 `try/except` + 降级打印 |
| P2-8 | 「重启后进行中 run 记 interrupted」未实现（D36 §3.4/R12） | 全仓缺失 | 启动时 `update runs set ended_at=now(), stop_reason='interrupted' where ended_at is null`（一行 SQL） |
| P2-9 | pi 自建的 `pi-sessions/*.jsonl` 权限不受控（依赖目录 0700） | `pi/session.py:225-229` 注释 | 文档明确「文件级 0600 只覆盖平台写的文件」，或启动后 chmod 扫一遍 |
| P2-10 | 根 `dist/` 未 gitignore（sidecar 二进制会被误提交） | `.gitignore` | 加 `/dist/` |

### 明确留到 M2（不阻塞本次）

长期记忆、只读 SQL、MCP 自助写、票据式前端直连、`requestId` 重放、列表游标分页（D37 缺口 3）、审计 JSONL 轮转（R14）、§8 的两个 M1 存量缺陷、以及（若选方案 ② ）工作区多区合并。

---

## 7. 评审过程中未覆盖的部分（诚实边界）

1. **Electron 窗口级行为**：没有在图形会话里真开窗口，preload 注入、`app://` 协议托管、`will-quit` 的 SIGTERM 顺序只在代码层 + node 单测里看过。
2. **跨用户 404 的真实 HTTP 闭环**只做了单测（`TestClient`），没在双身份栈上 curl（成本上没必要，SQL 层已带 `user_id`）。
3. **HMAC 的真实 HTTP 分支**（对签/错签/过期）只有单测，没有用 `curl` 手工签一遍。
4. **`/openapi/v1` 外部来源判定**用 TestClient 伪造 `request.client`，真实反向代理链路（nginx → 后端）没搭。
5. **`verify_real_llm.py` 消耗了一次真实模型调用**（input 1947 / output 2 tokens）。

---

## 8. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-28 | v1.0 | 首版：S0–S4 逐条核对（47 项契约条目 + 12 条验收判据 + D37 一致性）、11 项真实校验复跑、未提交范围清单、4 P1 / 10 P2 |
