---
title: 安全与权限（身份、鉴权、隔离、红线）
status: ✅ 基线 v1.0（2026-12-29，P0 实现一致）
date: 2026-12-29
related: docs/specs/02_architecture.md（§4 设计理由）、docs/specs/03_data_and_api_contract.md（接口/错误码）、docs/requirements/01_product_framework.md（§3.3 用户模型）
---

# 安全与权限

> 一句话：**地址栏/网头里的 uid 是「声明」不是「凭证」；真正的边界是来源网络 + 单实例部署 + 读写白名单。** 任何把控制台对公网暴露的部署都是无鉴权系统。

## 1. 身份来源

| 项 | 规则 | 实现 |
|---|---|---|
| 形态 | `AUTH_MODE=local`：uid 恒 `local`，忽略任何身份头；`AUTH_MODE=gateway`：读 `X-User-Id`；取值非法 → 启动报错，不静默回退 | `config.py` `__post_init__`、`api/deps.py` `current_user` |
| 归一化 | `strip()` → `lower()` → `^[a-z0-9][a-z0-9._@-]{0,63}$`；非法 401 `UNAUTHORIZED`。小写是硬要求（macOS 文件系统大小写不敏感）；字符集禁 `/`、`\`、前导 `.`，所以 uid 可直接作目录名 | `api/deps.py` `normalize_user_id` |
| 浏览器入口（gateway） | `?uid=<uid>` → 校验 → `sessionStorage['murre.uid']`（按标签页，不写 localStorage）→ `history.replaceState` 去参 → 每个请求带 `X-User-Id`；非法 uid 不存不发、顶部阻断横幅 | `frontend/src/identity.ts`、`api.ts`、`App.tsx` |
| 不做 | 内建账号/密码/Token、uid 白名单、把 uid 当凭证。真鉴权（SSO / 签名会话）排 M2 | 决策记录见 02 §4、01 Q2 |

## 2. 端点 × 来源矩阵

| 端点 | local | gateway 受信来源 | gateway 非受信来源 |
|---|---|---|---|
| `/api/sessions*`、`/api/projects*`、`/api/chat`、`/api/skills*`、`/api/mcp/*` | 开（uid=local） | 开，需 `X-User-Id`，**不验 HMAC**；写实例配置需 `WRITE_USER_IDS` 否则 403 | 404 `NOT_FOUND`（不暴露存在） |
| `/api/health` | 开 | 开，**身份可选**（存活探针不带身份也 200；不带时 `auth.canWrite=false`） | 404 |
| `/openapi/v1/*` | 开（uid=local，仅回环 + Host 校验） | 需 `X-User-Id`；配了 `GATEWAY_HMAC_SECRET` 还需签名 | 需 `X-User-Id`（+HMAC） |

**受信来源**：按 TCP 对端 `request.client.host` 判 `PI_TRUSTED_NETS`（默认 `127.0.0.1/32,::1/128`），**不读 `X-Forwarded-For`**（反代注入可伪造）。有 nginx 时后端看到的是 nginx（回环/内网）→ 受信判定等于放行：**控制台的实质边界 = nginx 只在内网开放**。

**Host 白名单**（防 DNS rebinding）：`PI_ALLOWED_HOSTS`（默认 `localhost,127.0.0.1,::1,testserver`），不命中回 404。**CORS**：`PI_CORS_ORIGINS`（默认 `app://murre,app://bundle`，只放桌面壳源；dev 走同源代理不需要）。

## 3. HMAC（只作用于 `/openapi/v1/*`）

| 项 | 规则 |
|---|---|
| 何时验 | `AUTH_MODE=gateway` 且 `GATEWAY_HMAC_SECRET` 非空。空 = 只信内网头（`health.auth.hmac=false` 明示） |
| 头 | `X-User-Id` + `X-Auth-Ts`（unix 秒）+ `X-Auth-Sign: v1=<hex(hmac_sha256(secret, "<uid>\n<ts>"))>`；`v1=` 前缀**必填**，裸 hex / 其他前缀一律 401 `GATEWAY_SIG_INVALID`；窗 ±300s；`compare_digest` 比对 |
| 不覆盖 | `/api/*` 控制台（P1-2 定案：浏览器不可能生成签名）；签名不绑 method/path/body（Q8 选最简版；缓解靠 HTTPS/内网隔离 + 短窗，风险见 02 §10 R18） |
| 审计 | 验签通过 `request.state.hmac_ok=true`，写进 `openapi-audit-*.jsonl` 的 `hmacOk` |

## 4. 权限：写实例配置 vs 用户自己的数据

| 数据 | 谁可读 | 谁可写 |
|---|---|---|
| 项目 / 会话 / 消息 / 运行记录 / 文档 / 项目文件 | 仅归属 uid（所有查询带 `user_id`，越权与不存在同 404） | 归属 uid；`/settings` 之外的业务数据不做写白名单限制（`docs/design/04_ui_ux_design.md` §8 H1） |
| 技能、MCP 配置、模型配置（实例级） | 所有已识别 uid | 仅 `WRITE_USER_IDS`（`local` 恒可写）；`/api/health` 返回 `auth.canWrite` 供界面直接禁用写按钮；写接口 403 `FORBIDDEN` |
| 开放 API `/openapi/v1/*` | 会话/问答按 uid 隔离；`/mcp-servers` 读实例级清单（凭据 `env`/`headers` 永不回显） | **只读 + 探针**，不开放 MCP 写接口（Q11） |

## 5. 隔离与文件安全

| 面 | 规则 |
|---|---|
| SQL 归属 | 项目/会话/列表/详情/删除/恢复一律 `where user_id`；跨用户 `/api/sessions/{sid}`、`/detail`、`/messages`、`/chat`、`DELETE` 与 `/openapi/v1/sessions/{sid}` 全 404 |
| 幂等查重 | `/openapi/v1/chat` 查重带 `sessions.user_id`（bob 拿 alice 的 `sessionId`+`requestId` → 404 而不是 409，不泄露存在性） |
| 磁盘分层 | `users/<uid>/{projects/<pid>,agents/<sid>,pi-sessions,logs}`；目录 0700；跨用户不可读靠目录权限（同机 root 不承诺对抗，见 02 R5） |
| 路径校验 | 所有文件/文档读写只在项目目录内解析：`..`/绝对路径 → 400 `PATH_INVALID`；符号链接指向目录外 → 403 `PATH_FORBIDDEN`；写文件只允许 `.md`（`FILE_NOT_WRITABLE`）；文件树隐藏 `.` 开头条目 |
| 文件上传 | `POST /api/projects/{pid}/files/upload`（multipart，issue #16）：单文件 ≤2MB（`UPLOAD_MAX_SIZE` 可配，超限 413 `PAYLOAD_TOO_LARGE`）；目标目录与文件名都走项目内解析——目录参数同 `resolve` 校验（`..`/绝对路径 400，符号链接逃逸 403），文件名服务端清理（去控制字符与 `/`、`\`，限 120 字符，重名追加 `-n` 不覆盖）；上传文件 0600 落项目目录，归属仍按 `user_id` 隔离（越权 404） |
| 内容安全 | 落库的 `messages.content` 与 `events.payload` 统一脱敏（`sk-*`、`Bearer`、JWT、DSN 口令），payload 超 64KB 截断；**`pi-sessions/*.jsonl` 与 `logs/<sid>.jsonl` 含原文不脱敏**（磁盘明文边界），删除会话时三处一并清除（失败只记日志） |
| 文件权限口径 | 0600 只覆盖平台自己写的文件；pi 自建 jsonl 权限由 pi 决定，隔离靠目录 0700 |
| 进程执行 | `PI_TOOLS=mcp__*`：pi 不下发 read/bash/edit/write，模型没有本地执行能力；放开属 P1（编程/终端）并必须先做沙箱 |

## 6. 开放 API 护栏

每 uid 60 req/min + 并发 SSE ≤4（进程内滑窗，依赖单副本）；`message` ≤16KB、body ≤64KB（按 `Content-Length`，chunked 不拦——已知 shortcut，M2）；同 `(sessionId, requestId)` 已落 `runs` → 409 `DUPLICATE_REQUEST`；审计 JSONL 每请求一行（拒绝/错误也记）；SSE 超时 180s、心跳 15s。

## 7. 部署红线（违反任一条 = 事故）

1. **控制台（`/api/*` + 静态 dist）不得对公网开放**；只在内网/白名单 IP。公网只放 `/openapi/v1/*` 且**必须**配 `GATEWAY_HMAC_SECRET`。
2. 前置网关注入身份时必须**先剥离客户端自带的 `X-User-Id` / `X-Auth-*` 再重写**（R2）；SSO 场景地址栏 `?uid=` 以网关重写头为准。
3. `AUTH_MODE=gateway` 且 `trusted_nets` 只留回环时，控制台直连必须经同机 nginx；放私网段要显式配 `PI_TRUSTED_NETS` 并同步 `PI_ALLOWED_HOSTS`。
4. 首次用新版本连老 PG 前必须先跑 `backend/tools/pg_archive_userids.py`（`users`/`tokens` drop 不可回滚）。
5. 本地 `.env` 含真实 key / DSN，永不入库（`.gitignore` 已含）。
6. 单副本假设（限流/审计/内存注册表）：不要横向扩容到多副本（M3 再解）。

## 8. 负例验收（自动化位置）

| 用例 | 位置 |
|---|---|
| 401（无/非法 uid、`../etc`、`a/b`、65 字符、空）、404 外部来源 | `backend/tests/test_auth_gateway.py`；`gateway_accept.py` G1/G3/G4 |
| `/api/*` 配了 HMAC 密钥仍只认 `X-User-Id`；`/openapi/v1` 缺签/错签/过期/裸 hex → 401 | `gateway_accept.py` G2/G3 |
| 跨用户 404（会话/项目/文件/文档/chat/delete）、幂等不泄露 | `gateway_accept.py` G5/G9；`backend/tests/test_projects.py` |
| 路径穿越 400、符号链接逃逸 403 | `backend/tests/test_projects.py` |
| 上传越权 404、超限 413、`..` 目录 400、空文件 400 | `backend/tests/test_projects.py`（issue #16） |
| 删除会话清磁盘三处 | `gateway_accept.py` G8；`backend/tests/test_auth_history.py` |
| 写权限 403、`canWrite` 语义 | `backend/tests/test_projects.py`；`gateway_accept.py` G7；界面走查 V1–V10（04 §7） |
| 地址栏 uid 归一化/非法拒存 | `frontend/src/identity.test.ts`（5 例） |
