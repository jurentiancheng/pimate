---
title: 双形态架构方案：DesktopApp + B/S 智能体基座
status: ✅ 架构已确认（8 条决策）/ ✅ 实现细节已确认（§11 的 14 条已回报）/ 参考实现见 §12
version: v1.3（2026-12-29 docs 重整更名 02_architecture；P0 去 apps 维度。设计决策正文与 14 条实现细节未改）
date: 2026-12-28（v1.3 更名 2026-12-29）
branch: liuxuan/dual-form
supersedes: docs/archive/32_user-and-history_requirements.md §12 的「内建账号体系」部分（改为网关透传身份，账号体系移除）
related: docs/archive/32_user-and-history_requirements.md、docs/archive/33_scaffold-upgrade_requirements.md、docs/archive/34_m1_change_list.md、docs/archive/pi-integration-spec.md
---

# 双形态架构方案：DesktopApp + B/S 智能体基座

> **适用性（v1.3）**：本文保留原始章节号（代码注释按 `§` 引用）。仍有效：§3 运行时、§4 身份与鉴权、§5.1/§5.3–§5.5 存储与隔离、§9 验收、§10 风险、§11 决策、§12 参考实现。
> **已被 P0 取代（仅存档，现行见 03 / 01 §3.4）**：§1「apps 基线」里的业务系统行、§4.3 矩阵中的 apps 依赖、§5.2 工作区模型（M2）、§6.1 `/openapi/v1/apps*` 端点、§6.2「业务系统挂 MCP（`apps/<id>/app.yaml`）」；§7 的 S4 已降级为进程级。

同一套 core（`backend/app` + `frontend/src`），**形态只由环境变量决定**，不分叉代码、不复制路由：

```text
murre core
├── DesktopApp  (local)   Electron 壳 + sidecar Python 后端 + SQLite + 固定用户 local + 多工作区/多任务
└── B/S 基座    (gateway) 同一后端 server 模式 + PostgreSQL + 网关透传 User-Id + /openapi/v1 对外
```

## 1. 现状基线（file:line，已核实）

| 面 | 事实 | 位置 |
|---|---|---|
| 引擎 | pi `--mode rpc`，每会话一个子进程；`--agent-dir` + `--session-dir` + `--append-system-prompt` + `--no-skills --skill` | `backend/app/pi/session.py:106-107,215-225` |
| 问答 | `POST /api/chat` SSE；首帧 `session_ready`；心跳 15s；硬超时 180s | `api/chat.py:31-78`、`pi/session.py:39-54,468-470` |
| 会话 | 注册表在进程内存 + 30s 空闲回收；重启靠 DB + pi session 文件恢复 | `services/sessions.py:32`、`main.py:32-40`、`sessions.py:88-116` |
| 存储 | PostgreSQL（schema `agent_demo`），psycopg2 线程池；**未配 PG_DSN 时 db=None → 本地无历史** | `db.py:12-14,16-86`、`main.py:50-52` |
| 内建账号 | users/tokens 表 + `/api/auth/*` + scrypt/Bearer + ADMIN_USERNAMES；`sessions.user_id` 外键引用 `users(id)` | `db.py:17-32,36`、`api/auth.py:22-45`、`api/deps.py:15-40`、`config.py:189-192` |
| 越权 | 越权与不存在同 404 `SESSION_NOT_FOUND` | `services/sessions.py:79-86`、`services/history.py:293-304,322-330` |
| 磁盘隔离 | agent-dir = `runtime/agents/<sid>`、pi-sessions 平铺、日志 = `runtime/logs/<sid>.jsonl`（**无 user 维度，实测含用户原文**） | `pi/session.py:106-107,246`、`services/history.py` |
| app 级能力 | M1：`apps/<id>/app.yaml`；每会话 agent-dir 写 models.json/mcp.json/skills/AGENTS.md | `services/apps.py:1-27`、`pi/session.py:142-148` |
| MCP | `runtime/mcp.json`；`add` 强制 `exposure=direct`；`sync_to(agent_dir, app)` 整份覆盖 | `services/mcp.py:148,187-199` |
| 前端 | 4 页（Chat/Skills/Mcp/Login）；侧栏 app 下拉（localStorage） | `frontend/src/App.tsx:21,94-96,225`、`api.ts:24-37` |
| 脚本 | `dev.sh`（写 `.dev-logs/endpoints.env`）、`e2e.sh`（设 ADMIN_USERNAMES）、`accept.sh` + `accept_chain.py`（A1–A8，含核库） | `scripts/*.sh`、`backend/tools/accept_chain.py:60-69,252` |

**两条实测结论**（决定下面设计）：

1. 本地目前**不是本地存储**，只是「无库无登录无历史」——Desktop 要真持久化必须补 SQLite 驱动。
2. 磁盘上的 `pi-sessions/*.jsonl` 与 `logs/*.jsonl` 含用户原文，**文件名只有 sid、没有 user 维度**——「记忆隔离」不补目录分层就是假的。

## 2. 已拍板的 8 条决策

| # | 决策 | 落点 |
|---|---|---|
| 1 | 两形态同仓库同 core，两种运行形态 | §3；不新增第二套后端 |
| 2 | `AUTH_MODE` 两态（gateway / local）；**内建账号体系移除** | §4、§5 |
| 3 | 网关信任内网头 + 可选 HMAC 签名 | §4 |
| 4 | 对外开放走新路由组 `/openapi/v1/*`，控制台留在 `/api/*` | §6 |
| 5 | MCP 方向：业务系统提供 MCP server → 平台挂给该 app 的智能体 | §6 |
| 6 | 记忆本期只做会话历史 + 每会话文件按 User-Id 隔离；长期记忆 M2 | §5 |
| 7 | Desktop：工作区=本地目录；多任务=同工作区内多个并行会话 | §3、§5 |
| 8 | 本地 SQLite 单文件（WAL）+ Electron sidecar 起现有 Python 后端；B/S 单副本，多副本 M3 | §3、§5 |

## 3. 双形态运行时

### 3.1 形态差异面

