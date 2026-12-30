---
title: 产品框架：Murre 智能体工作台（个人智能体助理 / 智能体微服务）
status: ✅ 基线 v1.4（2026-12-30 模型供应商已实施：§九 状态改已实施、I11 措辞对齐 4 条预设）
version: v1.4
date: 2026-12-30
branch: liuxuan/dual-form（PR #5 已开，工作区干净）
related: docs/specs/02_architecture.md (v1.3，技术架构；即原 docs/36)、docs/archive/37_desktop_history_storage_eval.md、docs/archive/38_dual_form_s0s4_impl_review.md、docs/archive/39_goal_delta_spec.md、docs/archive/40_goal_delta_impl_report.md、docs/archive/32_user-and-history_requirements.md、README.md
scope: 只出产品框架文档，不改代码 —— 走标准流程：需求整理 → 存量摸底 → 功能设计 → 规约交接
---

# 产品框架：Murre 智能体工作台

## 0. 一句话

**Murre 是什么**：B/S 架构的个人智能体工作台，以「我的项目 → 项目会话 → 产出文档」为主线；同一套 core 支撑两种形态（个人智能体助理 = Electron 壳；智能体微服务 = 远程多用户服务）。

本文是**产品基线**：写清两形态定义、本期范围与分期、功能框架（页面/路由/流程）、用户与记忆模型、与旧实现的差距。§0–§2 保留了 v1.0 立项时的「现状是能力演示控制台」对比，作为演进背景；**当前实现状态见 docs/archive/43_p0_impl_report.md**。

| 层 | 文档 | 说明 |
|---|---|---|
| 产品层（本文） | `docs/requirements/01_product_framework.md` | 两形态定义、本期范围、IA/路由/流程、用户模型、差距、分期 |
| 技术架构层 | `docs/specs/02_architecture.md`（v1.2） | 双形态同 core、`AUTH_MODE`、SQLite/PG、`/openapi/v1`、sidecar |
| 存储选型 | `docs/archive/37_desktop_history_storage_eval.md` | 会话历史走 SQLite/PG（不换 JSONL 事实源） |
| 本周期实现 | `docs/archive/39_goal_delta_spec.md` / `docs/archive/40_goal_delta_impl_report.md` | 已落地：uid 入口、HMAC 范围、删除清盘、开放 API |

---

## 一、需求整理（owner 原话 → 可落地口径）

### 1.1 原文要点

1. 产品架构：**B/S**（web + server）。两种产品形态：
   - **形态 1：个人智能体助理** —— Electron 套壳 web+server，打包为 DesktopApp；支持**创建项目、项目编程、文档创作**；编程时支持**终端模式**与**聊天会话模式**。
   - **形态 2：智能体微服务** —— web + 远程 Server；支持**多用户、用户会话、记忆隔离**；**服务内部不体现业务系统维度**，只按用户隔离会话/记忆，**不同业务系统部署专属服务实例**；支持作为微服务接入企业 **gateway / SSO**。
2. 现阶段：**先跑通 B/S 基本产品形态**；形态 1 暂不做 DesktopApp 打包；形态 2 暂不做 gateway / SSO 接入。
3. 触发点：owner 看了 `http://127.0.0.1:5173/`（gateway 形态），判断**界面功能没有体现产品目标**。

### 1.2 产品解读（我的翻译，供纠正）

| 序号 | 解读 |
|---|---|
| D1 | 「B/S 基本产品形态」= 两种形态的**公共内核**：浏览器可用、多用户按 uid 隔离、以「项目」为组织单位的工作台（聊天 / 文档 / （编程））。形态 1 = 这个内核 + Electron 壳 + 本地单用户；形态 2 = 这个内核 + 远程多用户 + 安全接入。**本期只做内核。** |
| D2 | 「不体现业务系统维度」= **业务系统是部署单位，不是产品实体**。不同业务系统 → 部署不同实例（不同端口/域名/数据目录/配置），实例内不再有 app 概念。 |
| D3 | 「用户会话、记忆隔离」= 同一实例内多个用户看到的是各自的项目/会话/文档/记忆；任何跨用户读取必须 404。 |
| D4 | 现有界面是「调试/管理控制台」视角（技能管理、MCP 管理、Demo 控制台标题、业务系统下拉）→ 产品视角是「工作台」视角（我的项目 → 项目会话 → 产出）。**技能 / MCP 管理要退到「设置」。** |
| D5 | 「项目编程 / 终端模式 / 文档创作」是产品能力，不因为「本期是 B/S」就消失；但编程执行面（本地 shell、文件写）在远程多用户下有安全前提，**分期做**（§6，见 Q1）。 |

### 1.3 非目标（本期明确不做）

Electron 打包与桌面安装包、gateway / SSO 接入、多副本、长期记忆（偏好/向量）、自建账号密码体系（SSO 前用 uid 入口过渡）、app 级计费/配额。

---

## 二、存量系统摸底（界面 / 接口 / 数据 / 目录，file:line）

### 2.1 界面现状（`frontend/src`）

| 现状 | 位置 | 产品视角的问题 |
|---|---|---|
| 品牌「Pi 智能体基座 / Demo 控制台」 | `App.tsx:107-108` | 演示口气，不是产品名 |
| 侧栏第一个控件是**业务系统下拉**（`demo` / `qingpu`） | `App.tsx:112-122`；`apps/` 两个目录 | 业务系统维度上到了产品界面 → 与 D2 冲突 |
| 导航只有三项：智能体 / 技能管理 / MCP 管理 | `App.tsx:12-17` | 没有「项目」「文档」；管理页占了导航一级 |
| 侧栏「身份」只读一行（local / 网关透传），无切换 | `App.tsx:72-73,132-133` | 多用户场景下用户看不出「我是谁、怎么换」 |
| 聊天页：会话列表 + 消息流 + 默认折叠的调用轨迹（含技能卡/MCP 卡/thinking/usage） | `ChatPage.tsx:455-660` | 聊天本体可用，但**会话是顶层、没有项目语境**；建会话带 `appId`（`ChatPage.tsx:172`） |
| 技能页 / MCP 页：完整 CRUD + 启用/停用 + 探测/重连 | `SkillsPage.tsx`、`McpPage.tsx` | 能力本身要留，但属于「实例设置」而非一级导航 |
| **无**项目、文档、文件、终端相关页面 | — | 产品主线的三大块全缺 |

