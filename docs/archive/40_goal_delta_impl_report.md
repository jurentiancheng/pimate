---
title: 本期 4 条目标（39_goal_delta_spec.md）实施报告
status: ✅ 全部落地并全量验收通过（39_goal_delta_spec.md §7 的 14 条命令 exit 0 + P1-4 脚本自检 exit 0）
date: 2026-12-28
branch: liuxuan/murre（未提交工作树；未 commit / 未 push / 未动暂存区）
spec: 39_goal_delta_spec.md
contract: ../02_architecture.md v1.2
---

# 本期 4 条目标实施报告

> ⚪ **已归档（2026-12-29）**：本文是历史过程/旧形态记录，不再维护；现行基线见 `../README.md` 索引。归档理由见同级 `README.md`（归档索引）。


## 0. 结论

39_goal_delta_spec.md §6「本期修」14 项全部落地；§7 验收清单第 1–10 条 + 4b 全部**本次真实执行并通过**（14/14 条命令 exit 0，
无跳过、无复用旧日志数字）。第 11 条是人工步骤，已写进 `35_m1_manual_verify.md` §5（本报告不含截图，需人眼在浏览器里点一遍）。
§8「明确不做」的 8 项一项没碰（没装 electron-builder、没做工作区多区模型、没开 MCP 写接口、没加唯一索引）。

**没有未通过项。** 有 4 处与 39_goal_delta_spec.md 字面的偏差（都是对文档的具体化，见 §4），1 处需要 commit 时补做（`git rm --cached`，见 §4-1）。

---

## 1. 验收数字（本机 2026-12-28，全部本次新跑）

日志：`/tmp/verify_<name>.log`；脚本：`~/.hermes/cache/scratch/verify_all.sh`（不入库）。

| # | 命令 | 实际结果 | 关键输出 |
|---|---|---|---|
| 1 | `cd backend && python3 -m pytest` | **127 passed**, 1 warning, 17.12s | 原 124 + 新增 3（yaml mcp / 跨用户幂等 / interrupted）；含 sqlite+PG 双参数（`.env` 有 `PG_DSN`，PG 侧真跑） |
| 2 | `cd frontend && npm run typecheck` | **exit 0** | 无输出即无类型错误 |
| 3 | `cd frontend && npm run build` | **exit 0** | `293 modules transformed`，`✓ built in 764ms`，js 378.04 kB（gzip 120.16 kB） |
| 4 | `node --experimental-strip-types --test src/identity.test.ts` | **5/5 pass** | normalizeUid / U2+U9 / %20Alice%20 / U3 / uidHeaders |
| 5 | `cd desktop && node --test test/*.test.js` | **5/5 pass** | 握手解析 / 工作区路径 / sidecar 解析 / 真子进程握手+SIGTERM / 超时拒绝 |
| 4b | sidecar 进程探针（`python -m app.server --port 0`） | **10/10** | `MURRE_READY` → 建会话 201 → SSE 含 `session_ready`..`done` → kill -9 → 重启历史仍在 → DELETE 后 `pi-sessions/logs/agents` 三处无残留 → stdin EOF 0.3s 退出 |
| 5 | `bash scripts/e2e.sh`（local，PG 后端） | **27/27**，4.4s；尾部 accept demo **8/8**（A8=pg） | 技能 + MCP + 启停影响全绿 |
| 6 | `AUTH_MODE=gateway WRITE_USER_IDS=u1 E2E_USER=u1 bash scripts/e2e.sh --backend-only` | **27/27**，3.8s；accept demo **8/8** | gateway 形态整条链路同口径通过 |
| 7 | `bash scripts/accept.sh demo` / `qingpu` | **8/8** / **8/8**（A8=pg） | A1–A8 全绿（A7 走 `users/<uid>/agents/<sid>/AGENTS.md`） |
| 7b | `PG_DSN= ACCEPT_STORE=sqlite bash scripts/accept.sh demo --store sqlite` | **8/8**（A8=sqlite） | SQLite 形态同口径通过 |
| 8 | `bash scripts/openapi_accept.sh` | **7/7** | O1–O6 + 审计 JSONL 含 requestId |
| 9 | `bash scripts/gateway_accept.sh` | **31/31**（G1–G9 共 31 条断言） | 见 §3 明细 |
| 10 | `python3 scripts/verify_real_llm.py` | **22/22** | 真模型 babelark，`driver=live`，`usage={"input":1951,"output":2}`，2.9s，mock 未参与 |
| 11 | 人工 1 步（35_m1_manual_verify.md §5） | 已写入步骤，**未代跑** | 需浏览器点：`/?uid=alice` → 侧栏 uid、Network 带 `X-User-Id`、地址栏 uid 消失、双标签页隔离 |
| 12 | `python3 backend/tools/pg_archive_userids.py --dry-run`（P1-4 脚本自检） | **exit 0** | `schema=agent_demo distinct user_id=12`（真 PG 只读查询；不加 `--dry-run` 时写 `.dev-logs/pg-userids-<ts>.csv`） |