| 面 | Desktop（local） | B/S（gateway） |
|---|---|---|
| 启动 | Electron spawn sidecar 可执行文件 | `uvicorn app.main:create_app --factory`（容器/系统进程） |
| 鉴权 | `AUTH_MODE=local`，uid 恒 `local` | `AUTH_MODE=gateway`，`X-User-Id` + 可选 HMAC |
| 监听 | `127.0.0.1:<随机端口>`（就绪后 stdout 打 `MURRE_READY {"port":N}`） | `0.0.0.0:8000`，前置 nginx（保留 `X-Accel-Buffering: no`） |
| 存储 | SQLite WAL `<data-dir>/workspaces/<ws-id>/db/app.db` | PostgreSQL schema `agent_demo` |
| 数据目录 | `<data-dir>`（macOS `~/Library/Application Support/Murre`） | `PI_RUNTIME_DIR`（持久卷） |
| apps | 工作区内 `apps/` 或内置 `apps/` | 仓库 `apps/` |
| 对外 API | 挂 `/openapi/v1`（uid 恒 `local`，仅回环 + Host 校验） | 挂 `/openapi/v1/*`（`X-User-Id` + 可选 HMAC） |
| 控制台 | Electron 载入打包好的 `dist`（`app://`）；本期不构建产物（§3.3） | nginx 托管 `dist`，`/api/*` 仅受信来源；身份可用地址栏 `?uid=<uid>`（§4.6） |
| 会话 | 单用户；同 sidecar 多会话并行 | 多用户；单副本，内存注册表 + DB 恢复 |
| 副本 | 单进程 | 单副本（多副本 / 粘性路由 / 会话归属表 → M3） |

### 3.2 形态切换开关（环境变量即形态）

| 变量 | 默认 | 作用 |
|---|---|---|
| `AUTH_MODE` | `local` | `local` 固定 uid；`gateway` 读网关头（非法值启动即报错） |
| `PG_DSN` | 空 | 非空 → PostgreSQL；空 → SQLite（与 AUTH_MODE 解耦） |
| `MURRE_DB` | `<runtime>/murre.db` | SQLite 文件路径 |
| `PI_TRUSTED_NETS` | `127.0.0.1/32` | gateway 下 `/api/*` 控制台的可达来源，其他来源 404 |
| `GATEWAY_HMAC_SECRET` | 空 | 配了才验签，**只对 `/openapi/v1/*`**（`/api/*` 控制台免签，v1.2）；空 = 纯内网信任（health 打 `auth.hmac=false`） |
| `PI_ALLOWED_HOSTS` | `localhost,127.0.0.1,::1,testserver` | `Host` 白名单（防 DNS rebinding），不命中回 404 |
| `PI_CORS_ORIGINS` | `app://murre,app://bundle` | 跨域放行源（桌面壳源；dev 走同源代理不需要） |
| `WRITE_USER_IDS` | 空 | gateway 下可写全局技能/MCP 的 user id 白名单；空 = 全禁写 |

### 3.3 Desktop 壳（Electron）【参考实现：本期不要求产物/打包】

> **v1.2（目标① + P1-3）**：本期只要求**架构双形态 + 进程级 sidecar**（`desktop: node --test` + `python -m app.server --port 0` 探针），**不跑 Electron GUI 冒烟、不补 `electron-builder` 打包**；下列壳代码保留为参考实现，M2 再启用。

- `desktop/`：`main.js`（spawn sidecar、单实例、菜单/托盘可留后）、`preload.js`（注入 `window.murre.apiBase`）、`package.json`（electron-builder 打包 dist + sidecar 二进制）。
- sidecar 由 PyInstaller 打成单文件 `murre-server`，`--host 127.0.0.1 --port 0`；启动就绪握手：stdout 一行 `MURRE_READY {"port":N}`，Electron 10s 超时则报错退出。
- 生命周期：sidecar 读 stdin，父进程死 → stdin EOF → 自杀；Electron 退出先 SIGTERM，5s 后 SIGKILL。
- **切换工作区 = 重启 sidecar**（最简、隔离彻底）：一次只跑一个工作区的数据目录，跨工作区历史列表由壳层逐工作区查库合并。
- local 收紧：只绑回环、校验 `Host`（白名单 + loopback 判定）、CORS 只放 Electron 源（现 `main.py:97-103` 是 `*`）。`/openapi/v1` 在 local 也挂载（Q3 已确认「挂」）：uid 恒 `local`、不验签，安全边界靠「只绑 127.0.0.1 + Host 校验」——本机任意进程仍可打（§10 R1），这是已接受的风险，将来加 launch token 不算鉴权体系。

### 3.4 B/S 部署

- 单副本；`SessionRegistry` 内存表是活跃会话唯一事实源，重启后靠 DB + `pi-sessions` 恢复（`sessions.py:88-116`），进行中的 run 记 `interrupted`。
- nginx：SSE 直通（`X-Accel-Buffering: no` 已有 `chat.py:27`），`proxy_read_timeout` > 180s。
- 网关必须做的事：**剥离客户端自带的 `X-User-Id`/`X-Auth-*` 后重写**（见 R2）。
- 控制台入口：内网可直开 `http://<host>/?uid=<uid>` 自报身份进入（§4.6）；若前置透传网关，则网关重写 uid、地址栏 uid 失效。**控制台不得对公网开放**。

## 4. 身份、鉴权与隔离

### 4.1 身份来源（唯一入口 `deps.current_user()`，返回 `str` uid）