### 2.2 接口现状（`backend/app/api`）

| 组 | 端点 | 判定 |
|---|---|---|
| 身份 | `AUTH_MODE=local/gateway` + `X-User-Id` + 可选 HMAC + 地址栏 `?uid=` | ✅ 保留（本期 B/S 用 gateway；local 留给形态 1） |
| 会话/问答 | `/api/sessions*`（含 `detail`、`messages`、`reset`、`DELETE`）、`/api/chat`（SSE） | 🟡 保留，**去掉 `appId`**、加项目归属 |
| 业务系统 | `GET /api/apps`、`/api/apps/{id}` | ❌ 删除（前端只用它拉下拉框）+ 依赖的 `AppItem` 类型 |
| 技能 | `/api/skills` CRUD + 启停 | ✅ 保留，移到「设置」 |
| MCP | `/api/mcp/servers` CRUD + reconnect | ✅ 保留，移到「设置」 |
| 健康 | `/api/health` | ✅ 保留（顶部状态/排障） |
| 开放 API | `/openapi/v1/sessions*`、`/chat`；`/openapi/v1/apps*`、`/apps/{id}/mcp-servers`、probe | 🟡 会话/问答保留；**apps 路由改实例级 MCP 路由**（§5.4，契约变更，有影响面） |

### 2.3 数据与磁盘现状

| 面 | 现状 | 形态 |
|---|---|---|
| 表 | `sessions(id, user_id, title, app_id, tenant_id, …)`、`messages`、`runs`、`events`（`db.py` / `db_sqlite.py`） | 无 `projects` 表；`sessions.app_id`、`tenant_id` 是业务系统维度残留 |
| 磁盘 | `users/<uid>/{agents/<sid>,pi-sessions/<ts>_<sid>.jsonl,logs/<sid>.jsonl}`（`config.py:225-246`） | 按用户分层已到位；**无项目目录、无文档存储** |
| 技能/MCP | 平台级单份：`runtime/skills*`、`runtime/mcp.json` | 实例级 ✅，正好符合 D2（app 级那份 `apps/<id>/app.yaml` 应删） |
| 工具面 | `PI_TOOLS=mcp__*`（`.env.example:33`），pi 没有本地文件/命令能力 | 与「编程/终端」需求之间的差距是能力面，不是界面面（§6 P1） |
| 记忆 | 会话消息 + pi 会话文件 + 每会话 `AGENTS.md`（来自 app 的 instructions） | 三层记忆里只落地了第一层；项目说明与长期记忆都没有 |

### 2.4 摸底结论（决定后面设计的三条硬事实）

1. 界面是**控制台**不是**工作台**——缺的不是一个页面，而是「项目」这个组织层；所有页面都应挂在「当前项目」下。
2. 业务系统维度在数据（`app_id`/`tenant_id`）、接口（`/api/apps*`、`/openapi/v1/apps*`）、磁盘（`apps/`）、界面（下拉框）、测试（`accept demo/qingpu`）五处都有耦合——**移除要一次性打穿**，不能只藏界面。
3. 「编程/终端」要先解决**执行面**（pi 本地工具 + 每用户项目目录 + 沙箱护栏），不是前端加个终端框就完事（现状 pi 压根没有 bash/edit 工具）。

---

## 三、产品框架设计

### 3.1 两个产品形态的定义与边界

| 维度 | 形态 1：个人智能体助理（DesktopApp） | 形态 2：智能体微服务（B/S） |
|---|---|---|
| 部署 | Electron 套壳 web+server，本机；单用户 | web + 远程 Server；多用户；**每个业务系统一个实例** |
| 身份 | local（uid 恒 `local`） | gateway：网关头 / 地址栏 `uid`；后期 SSO |
| 数据 | 本机 SQLite + 本地目录 | 服务端 PG（或 SQLite）+ 服务端目录，按 `users/<uid>/` 隔离 |
| 能力面 | 项目、编程（终端 + 文件）、文档、聊天 | 同左（公共内核） |
| 本期 | 只做架构预留（不打包） | **本期交付 B/S 基本形态** |
| 后期 | Electron 打包、项目模板 | gateway/SSO 接入、多副本、实例运维面板 |

**同 core 边界**：代码一套（`backend/app` + `frontend/src`），差异只在「环境变量（AUTH_MODE / 存储）+ 壳」。技术侧见 docs/specs/02_architecture.md。

### 3.2 术语与实体

| 术语 | 定义 | 归属 |
|---|---|---|
| 用户 User | `uid` 字符串（`^[a-z0-9][a-z0-9._@-]{0,63}$`）；实例内唯一 | — |
| 项目 Project（**新，一等实体**） | 用户的私有工作区：名称/说明 + 目录 + 会话集合 + 文档 + 设置（项目说明注入系统提示） | user |
| 会话 Session | 一段聊天/工作上下文，**必须归属一个项目**；记录消息、run、工具轨迹 | project |
| 回合 Run / 事件 Event | 一次提问的完整执行与工具调用明细（已有） | session |
| 文档 Doc | 项目里的 Markdown 文件（**文件即事实源**，不在库里建表）；可在页面读写，也可由会话产出 | project |
| 文件 File | 项目目录下的任意文件（本期只读浏览，P1 可编辑） | project |
| 终端 Terminal（P1） | 项目目录内的命令执行（每用户项目目录为 cwd + 护栏） | project |
| 技能 Skill / MCP Server | **实例级**平台能力（运维配置），不是用户数据 | instance |

### 3.3 产品形态与用户模型（多用户隔离怎么落到界面）