G 系列明细（`/tmp/verify_gateway_accept.log`，真实 HTTP，`AUTH_MODE=gateway` + `GATEWAY_HMAC_SECRET` +
`WRITE_USER_IDS=e2e` + `PI_TRUSTED_NETS=127.0.0.1/32` + 临时 SQLite + `PI_DRIVER=mock`，随机端口）：

| 组 | 断言 | 结果 |
|---|---|---|
| G1 | 无头 `/api/sessions` 401 UNAUTHORIZED；`/openapi/v1/sessions` 401 | 2/2 |
| G2 | 仅 `X-User-Id`：`GET /api/sessions` 200、`POST` 201 且库 `user_id='alice'` | 3/3 |
| G3 | `openapi` 缺签 401 GATEWAY_SIG_INVALID；对签 200；签 bob 写 alice 401；ts±301 401；裸 hex 401 | 5/5 |
| G4 | `../etc` / `a/b` / 65 字符 / 空 → 401 且不建目录；`Alice`→201 & `users/alice`；` Alice `→200 | 4/4 |
| G5 | bob 打 alice 会话 5 条路径 + openapi 全 404 SESSION_NOT_FOUND；bob 列表不含 | 4/4 |
| G6 | alice `agents/<sid>` 存在、目录 0700、bob 目录无 alice 文件 | 3/3 |
| G7 | `mcp-servers` 200 且字段恰 7 个（无 `env`/`headers`）；probe 200；未知名 404 MCP_NOT_FOUND | 4/4 |
| G8 | 删除前三处都在 → DELETE 204 → 三处全无 | 3/3 |
| G9 | alice 首轮 200；bob 同 sessionId+requestId 404（不是 409）；alice 重发 409 DUPLICATE_REQUEST | 3/3 |

---

## 2. 改动清单（file:line）

### 2.1 目标②：地址栏 uid 入口 + HMAC 范围收窄（P1-2 / P2-6）

| 文件 | 改动 | 行 |
|---|---|---|
| `backend/app/api/deps.py` | `_verify_signature` → 公有 `verify_signature`，只给 openapi 用；`v1=` 前缀必填（裸 hex 一律 401） | 24, 44-55 |
| 同上 | `current_user` **不再验签**、不再置 `hmac_ok`：`/api/*` 只认 `X-User-Id` | 59-67 |
| `backend/app/api/openapi.py` | `openapi_user` 里补验签：`auth_mode=="gateway"` 且配了 secret 才验，通过才置 `request.state.hmac_ok`（审计语义不变） | 123-140 |
| `frontend/src/identity.ts`（新） | `normalizeUid` / `currentUid` / `uidHeaders` / `uidRejection` / `captureUidFromUrl`（sessionStorage + replaceState） | 9-74 |
| `frontend/src/identity.test.ts`（新） | U2/U3/U9 + 脏 storage 不发头 | 全文 |
| `frontend/src/api.ts` | `request()` 与 `streamChat()` 统一注入 `X-User-Id`（每次现读 storage；空则不加） | 77, 204 |
| `frontend/src/main.tsx` | 渲染前 `captureUidFromUrl(...)`，成功后 `history.replaceState` 去掉 `?uid=` | 5-16 |
| `frontend/src/App.tsx` | 身份行显示 `本地模式（local）` / `uid：<uid>` / `未带身份`；横幅优先级：uid 非法 > gateway 缺 uid > health 失败 > apps 失败；`listApps` 401 不再吞成空列表 | 22-27, 55-70, 84-96, 199-203 |
| `frontend/tsconfig.json` | `exclude: ["src/**/*.test.ts"]`（测试跑 node strip-types，缺 @types/node） | 20-21 |
| `frontend/package.json` | 新增 `test:identity` 脚本 | 12 |