- `local`：恒 `"local"`，忽略任何身份头。
- `gateway`：读 `X-User-Id`，缺失/非法 → 401 `UNAUTHORIZED`；**永远忽略 `Authorization`**（旧 Bearer 路径删除，杜绝回退）。
- 归一化（统一各章口径）：`strip()` → `lower()` → 必须匹配 `^[a-z0-9][a-z0-9._@-]{0,63}$`；不合法 401。小写是硬要求（macOS APFS 大小写不敏感，`Alice`/`alice` 会共用一个目录）；字符集禁 `/`、`\`、前导 `.`，所以 uid 可直接作目录名。
- 签名（可选，配了 `GATEWAY_HMAC_SECRET` 才验；Q8 已确认「**只签 uid+ts**」）：
  - 头：`X-Auth-Ts`（unix 秒）、`X-Auth-Sign`，值形如 `v1=<hex>`。
  - 签名串：`uid + "\n" + ts`；`compare_digest` 比对；窗 `±300s`。签错/过期/缺头 → 401 `GATEWAY_SIG_INVALID`。
  - 签名**只作用于 `/openapi/v1/*`**（对外 API）；`/api/*` 控制台**不验签**，只认 `X-User-Id` + 受信来源（v1.2 改，P1-2 + 目标②）。`v1=` 前缀必填，裸 hex 一律拒。
  - **不绑 method/path/body**（按 Q8 选最简版）：同一 300s 窗口内截获的签名可被换路径/换体重放，缓解靠 HTTPS/内网隔离 + 短窗口（§10 R18）。

### 4.2 全局写接口（原 `require_admin` 的替代）

原 `api/deps.py:30-40` 的 `require_admin`（`ADMIN_USERNAMES`）随之删除。三个选项：**(a)** 网关透传角色头 → 网关没剥干净即任何人可写 stdio MCP（起任意进程），否；**(b)** gateway 默认只读，写只允许 `WRITE_USER_IDS` 白名单，local 恒可写 —— **采纳**；**(c)** 拆独立管理面 → 本期不值，留注释在 `require_writer` 上标将来替换点。

### 4.3 端点 × 形态矩阵

| 端点 | local | gateway（受信来源） | gateway（外部来源） |
|---|---|---|---|
| `/api/sessions*`、`/api/chat` | 开（uid=local） | 开，需 `X-User-Id`（**免 HMAC**） | 404 |
| `GET /api/skills`、`GET /api/mcp/servers`、`GET /api/apps`、`GET /api/health` | 开 | 开（免 HMAC；`/api/health` 不需要 `X-User-Id`） | 404 |
| `POST/PATCH/DELETE /api/skills*`、`/api/mcp*`、reconnect | 开 | 仅 `WRITE_USER_IDS`，否则 403 | 404 |
| `/api/auth/*` | 删除（404） | 删除 | 删除 |
| `/openapi/v1/*` | 开，uid=local（仅回环 + Host 校验） | 开，需 `X-User-Id`（+HMAC） | 开，同左 |

「受信来源」判定用 `request.client.host`（不读 `X-Forwarded-For`），默认仅 `127.0.0.1/32`；外部来源一律 404（不暴露控制台存在）。

**v1.2**：`/api/*` 的 `X-User-Id` 可由浏览器地址栏 `?uid=` 提供（§4.6）；`/openapi/v1/*` 仍按网关透传 + 可选 HMAC。有 nginx 时后端看到的对端是 nginx，受信来源判定等于放行 → **控制台的实质边界是「nginx 只在内网开放」**。

### 4.4 会话与磁盘隔离

- 会话：所有查询/恢复/删除都带 `user_id` 条件；越权与不存在同 `404 SESSION_NOT_FOUND`（沿用 `services/sessions.py:79-86`、`services/history.py:293-330`）。**删除路径新增归属校验**：`sessions.py:133` 的 delete 现在只按 id 删、依赖前置检查，改为 SQL 带 `user_id`。
- 磁盘（统一布局）：

```text
<runtime>/
  skills/  skills-disabled/  skills.registry.json  mcp.json     # 平台级
  users/<uid>/
    agents/<sid>/{models.json,mcp.json,skills/,AGENTS.md}        # 每会话配置（close 时清理）
    pi-sessions/<ts>_<sid>.jsonl                                 # pi 原生会话（含原文）
    logs/<sid>.jsonl                                             # 会话事件日志
```

- 路径只在 `Settings.user_runtime(uid)` 一处生成；旧平铺文件（`runtime/pi-sessions/*.jsonl`、`runtime/agents/<sid>`）**不搬迁**，对应会话恢复后历史仍在库、pi 上下文丢（R7）。

### 4.5 内建账号体系移除清单

| 删除 | 说明 |
|---|---|
| `backend/app/api/auth.py`、`backend/app/services/auth.py` | 端点与 scrypt/token 逻辑 |
| `api/deps.py` 的 `bearer_token`/`optional_user`；`config.py` 的 `admin_usernames`/`is_admin` | 改 `current_user` / `require_writer` / `auth_mode` 等 |
| `main.py` 的 auth 装配、`schemas.py` 的 Register/Login、`errors.py` 的 `USERNAME_TAKEN` / `WEAK_PASSWORD` / `INVALID_CREDENTIALS` / `AUTH_DISABLED`（`RATE_LIMITED` 保留给 openapi 限流） | 改 `current_user` / `require_writer` / `auth_mode` 等 |
| `frontend/src/pages/LoginPage.tsx`；`api.ts` 的 token 注入；`App.tsx` 的 authRequired/登录态分支 | 401 改为横幅「网关未透传身份」，不跳登录 |
| `scripts/e2e.sh` 的 ADMIN_USERNAMES；`e2e_chain.py`/`verify_real_llm.py` 的 login 流程 | 改为 `E2E_USER=u1` 注入 `X-User-Id`（gateway 验收） |
| `.env.example` 的 ADMIN_USERNAMES；README:103；docs/archive/32_user-and-history_requirements.md §12 标注被取代 | — |

**数据库处置**：`sessions.user_id` 保留 `text`，**去外键、去默认值**（local 显式写 `'local'`）；`users`/`tokens` 两张表 **drop**（Q6 已确认）：DDL 不再建这两张表，`_init_sync` 幂等迁移按顺序 `drop constraint if exists sessions_user_id_fkey` → `drop table if exists tokens` → `drop table if exists users`（顺序不可反）。drop 后旧账号不可回滚，上线前必须先跑一次 `select distinct user_id from sessions` 留档（§10 R4）。

### 4.6 浏览器身份入口（B/S 地址栏拼接 uid，v1.2 新增）

目标②（见 docs/archive/39_goal_delta_spec.md §2）：网关形态下浏览器打开 `http://<host>:<port>/?uid=alice` 即声明为该用户。

| 项 | 规定 |
|---|---|
| 参数 | 只有 `uid`（`/?uid=x`、`/chat?uid=x` 皆可）；`strip()+lower()` 后必须匹配 §4.1 同一正则，不合法 → 前端不存、发阻断横幅、不发身份；后端自然 401 |
| 存储 | `sessionStorage`（按标签页，两标签页可各是不同用户）；不写 `localStorage`；读完 `history.replaceState` 去掉地址栏参数 |
| 携带 | `api.ts` 的 `request()` / `streamChat()` 统一加 `X-User-Id`；local 形态也发（后端忽略） |
| 后端 | `/api/*` 只认 `X-User-Id`（免 HMAC，§4.1）；`/openapi/v1/*` 仍需校验 + 可选 HMAC |
| 边界 | 地址栏 uid 是**声明不是凭证**；谁能用取决于 `PI_TRUSTED_NETS` 与网络（§4.3）。不做 uid 白名单；真鉴权（SSO/签名）排 M2 |

## 5. 存储抽象、工作区与记忆隔离

### 5.1 存储抽象（方案 ①：Store 协议 + 两实现）

- 协议就现有三方法：`execute` / `fetchall` / `fetchone`（`db.py:162-169`），SQL 仍留在 services（`history.py` 零改动）。
- PG 实现 = 现 `Database`；新增 `backend/app/db_sqlite.py`（stdlib `sqlite3` + `anyio.to_thread`）：`WAL`、`foreign_keys=on`、单连接 + `Lock`、`busy_timeout=5000`。
- 方言翻译集中在 `SqliteDatabase` 四处：`%s` → `?`；注册返回 ISO 字符串的自定义 `now()`；去 `::jsonb` cast；读回时把时间列转 `datetime`、payload 转 `dict`（保证 `history.py:314` 的 `.isoformat()` 与 payload 透传不改）。
- 不选「只做方言适配层」（psycopg2 仍硬依赖、Desktop 装 PG 客户端）；不选「本地也跑 PG」（Desktop 要单文件可拷走）；不引 ORM（4 张表约 12 条语句，依赖成本 > 收益）。
- 驱动选择：`PG_DSN` 非空 → PG，否则 SQLite（替掉 `db=None`）。`import psycopg2` 只出现在 PG store 模块。

### 5.2 工作区模型（Desktop）【M2：本期不做，P1-1】

> **v1.2**：本节整体排 M2。现状是单工作区；`desktop/sidecar.js` 注入的 `MURRE_WORKSPACE` 后端当前不读（§3.2 已删该行），`workspaces.json`、`workspace.json`、`root` 白名单、跨工作区历史合并均未实现。

- 工作区 = `<data-dir>/workspaces/<ws-id>/`，内含 `workspace.json`（`{id,name,root}`，`root` 为用户选的**文件访问根**，只是默认 cwd/文件范围，不落元数据进用户目录）+ `db/app.db` + `runtime/`。
- `<data-dir>/workspaces.json` 存工作区列表；删工作区 = 删一个目录；隔离是**文件级**（多个 SQLite 文件），漏写 `where` 也不会串。
- 工作区判等用归一化 key（借 pi-web `lib/project-identity.ts` 的 `projectIdentityKey` 思路）：`path.normalize` + 去尾斜杠 + Windows 大小写折叠，`root` 相同则不重复建工作区；`root` 只作展示与文件根校验（`isPathWithinRoots` 同款判定，见 §12）。
- 每工作区可有自己的 `runtime/skills`、`mcp.json`、`apps/`；跨工作区统一历史由桌面壳逐区查询合并（不是库里加 `workspace_id` 列）。
- B/S 无工作区概念：一个 `PI_RUNTIME_DIR` 即隐式工作区。

### 5.3 表结构与方言差异

| 项 | PG（现状） | SQLite | 归一化位置 |
|---|---|---|---|
| 占位符 | `%s` | `?` | SqliteDatabase |
| 自增主键 | `bigserial` | `INTEGER PRIMARY KEY AUTOINCREMENT` | 各自 DDL |
| `returning id`（`history.py:124`） | 支持 | 需 SQLite ≥3.35（打包锁 ≥3.43） | 各自 DDL |
| 时间 | `timestamptz` + `now()` | TEXT ISO8601 + 自定义 `now()` | 写：函数；读：转 datetime |
| JSON | `jsonb` | TEXT | 写去 `::jsonb`，读 `json.loads` |
| 唯一冲突异常 | `psycopg2.errors.UniqueViolation` | `sqlite3.IntegrityError` | 随 users/tokens 移除消失 |
| 隔离（测试） | 每测一个 schema | 每测一个 tmp 文件 | fixture |
| 并发 | 8 连接池 | 单连接 + Lock + WAL | SqliteDatabase |
| 级联删除 | 默认开 | 需 `pragma foreign_keys=on` | 每连接设置 |

本地表 = `sessions / messages / runs / events`（字段与 PG 一致，含 M1 的 `app_id`/`tenant_id`），去掉 `users`/`tokens`。

### 5.4 迁移与兼容

- 无跨库搬迁（Desktop 从未有 PG，B/S 不换库）。SQLite 首版 `pragma user_version=1`；PG 沿用增量补列（`db.py:106-119`）。
- 老 PG：`drop constraint if exists sessions_user_id_fkey`（PG 自动命名，确定性），`user_id` 改普通 `text`；`users`/`tokens` **drop**（Q6）；旧 `u_xxx` 会话在新身份下不可见、不迁移（Q5 已确认）。
- 测试：`store` fixture 参数化 sqlite / pg；auth 用例删除其余照跑；新增契约用例（两库表列集合一致、payload 为 dict、时间为 datetime、upsert 幂等、级联删除）。
- 脚本：`accept_chain.py` 增 `--store`（sqlite 下直读 `db/app.db` 核库，仍不看接口）；A7 的 agent-dir 路径改 `users/<uid>/agents/<sid>/AGENTS.md`；登录步骤删除。

### 5.5 记忆隔离边界（本期写死）

| 数据 | 归属 | 隔离手段 |
|---|---|---|
| 会话/消息/run/event | user（`sessions.user_id`） | SQL `where user_id` + 越权 404 |
| 每会话配置与 pi 会话文件 | user | `users/<uid>/` 目录 + 文件权限 0600/0700 |
| 平台技能、MCP 清单、apps 清单 | 平台 | 全局单份，仅 `WRITE_USER_IDS` 可改 |
| 长期记忆（偏好/事实/向量） | — | **本期不做**（M2） |

磁盘明文边界要写明：`pi-sessions`/`logs` 含用户原文，同机运维可读全盘是**接受的风险**（R5）；跨用户不可读靠目录 + 权限。

**v1.2 补两条**：
- **删除会话即清盘**（P2-4）：`SessionRegistry.delete()` 删库行后清 `users/<uid>/pi-sessions/*_<sid>.jsonl`、`users/<uid>/logs/<sid>.jsonl`，外加 `agent_dir`；清盘失败只记日志，不回滚库删除。
- **文件权限口径**（P2-9）：0600 只覆盖平台自己写的文件（`logs/<sid>.jsonl` 等）；pi 自建的 `pi-sessions/*.jsonl` 权限由 pi 决定，隔离靠 `users/<uid>/` 目录 0700。

## 6. 开放 API（`/openapi/v1`）与 MCP 业务接入

### 6.1 端点表（新写薄路由 `api/openapi.py`，复用 service；local 也挂载，uid 恒 `local`）

| 方法 | 路径 | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST | `/openapi/v1/sessions` | `{title?, appId?, clientId?}` | 201 会话；404 `APP_NOT_FOUND` |
| GET | `/openapi/v1/sessions`、`/{id}`、`/{id}/messages` | — | 列表/详情/消息；404 |
| DELETE | `/openapi/v1/sessions/{id}` | — | 204 |
| POST | `/openapi/v1/chat` | `{sessionId, message, requestId?}` | `text/event-stream`（事件同 spec §5.2）；404/409/413/429/503 |
| GET | `/openapi/v1/apps`、`/apps/{id}` | — | app 清单（含 `skills`/`mcp` 声明） |
| GET | `/openapi/v1/apps/{id}/mcp-servers` | — | `{items:[{name,transport,url,state,exposure,tools,error}], errors}` |
| POST | `/openapi/v1/apps/{id}/mcp-servers/{name}/probe` | — | 单条强制探针；404 `MCP_NOT_FOUND` |

- **为何新写薄路由**：鉴权依赖不同（无头 401 / HMAC / 限流 / 审计），给现 router 挂第二前缀会搅两套鉴权；业务逻辑本在 registry / history / mcp_svc，schema 与错误体直接复用。
- SSE 生成段（`chat.py:58-76`）提成函数供 `/api/chat` 与 `/openapi/v1/chat` 共用，**不抽公共层**。
- 版本：路径硬编码 `/openapi/v1`，v2 另挂 router；弃用加 `Deprecation`/`Sunset` 头。

### 6.2 业务系统挂 MCP（方向：业务系统提供 MCP server）

- **平台侧文件为唯一事实源**：`apps/<id>/app.yaml` 写 `mcp: mcp.json` → `apps/<id>/mcp.json` 定义（stdio 或 http），建会话时 `sync_to(agent_dir, app)` 整份复制（`pi/session.py:147`、`mcp.py:193-195`），无新合并逻辑。
- **不开放业务系统自助写**：写配置 = 可指定 url 出网 / stdio 起任意进程，且 `exposure=direct` 是安全边界（`mcp.py:148`）；对外只给「读 + 探针」。
- 降级：状态取 `pi mcp list --json`（TTL 3s）；连不上 → `state=error`、`tools=[]`，会话照开、模型无该工具。改配置后空闲会话重启、busy 打 `pendingRestart`（`sessions.py:144-158`）。
- 时序：① 运维改 `apps/<id>/mcp.json` → 重启 → `apps_svc.load()`（`main.py:68`）；② 业务系统查 `mcp-servers` 看状态；③ `POST /sessions {appId}` → `sync_to` → `pi mcp list`；④ `POST /chat` 流内 `mcp_call_started/finished`。

### 6.3 对外健壮性最小集

- 体积：`message` ≤16KB、body ≤64KB，超限 413 `PAYLOAD_TOO_LARGE`（只 openapi 中间件）。
- SSE：复用 15s 心跳与 180s 硬超时；网关 `proxy_read_timeout` > 180s、`proxy_buffering off`。
- 限流：每 User-Id 60 req/min、并发 SSE ≤4（进程内窗口，依赖单副本），超限 429 `RATE_LIMITED`；app 级读 `AppSpec.limits`（已解析未用，`apps.py:35,111`）。
- 审计：JSONL `runtime/logs/openapi-audit-YYYYMMDD.jsonl`，字段 `ts/requestId/userId/appId/method/path/status/runId/hmacOk/latencyMs/ip`；问答明细用 `runs.request_id` join `sessions.app_id`，不建表。
- 幂等：按 `(sessionId, requestId)` 查 `runs`，已存在 → 409 `DUPLICATE_REQUEST`（SSE 不可重放；重放留 M2）。

### 6.4 错误码表（沿用 `errors.py` 形状）

| code | HTTP | retryable | 场景 |
|---|---|---|---|
| `UNAUTHORIZED` | 401 | false | 缺 `X-User-Id` / 非法 uid / 时间戳超窗 / 验签失败 |
| `FORBIDDEN` | 403 | false | gateway 下非 `WRITE_USER_IDS` 写全局配置 |
| `BAD_REQUEST` | 400 | false | 参数不合法 |
| `SESSION_NOT_FOUND` / `APP_NOT_FOUND` / `MCP_NOT_FOUND` | 404 | false | 不存在或越权（同码） |
| `SESSION_BUSY` | 409 | true | 会话在跑（`chat.py:41`） |
| `DUPLICATE_REQUEST` | 409 | false | 同 `(sessionId, requestId)` 已存在 |
| `PAYLOAD_TOO_LARGE` | 413 | false | 超限 |
| `RATE_LIMITED` | 429 | true | 频率/并发超限 |
| `MODEL_UNAVAILABLE` / `PI_UNAVAILABLE` | 502/503 | true | 既有码 |
| `INTERNAL_ERROR` | 500 | true | 兜底 |

新增：`GATEWAY_SIG_INVALID`（401，签名类错误细分，便于网关侧定位）、`DUPLICATE_REQUEST`(409)、`PAYLOAD_TOO_LARGE`(413)。开流后错误走 `run_error`（同形，`errors.py:62-64`）。

## 7. 落地顺序（确认后按此排）

| 阶段 | 内容 | 验收 |
|---|---|---|
| S0 身份与账号移除 | `AUTH_MODE`、`current_user`/`require_writer`、HMAC（签 uid+ts）、删除 auth 全套与前端登录、`sessions` 去 FK + drop users/tokens（先留档 distinct user_id）、脚本改 `X-User-Id` | `pytest` 改写后全绿；`e2e.sh` 27/27；gateway 负例 401/403/404 实测 |
| S1 存储双栈 | `db_sqlite.py` + 契约测试 + `accept_chain --store` | 同套契约测试 sqlite/pg 都绿；无 DSN 时重启后历史仍在 |
| S2 磁盘按用户分层 | `Settings.user_runtime(uid)` + 三处路径 | 两用户各有目录；A7 路径更新后 `accept.sh` 8/8 |
| S3 开放 API | `api/openapi.py` + 限流/审计 + `openapi_accept` O1–O6 | `openapi_accept.sh` 全绿，`accept.sh`/`e2e.sh` 不回归 |
| S4 Desktop 形态（**v1.2 降级为进程级；不做 Electron 产物**） | `desktop/sidecar.js` + `backend/app/server.py`：只绑回环、随机端口、`MURRE_READY` 握手、stdin EOF 自杀、SIGTERM→5s→SIGKILL | `desktop: node --test` 5/5 + `python -m app.server --port 0` 探针（握手 → 建会话/SSE → kill -9 → 重启查历史 → DELETE → EOF 自杀）；**不要求** GUI 冒烟与 `electron-builder` |
| M2 | 长期记忆、只读 SQL、MCP 自助写、票据式前端直连、requestId 重放 | — |
| M3 | 多副本（粘性路由/会话归属表）、管理面、按 appId 分密钥 | — |

## 8. 设计期发现的两个 M1 存量缺陷（与本方案无关，也建议修）

1. `api/apps.py:36`：`GET /api/apps/{id}` 合并 MCP 状态时探针用的是**全局** `probe_agent_dir`，app 自己声明的 server 会误报 `error`。修：按 app 的 `mcp.json` 出条目 + 探针结果对齐，或明确标注「平台级探针」不合并。
2. app 的 `mcp.json` 整份覆盖进 agent-dir（`mcp.py:193-195`），**未归一化 `exposure`**，可绕过 `mcp.py:148` 强制 `direct` → 模型看不到工具。修：加载 app mcp 文件时同样强制 `exposure=direct`（或校验拒绝非 direct）。

## 9. 验收判据（命令级，摘要）

1. `AUTH_MODE=local`：无任何身份头可读写，`sessions.user_id` 落 `local`；`/api/auth/*` → 404；`/openapi/v1/sessions` 可达（uid=local，Host 校验生效）；全仓 grep `ADMIN_USERNAMES` / `Bearer ` / `/auth/` 零命中（docs 历史段除外）。
2. gateway：无头 `GET /api/sessions`、`POST /api/chat`、`/openapi/v1/sessions` → 401；带 `Authorization: Bearer ...` 但无 `X-User-Id` → 401（证明没回退旧路径）。
3. gateway + HMAC（签 `uid+ts`）：**`/openapi/v1/*`** 错签/过期（±301s）/签 bob 头写 alice/裸 hex（无 `v1=`）→ 401；对签 → 200；未配密钥时同请求 200 且 health 显示 `auth.hmac=false`；**配了密钥时 `/api/*` 仅带 `X-User-Id`（无签名）仍 200**（v1.2）。
4. 非法 uid：`../etc`、`a/b`、`A_b`（规范化为 `a_b` 后通过）、空串、65 字符 → 401，且磁盘无新建目录。
5. 跨用户：alice 建会话 → bob 对 `GET /sessions/{id}`、`/detail`、`/messages`、`POST /chat`、`DELETE` 全 404，且 `GET /sessions` 不含该会话。
6. 写权限：gateway 非白名单 `POST /api/skills`、`POST /api/mcp/servers`（stdio）→ 403 且配置未变；local → 201。
7. 来源：gateway 外部 IP 打 `/api/sessions` → 404，同 IP 打 `/openapi/v1/chat`（带头）→ 200。
8. 存储：无 PG_DSN 启动 → 建会话 → 对话 → 重启进程，`GET /sessions`/`messages`/`detail` 与删除全通；`pragma journal_mode` = `wal`；`kill -9` 后已提交数据仍在。
9. 磁盘：alice/bob 各自 `users/<uid>/agents/<sid>`、`pi-sessions/` 存在且互不交叉；`users/<uid>` 目录权限 0700、文件 0600。
10. 开放 API：`openapi_accept.sh` O1–O6（无头 401 / apps 含 demo 与 qingpu / 建会话 201 / SSE 有 `session_ready`..`done` / 同 requestId 409 / DELETE 204）；审计 JSONL 有该 requestId。
11. 回归：`bash scripts/e2e.sh` 27/27；`bash scripts/accept.sh demo` 与 `qingpu` 各 A1–A8 8/8。
12. Desktop 形态（**进程级，v1.2**）：`python -m app.server --port 0` 输出 `MURRE_READY {"port":N}`；建会话 + `POST /api/chat` SSE 有 `session_ready`..`done`；`kill -9` 后重启仍能查历史；`DELETE` 会话后磁盘 `pi-sessions`/`logs`/`agents` 三处无残留；关闭 stdin 进程自杀（`pgrep -f murre-server` 为空）。不跑 Electron GUI 冒烟。
13. 地址栏 uid（v1.2 新增）：gateway 下 `X-User-Id: alice` + `GET /api/sessions` → 200（配了 HMAC 密钥也 200）；同一请求打 `/openapi/v1/sessions` → 401 `GATEWAY_SIG_INVALID`；非法 uid（`../etc`/`a/b`/65 字符/空）→ 401 且无新目录；`Alice` → 归一化 `alice`。前端 `identity.test.ts` 绿 + docs/archive/35_m1_manual_verify.md 人工 1 步。
14. 跨用户（真实 HTTP，v1.2 新增）：alice 建会话/问答后，bob 对 `/api/sessions/{id}`、`/detail`、`/messages`、`/api/chat`、`DELETE` 与 `/openapi/v1/sessions/{id}` 全 404；bob 同 `sessionId`+`requestId` 拿 404（不是 409）。

## 10. 风险（去重后）

| # | 风险 | 应对 |
|---|---|---|
| R1 | 未配 HMAC 时内网可伪造 `X-User-Id`；local 也挂 `/openapi/v1`（Q3），本机任意进程可调回环；**v1.2：地址栏 `?uid=` 是自报身份，受信来源内改地址栏即可换成任意 uid** | Desktop 只绑回环 + Host 校验；gateway 部署要求内网隔离 + health 明确 `auth.hmac=false`，生产强制配密钥；**控制台（`/api/*` + 静态 dist）不得对公网开放**（有 nginx 时受信来源=nginx，实质边界是网络）；真鉴权排 M2 |
| R2 | 网关若透传客户端自带的 `X-User-Id` → 全量冒充 | 部署清单写明「先剥离再重写」；可选 HMAC（绑定 uid+ts，改头即失效；不绑请求体见 R18） |
| R3 | uid 归一化（lower）与网关侧 ID 不一致 → 同人两身份、数据「消失」 | 规范写死在文档；网关侧统一小写 UUID；改规则=数据迁移 |
| R4 | 旧 `u_xxx` 会话在新身份下不可见、旧 pi session 文件不续上下文；`users`/`tokens` 已 drop（Q6）无法回滚 | 上线前 `select distinct user_id from sessions` 留档交网关方对账；旧会话历史仍在库，仅归属不可见 |
| R5 | 磁盘明文（pi-sessions/logs 含用户原文），运维可读全盘 | `users/<uid>/` 目录 + 0600/0700；同机多用户不承诺对抗本机 root；长期加密留 M2 |
| R6 | 控制台来源判定用 `request.client.host`，反代后是代理 IP | 默认仅 loopback；网关与后端同机/同网段；不读 `X-Forwarded-For` |
| R7 | 两套 DDL 漂移（SQLite/PG 加列只改一边） | 契约测试断言两库表/列集合一致 |
| R8 | SQLite 时间/JSON 回读形状不同打破 `history.py` 的 `.isoformat()` 与 payload 透传 | 归一化放 SqliteDatabase，契约测试覆盖 |
| R9 | SQLite 写锁（多会话并发写 events） | WAL + 单连接 + `busy_timeout`；录制失败已被 `history.py:130-135` 吞掉（只丢历史不打断对话） |
| R10 | `returning id` 需 SQLite ≥3.35 | 打包锁定 ≥3.43 |
| R11 | sidecar 孤儿 / 端口握手失败 | stdin EOF 自杀 + 父进程退出 SIGTERM + Electron 10s 超时 |
| R12 | 单副本重启中断进行中的 run | 文档声明；run 记 `interrupted`；会话靠落盘恢复 |
| R13 | 限流/审计为进程内 + 本地文件，扩容失效 | 明确依赖单副本（决策 8）；M3 多副本时改共享存储 |
| R14 | 审计 JSONL 无轮转 | 按天分文件，M2 加保留天数 |
| R15 | 网关缓冲或 idle timeout < 15s 截断 SSE | 部署参数写进运维清单（`proxy_buffering off`、`proxy_read_timeout > 180s`） |
| R16 | 脚本硬编码路径漏改（`accept_chain.py:252`）导致验收假过/假挂 | 路径只在 `Settings.user_runtime()` 一处生成；S2 阶段同步改脚本并重跑 A1–A8 |
| R17 | 测试与 3 个脚本依赖旧注册流 | 同版本改；漏改会以 401 暴露，不会静默通过 |
| R18 | 签名只覆盖 `uid+ts`（Q8 选最简版），300s 窗口内截获可跨端点/跨体重放 | 部署强制 HTTPS 或内网隔离；窗口取 ±300s；要绑请求时只改 `sign_payload()` 一处并升版本前缀 `v2=` |

## 11. 实现细节：14 条已确认

| # | 事项 | 结论 |
|---|---|---|
| Q1 | Desktop 数据目录位置 | 集中 `<data-dir>/workspaces/<ws-id>/{db,runtime}`，不写进用户工作区目录 |
| Q2 | 切换工作区是否重启 sidecar | 是 |
| Q3 | local 模式是否挂 `/openapi/v1` | **挂**（uid 恒 `local`、不验签；仅回环 + Host 校验，风险见 R1） |
| Q4 | `AUTH_MODE` 默认值 | `local` |
| Q5 | 旧 `u_xxx` 会话归属 | 不迁移（gateway 下自然隐藏） |
| Q6 | `users`/`tokens` 表处置 | **drop**（迁移顺序见 §4.5；上线前先留档 distinct user_id） |
| Q7 | 控制台受信来源默认 | 仅 `127.0.0.1/32`，私网段显式配置 |
| Q8 | 签名头名与签名串 | `X-User-Id` + `X-Auth-Ts` + `X-Auth-Sign: v1=<hex>`，**只签 `uid+ts`**，±300s |
| Q9 | 限流与体积默认值 | 60 req/min、并发 SSE 4、`message` 16KB、body 64KB |
| Q10 | 业务系统前端直连 SSE | 不支持，只允许业务系统后端调用（票据排 M2） |
| Q11 | MCP 自助写接口 | 不做，只读 + 探针（文件优先）；v1.2 复核维持（docs/archive/39_goal_delta_spec.md §4.2），写接口排 M2 |
| Q12 | 重复 `requestId` 语义 | 409 `DUPLICATE_REQUEST` |
| Q13 | 审计落点 | JSONL + `runs` join，不建表 |
| Q14 | 旧平铺 `pi-sessions` 文件 | 不搬迁 |

本轮由方案自洽收敛、未单独问过的实现决定（可随时推翻）：

- local 下 `/openapi/v1` 的访问控制 = 只绑 127.0.0.1 + `Host` 白名单校验（比照 pi-web 的 `request-security`），不引入任何 token。
- `AUTH_MODE` 取值非法时**启动即报错**，不做静默回退到 local。
- gateway 模式下 `/api/*` 外部来源回 **404**（不是 403），不暴露控制台存在。
- `Settings.user_runtime(uid)` 是用户级路径的唯一生成点（agents / pi-sessions / logs 三段）。

## 12. 参考实现：agegr/pi-web 的借鉴点

（参考仓库：`https://github.com/agegr/pi-web`，Next.js 16 + TypeScript，9.6k star，2026-12-27 仍在更新；已 clone 到本地核对，以下结论都对着它的代码看）

| 面 | pi-web 的做法（file） | 我们的采纳 |
|---|---|---|
| 引擎接入 | **进程内 SDK**：`createAgentSessionFromServices` + `SessionManager`（`@earendil-works/pi-coding-agent`，`lib/rpc-manager.ts:1-2`），不 spawn CLI | **不换**：我们 Python 侧 `pi --mode rpc` 适配层已验收；若将来引擎挪 Node，pi-web 是现成 SDK 用法样例 |
| 会话持久化 | **没有数据库**：pi 自己的 JSONL 会话文件即事实源，按 cwd 归组扫描（`lib/session-reader.ts`、`session-list-scanner.ts`、`session-tree.ts`） | **不换**：我们要 runs/events 审计与跨用户查询，保留 PG/SQLite；但「会话按项目根归组」的做法用于 Desktop 工作区列表 |
| 项目/工作区判等 | `projectIdentityKey`：`path.normalize` + 去尾分隔符 + Windows 小写折叠（`lib/project-identity.ts`） | **采纳**：Desktop 工作区判等用同一归一化，同 root 不重复建（§5.2） |
| 文件访问根 | `allowed-roots.ts` + `path-security.ts`：白名单 roots + `isPathWithinRoots` 判定，roots 来自 session 与显式 `allowFileRoot` | **采纳同一判定**：workspace `root` 作为文件根，所有路径先过 root 内校验 |
| 请求面安全 | `request-security.ts`：`Host` 归一化与白名单（`PI_WEB_ALLOWED_HOSTS`）、`isLoopbackHostname`、`PI_WEB_FRAME_ANCESTORS` | **采纳**：local 模式 Host 校验 + 仅回环 + CORS 只放 Electron 源（§3.3）；B/S 的 Host 校验同理 |
| 认证 | 单密码 `PI_WEB_PASSWORD`（Basic Auth 用户 `pi`）+ HMAC cookie session + `auth-throttle.ts`（`lib/web-auth.ts`） | **不采用**：已拍板网关头透传、账号体系移除；`auth-throttle` 的窗口限流思路用于 openapi 限流 |
| MCP 管理 | 完整编辑面：`mcp-config-*`、`mcp-secrets.ts`（凭据脱敏）、`mcp-transport.ts`、`mcp-host.ts`、`mcp-read-only-policy.ts`（按 server 的 `readOnlyHint` 拦写工具） | **部分采纳**：MCP 只读+探针之外，M2 的「只读会话」直接借 `readOnlyHint` 策略；凭据脱敏对照 `mcp-secrets` 补齐 |
| 子代理/多任务 | `subagent-*`（子代理运行时/队列/skills/mcp 隔离）、`side-session.ts`（旁路会话）、`session-fork.ts` | **本期不做**（决策 7 多任务=并行会话）；作为 M2/M3 参考——子代理隔离与我们「按 user/app 隔离」是同类问题 |
| 桌面形态 | **不是 Electron**：`.app`/`.exe` 是原生启动器，起 Node server 后打开系统浏览器（外部仓库内的 `packaging/macos`、`packaging/windows`、`docs/macos-app.md`） | **不换**：已拍板 Electron 壳 + sidecar；但若想省壳层，这是现成备选（壳只负责起服务 + 开浏览器/PWA） |
| 分发 | npm 包 + 桌面 zip + Docker/compose + `npx @agegr/pi-web` | 借鉴：Desktop 可另配 `murre` 命令行启动（本地模式），不依赖 Electron 也能跑 |
| 权限/只读策略 | ADR 0006「Safety → Read-only」：只读会话钉住工具集，MCP 工具按 server `readOnlyHint` 过滤 | 参考：M2 的「只读接入」按同一思路做工具级白名单 |

## 13. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-28 | v1.0 | 首版：4 条设计线（运行时 / 身份隔离 / 存储与工作区 / 开放 API）交叉评审后合并；统一了 7 处章间冲突（签名头名与签名串、uid 校验口径、users 表处置、目录布局、写权限变量名、`/openapi/v1` 端点集、影子用户逻辑），取代 docs/archive/32_user-and-history_requirements.md §12 的内建账号决策 |
| 2026-12-28 | v1.1 | 按用户答复回写 14 条实现细节（Q3 local 挂 /openapi/v1、Q6 drop users/tokens、Q8 签名只覆盖 uid+ts）；新增 §12 参考实现（agegr/pi-web）与 R18（签名不绑请求体的重放面） |
| 2026-12-28 | v1.2 | 按 docs/archive/39_goal_delta_spec.md 本期 4 条目标回写：HMAC 只作用于 `/openapi/v1/*`（P1-2）、新增 §4.6 地址栏 uid 入口、§5.2 工作区模型排 M2、§3.2 删 `MURRE_WORKSPACE` 并补 `PI_ALLOWED_HOSTS`/`PI_CORS_ORIGINS`、§3.3 与 §7 S4 降为进程级（P1-3 不做）、§5.5 补删除清盘与文件权限口径、§9 改判据 3/12 并加 13/14、R1 补地址栏 uid 边界、Q11 维持只读+探针 |