**隔离三层（数据 → 目录 → 界面）**：

| 层 | 手段 | 界面体现 |
|---|---|---|
| 身份 | `X-User-Id`（gateway）/ 地址栏 `?uid=`；`current_user` 唯一入口 | 侧栏顶部：`当前用户：alice` + 「切换用户」（引导用 `?uid=other` 新标签页打开）；缺失/非法 uid → 顶部红色横幅 |
| 会话/项目/文档 | 所有 SQL 带 `user_id`；跨用户 404 `SESSION_NOT_FOUND`/`PROJECT_NOT_FOUND` | 列表只剩自己的；猜别人的 pid/sid → 404 页面 |
| 磁盘/记忆 | `users/<uid>/projects/<pid>/…`、`pi-sessions/`、`logs/`；项目内文件以项目目录为根做路径校验（拒绝 `..`、绝对路径） | 项目文件树只显示本项目目录 |

**记忆三层（本期口径）**：

| 层 | 载体 | 归属 | 本期 |
|---|---|---|---|
| 会话记忆（短期） | `messages` 表 + `pi-sessions/<sid>.jsonl` + 内存上下文 | user + project | ✅ 已有 |
| 项目记忆（项目上下文） | 项目目录 + 项目说明（`AGENTS.md`，来自项目 description 生成，注入系统提示） | project | ✅ 新建（替换原 app 的 `AGENTS.md` 来源） |
| 长期记忆（偏好/事实） | 预留 `users/<uid>/memory/`（M2） | user | ⚪ 本期不做（docs/specs/02_architecture.md 决策 6） |

> 实例级共享（技能、MCP 配置、模型配置）是**运维配置不是记忆**，用户之间可见但只有 `WRITE_USER_IDS` 可改——这一点在界面上要说清楚（「实例设置」）。

### 3.4 业务系统维度（apps）结论：**移除 —— 从产品实体降级为「部署实例」**

| 项 | 结论 | 理由 |
|---|---|---|
| 产品界面 | **删**：app 下拉框、`AppItem` 概念、「业务系统」一词 | owner：「服务内部不需要体现业务系统维度」；业务系统 = 部署单位 |
| 接口 `/api/apps*` | **删**（`/api/apps`、`/api/apps/{id}`） | 唯一消费者是前端下拉框，无其他调用方 |
| `apps/<id>/app.yaml`、app 级 skills/mcp/limits | **删**（`apps/` 两个目录下线） | 实例级只有一份技能 + 一份 MCP 配置，正是 docs/specs/02_architecture.md §6.2「平台侧文件唯一事实源」的形态 |
| `sessions.app_id` / `tenant_id` 列 | 本期**不再读、不再写**（保留列兼容迁移），M2 再 drop | 一次迁移改列有风险；兼容保留 0 代码面 |
| `/openapi/v1/apps*`、`/apps/{id}/mcp-servers`、probe | **改**：改为实例级 `/openapi/v1/mcp-servers`、`/mcp-servers/{name}/probe`（§5.4） | 「MCP 管理」仍要开放给业务系统，但对象从 app 变实例 |
| 测试 / 脚本 | `accept demo|qingpu` → 单一实例参数化（`accept.sh` 默认实例）；app 相关断言删 | 移除必须打穿到验收，不然假绿 |
| 保留 | app 的 `instructions`（AGENTS.md）语义 → 变成**项目说明**注入 | 不丢能力，换归属 |

**影响面（必须显式）**：动了刚合入 PR #5 的 `/openapi/v1/apps*` 契约（docs/specs/02_architecture.md §6.1 端点表、`openapi_accept.py` O 系列断言、docs/archive/39_goal_delta_spec.md/40 的引用）——需 owner 确认（Q3）。收益：产品界面干净、数据模型少两级维度、后续 SSO 接入直接按「实例 = 一个业务系统」对接。

### 3.5 功能框架（模块 / 页面 / 路由）

> **2026-12-29「界面布局与交互调整」已改本节侧栏与路由**；形态差异矩阵见 §3.9（`local`=形态 1，`gateway`=B/S）。

```
侧栏（两形态共用骨架；差异见 §3.9）
├─ 品牌 + 折叠按钮（折叠态 = 56px 图标轨，localStorage 记忆）
├─ 身份：头像 + 当前用户 / 本地模式 [切换用户]（gateway）
├─ 会话面板（合并「当前项目」与「会话」为一个视图；默认显示会话历史）
│   ├─ 头行：形态 1 = [当前项目 ▾] [+ 新会话]；B/S = [会话] [+ 新会话]
│   └─ 主体：会话历史列表（新建 / 打开 / 删除）
└─ 底部导航：形态 1 = 项目 · 设置；B/S = 设置

路由（形态 1）
/                          → 重定向 /projects
/projects                  项目列表（卡片：名称、说明、最近会话、更新时间）＋新建项目
/projects/:pid/chat/:sid?  聊天会话（消息区；无轨迹栏；形态 1 可「存为文档」）
/projects/:pid/docs/:did?  文档（Markdown 列表 + 编辑器/预览）
/projects/:pid/files       项目文件（只读树 + 预览；P1 编辑）
/projects/:pid/terminal    终端（P1；本期入口隐藏/占位）
/settings                  实例设置（模型、技能、MCP）
/chat/:sid?                聊天（等价形态 1 的当前项目聊天）

路由（B/S，auth.mode=gateway）
/  →  /chat ;  /chat/:sid? 会话（无项目壳 / 无文档·文件 / 无「存为文档」）
/settings                  实例设置
/projects*  → 重定向 /chat（含 /projects/:pid/docs*、/files）
```

**模块与职责**