### 2.2 目标③：删除会话清磁盘原文（P2-4）

| 文件 | 改动 | 行 |
|---|---|---|
| `backend/app/services/sessions.py` | `delete()` 收尾调 `_cleanup_files`；清理 `users/<uid>/pi-sessions/*_<sid>.jsonl` + `logs/<sid>.jsonl` + `agents/<sid>`，走 `settings.user_runtime(uid)`，失败只打 stderr（不让 DELETE 500） | 138-157 |

### 2.3 目标④ / 38_dual_form_s0s4_impl_review.md P2：开放 API 四个洞

| 文件 | 改动 | 行 |
|---|---|---|
| `backend/app/api/openapi.py` | 幂等查重 join `sessions.user_id`（P2-1；别人的会话查不到 → 走 404，不泄露 409） | 190-199 |
| 同上 | app 的 mcp 文件改 `yaml.safe_load(...) or {}`（P2-3，与 `services/apps.py:140` 同口径） | 244 |
| 同上 | `record_audit` 拆 `_write_audit` 并包 `try/except`，写失败只打一行 stderr（P2-7） | 88-116 |

### 2.4 其余 38_dual_form_s0s4_impl_review.md P1/P2

| 项 | 文件 | 改动 | 行 |
|---|---|---|---|
| P1-4 | `backend/tools/pg_archive_userids.py`（新） | 读 `PG_DSN` → `select distinct user_id from sessions` → CSV 到 `.dev-logs/pg-userids-<ts>.csv`；只读、不自动跑、支持 `--dry-run` | 全文 |
| P2-5 | `backend/.env.example` | 补 `MURRE_DB`、`PI_TRUSTED_NETS`、`PI_ALLOWED_HOSTS`、`PI_CORS_ORIGINS`，并注明 HMAC 只作用于 `/openapi/v1/*` | 53-77 |
| P2-8 | `backend/app/main.py` | lifespan 在 `db.init()` 后 `update runs set ended_at = now(), stop_reason='interrupted' where ended_at is null`（失败只告警不拦启动） | 69-75 |
| P2-10 | `.gitignore` | 加 `/dist/` 与 `../e2e/**/*.log`（`.png` 继续跟踪） | 25-29 |
| 验收 | `backend/tools/gateway_accept.py`（新）+ `scripts/gateway_accept.sh`（新） | 自起 gateway+HMAC+SQLite+mock 的真实服务（`python -m app.server --port 0` 握手），跑 G1–G9；产物 tee 到 `.dev-logs/`（不入库） | 全文 |
| 文档 | `35_m1_manual_verify.md` | 新增 §5「地址栏 uid 入口」6 步人工验证（含 curl 对照 `/api/*` 200 vs `/openapi/v1` 401） | 全文尾部 |
| 文档 | `desktop/README.md` | 补「单工作区、`MURRE_WORKSPACE` 后端暂不读、验收按进程级」现状 | 35-39 |

### 2.5 测试

| 文件 | 新增/改动 | 断言 |
|---|---|---|
| `backend/tests/test_auth_gateway.py` | 重写 `test_gateway_hmac_signature_only_for_openapi` | 配了密钥时 `/api/*` 免签 200/201；`/openapi/v1` 缺签/裸 hex/v2=/错签/±301/签 bob 写 alice 全 401；审计 `hmacOk` true/false 两种都有 |
| 同上 | 新增 `test_unfinished_runs_marked_interrupted_on_startup` | 重启后 `ended_at` 非空、`stop_reason='interrupted'` |
| `backend/tests/test_openapi.py` | 新增 `test_openapi_yaml_mcp_declaration_not_500` | 声明 `mcp.yaml` 的 app 走 `/openapi/v1/apps/{id}/mcp-servers` → 200 且含 `y-srv` |
| 同上 | 新增 `test_openapi_idempotency_is_per_user` | bob 同 sessionId+requestId → 404 SESSION_NOT_FOUND；alice 重发 → 409 |
| `backend/tests/test_auth_history.py` | 扩 `test_delete_removes_history` | 预置 pi/log 文件后 DELETE 204，三处（pi-sessions / logs / agents）全消失 |