| 模块 | 内容 | 本期 |
|---|---|---|
| 身份 | uid 入口、切换、缺/非法横幅 | ✅ 改（已有底座） |
| 项目 | 列表 / 新建 / 重命名 / 删除；项目目录；项目说明 | ✅ **新建** |
| 会话 | 项目内会话列表、新建、删除、历史详情 | 🟡 改（去 appId、加 projectId） |
| 聊天 | SSE 流、调用轨迹、错误提示、中断 | ✅ 保留 |
| 文档 | Markdown 列表 / 新建 / 编辑 / 预览 / 从会话「存为文档」 | ✅ **新建** |
| 文件 | 项目文件树（只读）+ 路径安全 | ✅ **新建（只读）** |
| 终端 / 编程 | 命令执行、文件写、交互终端 | 🟡 **P1**（见 Q1） |
| 设置 | 技能 CRUD、MCP CRUD/探针、只读健康 | ✅ 保留（换位置） |
| 开放 API | `/openapi/v1` 会话/问答/实例级 MCP | 🟡 契约小改（§5.4） |

### 3.6 关键流程

1. **进入**：`http://<host>/?uid=alice` → uid 存 sessionStorage、地址栏去掉 → 进 `/projects`；无项目 → 空态「新建项目」。无 uid → 顶部横幅提示，不发带身份请求。
2. **建项目**：填名称/说明 → 创建 `users/<uid>/projects/<pid>/`（含 `docs/`、`AGENTS.md` 由说明生成）→ 跳 `/projects/:pid/chat`。
3. **聊天**：新建会话（归当前项目）→ 提问 → SSE 流式 + 调用轨迹 → 回答可「存为文档」→ 落在 `docs/*.md`。
4. **文档**：文档页新建/编辑 Markdown → 保存 → 列表可见；可「让智能体续写」（把文档内容作为会话上下文，P1 可选）。
5. **文件**：项目文件树只读浏览；请求路径必须落在项目目录内（越界 400/403）。
6. **设置**：技能/MCP 实例级管理（写权限仍 `WRITE_USER_IDS`）。
7. **隔离验证**：两个标签页 alice / bob，各自项目、会话、文档、文件树互不可见；猜对方 id 读取 → 404。
8. **B/S 视图（2026-12-29）**：`?uid=alice` 进入 → 落 `/chat`；侧栏无项目/文档/文件入口；「+ 新会话」→ 默认项目下建会话（`POST /api/sessions` 不传 `projectId`）→ `/chat/<sid>`；`/projects*` 重定向 `/chat`。

### 3.7 数据模型与接口 delta（给后端的交接口径）

| 面 | delta |
|---|---|
| 表 | 新增 `projects(id, user_id, name, description, created_at, updated_at, archived_at)`；`sessions` 加 `project_id`（NOT NULL，迁移回填默认项目） |
| 文档 / 文件 | 不建表：`users/<uid>/projects/<pid>/` 下真实文件；`docs/*.md` 即文档。文件读写 API 统一走项目目录 path 校验（复用 `isPathWithin` 思路） |
| 磁盘 | `users/<uid>/projects/<pid>/{AGENTS.md, docs/, files…}`；`pi-sessions/`、`logs/` 仍按用户；`agents/<sid>` 保留 |
| 接口（控制台） | 新：`GET/POST /api/projects`、`GET/PATCH/DELETE /api/projects/{pid}`、`GET /api/projects/{pid}/files`（树）、`GET /api/projects/{pid}/file?path=`、`PUT /api/projects/{pid}/file?path=`（仅 `.md`/文档）、`GET/POST /api/projects/{pid}/docs`、`GET/PUT/DELETE /api/projects/{pid}/docs/{name}`；改：`POST /api/sessions` 收 `projectId`（去 `appId`）、`GET /api/sessions?projectId=`；删：`/api/apps*` |
| 接口（开放 API） | 改：`/openapi/v1/sessions` 收 `projectId`；**删 `/openapi/v1/apps*`，新增 `/openapi/v1/mcp-servers`、`/mcp-servers/{name}/probe`** |
| 前端契约 | `AppItem` 删除；`SessionInfo.appId` 换 `projectId`；`api.ts` 加 projects/docs/files 函数；侧栏 IA 重排（§3.5） |
| 验收脚本 | `accept.sh` 去 app 参数化；`e2e_chain.py` 去 app 断言、加项目/文档断言；`openapi_accept.py` 改 apps→mcp-servers；`gateway_accept` G 系列不变（身份/隔离与项目无关） |
| 保留不动 | `AUTH_MODE`、uid 入口与 sessionStorage 契约、SQLite/PG 双 store、`/api/chat` SSE 事件形状、轨迹面板、`/api/skills*`、`/api/mcp/*`、`/api/health` |

### 3.8 与现状的逐项差距（保留 / 修改 / 删除 / 新建）

| 项 | 判定 | 说明 |
|---|---|---|
| 身份与 uid 入口（`identity.ts`、`deps.py`） | ✅ 保留 | 只加「当前用户 + 切换」展示 |
| 用户目录分层 `users/<uid>/` | ✅ 保留 → 扩 `projects/<pid>/` | 隔离底座不动 |
| SQLite/PG 双 store、4 张表、契约测试 | ✅ 保留 → +`projects` 表、+`sessions.project_id` | 契约测试同步加列集合 |
| SSE 聊天 + 轨迹面板（ChatPage 主体） | ✅ 保留 | 只改「会话归属项目」与建会话参数 |
| `/api/skills*`、`/api/mcp/*` 与两页 | 🟡 保留换位置 | 移到 `/settings`，不再一级导航 |
| `/api/apps*`、app 下拉、`apps/` 目录、`appId` 参数、`sessions.app_id` 读写 | ❌ 删除 / 降级 | §3.4；`app_id`/`tenant_id` 列暂留不写 |
| 开放 API `/openapi/v1/apps*` | 🟡 改 | 换实例级 `/mcp-servers` |
| 会话「顶层无项目」 | 🟡 改 | 会话必须挂项目（含默认项目「未归类」自动兜底） |
| 品牌文案「Pi 智能体基座 / Demo 控制台」 | 🟡 改 | 产品名 Murre + 用户/项目语境 |
| 项目 / 文档 / 文件浏览 | ❄ 新建 | 本期主体 |
| 终端 / 编程执行 | ❄ 新建（P1） | 依赖执行面改造（§6） |
| `desktop/` Electron 壳、sidecar | ✅ 保留在仓 | 形态 1 预留，本期不打包（docs/specs/02_architecture.md §3.3） |

### 3.9 形态界面差异（2026-12-29「界面布局与交互调整」；未决 5 条见 `docs/archive/2026-12-29_布局交互调整_方案.md` §1.5）

**形态判定 [ASSUMPTION]**：`GET /api/health` 的 `auth.mode` —— `local` = 形态 1（个人智能体助理 / Desktop），`gateway` = B/S（智能体微服务）。不新增环境变量；后端接口不区分形态（同一套 `/api/*`）。

| 元素 / 入口 | 形态 1（local） | B/S（gateway） |
|---|---|---|
| 侧栏当前项目下拉 | ✅（会话面板头行） | ❌ |
| 底部导航「项目」/ `/projects` 项目列表页 | ✅ | ❌（`/projects*` → 重定向 `/chat`） |
| 项目头 + tabs（会话 / 文档 / 文件） | ✅ | ❌（无项目壳） |
| `/projects/:pid/docs*`、`/files` 路由 | ✅ | ❌（重定向 `/chat`） |
| 「存为文档」入口 | ✅ | ❌ |
| 会话落库项目 | 当前选中项目（下 R4 解析） | 用户默认项目「未归类」（`POST /api/sessions` 不传 `projectId`，后端 `ensure_default`） |
| 会话列表数据源 | `GET /api/sessions?projectId=<当前>` | `GET /api/sessions`（不传 `projectId` = 该用户全部会话） |
| 侧栏折叠（56px 图标轨） | ✅ | ✅ |
| 调用轨迹 / 原始事件流 | ❌ 前端已删 | ❌ 前端已删 |

**五条规则（R1–R5）**

- **R1 侧栏折叠**：展开 / 折叠（56px 图标轨）二态；状态存 `localStorage['murre.sidebarCollapsed']`；`<768px` 仍走现有抽屉（不适用折叠）；折叠态保留：品牌、头像、新会话、导航图标（形态 1 含项目）。
- **R2 B/S 弱化项目**：按上表隐藏；B/S 不出现「项目 / 文档 / 文件」入口与文案；默认项目由后端在建会话时幂等创建；后端接口/表不变。
- **R3 合并视图**：删独立的「当前项目」块；侧栏只有一个「会话」面板（头行含当前项目下拉，仅形态 1），主体默认显示会话历史。
- **R4 新会话全局新增**：按钮常驻面板头、任何路由可点；目标项目解析（形态 1）：当前选中项目 → `localStorage['murre.lastProjectId']`（仍在清单内）→ 默认项目「未归类」；B/S 固定默认项目（不传 `projectId`）；当前页有未保存保护先确认（取消则不建）；成功后跳 `/projects/:pid/chat/:sid`（形态 1）/ `/chat/:sid`（B/S）。
- **R5 移除调用轨迹视图**：删 `ChatPage` 右栏轨迹卡与「原始事件流」、`trace*` 状态、`renderTrace`/`runToTrace`；**保留** SSE 事件、`runs/events` 落库、`/api/sessions/{sid}/detail`、`/openapi/v1`；消息区、thinking、轮数/上一轮状态文案保留。

---

## 四、分期与验收标准（可验证）

### P0 —— 本期：B/S 基本产品形态（目标：owner 打开界面能看到「产品」）

**状态**：✅ 已交付（2026-12-29，见 docs/archive/43_p0_impl_report.md：A1–A7 通过；A8 中 e2e 26/27 因上游 KB 故障，非本仓；A9 人工步骤已迁入 `docs/specs/07_acceptance_and_testing.md`）。

范围：§3.5 里标 ✅ 与 🟡 的全部 + ❄ 新建的「项目 / 文档 / 文件（只读）」；**不含终端/编程执行**（假设 A1，见 Q1）；app 维度移除打通。

**验收（逐条可跑）**：

| # | 判据 |
|---|---|
| A1 | `?uid=alice` 进入 → 侧栏显示 `alice`；`?uid=bob` 另一标签页 → 只看到 bob 自己的项目；界面全文无「业务系统 / Demo 控制台」字样，无业务系统下拉 |
| A2 | alice 新建项目「报销制度」→ `/projects` 可见 → 进项目；bob 的 `/projects` 看不到；bob 用 alice 的 `pid`/`sid` 直调 API → 404 |
| A3 | 项目内新建会话 → 提问 → 流式回答 + 轨迹 → 刷新后历史仍在；`sessions.project_id` 落库正确；会话出现在该项目会话列表 |
| A4 | 回答「存为文档」→ `/projects/:pid/docs` 列出并可编辑/保存 → 文件真实落盘 `users/alice/projects/<pid>/docs/*.md` |
| A5 | 文件接口路径穿越（`../`、绝对路径）→ 400/403；正常文件树只含本项目目录 |
| A6 | 设置页技能/MCP 管理可用；非 `WRITE_USER_IDS` 写 → 403 |
| A7 | 接口：`/api/apps*` 404；`/openapi/v1/apps*` 404，`/openapi/v1/mcp-servers` + probe 200；openapi 会话/问答带 `projectId` 正常 |
| A8 | 回归全绿：`pytest`、`tsc+build`、`identity.test`、`desktop node --test`、`e2e`（local + gateway 各 27/27，改后断言）、`accept`（单实例 8/8）、`openapi_accept`、`gateway_accept` G1–G9、sidecar 探针 |
| A9 | 人工 1 步：浏览器打开 `/?uid=alice`，按 §3.6 走通 A1–A5，截图存 `docs/acceptance/e2e/`（不入库） |

### 迭代 2026-12-29：界面布局与交互调整（I1–I10）

状态：✅ 已实施并合并（PR #8；设计见 `docs/design/04_ui_ux_design.md` v1.1，实测数字与偏差见 `docs/archive/2026-12-29_布局交互调整_实施报告.md`）