---

## 3. 与 39_goal_delta_spec.md 的偏差（逐条）

| # | 39_goal_delta_spec.md 字面 | 实际实现 | 原因 |
|---|---|---|---|
| 1 | §5「已跟踪的 4 份旧 `.log` 用 `git rm --cached` 取消跟踪」 | **未做**，只加了 `.gitignore` 规则 | 本次任务边界「不碰暂存区」；`git rm --cached` 会改 index。commit 的人执行：`git rm --cached ../e2e/demo/accept-20261228-132017.log ../e2e/demo/accept-20261228-132338.log ../e2e/qingpu/accept-20261228-131548.log ../e2e/qingpu/accept-20261228-132003.log` |
| 2 | §2.2 落点写 `captureUidFromUrl(search, storage, replaceUrl)` | 实为 `(search, storage, replaceUrl, pathname = '/', hash = '')` | 纯函数要能在 node 下测（不读 `window`），且必须保留 hash；语义与 §2.2 一致 |
| 3 | §7-10 写 `python3 backend/tools/verify_real_llm.py` | 仓库里该脚本实际在 `scripts/verify_real_llm.py`（`backend/tools/` 没有它），本次跑的是 `python3 scripts/verify_real_llm.py` | 路径笔误，脚本自身正常 |
| 4 | §6 只列了 `test_openapi.py` 两例 | 多加了 `test_unfinished_runs_marked_interrupted_on_startup`（`test_auth_gateway.py`） | P2-8 没有测试就无法验收，成本 6 行 |

另：`identity.test.ts` 被 `tsconfig` 排除，因此 `npm run typecheck` 覆盖的是 `identity.ts`（生产代码）而不是测试文件本身；
测试文件由 `node --experimental-strip-types --test` 实际执行（5/5）。若以后要 tsc 也覆盖测试，需装 `@types/node`（本期不想加依赖）。

---

## 4. 本期明确没做（与 39_goal_delta_spec.md §8 一致，不是遗漏）

Electron GUI 冒烟 / `electron-builder`；`workspaces.json` 多区模型与 `MURRE_WORKSPACE` 生效；`/openapi/v1` MCP 写接口；
`/openapi/v1/sessions/{id}/detail`；uid 白名单 / SSO；长期记忆；chunked body 限流（P2-2 保持 `shortcut:` 注释）；
`runs(session_id,request_id)` 唯一索引（`SESSION_BUSY` 已串行化）。

**已知遗留（不在本期清单）**：`services/mcp.py` 的 `sync_to()` 对 app 声明的 mcp 文件仍是**文本原样复制**成
`mcp.json`（`services/mcp.py:196-197`）。今天的 P2-3 只修了 `/openapi/v1` 的**读**口径；若某 app 真放 YAML 内容，
目录里的 `mcp.json` 仍是 YAML 文本，pi 侧解析会失败 —— 这与 38_dual_form_s0s4_impl_review.md §8 的 M1 缺陷 2（未归一化 exposure）同源，按 ../02_architecture.md 排 M2。

---

## 5. 边界自检

- 没有改 `../02_architecture.md`、`37_desktop_history_storage_eval.md`、`38_dual_form_s0s4_impl_review.md`、`39_goal_delta_spec.md`（`git status` 里它们仍是别人留下的 `??`，本次未写入）。
- 没有 commit / push / 开 PR；没有 `git add`、没有 `git stash`、没有 `git rm --cached`。
- 只写实现文件、测试、脚本、`35_m1_manual_verify.md`、`desktop/README.md`、`.env.example`、`.gitignore`、本报告。
- 验收产物：`.dev-logs/gateway-accept-*.log`、`../e2e/**/accept-*.log` 均已被 `.gitignore` 排除（服务端日志不进库）。