| # | 判据（操作与应见见方案 §6.2） |
|---|---|
| I1 | 形态 1 侧栏只有「会话」面板（头行 [当前项目▾][+ 新会话]），无独立「当前项目」块 |
| I2 | 侧栏折叠为 56px 图标轨，刷新保持；再点恢复 248px；<768px 仍抽屉 |
| I3 | 形态 1 任意路由（含 `/settings`）点「+ 新会话」→ 落当前/上次选中/默认项目并跳转；有未保存保护时先确认 |
| I4 | 聊天页无轨迹右栏 / 「调用轨迹」/ 「原始事件流」；消息、thinking、发送/停止、轮数文案、「存为文档」正常 |
| I5 | 形态 1 `/projects`、`/docs`、`/files` 不回归 |
| I6 | B/S（gateway）`?uid=alice` 落 `/chat`；无项目/文档/文件入口与文案；底部导航仅「设置」 |
| I7 | B/S「+ 新会话」：`POST /api/sessions` 不带 `projectId` → 201 落默认项目 → `/chat/<sid>`；刷新会话仍在侧栏 |
| I8 | B/S 访问 `/projects`、`/projects/*`、`/docs*`、`/files` → 重定向 `/chat` |
| I9 | B/S 侧栏折叠同 I2；身份头像 + 切换用户可用 |
| I10 | B/S 跨用户隔离不回归（bob 不可见 alice 会话；猜 sid → 404） |

### P1 —— 编程与终端模式（形态 1 的核心增值，B/S 也能用）

前置：执行面改造（安全边界先定）：
- pi 工具从 `mcp__*` 放开到 `read/write/edit/bash`（配置化，默认关）；
- cwd = 项目目录；所有路径过项目根校验（`isPathWithin(s)`）；禁越界；
- 命令护栏：超时、并发上限、输出截断、危险命令黑名单（`rm -rf /` 等）；远程多用户必须每用户独立进程 + 资源限制（容器/用户隔离排 P2）；
- 前端：「终端」页（非交互式命令 + 流式输出）→ 交互式 PTY 视需要。

验收：项目内让智能体写一个脚本并运行 → 终端页看到输出 → 文件树刷新可见；越界读写/超时被拒且有明确错误；`PI_TOOLS` 不含本地面时行为与本期一致。

### P2 —— 长期记忆 / 形态 1打包 / 形态 2 接入

| 项 | 内容 |
|---|---|
| 长期记忆 | `users/<uid>/memory/` + 检索注入；用户可见可清 |
| Desktop 打包 | Electron 壳 + `electron-builder`（形态 1） |
| gateway / SSO | 网关头/SSO 会话 → `X-User-Id` 重写；跨用户管理面（运维只读账号列表） |
| 多副本 | 粘性路由 / 会话归属表（docs/specs/02_architecture.md M3） |

---

## 五、接口/契约变更的影响面（本期 P0 需要一起改的存量契约）

| 契约 | 变更 | 影响的调用方 / 文件 |
|---|---|---|
| `/api/apps`、`/api/apps/{id}` | 删除 | `frontend/src/api.ts`、`App.tsx`、`types.ts`、`backend/app/api/apps.py`、`services/apps.py`、`tests/test_app_isolation.py` |
| `/api/sessions` `appId` → `projectId` | 改 | `api/sessions.py`、`schemas.py`、`frontend/src/api.ts`、`ChatPage.tsx`、`e2e_chain.py`、`accept_chain.py` |
| `sessions.app_id` / `tenant_id` 列 | 停写（保留） | `db.py` / `db_sqlite.py` 迁移、`test_store_contract.py` |
| `/openapi/v1/apps*` → `/openapi/v1/mcp-servers*` | 改（对外！） | `api/openapi.py`、`openapi_accept.py`、docs/specs/02_architecture.md §6.1、docs/archive/39_goal_delta_spec.md/40 引用、任何已对接方（当前无外部方） |
| `accept.sh demo|qingpu` | 改单实例 | `scripts/accept.sh`、`tools/accept_chain.py`、`apps/` 目录下线 |
| 界面 IA | 重排 | `frontend/src/App.tsx`（侧栏）、新增 pages、`ChatPage.tsx` |

---

## 六、显式假设（未决项按此推进，owner 可推翻）

- [ASSUMPTION A1] 终端/编程执行（pi 本地工具 + 终端页）排 P1；P0 只做项目/文档/文件只读/聊天。
- [ASSUMPTION A2] P0 身份继续用地址栏 `uid`（无密码）；不做自建账号。
- [ASSUMPTION A3] `apps` 维度 P0 从界面与 `/api` 移除，`/openapi/v1` 改实例级 MCP 路由；`app_id`/`tenant_id` 列保留不写。
- [ASSUMPTION A4] 文档 = 项目目录内 Markdown 文件（不建表），页面提供 Markdown 编辑/预览；导出 PDF/Word 排 P1。
- [ASSUMPTION A5] 项目文件 P0 只读浏览（文档除外）；代码文件编辑随 P1 编程模式一起放开。

## 七、未决问题清单（5 条，**已确认**：owner 2026-12-29「按推荐项推进」——保留作决策依据，不再发问）

| # | 问题 | 推荐 |
|---|---|---|
| Q1 | 终端模式 / 项目编程执行是否要进本期 P0？ | **不进**：远程多用户下放开 shell 必须先做执行面沙箱，单开一期（P1）；P0 先把项目+聊天+文档做完整 |
| Q2 | 本期身份入口维持「地址栏 `?uid=` + 网关头」（无密码）？ | **维持**：SSO 接入前这是最省的口子；要账号密码会多一套要被 SSO 取代的系统 |
| Q3 | 确认移除「业务系统/apps」维度（界面、`/api/apps*`、`apps/` 目录、app 级技能/MCP；openapi 改实例级 `/mcp-servers`）？ | **确认移除**：与「实例即业务系统」一致，一处不清理就会在界面漏出来 |
| Q4 | 「文档创作」按「项目内 Markdown 文件（页面读写）」算达标，还是要富文本/导出 Word/PDF？ | **Markdown 文件即可**，导出排 P1 |
| Q5 | 项目文件是否本期就要在页面里可编辑（代码文件）？ | **P0 只读**，编辑随 P1 编程模式；文档除外（可编辑） |

## 八、交接（确认后出 delta spec 给 Forge）

1. 原计划的单独 delta spec 已并入基线，不再另出：接口/数据 as-built 见 `docs/specs/03_data_and_api_contract.md`、UI 落点见 `docs/design/04_ui_ux_design.md` §3、验收见 `docs/specs/07_acceptance_and_testing.md`。
2. Forge 按 spec 实施 P0（项目/文档/文件/去 apps/IA 重排/回归），不碰 §6 的 P1/P2。
3. 交接禁止项：不在 P0 放开 pi 本地工具（`PI_TOOLS` 仍 `mcp__*`）；不改 `/api/chat` SSE 事件形状；不改身份与存储选型（docs/archive/37_desktop_history_storage_eval.md）。

## 九、迭代需求（2026-12-30）：模型供应商管理

状态：✅ **已实施**（owner 已拍板 Q6–Q10 全选 A；契约 `docs/specs/09_model_providers.md` v1.1，代码 `backend/app/services/providers.py`、`backend/app/api/providers.py`、`backend/tests/test_providers.py`；验收数字见 `docs/specs/07_acceptance_and_testing.md` §2.1 与 `docs/_inbox/2026-12-30_模型供应商_实施报告.md`）

### 9.1 原文（owner，2026-12-30，经 Nexus 转达）

> 设置中添加供应商模块，供应商包括 Deepseek、Qwen、MiniMax 等国内主要平台，协议按厂商支持为准；供应商支持自定义供应商，模型协议支持 openai、anthropic 协议；先落文档，我确认后再开始。

### 9.2 解读（D6–D10，供纠正）

| 序号 | 解读 |
|---|---|
| D6 | 位置是「设置」页新增一块「模型供应商」——与技能 / MCP 同层，是**实例级运维配置**，不是用户数据；写权限沿用 `WRITE_USER_IDS`（`auth.canWrite`）。 |
| D7 | 两类供应商：**内置预设**（国内主要平台，至少 DeepSeek / Qwen / MiniMax）+ **自定义**（名称、协议、端点、模型清单自填）。实施为 4 条预设：DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际（`docs/specs/09_model_providers.md` §4）。 |
| D8 | 「协议按厂商支持为准」= **不把「都当 OpenAI 兼容」抹平**：pi 内置目录实测 DeepSeek 是 `openai-completions`（`api.deepseek.com`）、MiniMax 是 `anthropic-messages`（`api.minimax.io/anthropic` 与 `api.minimaxi.com/anthropic`）；Qwen 标准 DashScope 有 OpenAI 兼容与 Anthropic 兼容两个端点（阿里云官方 Base URL 文档），而 pi 内置目录里只有 `qwen-token-plan*` 套餐端点。→ 供应商记录必须存 `api` 字段（`openai-completions` ｜ `anthropic-messages`），端点可改。 |
| D9 | 多个供应商可并存保存，但**同一时刻只有一个默认**（本期全局默认，见 Q8）；切换默认影响之后新建的会话，已开会话按现有 `pendingRestart` 机制在空闲/本轮结束后重启。 |
| D10 | 「先落文档，我确认后再开始」→ 本段 + `docs/specs/09_model_providers.md` + §9.6 五条未决，owner 拍板后才进实施（Forge 动手）。 |

### 9.3 非目标（本期不做）

- 不做按用户隔离的供应商 / 密钥（实例级配置；用户各自配 Key 等 SSO 之后再说）
- 不做会话级模型切换 / 聊天页模型下拉（Q8）
- 不做余额、成本、配额统计（`runs` 已记 `model_provider`/`model_id`，`backend/app/db.py:61-62`，够审计）
- 不做 OAuth 登录 / 套餐订阅（pi 的 `/login` 是本机 TUI 流程，不暴露到 Web）
- 不做模型目录在线拉取（Q10；本期只有连通性测试 + 手工填模型 id）
- 不改 `PI_TOOLS`、不改 SSE 事件形状、**不加数据库表**（契约 C1）

### 9.4 范围

| 面 | 内容 |
|---|---|
| 设置页 | 新增「模型供应商」tab：列表（默认/启用/协议/端点/模型数）、新增/编辑/删除、设为默认、连通性测试；只读身份禁用写按钮（沿用 `docs/design/04_ui_ux_design.md` §2.5 现行规则） |
| 后端 | 新 `services/providers.py`（读写 `runtime/model_providers.json`，0600，与 `runtime/mcp.json` 同款）+ 新 `api/providers.py`（`/api/model-providers*`，读要身份、写要 `require_writer`）；会话写 `models.json` / `--provider --model` / Key 注入改为读「解析结果」，env `PI_MODEL_*` 作为回退 |
| 健康 | `/api/health` 的 `model` 块补 `providerId` / `source`（`provider｜env｜default`），排障仍看 `baseUrlSource` |

### 9.5 验收判据（接着 I 系列续）

| # | 判据 |
|---|---|
| I11 | 设置页出现「模型供应商」tab；**4 条内置预设快捷卡可见**（DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际，见 `docs/specs/09_model_providers.md` §4）：**后端不预置空 Key 记录**，点预设卡只把协议 / 端点 / 模型清单的初值带进表单；**自定义入口是「新增」按钮，不是预设卡**（预设卡 ≠ 已创建供应商）；只读身份（`auth.canWrite=false`）下写按钮全部 `disabled` 且有提示 |
| I12 | 新建自定义供应商（名称 + 协议 `openai-completions｜anthropic-messages` + Base URL + 模型 id + API Key）→ 保存成功；`GET /api/model-providers` 与详情里 API Key 一律回显 `***`；编辑时提交 `***` 不覆盖原 Key |
| I13 | 设为默认后，新建会话的 `runtime/users/<uid>/agents/<sid>/models.json` 里 provider/baseUrl/api/models 与新默认一致，`/api/health` 的 `model.provider`/`model.id` 同步变化；已开空闲会话按 `pendingRestart` 机制重启 |
| I14 | 连通性测试：错误 Key → `{ok:false, httpStatus:401}`；可用端点 → `{ok:true}` 且带耗时；响应与日志均无明文 Key |
| I15 | 没有供应商配置文件时行为与现状一致：`PI_MODEL_*` env 生效、`/api/health.model.source == "env"`、现有 `pytest` 用例不改仍全绿 |
| I16 | 非写权限用户 POST/PATCH/DELETE `/api/model-providers*` → 403 `FORBIDDEN`；无身份 → 401 `UNAUTHORIZED` |
| I17 | 负例：交付 diff 与 `runtime/` 日志无明文 API Key；`docs/` 不出现任何真实 Key；`runtime/model_providers.json` 权限 0600 |

### 9.6 未决问题（5 条，带推荐；Q 编号接着 §七 的 Q1–Q5）

| # | 问题 | 备选 | 推荐 |
|---|---|---|---|
| Q6 | 供应商配置存哪 | A `runtime/model_providers.json`（0600，与 `runtime/mcp.json` 同款；不加表、不动 PG/SQLite 双存储与契约测试） / B 新数据库表 `model_providers` | **A**：与「技能 / MCP 是实例级唯一事实源」同层；零迁移、零双存储改动 |
| Q7 | API Key 存哪 | A 与供应商同文件（0600），接口一律打码 `***`，`PATCH *** = 不变` / B 文件只存环境变量名，真值留在 `.env`（UI 不能填 Key） | **A**：设置页要能填 Key 才满足「设置里配供应商」；0600 文件是本仓既有先例（`runtime/mcp.json` 现为 `-rw-------`）；将来要加密只换存储层 |
| Q8 | 多供应商并存时「默认」的粒度 | A 全局一个默认（实例级），会话启动时解析 / B 会话级可选（聊天页模型下拉） | **A**：本期是管理面 + 默认切换；会话级切换牵动会话表、前端、SSE 与审计，单开一期 |
| Q9 | 与 pi `models.json` 的衔接 | A 每会话启动按默认重写 `models.json`，只写这一个 provider（现状形状） / B 启动时把所有启用供应商都写进去（会话内可切模型） | **A**：B 要把每个 Key 以不同 env 名注入子进程（现状 `session.py:260` 单 Key 注入），Key 进子进程的面变大 |
| Q10 | 连通性测试 / 模型列表 | A 只做连通性测试（最小请求，返回 ok/状态码/耗时），模型 id 手工填、预设带初值 / B 再加 `GET {baseUrl}/models` 拉模型列表 | **A**：各家 `/models` 形状与鉴权不一，本期保稳；B 作为后续增强 |

### 9.7 影响面（实施时一起改的基线）

| 文档 | 要改什么 |
|---|---|
| `docs/specs/03_data_and_api_contract.md` | §2 端点表加 `/api/model-providers*`；§5 错误码加 `PROVIDER_INVALID/EXISTS/NOT_FOUND`、`PROVIDERS_UNAVAILABLE`；§6 前端类型加 `ModelProvider` |
| `docs/specs/06_deploy_and_ops.md` | env 表补 `MURRE_MODEL_PROVIDERS`；备份清单加 `runtime/model_providers.json` |
| `docs/specs/07_acceptance_and_testing.md` | 验收命令与 I11–I17 判据 |
| `docs/design/04_ui_ux_design.md` | §2.5 新 tab 与抽屉、§3.1 文件落点、§5 状态矩阵、§7 走查判据（明细见 09 §9；由 Pixel 改） |
| `docs/specs/02_architecture.md` | 若「实例配置」一节列了对象清单，补「模型供应商」 |

### 9.8 参考

- 契约（存表结构 / 端点 / 字段 / 错误码 / 密钥红线）：`docs/specs/09_model_providers.md`
- 现状：`backend/app/config.py:160-169`、`:328-337`（env 单供应商）；`backend/app/pi/session.py:194-221`（models.json）、`:247`（`--provider/--model`）、`:260`（Key 注入）；`backend/app/api/health.py:85-93`；`frontend/src/pages/SettingsPage.tsx:11-16`（tabs 现为 技能 ｜ MCP ｜ 实例信息）

---

## 十、变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-29 | v1.0 | 首版：需求解读 D1–D5、存量摸底（界面/接口/数据/三份现状文档）、两形态定义、apps 移除结论、IA/路由、用户与记忆模型、差距表、P0–P2 分期与验收、影响面、5 条未决问题 |
| 2026-12-29 | v1.1 | 按 `docs/conventions.md` 迁入 `docs/requirements/`；`related` 引用补仓库根相对路径 |
| 2026-12-29 | v1.2 | 「界面布局与交互调整」（owner 2026-12-29）：§3.5 侧栏/路由改版；新增 §3.9 形态界面差异（形态判定 = `health.auth.mode`）与 R1–R5；§3.6 增 B/S 视图流程；§4 增迭代验收 I1–I10；未决 5 条见 `docs/archive/2026-12-29_布局交互调整_方案.md` §1.5 |
| 2026-12-30 | v1.3 | 新增 §九「迭代需求：模型供应商管理」（原文 + D6–D10 + 非目标 + 范围 + I11–I17 + Q6–Q10 未决 + 影响面）；原变更记录顺延为 §十 |
| 2026-12-30 | v1.4 | 模型供应商实施后收尾：§九 状态改「已实施」；I11 改为 4 条预设快捷卡（DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际）+ 「后端不预置空 Key 记录、预设卡只带表单初值、自定义入口是新增按钮不是预设卡」；D7 补实施为 4 条预设 |
