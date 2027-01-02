---
title: P0 UI/UE 设计：B/S 基本产品形态（项目 → 会话 → 文档 / 文件）
status: ✅ 基线 v1.15（**总纲**：v1.2→design/09、v1.3→design/10；迭代 11（local 侧栏改版）→ `docs/design/11_app_sidebar.md`，本文件 §1.2 对 local 加指针；v1.6 会话搜索 issue #15；v1.7 会话导出 Markdown issue #13；v1.8 会话重命名 issue #12；v1.9 项目归档 issue #21；v1.10 会话列表消息预览 issue #22；v1.13 会话置顶 issue #24；v1.14 搜索命中高亮 issue #36（pending）；v1.15 长会话分页加载 issue #34）
version: v1.15
date: 2027-01-02
branch: liuxuan/dual-form（PR #5 已合并到工作区 HEAD ed89a7e）
related: `docs/archive/2026-12-29_布局交互调整_方案.md`、`docs/requirements/01_product_framework.md`（v1.8 §3.5、§3.9、§九 迭代索引）、`docs/specs/03_data_and_api_contract.md`（v1.3）、`docs/design/09_model_providers.md`、`docs/design/10_desktop_packaging.md`、`docs/specs/09_model_providers.md`（v1.1）、`docs/specs/10_desktop_packaging.md`（v1.2）
inputs: `docs/requirements/01_product_framework.md`（§3.3–§3.8、§4 P0 A1–A9）、`docs/requirements/09_model_providers.md`（I11–I17）、`docs/requirements/10_desktop_packaging.md`（I18–I26）、`docs/specs/03_data_and_api_contract.md`、`docs/specs/09_model_providers.md`、`docs/specs/10_desktop_packaging.md`、frontend/src（React 18 + Vite + react-router-dom v6，零 UI 库）、`docs/archive/35_m1_manual_verify.md`
owner 决定: Q1–Q5 全按 Atlas 推荐（终端/编程不进 P0；uid 维持；移除 apps；文档=项目内 md；代码文件只读、文档可编辑）；v1.1 Q1–Q5 按推荐（形态判定=health.auth.mode；折叠=56px 图标轨；B/S 旧路径重定向 `/chat`；无 pid 时新会话走「上次选中项目→默认项目」；原始事件流随轨迹一起删）；v1.2 模型供应商 5 条按 owner 拍板（配置存 `runtime/model_providers.json` 0600 不建表；Key 明文存文件、界面只显示打码值、编辑留 `***` 表示不改；默认供应商/模型全局一个；每会话只把解析出的那一个供应商写进 `models.json`；只做连通性测试、模型 id 手填、预设带初值）；v1.3 Desktop 第一期 W1–W5 全选 A（macOS arm64 未签名包；首启引导弹窗可跳过；工作区只做壳层菜单列出+切换；不做自动更新只加关于页版本；Key 维持 0600 只加「清空本地数据」入口，清空走确认框逐条列删什么） |
---

# P0 UI/UE 设计

## 0. 一句话

把「Pi 能力演示控制台」（对话 / 技能 / MCP 三页 + 业务系统下拉）改成「Murre 工作台」：**侧栏是身份 + 项目 + 会话；主区是项目下的会话 / 文档 / 文件；技能与 MCP 退到 `/settings`；业务系统维度从界面彻底消失。**

**v1.1（布局与交互调整）**：同一套 core 出两种界面视图——**形态 1（`auth.mode=local`）** 保留项目/文档/文件；**B/S（`auth.mode=gateway`）** 只做问答：没有项目入口、项目头、文档/文件页与「存为文档」，会话落在后端自动建的默认项目里但界面不出现「项目」二字。侧栏可折叠成 **56px 图标轨**；「当前项目」下拉并入「会话」面板头行（不再有独立块）；`+ 新会话` 全局可用；**调用轨迹与原始事件流整块删除**（两种形态都删，SSE 与落库不动）。

> v1.2（模型供应商）的界面设计已拆为 `docs/design/09_model_providers.md`；v1.3（Desktop 第一期）已拆为 `docs/design/10_desktop_packaging.md`。

复用现有实现，不引依赖、不引组件库：
- 视觉变量沿用 `styles.css` `:root`（`--bg/--panel/--panel-2/--panel-3/--line/--text/--muted/--brand/--ok/--warn/--error/--info/--radius/--radius-sm/--mono/--ring`），**不新增颜色字面量**。
- 原子组件沿用 `components/ui.tsx`（`Badge/Toggle/Notice/Modal/Field/Spinner/Empty/Code`）、`components/icons.tsx`、`components/Markdown.tsx`。
- 路由保持 `react-router-dom` v6，`BrowserRouter` 不变。

---

## 迭代 UI 索引（同号分册）

> 规则见 `docs/conventions.md` §7：UI 迭代分册 `design/NN_*.md` 与 `requirements/NN_*.md`、`specs/NN_*.md` **同号同主题**。本文件（04）是 **UI 总纲**（路由、壳、页面通用布局、三态矩阵、断点、判据口径、组件约定）；迭代新增的页面 / 弹窗 / 裁决 / 判据进 `design/NN`，不往 04 里堆。

| # | 迭代 | UI 分册 | 需求 | 契约 | 状态 |
|---|---|---|---|---|---|
| 09 | 模型供应商（v1.2） | `docs/design/09_model_providers.md` | `docs/requirements/09_model_providers.md` | `docs/specs/09_model_providers.md` | ✅ 已实施 |
| 10 | Desktop 第一期（v1.3） | `docs/design/10_desktop_packaging.md` | `docs/requirements/10_desktop_packaging.md` | `docs/specs/10_desktop_packaging.md` | ✅ 已实施 |
| 11 | App 侧栏改版（local，新分册 v1.0） | `docs/design/11_app_sidebar.md` | `docs/requirements/11_app_sidebar.md` | `docs/specs/11_app_sidebar.md` | ❄ 计划 |

**旧 04 节号 → 现在在哪**（源码注释与报告里的旧引用照此对照；**节号沿用不变**，只是换了文件）：

| 旧 04 节 | 现在 |
|---|---|
| §1.1 的 D-12–D-19、§2.5.1、§2.5.2、§3.1c、§3.2 的 v1.2 组件、§3.3 的 v1.2 行、§4.2 的 v1.2 行、§5 的 v1.2 行、§7.3、§8 H14–H17、§9 的 v1.2 条、§10 的 v1.2.x 行 | `docs/design/09_model_providers.md` |
| §1.3 的优先级 0（§1.3-0）、§1.5、§1.1 的 D-20–D-28、§2.5.3、§2.7、§3.1d、§3.2 的 v1.3 组件、§3.3 的 v1.3 行、§4.2 的 v1.3 行、§5 的 v1.3 行、§7.4、§8 H18–H22、§9 的 v1.3 条、§10 的 v1.3 行 | `docs/design/10_desktop_packaging.md` |

---

## 1. 全局框架（App shell）

**形态 1（`auth.mode=local`）· 侧栏展开**

```
┌───────────────┬────────────────────────────────────────────────────────┐
│ 侧栏 248px     │ 横幅区（按需：uid 非法 / 未带身份 / 后端未连通 / 403）      │
│ ┌───────────┐ ├────────────────────────────────────────────────────────┤
│ │◈ Murre  ‹ │ │ 项目头（项目名 + 操作） + ProjectTabs：会话 · 文档 · 文件   │
│ │智能体工作台 │ ├────────────────────────────────────────────────────────┤
│ └───────────┘ │                                                        │
│ 身份 alice [切换] │              页面主体（各页见 §2）                    │
│ ┌───────────┐ │                                                        │
│ │会话  [项目▾][+ 新会话]│ ← 合并面板头行（形态 1）                             │
│ │ · 会话 1 🗑 │ │                                                        │
│ │ · 会话 2 🗑 │ │                                                        │
│ └───────────┘ │                                                        │
│ 项目   设置    │                                                        │
└───────────────┴────────────────────────────────────────────────────────┘
```

**B/S（`auth.mode=gateway`）· 侧栏展开**（无项目头/tabs，主区只有消息区）

```
┌───────────────┬────────────────────────────────────────────────────────┐
│ 侧栏 248px     │ 横幅区（按需：uid 非法 / 未带身份 / 后端未连通）           │
│ ┌───────────┐ ├────────────────────────────────────────────────────────┤
│ │◈ Murre  ‹ │ │                                                        │
│ └───────────┘ │          聊天页 /chat/:sid?（单列，§2.2）               │
│ 身份 alice [切换] │                                                        │
│ ┌───────────┐ │                                                        │
│ │会话  [+ 新会话]│ │                                                        │
│ │ · 会话 1 🗑 │ │                                                        │
│ └───────────┘ │                                                        │
│ 设置           │                                                        │
└───────────────┴────────────────────────────────────────────────────────┘
```

**侧栏折叠态（两种形态相同，56px 图标轨）**

```
┌────┐
│ ›  │ 展开按钮（aria-label 展开侧栏）
│ ◈  │ 品牌 logo → 形态1 /projects，B/S /chat
│ A  │ 头像（当前用户，title=uid；点击=切换用户 Modal 或本地模式提示）
│ ＋ │ 新会话（title=新会话）
│ ≡  │ 会话（点击展开侧栏并停在会话面板）
│ ▤  │ 项目（仅形态 1 → /projects）
│ ⚙  │ 设置（→ /settings）
└────┘
```

### 1.1 设计裁决（对 docs/requirements/01_product_framework.md §3.5、§3.9 的细化，**以此文为准**）

| # | 裁决 | 理由 |
|---|---|---|
| D-1 | **会话列表只放在侧栏**；聊天页不再渲染 `sessions-panel`（现有 `ChatPage.tsx:500` 的 `.sessions-panel` 删除） | docs/requirements/01_product_framework.md §3.5 侧栏与聊天页都写了「左侧会话列表」，出现两份。侧栏是全局唯一入口，聊天页省一栏 |
| D-2 | **文件入口放项目头 tabs，不放侧栏底部**。侧栏底部只有 `项目`、`设置`（B/S 只有 `设置`） | docs/requirements/01_product_framework.md §3.5 底部是「项目 · 文档 · 设置」，但文件页没入口。文件/文档都是项目内页，收进 ProjectTabs 更一致 |
| D-3 | **`/projects/:pid/terminal` 本期不注册路由**（不显示灰按钮、不留占位页） | 点不动/空壳按钮是负体验；访问该路径落 404 页（带「返回项目」） |
| D-4 | **没有全局 Toast 体系**。「存为文档」「已保存」用**就地状态**（按钮文字 / 行内徽标）表达 | 少一套组件与 z-index 冲突；保存成功本身就是原地可见结果 |
| D-5 | **加载态用骨架/行内 `Spinner`，禁用全屏遮罩 Spin** | SOUL 验收否决项；页面骨架让「哪块在加载」可读 |
| D-6 | 侧栏「项目选择器」沿用现有 `.app-picker` 的 DOM 结构，只改 label 与数据源（`/api/projects`） | 最小 diff，样式不重写 |
| D-7 | **形态判定 = `health.auth.mode`**：`local` → 形态 1，`gateway` → B/S；`isBS` 只在 `App.tsx` 算一次，经 context/props 下传（不新增环境变量，各页不各自读 health） | 方案 §1.3；前端已有该信号（`App.tsx:117`） |
| D-8 | **侧栏折叠 = 56px 图标轨**（不是隐藏）；状态存 `localStorage['murre.sidebarCollapsed']`（`'1'`/`'0'`）；`<768px` 抽屉态不渲染折叠按钮 | 方案 Q2 推荐；折叠态保留全部入口，只藏文字与会话列表 |
| D-9 | **B/S 界面不出现「项目 / 文档 / 文件 / 未归类」字样**：不渲染项目下拉、底部「项目」导航、项目头、ProjectTabs、`/projects*`、`/docs*`、`/files` 与「存为文档」；路由收敛为 `/chat/:sid?` + `/settings`；会话列表取 `GET /api/sessions`（不带 `projectId`），新会话 `POST /api/sessions` **不传 `projectId`**（后端 `ensure_default` 落默认项目） | 方案 R2 / §3.1；「兼容项目概念」在后端数据里，不在界面上 |
| D-10 | **「当前项目」下拉并入「会话」面板头行**（形态 1），删掉独立的「当前项目」块；面板主体默认就是会话历史 | 方案 R3；一个面板一个头行 |
| D-11 | **删调用轨迹与原始事件流**（两种形态都删）：右栏 `trace-card`、`trace/rawEvents/traceOpen`、`runToTrace/renderTrace`、`.trace-*` CSS；**保留** SSE 全部事件、`runs/events` 落库、`/detail`、`/openapi/v1`、`thinking` details、`runs` 轮数/状态文案 | 方案 R5 / Q5 推荐 |

> D-12–D-19（v1.2 模型供应商）见 `docs/design/09_model_providers.md` §1.1（含 v1.2 决策口径）；D-20–D-28（v1.3 Desktop 第一期）见 `docs/design/10_desktop_packaging.md` §1.1。

### 1.2 侧栏（`App.tsx` 内，拆为 `components/Sidebar.tsx` 亦可）

> **迭代 11 起：`local` 形态侧栏改为两段（工作区 / 配置），以 `docs/design/11_app_sidebar.md` 为准**（D-29–D-37：local 不渲染身份行/「本地模式」、删项目下拉与全局 `+ 新会话`、项目行 `+` 建会话、工作区头部文件夹图标选本地目录）。本节余下内容对 **B/S（gateway）仍然成立**；D-6（侧栏项目选择器）在 local 已被 D-30 取代。

**两态**：展开（248px，默认）/ 折叠（56px 图标轨，D-8）。状态写 `localStorage['murre.sidebarCollapsed']`（缺省 `'0'`）；折叠按钮在品牌行右端（`.sidebar-toggle`，`aria-label` / `title` = `折叠侧栏` / `展开侧栏`，`aria-expanded={!collapsed}`）；`<768px` 走现有抽屉（`nav-open` + `.scrim`），折叠按钮不渲染。

**展开态，自上而下 4 段**，段间 `gap: 16px`：

| 段 | 内容 | 行为 |
|---|---|---|
| 品牌行 | `LogoMark` + 主标题 `Murre` + 副标题 `智能体工作台` + 右侧折叠按钮 `‹` | 点击 logo 回 `/projects`（形态 1）或 `/chat`（B/S）。**删掉**「Pi 智能体基座 / Demo 控制台」（`App.tsx:107-108`） |
| 身份 | 一行：圆形字母头像（uid 首字母大写）+ `当前用户：<uid>` + 右侧 `切换` 按钮 | 形态 1（`local`）显示 `本地模式`，不显示切换；B/S 无 uid 时显示 `未带身份`（红字），`切换` 可用。`切换` 打开 Modal（见下） |
| 会话面板（R3 合并） | **头行**：形态 1 = `[当前项目 <select>]` + `[+ 新会话]`；B/S = 标签 `会话` + `[+ 新会话]`。**主体** = 会话历史列表（默认视图）：项 = 标题（1 行 ellipsis，issue #24：置顶会话标题前显示 `📌` `.session-pin-mark`）+ 最后消息预览（`.session-preview`，1 行 ellipsis 小字 `--muted`，issue #22；`lastMessagePreview` 为 null/缺省时不渲染该行）+ 相对时间，hover 出 `📌`（置顶/取消置顶，issue #24）、`↻`（重置会话，issue #44，二次确认 Modal → `POST /api/sessions/{sid}/reset`）与删除图标；搜索态下标题与预览中的命中词以 `<mark class="search-hit">`（背景色标记）高亮（issue #36，大小写不敏感、特殊字符按字面量）；列表排序 = 置顶在前（组内置顶时间倒序），其余按更新时间倒序；空态见 §5 | 项目下拉：选项 = `GET /api/projects`（`updatedAt` 倒序），无「全部项目」项（项目页走底部导航）；当前值 = URL `pid` → `localStorage['murre.lastProjectId']`（仍在清单内）→ 第一项；清单为空时显示禁用占位 `默认项目（未归类）`（仅展示，不落库）。选项目 → `navigate('/projects/:pid/chat')` + 写 `murre.lastProjectId`。**`+ 新会话` 全局可用**（仅 `creatingSession`/`!canRequest` 禁用）：形态 1 目标项目 = 当前 `pid` → `lastProjectId`（仍在清单内）→ 不传 `projectId`（后端默认项目）；B/S 不传 `projectId`；成功后跳 `/projects/<pid>/chat/<sid>`（形态 1）或 `/chat/<sid>`（B/S）。当前页有未保存修改时**先确认**，取消则不建会话。失败在面板头下方行内红字，不清空页面。删除：二次确认 Modal → `DELETE /api/sessions/:sid`。当前会话高亮 `.session-item.active` |
| 底部导航 | 形态 1：`项目`(→`/projects`)、`设置`(→`/settings`)；B/S：只有 `设置` | 形态 1 的 `项目` 与 B/S 不渲染「项目」是 D-9 的硬约束 |

**折叠态（56px）**：只渲染图标按钮，纵向排列，顺序 = 展开按钮 `›` → 品牌 logo → 头像（`title`=uid）→ `+ 新会话` → 会话（`≡`，点击 = 展开侧栏并停在会话面板，不跳路由）→ 项目（**仅形态 1**）→ 设置。每个图标必须有 `title` 与 `aria-label`（文字节点不渲染，不是 `opacity:0`）；**会话列表与项目下拉在折叠态不渲染**；点 `+ 新会话` 行为同展开态（含未保存确认）。折叠态下 `min-width: 0`，不出现横向滚动。

**会话面板空态**：形态 1 = `当前项目还没有会话` + 一行 `点「+ 新会话」开始`；B/S = `还没有会话` + 同提示；加载中 = 3 条 `.skeleton` 行；项目下拉加载失败 = 下拉显示 `加载失败` + 重试图标按钮。

**B/S 模式限制（D-9）**：项目下拉、底部「项目」导航、项目头、ProjectTabs、`/projects*`、`/docs*`、`/files`、「存为文档」全部不渲染；任何界面文案不得出现 `项目` / `未归类`（`标签 = 会话`，`aria-label` 同样避免）。

**切换用户 Modal**（`Modal` 复用）：
- 说明文案：「每个标签页独立身份（存在本标签页的 sessionStorage）。在新标签页打开以下链接即可切换。」
- 输入框 placeholder `新用户标识（如 bob）`，校验同 `identity.ts` 的 uid 规则（`^[a-z0-9][a-z0-9._@-]{0,63}$`）；非法时 `Field error` 显示规则文案。
- 主按钮 `在新标签页打开`：`window.open(`/?uid=${u}`)`, 不可输入时 disabled。**不改当前标签页身份**。

### 1.3 横幅（`main` 顶部，`Notice` 组件，位置与现状一致）

优先级从高到低，只显示第一条：

| 优先级 | 条件 | tone | 标题 | 正文 |
|---|---|---|---|---|
| 1 | 地址栏 uid 非法（`identity.uidRejection()` 非空） | error | 地址栏 uid 非法 | 沿用现状文案（`App.tsx:90`） |
| 2 | `auth.mode==='gateway'` 且无 uid | error | 未带身份 | `在地址栏附带 ?uid=<用户标识> 进入（或由网关透传 X-User-Id）` |
| 3 | `/api/health` 失败 | error | 后端未连通 | 401 → `后端要求 X-User-Id（AUTH_MODE=gateway）`，否则原始错误 |
| 4 | 任一带身份请求返回 401 | error | 身份未被接受 | `后端返回 401：请检查 uid 或网关透传头`（清掉后不再出现，下一次成功请求清除） |
| 5 | 任一写操作返回 403 | warn | 没有写权限 | `实例设置（技能 / MCP）只有写权限用户可修改。当前身份：<uid>` |

> 优先级 **0**（Electron 壳报告 sidecar `failed`，`§1.3-0`）属 v1.3：见 `docs/design/10_desktop_packaging.md` §1.3（它排在 1–5 之前）。
> 现状 `appsError` 分支删除（`/api/apps` 没了）。横幅出现时**页面照常渲染**（不要因为横幅阻断页面）。

### 1.4 路由表（`App.tsx`）

| 路径 | 组件 | 说明 |
|---|---|---|
| `/` | `<Navigate to="/projects" replace />` | 原 `/chat` 改为 `/projects` |
| `/projects` | `ProjectsPage` | 项目列表 |
| `/projects/:pid/chat` | `ChatPage` | 新会话（未建 session） |
| `/projects/:pid/chat/:sid` | `ChatPage` | 打开会话 |
| `/projects/:pid/docs` | `DocsPage` | 文档列表（未选文件） |
| `/projects/:pid/docs/:did` | `DocsPage` | 打开文档（`did` = 文件名，含 `.md`，`encodeURIComponent`） |
| `/projects/:pid/files` | `FilesPage` | 文件树（query `?path=` 选中文件，便于分享/刷新保留） |
| `/settings` | `SettingsPage` | tabs：技能 / MCP / 实例 |
| `*` | `NotFoundPage` | 「页面不存在」+ 返回 `/projects`（B/S 返回 `/chat`） |

**B/S 视图路由（`isBS === true` 时注册；同一份 `App.tsx` 按 `isBS` 分支）**

| 路径 | 组件 / 行为 | 说明 |
|---|---|---|
| `/` | `<Navigate to="/chat" replace />` | B/S 落地页 |
| `/chat` | `ChatPage`（`isBS`，无项目壳） | 新会话（未建 session） |
| `/chat/:sid` | `ChatPage` | 打开会话 |
| `/settings` | `SettingsPage` | 同形态 1 |
| `/projects`、`/projects/:pid`、`/projects/:pid/chat`、`/projects/:pid/docs`、`/projects/:pid/docs/:did`、`/projects/:pid/files` | `<Navigate to="/chat" replace />` | 旧路径/书签全部收敛 |
| `/projects/:pid/chat/:sid` | `<Navigate to="/chat/:sid" replace />` | 保留 sid |
| `*` | `NotFoundPage` | 按钮 `返回会话` → `/chat` |

> B/S 下不渲染 `ProjectLayout` / `ProjectTabs`；`isBS` 由 `App.tsx` 算一次（`D-7`）并下传，`ChatPage` 的 `useProject` 在 B/S 下必须是可选（见 §8 H10）。

**项目上下文 Provider（`hooks/useProjectContext.ts` 或 `components/ProjectLayout.tsx`）**：路由参数 `pid` → 拉 `GET /api/projects/{pid}` 与 `GET /api/sessions?projectId={pid}`；`404` → 渲染「项目不存在」空态（不跳转，避免与横幅打架）；`loading` → 项目头骨架。所有 `/projects/:pid/*` 共用此 Layout（项目头 + ProjectTabs + `<Outlet/>`）。

**ProjectTabs**（tabs 样式复用 `.btn-chip` 语法，新增 `.tabs`/`.tab`，激活项底部 2px `--brand` 下划线）：

| 顺序 | 文案 | 目标 | 激活条件 |
|---|---|---|---|
| 1 | 会话 | `/projects/:pid/chat`（保留当前 sid，没有则不带） | 路径以 `/chat` 开头 |
| 2 | 文档 | `/projects/:pid/docs` | `/docs` |
| 3 | 文件 | `/projects/:pid/files` | `/files` |

---

### 1.5 壳层原生菜单与对话框（v1.3，Electron）→ 已拆出

见 `docs/design/10_desktop_packaging.md` §1.5。

---

## 2. 页面设计

### 2.1 `/projects` 项目列表（新 `pages/ProjectsPage.tsx`）

**布局**
```
page-head：h1「项目」/ 副标题「每个项目有独立的会话、文档与文件」      [＋ 新建项目]（.btn .btn-primary）
卡片网格：repeat(auto-fill, minmax(280px, 1fr))，gap 16，max 3 列（≥1200 三列、768–1199 两列、≤767 一列）
```

**项目卡片**（`.project-card`，整卡可点 → `/projects/:pid/chat`）

| 元素 | 数据来源（docs/requirements/01_product_framework.md §3.7） | 约束 |
|---|---|---|
| 名称 | `project.name` | 16px / 600，1 行 ellipsis |
| 说明 | `project.description` | 13px `--muted`，2 行 line-clamp；空则显示 `未填写说明`（斜体 muted） |
| 更新时间 | `project.updatedAt`（无则 `updated_at`，按后端字段） | 12px `--muted`，相对时间 |
| 更多操作 | — | 右上角 `⋯` 按钮 → 下拉三项：`重命名`、`归档`/`取消归档`（issue #21，`PATCH archived`）、`删除`（点开不触发卡片跳转 `stopPropagation`） |
| 已归档标记 | `project.archivedAt`（issue #21） | 有值时名称旁显示 `已归档` 徽标（`.badge.badge-neutral`）；默认列表隐藏归档项目，头部 `显示已归档` 按钮（有归档项目时才出现）切换显示 |

**新建 / 重命名 Modal**（同一个组件，`Modal` + `Field`）
- `名称`：输入框，必填，trim 后 1–60 字，实时校验；表格外不做业务字段猜测。
- `说明`（可选，0–500 字，`<textarea rows=3>`）：hint 文案写死 `说明会写入项目上下文（AGENTS.md），智能体在会话中会读到`。
- 底部按钮：`取消`（ghost）/ `创建`（primary，提交中显示 `创建中…` 且 disabled）。
- 创建成功 → 关 Modal → `navigate(/projects/${pid}/chat)`（§3.6 流程 2）。

**删除确认 Modal**：标题 `删除项目「<name>」？`；正文 `项目下的会话、文档与文件都会被删除，不能恢复。`；按钮 `取消` / `删除`（`.btn-danger`），提交中 disabled。删除成功 → 回 `/projects` 并重拉列表。

**三态**

| 状态 | 表现 |
|---|---|
| loading | 3 个 `.project-card.skeleton` 占位（高 132px，脉冲动画，`prefers-reduced-motion` 下静态） |
| empty | `Empty`：「还没有项目」+ 一行 `创建项目后，可以在项目里聊天、写文档、看文件` + `新建项目` 按钮 |
| error | `Notice tone="error"` 在卡片区上方：`项目列表加载失败：<message>` + `重试` 按钮（`.btn-ghost .tiny`） |
| 无 uid / uid 非法 | 不请求接口；卡片区显示 `Empty`：「需要先带身份进入（见上方提示）」 |

---

### 2.2 `/projects/:pid/chat/:sid?`（形态 1）与 `/chat/:sid?`（B/S）会话（改 `pages/ChatPage.tsx`）

**布局（单列，D-11：无轨迹右栏）**
```
┌ messages-card（满宽）──────────────────────────────────────────────┐
│ panel-head：会话标题（可空→「新会话」）· 状态徽标                     │
│ messages（滚动区）：气泡 / thinking details / 空态 suggest-grid      │
│ composer（底部固定）                                                │
└────────────────────────────────────────────────────────────────────┘
```

**保留**：气泡、`▍` 流式光标、`thinking` details、`suggest-grid` 空会话建议、composer（Enter 发送 / Shift+Enter 换行、发送/停止）、SSE 帧解析、`runs` 轮数与「上一轮 …」状态文案、`run_error` 提示、停止/发送、会话标题。
**草稿持久化（issue #26）**：composer 输入内容按会话（`sid`）写入 `localStorage['murre.draft.<sid>']`（信封 `{at, text}`，`text` 上限 4KB 截断）；进入会话时初始化输入框为已存草稿；发送成功后清空并删除该键；写入时顺带清理同前缀超过 30 天的键；无 localStorage / 隐私模式抛错时静默降级为不持久化（不报错、不阻塞输入）。纯前端行为，不改后端与数据模型。
**删除**：`sessions-panel`（D-1）、`appId` prop 与 `createSession({appId})`、页头那句「输入问题 → Pi 规划 → 技能/MCP 调用 → 最终回答」（`ChatPage.tsx:456`）、**右栏 `trace-card`（调用轨迹 + 原始事件流）、`trace`/`rawEvents`/`traceOpen` 状态、`runToTrace()`/`renderTrace()`、各 SSE 分支的 `setTrace(...)`、`.trace-*` CSS**（D-11；SSE 订阅与 `messages` 处理逻辑不变）。

**两形态差异**

| 项 | 形态 1（`/projects/:pid/chat/:sid?`） | B/S（`/chat/:sid?`） |
|---|---|---|
| 外框 | 项目头 + ProjectTabs（§1.4） | 无项目头/tabs，页面满宽 |
| 会话列表数据源 | 侧栏 `GET /api/sessions?projectId=<pid>` | 侧栏 `GET /api/sessions`（无参，全部） |
| 空会话首次发送 | `POST /api/sessions {projectId: pid}` → `navigate(/projects/:pid/chat/:sid, {replace:true})` | `POST /api/sessions`（**不传 projectId**）→ `navigate(/chat/:sid, {replace:true})` |
| 回答下 `存为文档` 按钮 | 显示（§下表） | **不渲染**（D-9） |
| `suggest-grid` 文案 | `总结当前项目文档`、`帮我起草一份方案`、`列出这个项目的文件` | `帮我解释一个概念`、`帮我起草一段文案`、`把上面的结论整理成要点`（不含「项目/文件」字样） |
| 会话不存在 404 | 空态 `会话不存在`，按钮 `返回项目` → `/projects/:pid/chat` | 空态 `会话不存在`，按钮 `返回会话` → `/chat` |

**交互**

| 交互 | 规格 |
|---|---|
| 未选会话直接输入 | URL 无 `:sid` 时，首次发送按上表建会话（形态 1 用 `pid`，B/S 不传 `projectId`）→ 跳带 sid 的 URL → 立即 `POST /api/chat` |
| 回答「存为文档」 | **仅形态 1**。每条 assistant 消息（流结束且非流式中）底部操作行：`复制` + `存为文档`。点 `存为文档` 打开 Modal：`文档名` 输入（默认 `<会话标题或「新文档」>-<YYYYMMDD-HHmm>.md`，自动补 `.md`，校验规则同 §2.3）→ 提交 `POST /api/projects/{pid}/docs`（body：name + content=该条回答 markdown 原文）。成功后消息下方按钮变为 `已存为文档 · 打开`（链接 → `/projects/:pid/docs/<name>`）。失败留在 Modal 内 `Field error` |
| 回答「从此分支」（issue #28，两形态通用） | 每条**已落库**的 assistant 历史消息（id 形如 `h_<seq>`，即非本轮流式中的消息）底部操作行 `复制` 右侧显示 `从此分支`（title 提示「从这条消息开始分支一个新会话」）。点击 → `POST /api/sessions/{sid}/fork` body `{upToSeq: <该消息 seq>}` → 201 后 `navigate` 到新会话（形态 1 `/projects/:pid/chat/<新sid>`、B/S `/chat/<新sid>`，**不 replace**，源会话仍可从侧栏返回）并刷新侧栏列表。分支中按钮文字变 `分支中…` 且全部 `从此分支` 禁用（防重复提交）；失败在 `.bubble-error` 行内提示（含错误文案）。**只复制 `seq <= upToSeq` 的消息**（该条消息本身含在内），新会话标题为 `源标题 · 分支`（源标题空则 `新会话 · 分支`），归属同项目；**pi 运行时上下文不继承**（新会话首条消息由 pi 以新 `--session-id` 重建，模型「失忆」是预期行为，契约注记见 `docs/specs/03_data_and_api_contract.md` §2）；流式中的消息（`a_` 前缀 id、无 seq）不显示该按钮 |
| 会话「复制到…」（issue #39，两形态通用） | 侧栏会话行 hover 出 `⇥` 按钮（`.session-copy`，置顶 `📌` 左侧）。点击 → Modal「复制「<标题>」到…」：项目选择列表（复用侧栏 `projects`，**不做搜索过滤**；与源会话相同的项目 `disabled` 并提示「目标项目不能与源会话相同」；归档项目带「已归档」标记仍可选）。选中项目 → `POST /api/sessions/{sid}/fork` body `{upToSeq: <会话当前消息数>, projectId}` → 201 后刷新侧栏列表（副本出现在目标项目分组，标题沿用源标题、无「 · 分支」后缀），`Notice tone="ok"` 轻量成功提示（`useFlash`，2.5s 自动消失）；失败在 Modal 内 `.bubble-error` 行内提示含错误码（如「目标项目与源会话相同（BAD_REQUEST）」）；Modal 不自动关闭、可取消。**只复制已落库消息**（与 fork 语义一致），源会话不变；pi 运行时上下文不继承（同「从此分支」注记） |
| 会话重置（issue #44，两形态通用） | 侧栏会话行 hover 出 `↻` 按钮（`.session-reset`，置顶 `📌` 与重命名 `✎` 之间）。点击 → 确认 Modal「重置会话？」：文案说明「将清空该会话的全部历史消息，并重置 Pi 运行时上下文，不能恢复。会话本身保留（id 与项目归属不变）」。取消 → 关闭弹窗且**不发请求**；确认 → `POST /api/sessions/{sid}/reset` body `{}` → 200 后关闭弹窗、重拉侧栏列表（该会话 `lastMessagePreview` 消失），`Notice tone="ok"` 轻量成功提示（`useFlash`「已重置会话」，2.5s 自动消失）。**重置的正是当前打开会话时**：聊天区消息/runs/分页状态同步清空并重拉 detail，避免「重置了但界面没变」。会话 busy 时后端拒绝（409 `SESSION_BUSY`）：错误走侧栏横幅链路（`operationErrorText`，含错误码），**不弹成功反馈**、消息区不变 |
| 加载更早消息（issue #34，两形态通用） | 长会话首屏只取最近 **50** 条消息：`GET /api/sessions/{sid}/detail?limit=50`（不传 = 全量，向后兼容；分页时响应带 `page:{hasMore,total}`）。消息区顶部出现 `加载更早消息` 按钮（`.load-earlier`），点击 → `GET /api/sessions/{sid}/detail?limit=50&beforeSeq=<当前最早历史消息 seq>` → 200 后把更早消息**插入顶部**，并用锚点元素恢复滚动位置（视口不跳动）；`page.hasMore=false` 后按钮消失；流式中新消息仍追加在底部（历史消息 id `h_<seq>` 与流式 id 不冲突，按 id 去重防御并发）；无库模式（`db=None`）内存会话同语义分页。`runs`/`events` 时间轴始终全量返回，不随页裁剪（契约见 `docs/specs/03_data_and_api_contract.md` v2.1） |
| 会话标题 | 侧栏项由会话列表接口返回的 `title`（空则 `未命名会话`） |
| 导出 Markdown | 会话存在时 `panel-head` 右侧显示 `导出 Markdown` 按钮（流式输出中禁用）。点击 → `GET /api/sessions/{sid}/messages`（已按 seq 排序、已脱敏）→ 前端拼 Markdown（`# 标题` + 导出时间/会话 ID 元信息行 + 每条消息 `## 用户/Pi（时间）` + 内容用比自身更长的反引号围栏包裹，内容自带围栏不破坏格式）→ Blob 下载；文件名 = 标题清理非法字符（`[\\/:*?"<>|]` 与空白 → `-`，空则 `会话`，上限 80 字符）+ `.md`（`format.ts exportFileName`）。空会话导出为仅含标题与元信息头的文件，不报错；失败在 `.bubble-error` 行内提示。两形态一致（issue #13；契约注记见 `docs/specs/03_data_and_api_contract.md` §2） |
| 错误 | 流中断：消息气泡下方 `.bubble-error` 一行 `消息发送失败：<message>` + `重试`；401 → 全局横幅 §1.3-4 |

**三态**

| 状态 | 表现 |
|---|---|
| loading（打开 `:sid`） | 消息区 3 条 `.bubble.skeleton` 占位；composer 可用（不禁用） |
| empty（无会话，无消息） | 居中 `Empty`：标题 `开始第一轮对话` + `suggest-grid`（按上表形态取 3 条）；不出现任何业务系统字眼 |
| 不存在（项目/会话 404） | 整页空态：标题 `会话不存在`，正文 `它可能已被删除，或不属于当前用户。`，按钮见上表 |
| 项目 404（仅形态 1） | 标题 `项目不存在` + `返回项目列表` |

**未发身份**（gateway 无 uid）：composer 禁用，placeholder 改 `需要先带身份进入（见顶部提示）`；不发请求。

---

### 2.3 `/projects/:pid/docs/:did?` 文档（新 `pages/DocsPage.tsx`；**仅形态 1**，B/S 访问重定向 `/chat`）

**布局（两栏，flex 横向，页面不整页滚动，两栏各自滚）**
```
┌ doc-list 240px ──────────┬ doc-editor flex:1 ──────────────────────────┐
│ [+ 新建文档]              │ 工具条：文件名（可编辑=重命名? 否）· 状态徽标 │
│ · 文档 A.md   [active]    │        [编辑|预览] 切换   [删除]              │
│ · 文档 B.md               │                                              │
│ （空态提示）               │ textarea（编辑） / Markdown 渲染（预览）     │
└──────────────────────────┴──────────────────────────────────────────────┘
```

| 区域 | 规格 |
|---|---|
| 列表项 | 文件名（1 行 ellipsis，去扩展名后作为显示名，hover `title` 全名）+ 没有第二行（列表 API 不保证返回 mtime，不猜）；点击 → `/projects/:pid/docs/<encodeURIComponent(name)>`。当前项 `.session-item.active` 样式复用 |
| 新建文档 | 点 `+ 新建文档` → Modal：`文件名` 输入（默认 `新文档.md`）；校验：trim 后 1–80 字符，允许中文/字母数字/`-_.`，自动补 `.md`，拒绝 `/ \ ..` 与以 `.` 开头；`POST /api/projects/{pid}/docs` → 跳该文档 |
| 工具条 | 左：文件名 + 状态徽标（`已保存` ok / `未保存` warn / `保存中…` neutral）。右：`编辑 / 预览` 分段切换（`.btn-chip` 两枚）、`导出 Markdown`（`.btn-chip`，issue #42：把当前文档原始 Markdown 经 Blob 下载为 `<文档名>.md`，文件名 = `format.ts docExportFileName`（已含 `.md` 不重复追加）；读取中/读取失败禁用；空文档导出为空内容文件不报错；不新增端点）、`删除`（`.btn-ghost.danger`） |
| 编辑器 | `<textarea class="doc-textarea">`，mono，字号 13，行高 1.6，`min-height: 100%`，自动纵向滚动；**不改** Markdown 原始文本 |
| 预览 | `Markdown` 组件（`react-markdown` + `remark-gfm`，复用 `components/Markdown.tsx`），最大宽 760 居中 |
| 保存 | 显式 `保存` 按钮（primary，放在工具条右，仅编辑模式且在未保存时可用）+ `Cmd/Ctrl+S`；`PUT /api/projects/{pid}/docs/{name}`（body：content）。成功 → 徽标变 `已保存`（1.5s 后不变灰，保持 ok 直到下次编辑） |
| 未保存保护 | `dirty` 时切文档、点 tabs、离开路由前 `window.confirm('有未保存的修改，确定离开？')`；`beforeunload` 同步挂 |
| 删除 | 二次确认 Modal → `DELETE /api/projects/{pid}/docs/{name}` → 跳 `/projects/:pid/docs` |
| 默认视图 | 进入有内容的文档 = 预览；点 `编辑` 切编辑。**不改**：编辑/预览是互斥 tab，不做双栏预览（少一个组件） |

**三态**

| 状态 | 表现 |
|---|---|
| loading | 列表 4 条 `.skeleton` 行；编辑器区 `Spinner label="读取文档…"` 行内居中（不遮全屏） |
| empty（无文档） | 列表区 `Empty`（小号）：`还没有文档`；右侧空态：`新建文档` 按钮 + 说明 `也可以先在会话里聊天，回答下方点「存为文档」` |
| error | 列表/读取失败：内容区 `Notice tone="error"` + `重试`；保存失败：工具条下方红色一行 `保存失败：<message>`，`未保存` 保持 |
| 404（文件被删 / 不属于本项目） | 内容区 `Empty`：`文档不存在` + `返回文档列表`；列表仍是当前项目真实内容 |
| 名称非法 / 路径非法（400/403） | Modal 内 `Field error`：`文件名只能包含中文、字母、数字与 - _ .，最长 80 字`；后端 400/403 原文展示在 Modal 底部一行 |

---

### 2.4 `/projects/:pid/files` 文件（新 `pages/FilesPage.tsx`，只读 + 上传；**仅形态 1**，B/S 访问重定向 `/chat`）

**布局（两栏，结构同 DocsPage 但右栏是只读预览）**
```
┌ file-tree 260px ─────────┬ file-viewer flex:1 ────────────────────────────┐
│ 只读徽标 Badge + [上传]   │ 路径面包屑（.mono）  [只读]                    │
│ ▾ docs/                  │ ────────────────────────────────────────────── │
│   a.md  b.md             │ 文本：pre.mono（md → Markdown 渲染）            │
│ ▾ src/                   │ 不支持：Empty「不支持预览（<size>）」            │
│   main.py                │ 未选中：Empty「从左侧选择一个文件」             │
└──────────────────────────┴────────────────────────────────────────────────┘
```

| 项 | 规格 |
|---|---|
| 数据 | `GET /api/projects/{pid}/files` → 树（目录 + 文件，含 `path`）；选中文件 `GET /api/projects/{pid}/file?path=<path>`（URL 编码） |
| 树节点 | 目录：`▾/▸` + 名字，默认全部展开（P0 项目文件少；省折叠状态管理）；文件：图标 + 名字；**以 `.` 开头的条目默认隐藏**（页脚小字：`隐藏了 . 开头的文件`） |
| 过滤（issue #49） | 树面板头行下方加可清空过滤输入框（`type="search"`，自带清空按钮）：输入后按名称/路径子串过滤文件树（大小写不敏感），仅保留含有命中文件的目录（无命中后代的目录隐藏，`.` 开头条目仍隐藏）；无命中时树区域显示 `没有匹配的文件`；清空后恢复完整树；过滤不影响当前选中文件的预览区与上传入口；≤767 宽树隐藏、走顶部下拉，过滤不涉及 |
| 只读声明 | 顶部 `Badge tone="neutral"` `只读`，页脚一行 12px muted：`代码文件编辑在 P1（编程模式）开放；文档请在「文档」里编辑` |
| 上传（issue #16） | 树面板头行 `上传` 按钮（`btn btn-ghost tiny`）→ 隐藏 `<input type="file" multiple>`；选择文件后立即逐个 `POST /api/projects/{pid}/files/upload`（multipart，`path` 传当前选中文件所在目录，未选中传空 = 项目根）；上传中按钮 `disabled` + `Spinner`；成功 → `loadTree()` 刷新 + 顶部 `Notice tone="ok"`（含文件名与大小，8s 后自动消失）；单个失败 → `Notice tone="error"`（文件名 + 后端 message），不中断其余文件；>2MB 在前端先拦（`PAYLOAD_TOO_LARGE` 文案），后端 413 兜底 |
| 跳到文档 | 树里 `docs/*.md` 项 hover 出现 `在文档中打开` 链接 → `/projects/:pid/docs/<name>` |
| 预览判定 | ① `.md` → Markdown 渲染；② 其它文本（后端按 UTF-8 可解码判断，或按扩展名白名单 `txt json yaml yml js ts tsx py sh css html log`）→ `<pre class="file-pre mono">`；③ 二进制或 > 512KB → `Empty`：`不支持预览（<KB>）`，不给下载按钮（P0 不做下载） |
| 选中态 | URL query `?path=` 为准（刷新/分享保留） |

**三态**

| 状态 | 表现 |
|---|---|
| loading | 树 5 条 `.skeleton` 行；预览区 `Spinner label="读取文件…"` |
| empty | 空项目（只有 `AGENTS.md` + `docs/` 时不算空）：树正常显示；预览区 `Empty` `从左侧选择一个文件` |
| error | 树失败：`Notice error` + `重试`；单文件失败：预览区 `Notice error`（`文件读取失败：<message>`）；路径越界（400/403）：预览区 `Notice error` 标题 `路径非法`，正文 `只能读取当前项目目录内的文件`，不展示原始 path 拼接 |
| upload error | 上传失败（413/400/网络）：树面板头行下方 `Notice error`（`上传失败：<文件名>：<message>`），可点 × 关闭；上传成功不弹 error |
| 404 | 预览区 `Empty`：`文件不存在` + `返回文件列表`（清 `?path=`） |

---

### 2.5 `/settings` 实例设置（新 `pages/SettingsPage.tsx`，包住现有 SkillsPage / McpPage；两形态相同）

**布局**
```
page-head：h1「设置」/ 副标题「技能、MCP、模型供应商与实例信息属于整个实例；只有写权限用户可修改」
tabs：技能 | MCP | 模型供应商 | 实例信息
tab 内容：
  技能 → SkillsPage 现有卡片区（去掉其页头与独立滚动容器，作为嵌入）
  MCP  → McpPage 现有卡片区（同上）
  模型供应商 → ModelProvidersPanel（见 `docs/design/09_model_providers.md` §2.5.1）
  实例信息 → 只读卡片：模型 provider/id、Pi 版本、身份模式（local/gateway + hmac 开/关）、存储 schema、技能计数、MCP 计数（全部来自 /api/health）；底部 `.mono` 显示 API 前缀
```

| 项 | 规格 |
|---|---|
| tab 状态 | 存 `localStorage['murre.settingsTab']`（`'skills'\|'mcp'\|'providers'\|'instance'`，默认 `skills`；旧值 `'mcp'`/`'instance'` 照旧认） |
| 只读身份 | `/api/health` 已有 `auth.canWrite: boolean`（`health.py:102`）；为 `false` 时顶部 `Notice tone="info"`：`当前身份（<uid>）只读：技能、MCP 与模型供应商的修改仅限写权限用户`；所有写按钮（新建/编辑/启停/删除/重连/设为默认）`disabled` + `title="需要写权限"`。**若后端未提供该字段**：不预判，点击后按 403 处理（横幅 §1.3-5），不猜用户清单 |
| 403 | 写操作返回 403 → 全局横幅 §1.3-5 + 操作弹窗/表单内一行红字，不丢当前输入 |
| 401 | 同 §1.3-4 |

**三态**：loading = 卡片区 `.skeleton` 2 块；empty = 技能/MCP 无数据时沿用现有 `Empty` 文案；error = 沿用现有错误块（SkillsPage/McpPage 已有），嵌入时保留其重试按钮。

---

### 2.5.1 「模型供应商」tab（v1.2）→ 已拆出

见 `docs/design/09_model_providers.md` §2.5.1。

### 2.5.2 「新增 / 编辑供应商」表单（v1.2）→ 已拆出

见 `docs/design/09_model_providers.md` §2.5.2。

### 2.5.3 「实例信息」的「关于」分组与工作区行（v1.3）→ 已拆出

见 `docs/design/10_desktop_packaging.md` §2.5.3。

---

### 2.6 NotFound（`pages/NotFoundPage.tsx`）

`Empty` 居中：`页面不存在` + `这个地址没有对应的页面` + 按钮 `返回项目列表`（`/projects`；B/S 为 `返回会话` → `/chat`）。用于 `*` 路由与 `/projects/:pid/terminal`。

> `/projects` 项目列表页（§2.1）**仅形态 1 可达**；B/S 下该路径重定向 `/chat`（§1.4）。

### 2.7 首次运行引导（v1.3）→ 已拆出

见 `docs/design/10_desktop_packaging.md` §2.7。

---

## 3. 组件清单与落点（给 Forge）

> 约束：**零新依赖**（不装 antd/tailwind/图标库）；状态用现有 `useState/useEffect`；请求走 `api.ts` 的 `request<T>`；样式加在 `styles.css` 末尾新段，不改 `:root` 已有变量名。

### 3.1 新增 / 修改文件

| 文件 | 动作 | 内容 |
|---|---|---|
| `frontend/src/types.ts` | 改 | 删 `AppItem`；`SessionInfo.appId` → `projectId: string`；加 `ProjectItem { id: string; name: string; description?: string; createdAt?: string; updatedAt?: string }`、`ProjectFileNode`（`path`、`name`、`kind: 'dir' \| 'file'`、`size?: number`、`children?: ProjectFileNode[]`）、`DocItem { name: string }`；`Health.auth` 加可选 `canWrite?: boolean` |
| `frontend/src/api.ts` | 改 | 删 `listApps`；`listSessions(projectId?)` → `GET /sessions?projectId=`；`createSession({projectId, title?, clientId?})`；加 `listProjects/createProject/getProject/patchProject/deleteProject/listProjectFiles/readProjectFile/listDocs/readDoc/createDoc/putDoc/deleteDoc`（路径严格按 docs/requirements/01_product_framework.md §3.7） |
| `frontend/src/App.tsx` | 改 | 新 shell：品牌、身份块、项目选择器、会话列表、底部导航、横幅（§1.3）、新路由表（§1.4）；删除 apps 相关全部状态与 `listApps` effect。可拆出 `components/Sidebar.tsx`（>150 行时拆） |
| `frontend/src/components/ProjectLayout.tsx` | 新 | 读 `:pid`，拉 project + sessions，提供 Context（`{project, sessions, reloadSessions, reloadProject}`），渲染项目头 + `ProjectTabs` + `<Outlet/>` |
| `frontend/src/components/ProjectTabs.tsx` | 新 | `Tabs { pid: string; active: 'chat' \| 'docs' \| 'files' }` |
| `frontend/src/pages/ProjectsPage.tsx` | 新 | §2.1 |
| `frontend/src/pages/ChatPage.tsx` | 改 | §2.2：去 sessions-panel / appId / 页头；加「存为文档」；`useParams` 取 `pid`/`sid` |
| `frontend/src/pages/DocsPage.tsx` | 新 | §2.3 |
| `frontend/src/pages/FilesPage.tsx` | 新 | §2.4 |
| `frontend/src/pages/SettingsPage.tsx` | 新 | §2.5；`SkillsPage`/`McpPage` 改成可嵌入（删自身 `page-head`，接受 `readOnly?: boolean`） |
| `frontend/src/pages/NotFoundPage.tsx` | 新 | §2.6 |
| `frontend/src/components/icons.tsx` | 改 | 加 5 个 16px stroke 图标：`FolderIcon`、`DocIcon`、`FileIcon`、`SettingsIcon`、`SwitchIcon`（同现有 `currentColor` + `strokeWidth 1.8` 风格） |
| `frontend/src/components/ui.tsx` | 改 | 加 `Skeleton { width?: string; height?: string; radius?: string }`（`.skeleton` 块）；其余不动 |
| `frontend/src/styles.css` | 改 | 新段：`.tabs/.tab`、`.project-grid/.project-card`、`.doc-list/.doc-editor/.doc-textarea`、`.file-tree/.file-viewer/.file-pre`、`.skeleton`、`.bubble-error/.bubble-actions`、`.sidebar-identity/.sidebar-sessions`；改段：`.sidebar`（固定 248，内滚动分区）、`.app-picker`→ 沿用类名只换文案。头注释与 `package.json` 的 `description` 里的「Demo」字样一并去掉 |

### 3.1b v1.1 布局与交互调整 · 文件级 delta（Forge 按此施工，覆盖前表对应行）

| 文件 | 动作 | 改动 |
|---|---|---|
| `frontend/src/App.tsx` | 改 | ① `isBS = health?.auth?.mode === 'gateway'` 算一次，经 context（`AppCtx.isBS`）下传；② 侧栏折叠 `collapsed` 初始读 `localStorage['murre.sidebarCollapsed'] === '1'`，切换时写回，并传给 `<aside className={"sidebar" + (collapsed ? " collapsed" : "")}>`；`<768` 时不渲染折叠按钮（用现有 `matchMedia('(max-width: 767px)')` 或 window resize）；③ 合并「当前项目」块与会话块为一个 `.session-panel`：头行（形态 1：项目 `<select>` + `+ 新会话`；B/S：`会话` + `+ 新会话`），主体会话列表；项目下拉不再有「全部项目」项；④ `newSession()` 全局化：去掉 `if (!pid) return`，目标项目按 D-10 解析（形态 1：`pid` → `localStorage['murre.lastProjectId']`（仍在 `projects` 清单内）→ 无（不传 `projectId`）；B/S：不传）；成功后形态 1 跳 `/projects/<pid>/chat/<sid>`、B/S 跳 `/chat/<sid>`；⑤ 选中项目时写 `murre.lastProjectId`；⑥ B/S 路由分支（§1.4）与旧路径重定向；⑦ B/S 隐藏项目下拉、底部「项目」导航、项目头/tabs（不渲染 `ProjectLayout`）；⑧ B/S `listSessions()` 无参、监听 `sid` 变化重拉；⑨ 把 `isBS` 传给 `ChatPage` |
| `frontend/src/components/Sidebar.tsx` | 新（可选） | `App.tsx` 侧栏超 150 行时抽出；props 见 §3.2 Sidebar。折叠态分支在此渲染 |
| `frontend/src/components/ProjectLayout.tsx` | 改 | 不再承载会话列表（列表归侧栏）；B/S 下不引用（路由分支已绕开） |
| `frontend/src/components/ProjectTabs.tsx` | 不变 | 仅形态 1 渲染 |
| `frontend/src/pages/ChatPage.tsx` | 改 | ① 删右栏 `trace-card`、`trace`/`rawEvents`/`traceOpen`、`runToTrace`、`renderTrace`、各 `setTrace(...)`、`.trace-*` 相关 JSX；② `agent-shell` 单列；③ 新 prop `isBS: boolean`：`存为文档` 仅 `!isBS` 渲染，空态 `suggest-grid` 按 §2.2 两套文案，首次发送 `createSession` 按形态传/不传 `projectId`；④ `useProject()` 改为可选（B/S 无 Provider 时不抛错，`pid` 从 `params` 取或 `null`）；⑤ 404 空态按钮按形态取 |
| `frontend/src/types.ts` | 改 | 删 `TraceEntry` 及仅轨迹使用的类型（若无其他引用） |
| `frontend/src/styles.css` | 改 | 删 `.trace-*` 整段、`.agent-shell` 两列改单列、清理 `@media` 里 `.trace-card`/`.trace-toggle` 规则；新增 `.sidebar.collapsed`、`.sidebar-toggle`、`.session-panel` / `.session-panel-head`（见 §3.3） |
| `frontend/src/icons.tsx` 等 | 改 | 新增 `SidebarCollapseIcon`（`‹`/`›` 或 panel 图标）、`ChatIcon`（折叠态「会话」）；复用现有 `FolderIcon/DocIcon/FileIcon/SettingsIcon/PlusIcon` |
| `frontend/src/api.ts` | 不改 | `listSessions(projectId?)`、`createSession({projectId?})` 已够用 |
| 后端 / 脚本 / 契约 / `openapi` | 不改 | 方案 §四：无端点/字段变化（`03` 补语义注记） |

### 3.1c v1.2 模型供应商 · 文件级 delta → 已拆出

见 `docs/design/09_model_providers.md` §3.1c。

### 3.1d v1.3 Desktop 第一期 · 前端文件级 delta → 已拆出

见 `docs/design/10_desktop_packaging.md` §3.1d。

### 3.2 组件属性表

**ProjectTabs**

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `pid` | `string` | — | 是 | 路由参数 |
| `active` | `'chat' \| 'docs' \| 'files'` | — | 是 | 当前高亮项 |
| `sid` | `string \| null` | `null` | 否 | 在 chat 页时带上，切回会话不丢当前会话 |

**ProjectCard**

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `project` | `ProjectItem` | — | 是 | 卡片数据 |
| `onOpen` | `() => void` | — | 是 | 点卡片 |
| `onRename` | `() => void` | — | 是 | 更多菜单「重命名」 |
| `onDelete` | `() => void` | — | 是 | 更多菜单「删除」 |

**ProjectFormModal**

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `open` | `boolean` | — | 是 | 是否显示 |
| `mode` | `'create' \| 'edit'` | `'create'` | 否 | 决定标题与按钮文案 |
| `initial` | `{ name: string; description?: string }` | `{ name: '' }` | 否 | 编辑时回填 |
| `submitting` | `boolean` | `false` | 否 | 提交中禁用按钮 |
| `error` | `string \| null` | `null` | 否 | 服务端错误一行 |
| `onSubmit` | `(v: { name: string; description: string }) => void` | — | 是 | 已 trim 的合法值 |
| `onClose` | `() => void` | — | 是 | 取消/关闭 |

**ConfirmModal**

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `open` | `boolean` | — | 是 | 是否显示 |
| `title` | `string` | — | 是 | 如 `删除项目「报销制度」？` |
| `body` | `string` | — | 是 | 后果说明 |
| `danger` | `boolean` | `true` | 否 | 确认按钮是否 `.btn-danger` |
| `submitting` | `boolean` | `false` | 否 | 提交中禁用 |
| `onConfirm` | `() => void` | — | 是 | 确认 |
| `onCancel` | `() => void` | — | 是 | 取消 |

**SwitchUserModal**

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `open` | `boolean` | — | 是 | 是否显示 |
| `currentUid` | `string \| null` | — | 是 | 当前身份，用于提示 |
| `onClose` | `() => void` | — | 是 | 关闭 |

**Skeleton**

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `width` | `string` | `'100%'` | 否 | CSS 宽度 |
| `height` | `string` | `'14px'` | 否 | CSS 高度 |
| `radius` | `string` | `'var(--radius-sm)'` | 否 | 圆角 |

**DocList**（DocsPage 内，可不单独抽文件）

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `pid` | `string` | — | 是 | 项目 id |
| `items` | `DocItem[]` | — | 是 | 文档列表 |
| `active` | `string \| null` | `null` | 否 | 当前文件名 |
| `loading` | `boolean` | `false` | 否 | 骨架态 |
| `onSelect` | `(name: string) => void` | — | 是 | 打开文档 |
| `onCreate` | `() => void` | — | 是 | 新建文档 |

**FileTree**

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `nodes` | `ProjectFileNode[]` | — | 是 | 树根 |
| `activePath` | `string \| null` | `null` | 否 | 当前选中路径 |
| `loading` | `boolean` | `false` | 否 | 骨架态 |
| `onSelect` | `(path: string) => void` | — | 是 | 选中文件 |

**Sidebar**（v1.1；放 `components/Sidebar.tsx` 或 `App.tsx` 内联）

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `isBS` | `boolean` | — | 是 | B/S 视图（`auth.mode === 'gateway'`） |
| `collapsed` | `boolean` | — | 是 | 折叠态（56px 图标轨） |
| `onToggleCollapsed` | `() => void` | — | 是 | 折叠/展开按钮 |
| `uid` | `string \| null` | — | 是 | 当前身份；`null` = 未带身份（红字） |
| `localMode` | `boolean` | `false` | 否 | 形态 1（`local`）→ 不显示「切换」 |
| `mobileDrawer` | `boolean` | `false` | 否 | `<768px` 抽屉态：不渲染折叠按钮，`onCloseNav` 生效 |
| `navOpen` | `boolean` | `false` | 否 | 抽屉是否打开（`mobileDrawer` 时） |
| `onCloseNav` | `() => void` | — | 否 | 点遮罩/选项目后关抽屉 |
| `projects` | `ProjectItem[]` | `[]` | 否 | 形态 1 项目下拉数据（`updatedAt` 倒序） |
| `projectsLoading` | `boolean` | `false` | 否 | 下拉骨架/禁用 |
| `projectsError` | `string \| null` | `null` | 否 | 下拉 `加载失败` + 重试 |
| `onReloadProjects` | `() => void` | — | 否 | 重试项目清单 |
| `pid` | `string \| null` | `null` | 否 | 当前项目（URL `pid`，形态 1） |
| `onSelectProject` | `(pid: string) => void` | — | 否 | 选项目（形态 1 必填） |
| `sessions` | `SessionInfo[]` | `[]` | 是 | 会话历史（形态 1 已按 pid 过滤；B/S 全部） |
| `sessionsLoading` | `boolean` | `false` | 否 | 列表骨架 3 行 |
| `activeSid` | `string \| null` | `null` | 否 | 高亮项 |
| `sessionQuery` | `string` | `''` | 是 | 侧栏会话搜索词（issue #15）；受控，`''` = 不过滤；同时传给会话行做命中词高亮（issue #36） |
| `onSessionQueryChange` | `(q: string) => void` | — | 是 | 搜索词变化（App 层防抖 250ms 后带 `q` 重拉 `GET /api/sessions`） |
| `creatingSession` | `boolean` | `false` | 否 | `+ 新会话` 进行中（禁用） |
| `canCreateSession` | `boolean` | `true` | 否 | `!canRequest` 时为 `false` |
| `newSessionError` | `string \| null` | `null` | 否 | 头行下方行内红字 |
| `onNewSession` | `() => void` | — | 是 | 全局新会话 |
| `onOpenSession` | `(sid: string) => void` | — | 是 | 点会话项 |
| `onDeleteSession` | `(sid: string) => void` | — | 是 | 删除会话（调用方做二次确认） |
| `onResetSession` | `(sid: string) => void` | — | 否 | issue #44：会话重置（不传 = 不渲染 `↻` 按钮）；点击后弹确认 Modal（复用删除会话模式），确认后调 `POST /api/sessions/{sid}/reset`，busy（409）错误走横幅链路 |
| `onPinSession` | `(sid: string, pinned: boolean) => Promise<void>` | — | 否 | issue #24：会话置顶/取消置顶（不传 = 不渲染 `📌` 按钮） |
| `onCopySession` | `(sid: string, projectId: string) => Promise<void>` | — | 否 | issue #39：复制会话到另一项目（不传 = 不渲染 `⇥` 按钮）；点击后弹项目选择 Modal（复用 `projects`，与源项目相同项 `disabled`），选中调 `POST /api/sessions/{sid}/fork {upToSeq, projectId}`，失败在 Modal 内行内提示含错误码 |
| `onSwitchUser` | `() => void` | — | 是 | 打开切换用户 Modal |
| `defaultProjectId` | `string \| null` | `null` | 否 | issue #21：默认项目「未归类」id；其归档按钮 `disabled` |
| `onArchiveProject` | `(pid: string, archived: boolean) => void` | — | 否 | issue #21：项目行归档/取消归档（不传 = 不渲染归档按钮） |
| `archiveError` | `string \| null` | `null` | 否 | issue #21：归档失败行内红字（如默认项目拒绝） |
| `showArchivedProjects` | `boolean` | `false` | 否 | issue #21：「显示已归档」开启时归档项目也列出 |
| `onToggleShowArchived` | `() => void` | — | 否 | issue #21：切换「显示已归档」（仅当存在归档项目时渲染按钮） |

**ChatPage（v1.1 prop delta）**

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `isBS` | `boolean` | — | 是 | 由 `App.tsx` 传入；控制「存为文档」、`suggest-grid` 文案、建会话是否传 `projectId` |
| `canSaveAsDoc` | `boolean` | `!isBS` | 否 | 形态 1 为 `true`；B/S 为 `false`（不渲染按钮） |

**v1.2 组件（ModelProvidersPanel / ProviderCard / ProviderFormModal）** → 见 `docs/design/09_model_providers.md` §3.2

**v1.3 组件（OnboardingModal / AboutBlock）** → 见 `docs/design/10_desktop_packaging.md` §3.2

### 3.3 新增 CSS 类（只列类名与关键值，颜色全部用现有变量）

| 类 | 关键样式 |
|---|---|
| `.tabs` / `.tab` | `display:flex; gap:4px; border-bottom:1px solid var(--line)`；`.tab{height:34px;padding:0 10px;border-bottom:2px solid transparent;color:var(--muted)}`；`.tab.active{color:var(--text);border-bottom-color:var(--brand)}` |
| `.project-grid` | `display:grid; grid-template-columns:repeat(auto-fill,minmax(280px,1fr)); gap:16px` |
| `.project-card` | 复用 `.sessions-panel` 的 panel 写法：`background:var(--panel); border:1px solid var(--line); border-radius:var(--radius); padding:14px 16px; cursor:pointer`；hover `border-color: rgba(79,125,255,.42)` |
| `.doc-list` / `.file-tree` | `width:240px` / `260px`；`flex:0 0 auto; border-right:1px solid var(--line); overflow-y:auto` |
| `.doc-editor` | `flex:1; min-width:0; display:flex; flex-direction:column` |
| `.doc-textarea` | `flex:1; resize:none; border:0; background:var(--panel); color:var(--text); font-family:var(--mono); font-size:13px; line-height:1.6; padding:16px 20px` |
| `.file-pre` | `.mono; font-size:12.5px; line-height:1.6; white-space:pre-wrap; word-break:break-word; padding:16px 20px` |
| `.skeleton` | `background:linear-gradient(90deg,var(--panel-2),var(--panel-3),var(--panel-2)); background-size:200% 100%; animation:sk 1.2s linear infinite; border-radius:inherit`；`@media (prefers-reduced-motion: reduce){ animation:none }` |
| `.sidebar-identity` / `.sidebar-sessions` | `sidebar` 内 `overflow-y:auto` 的分区；`min-height:0` 保证会话列表可滚 |
| `.bubble-actions` / `.bubble-error` | 12px muted 行内按钮；错误 `color:var(--error)` |
| `.sidebar.collapsed`（v1.1） | `width:56px; padding:10px 6px`；子项 `justify-content:center`；文字节点不渲染；`overflow-x:hidden`；折叠按钮 `aria-expanded="false"` |
| `.sidebar-toggle`（v1.1） | `width:28px;height:28px;border-radius:var(--radius-sm);background:transparent;color:var(--muted)`；hover `background:var(--panel-2);color:var(--text)`；`margin-left:auto`（品牌行右端） |
| `.session-panel` / `.session-panel-head`（v1.1） | 面板复用 `.sessions-panel` 的 panel 写法；头行 `display:flex; align-items:center; gap:8px; padding:8px 10px; border-bottom:1px solid var(--line)`；项目 `<select>` `flex:1; min-width:0`（沿用 `.app-picker select`）；`+ 新会话` `.btn .btn-primary .tiny` `flex:0 0 auto`；`newSessionError` 行 `padding:6px 10px; font-size:12px; color:var(--error)` |
| 删（v1.1） | `.trace-card` `.trace-toggle` `.trace-list` `.trace-item` `.trace-head` `.trace-desc` `.trace-detail` `.raw-events` `.raw-list` `.raw-row` 整段；`.agent-shell` 由两列改单列（`display:flex`，唯一子项 `messages-card` `flex:1; min-width:0`） |

> v1.2/v1.3 的 CSS 类（`.preset-*`、`.provider-*`、`.test-state`、`.model-*`、`.onboarding-note`、`.about-*`、`.notice-action`）见 `docs/design/09_model_providers.md` §3.3 与 `docs/design/10_desktop_packaging.md` §3.3。

---

## 4. 视觉与响应式规范

### 4.1 Design Token（不改名，仅约定用法）

| 语义 | Token | 用法 |
|---|---|---|
| 页面底色 | `--bg` | 仅 `body`；卡片一律 `--panel` |
| 卡片/面板 | `--panel` / `--panel-2` / `--panel-3` | 面板底 / hover / 骨架高光 |
| 分隔线 | `--line` / `--line-soft` | 面板边框 / 面板内部分隔 |
| 正文 / 次要 | `--text` / `--muted` | 主文案 / 元信息、提示、占位 |
| 主操作 | `--brand` | 主按钮、tab 下划线、focused 边框、选中态（`rgba(79,125,255,…)` 沿用现状） |
| 状态 | `--ok` / `--warn` / `--error` / `--info` | `Badge tone`、`Notice tone`、错误文案；**禁止**新增状态色 |
| 圆角 | `--radius`（14，面板/卡片）/ `--radius-sm`（10，列表项、按钮） | 不允许出现第三种圆角 |
| 字阶 | 23（页面 h1）/ 16（卡片标题）/ 14（正文）/ 13（说明）/ 12.5（列表项、工具条）/ 12（元信息） | **禁止**中间字号；**禁止**行内 hex 颜色 |
| 间距 | 4 的倍数：4 / 8 / 12 / 16 / 24 / 32 | 页面内边距 `24px 28px 30px`（沿用 `.page`） |
| 等宽 | `--mono` | 路径、文件名、代码预览、API 前缀 |
| 焦点 | `--ring` | 现有全局 `:focus-visible` 规则已覆盖；新元素不得覆盖 outline 为 none 而无替代 |

**禁止项（含现状应删的）**：硬编码 hex（`styles.css` 新段里）、为单个按钮造新色、自建「圆点+文字」状态点（用 `Badge`）、全屏 Spin 遮罩、`appId` / `业务系统` / `Demo 控制台` / `Pi 智能体基座` 任何文案残留（含 `package.json` description、`index.html` `<title>`、`README` 的界面描述）。

### 4.2 布局尺寸

| 元素 | ≥1200px | 768–1199px | ≤767px |
|---|---|---|---|
| 侧栏（展开） | 248 固定，分区各自滚 | 200 固定；身份块只显示头像 + `title`（hover 出 uid）；会话时间隐藏 | 抽屉 260（`position: fixed`，遮罩点击关闭），**不提供折叠** |
| 侧栏（折叠，v1.1） | **56** 固定；图标居中；无会话列表/无项目下拉 | **56** 固定（同上） | 不适用（抽屉态无折叠按钮） |
| 聊天页 | **单列**：`messages-card` 占满内容区（无轨迹栏，v1.1） | 同（单列） | 单列；消息气泡 padding 收 16px；composer 吸底（`env(safe-area-inset-bottom)`） |
| 项目网格 | 3 列（min 280） | 2 列 | 1 列 |
| 文档/文件 | 列表 240 / 树 260 + 内容 | 列表 200 / 树 200 + 内容 | 列表收到顶部下拉（`<select>` 选文档/文件），内容全宽；`?path=` 不变 |
| 项目头（仅形态 1） | 项目名 + 说明（1 行 ellipsis）+ 更多菜单 + tabs | 同左，说明隐藏 | 项目名 + tabs（横向可滚） |
| 会话面板头行（v1.1） | 项目下拉 `flex:1` + `+ 新会话` 一行放得下；下拉文字 1 行 ellipsis | 同 | 同（抽屉宽 260，够放） |
> v1.2/v1.3 的断点行见 `docs/design/09_model_providers.md` §4.2 与 `docs/design/10_desktop_packaging.md` §4.2。

断点实现：新增 `@media (max-width: 1199px)`、`@media (max-width: 767px)`；现有 `@media (max-width: 1280px/1080px)` 段落里的规则若与新页冲突就删，别叠两层。折叠态宽度 56 在三个断点一致，只由 `.sidebar.collapsed` 决定，不随 `@media` 变。

---

## 5. 状态矩阵（页面 × 状态）

| 页面 | 加载 | 空 | 错误（含重试） | 无 uid / 非法 uid | 401 | 403 | 404 |
|---|---|---|---|---|---|---|---|
| 侧栏/横幅（全局） | 会话面板 3 行骨架；形态 1 项目下拉 disabled + `加载中…` | 形态 1 无项目：下拉禁用占位 `默认项目（未归类）`；会话面板空态（§1.2） | 项目清单失败 → 下拉 `加载失败` + 重试图标；会话列表失败 → 列表区 `加载失败` + 重试 | 横幅 §1.3-1/2；不请求 | 横幅 §1.3-4 | 横幅 §1.3-5 | — |
| `/projects`（仅形态 1） | 骨架卡 ×3 | `还没有项目` + 新建 | Notice + 重试 | 空态「需要先带身份」 | 横幅 | — | — |
| `/projects/:pid/chat`（形态 1） | 消息骨架 / 项目头骨架 | 空会话建议（形态 1 三句） | 流中断行内错误 + 重试；新会话失败 → 侧栏头行红字 | banner + composer disabled | 横幅 | 问答对所有 uid 开放，不设 403 态 | 项目/会话不存在空态（按钮回 `/projects/:pid/chat`） |
| `/chat/:sid?`（B/S） | 消息骨架 | 空会话建议（B/S 三句，无「项目/文件」字样） | 同左；新会话失败 → 侧栏头行红字 | banner + composer disabled | 横幅 | 不设 403 态 | 会话不存在空态（按钮 `返回会话` → `/chat`）；`/projects*` 重定向 `/chat` |
| `/projects/:pid/docs`（仅形态 1） | 列表骨架 + 行内 Spinner | `还没有文档` | 读失败 Notice + 重试；保存失败行内红字 | banner，不请求 | 横幅 | 若接口返回 403 → Notice「没有编辑权限」+ 预览只读 | 文档不存在空态 |
| `/projects/:pid/files`（仅形态 1） | 树骨架 + 行内 Spinner | 未选中文件提示 | 树/文件读失败 Notice + 重试；路径非法专属文案 | banner，不请求 | 横幅 | 路径越界 403 → Notice「路径非法」 | 文件不存在空态（清 `?path=`） |
| `/settings` | 卡片骨架 ×2 | 沿用现有空态 | 沿用现有错误块 | banner，不请求 | 横幅 | 横幅 + 写按钮 disabled/行内红字 | — |
| `*` / `terminal` | — | — | — | — | — | — | `页面不存在` + 返回（形态 1 `/projects`；B/S `/chat`） |

> v1.2/v1.3 的状态行见 `docs/design/09_model_providers.md` §5 与 `docs/design/10_desktop_packaging.md` §5。

> 401 清理规则：任一请求成功后清掉「401 横幅」；无 uid 横幅不因成功响应清除（它由身份状态决定）。

---

## 6. 关键交互流程（对齐 docs/requirements/01_product_framework.md §3.6）

| # | 流程 | 界面表现（逐步） |
|---|---|---|
| F1 进入 | `/?uid=alice` → 形态 1 `/projects`；B/S `/chat` | `main.tsx` 原有逻辑写 sessionStorage、去地址栏参数不变；形态 1 落地 `/projects`，B/S 落地 `/chat`（无项目壳，侧栏会话列表 `GET /api/sessions`） |
| F2 建项目（仅形态 1） | `/projects` → 新建 Modal → 提交 | 按钮 `创建中…` → 成功关 Modal → 跳 `/projects/:pid/chat`（新建会话页，URL 无 sid） |
| F3 聊天 | 侧栏 `+ 新会话`（任意路由）或直接输入 | 形态 1：`POST /api/sessions {projectId}`；B/S：`POST /api/sessions {}`（不传 projectId）→ URL 变带 `sid`（replace）→ SSE 流式（**无轨迹右栏**）→ 侧栏会话项出现在顶部并高亮 |
| F4 存为文档（仅形态 1） | assistant 消息 `存为文档` → Modal → 提交 | 按钮变 `已存为文档 · 打开`；`文档` tab 里列表可见；磁盘落 `users/<uid>/projects/<pid>/docs/<name>.md`。B/S 无此按钮 |
| F5 文档（仅形态 1） | `/projects/:pid/docs` 新建/编辑/保存 | 未保存 → 徽标 `未保存` + 离开确认；保存成功 → `已保存`；刷新后内容来自文件 |
| F6 文件（仅形态 1） | `/projects/:pid/files?path=…` | 树只含本项目；点文件预览；越界请求 → 「路径非法」不显示后端拼接路径 |
| F7 设置 | `/settings` tabs | 两形态相同；写权限用户可改；只读身份见 §2.5；403 不丢输入 |
| F8 隔离 | 两标签页 alice / bob（B/S） | 各自会话互不可见；猜别人的 sid → 「会话不存在」空态且按钮回 `/chat`（**不是白屏、不是 500 文案**）；形态 1 同理，按钮回 `/projects/:pid/chat` |
| F9 折叠（v1.1） | 点侧栏折叠按钮 | 侧栏 248 → 56 图标轨，写 `localStorage['murre.sidebarCollapsed']='1'`；刷新保持折叠；再点恢复 248 |

---

## 7. 走查判据（可量测，每轮 ≤10 条）

**走查方式（按 SOUL 口径）**：`npm run build` + `vite preview` 产物（不是 dev server）；浏览器挂 `window.addEventListener('error')` 与 `unhandledrejection` 两个监听器，**控制台 error = 0**；每个断点（1600 / 1440 / 1200 / 1199 / 767 / 700）**设宽后重载**再读数；一轮最多 2 个页面。读数用 `getComputedStyle` / `getBoundingClientRect` / `innerText`，不靠肉眼。

> v1.1 起判据拆成两套：**形态 1（`AUTH_MODE=local`）** 与 **B/S（`AUTH_MODE=gateway`）**，每轮按形态各跑 ≤10 条。v1.0 的 V7（轨迹卡读数）作废，V1 的「`select` 数 ≤1」按形态拆为「形态 1 = 1 个（且位于会话面板头行）；B/S = 0 个」。

### 7.1 形态 1（`local`）

| # | 定位 | 期望（可量测） |
|---|---|---|
| V1 | `document.body.innerText` 全站（`/projects`、chat、docs、files、settings） | 不含 `业务系统`、`Demo`、`Pi 智能体基座`、`控制台`、`调用轨迹`、`原始事件流`；`document.querySelectorAll('aside select').length === 1`，且该 `select` 在 `.session-panel` 内（`getBoundingClientRect().top` 小于会话列表首项）。**v1.2 起计数范围收到侧栏**：`/settings › 模型供应商` 自有 `select`（预设下拉、默认模型）不算 |
| V2 | 侧栏宽度与折叠 | 1600/1440/1200 宽：`aside` 宽 `248`；点 `.sidebar-toggle` 后 `aside` 宽 `56`、`localStorage['murre.sidebarCollapsed'] === '1'`、**重载后仍 56**；再点回 `248`；1199 宽：展开 `200` / 折叠 `56`；700 宽：抽屉（`position:fixed`，初始不可见）且 `.sidebar-toggle` 不在 DOM；折叠态 56 下 `aside.scrollWidth <= aside.clientWidth`（无横向溢出） |
| V3 | `/?uid=alice` 等价入口（local 免登录直接 `/`） | 落 `/projects`；侧栏 `innerText` 含 `Murre`；无 `Notice` 错误横幅；折叠态各图标 `title` 与 `aria-label` 均非空 |
| V4 | 无 uid（仅 gateway 出现）→ 见 7.2 | — |
| V5 | 非法 uid `/?uid=../etc`（gateway）→ 见 7.2 | — |
| V6 | `/projects` 卡片数 vs `GET /api/projects` 返回条数 | 相等；卡片文字与 `name/description` 一致；空时卡片 0 且出现 `还没有项目` |
| V7 | 聊天页布局（两形态共用） | `document.querySelectorAll('.trace-card,.trace-toggle,.raw-events').length === 0`；`messages-card` 宽 = `agent-shell` 内容宽（差 ≤2px）；`innerText` 不含 `调用轨迹`；`thinking` details 仍存在（有思考时） |
| V8 | 「存为文档」 | 该消息按钮文本含 `已存为文档`；`/projects/:pid/docs` 列表出现该文件名；`GET /api/projects/{pid}/docs/{name}` 200 且含回答原文 |
| V9 | 文档页 编辑→改一个字→不保存直接点另一文档 | 弹出离开确认；确认后原文件 `GET` 不含改动；点保存后 `GET` 含改动、徽标 `已保存` |
| V10 | 新会话全局 + 折叠态 | 在 `/settings` 点 `+ 新会话`：Network `POST /api/sessions` body 含 `projectId`（= 当前/上次选中项目）且 201；URL `/projects/<pid>/chat/<sid>`；侧栏会话首项 `classList.contains('active')`；折叠态点 `+ 新会话` 后侧栏仍为 56（不自动展开）、成功跳转同左；在 docs 有未保存修改时点 `+ 新会话` 先弹确认，取消则**无** `POST /api/sessions` |
| V10b | `/projects/:pid/files?path=../../etc/passwd` 与猜别人的 `:pid` | 前者预览区 `路径非法`；后者整页 `项目不存在` |
| V11 | 侧栏会话搜索（issue #15，local 工作区头部 `.session-search`） | 输入关键词停止 250ms 后 Network `GET /api/sessions?q=<词>`；匹配项目自动展开且只剩命中会话；无匹配时各项目下显示 `没有匹配「<词>」的会话`；清空后恢复全量（无 `q` 请求）；控制台 error 0（完整判据见 §7.2 W17，两形态共用） |
| V10c | 文件上传（issue #16，形态 1 `/projects/:pid/files`） | 点 `上传` 选一个 <2MB 文件：Network `POST /api/projects/{pid}/files/upload` 201（multipart，form data 含 `file`）；树刷新后出现该文件；`Notice tone="ok"` 出现；选 >2MB 文件：不发请求，`Notice tone="error"` 含 `2MB`；上传中 `上传` 按钮 `disabled` |
| V12 | 「导出 Markdown」（issue #13） | 会话页 `panel-head` 有 `导出 Markdown` 按钮；点击后 Network `GET /api/sessions/{sid}/messages` 200，浏览器下载文件名 = 标题清理非法字符 + `.md`；下载内容以 `# <标题>` 开头、按时间顺序含 `## 用户` / `## Pi` 角色标记；空会话点击不报错、下载文件仅含标题与元信息头 |
| V13 | 侧栏会话重命名（issue #12，两形态通用） | hover 会话行出现 `✎`（`.session-rename`）；点击或双击标题进入编辑态（`.session-edit-input` 出现并聚焦）；改标题按 Enter → Network `PATCH /api/sessions/<sid>` body `{title}`、200；侧栏该行与聊天页头标题即时更新；刷新后仍为新标题；空标题 Enter 不发请求；Esc 取消不发请求 |
| V14 | 项目归档（issue #21，local 项目页 + 侧栏） | `/projects` 卡片菜单有 `归档`；点击后 Network `PATCH /api/projects/{pid}` body 含 `"archived":true` 且 200；卡片消失、`GET /api/projects` 不再返回该项目；头部出现 `显示已归档` 按钮，点击后卡片带 `已归档` 徽标、菜单变 `取消归档`；取消归档后卡片恢复。侧栏项目行有 `归档项目 <name>` 按钮（默认项目 `未归类` 的按钮 `disabled`）；归档项目行 `＋ 新建会话` 按钮 `disabled`；侧栏 `显示已归档项目` 切换可见归档项目 |
| V15 | 侧栏会话行最后消息预览（issue #22，两形态通用） | 有消息的会话行标题下方出现 `.session-preview`（单行 ellipsis、`--muted` 小字），文本 = `GET /api/sessions` 该项的 `lastMessagePreview`（≤80 字符）；空会话（无消息）行**无** `.session-preview` 节点；刷新后预览仍在（来自库，不依赖内存）；预览文本不含 Markdown 记号（`#`、`` ` ``、`**`）；hover 行时 `title` 属性 = 完整预览文本 |
| V16 | 聊天输入草稿持久化（issue #26，两形态通用） | 输入文字后刷新页面（F5），草稿仍在输入框；切换会话 A→B→A，各自草稿独立恢复；发送成功后草稿清空且不回填；无 localStorage 环境（隐私模式）静默降级不报错；同前缀超 30 天键被清理；单条超 4KB 被截断 |
| V17 | 操作结果即时反馈（issue #27） | 删除会话/文档/项目失败时提示含错误码（如「删除会话失败：…（SESSION_NOT_FOUND）」）且可点 × 关闭；重命名/归档/取消归档成功后 `Notice tone="ok"` 出现（全局横幅区或页头下方），2.5s 自动消失或手动关闭；提示出现时页面照常可交互（无遮罩/模态） |
| V18 | 「从此分支」（issue #28，形态 1） | 已落库 assistant 历史消息操作行有 `从此分支`（`复制` 右侧）；流式中的消息无此按钮；点击后 Network `POST /api/sessions/{sid}/fork` body `{upToSeq:<该消息 seq>}`、201；URL 变为新会话 sid（**非 replace**，浏览器后退可回源会话）；新会话页历史消息完整可见（条数 = 分支点含之前的全部消息）；源会话刷新后内容不变；侧栏出现 `源标题 · 分支` 新会话项；分支期间按钮 `分支中…` 且禁用 |
| V19 | 侧栏会话置顶 / 取消置顶（issue #24，两形态通用） | hover 会话行出现 `📌`（`.session-pin`）；点击后 Network `PATCH /api/sessions/<sid>` body `{pinned:true}`、200，会话行移到列表最前且标题前出现 `📌`（`.session-pin-mark`）、按钮变 `⊘`（`aria-pressed="true"`）；再点 `⊘` → body `{pinned:false}`、200，恢复原排序且 `📌` 消失；刷新页面后排序与标记保持（来自库）；置顶会话在 `GET /api/sessions` 中始终排在非置顶之前（组内按置顶时间倒序）；越权（他人 sid）→ 404 且状态不变 |
| V20 | 侧栏会话搜索命中高亮（issue #36，两形态通用） | 搜索框输入关键词后，命中会话行标题（`.session-title`）与最后消息预览（`.session-preview`）中的命中词渲染为 `<mark class="search-hit">`（背景色标记，非纯文本）；大小写不敏感（搜 `hello` 命中标题 `Hello`）；含正则特殊字符的查询按字面量匹配（搜 `a.b` 不命中标题 `aXb`）；清空搜索框后高亮消失、恢复普通渲染；高亮逻辑为纯函数（`format.ts highlightSegments`，片段数组 + 命中标记），单测覆盖无命中/单命中/多命中/大小写不敏感/空查询 |
| V21 | 长会话分页加载（issue #34，两形态通用） | 打开消息数 >50 的会话：首屏 Network `GET /api/sessions/{sid}/detail?limit=50`（仅 1 次），消息区渲染 ≤50 条且顶部出现 `加载更早消息`（`.load-earlier` 内按钮）；点击后 Network `GET /api/sessions/{sid}/detail?limit=50&beforeSeq=<当前最早历史消息 seq>`、200，旧消息插入顶部且滚动位置保持（锚点元素 `getBoundingClientRect().top` 变化 ≤2px）；`page.hasMore=false` 后按钮消失；流式中新消息仍追加在底部、顺序不乱；无库模式（`db=None`）同语义可用 |
| V22 | 会话复制到另一项目（issue #39，两形态通用） | hover 会话行出现 `⇥`（`.session-copy`）；点击后 Modal「复制「<标题>」到…」出现，项目列表 = 侧栏 `projects`（与源会话相同的项目 `disabled`）；选中项目 → Network `POST /api/sessions/{sid}/fork` body 含 `projectId` 且 `upToSeq` = 会话当前消息数、201；Modal 关闭、`Notice tone="ok"` 出现（2.5s 自动消失）；侧栏刷新后副本出现在**目标项目分组**且标题 = 源标题（无「 · 分支」后缀）；源会话刷新后内容不变（消息数与归属项目不变）；失败（如手改构造同项目）Modal 内 `.bubble-error` 提示含错误码；无消息会话点复制不发起请求（提示「会话还没有消息，无法复制」） |
| V23 | 代码块一键复制（issue #40，两形态通用；文档/文件页预览同判据） | 助手回答中的 fenced 代码块（`.md-pre-wrap` 包裹的 `pre`）右上角出现 `复制` 按钮（`.md-copy`，hover 代码块时显性）；点击后 `navigator.clipboard.writeText` 收到代码块原始文本（不含首尾围栏与语言标注行），按钮短暂显示 `已复制`（1.5s 后恢复）；含引号/反斜杠/中文的代码块复制结果与原文一致；行内代码（非 fenced）不出现该按钮；流式输出中的代码块同样渲染按钮（复制当前已到达部分） |
| V24 | 会话重置（issue #44，两形态通用） | hover 会话行出现 `↻`（`.session-reset`，置顶 `📌` 与重命名 `✎` 之间，`title`/`aria-label` 含「重置会话」）；点击弹出确认 Modal「重置会话？」，文案含「全部历史消息」「不能恢复」；点 `取消` → Modal 关闭且 **Network 无 `POST /api/sessions/<sid>/reset` 请求**；点 `重置` → Network `POST /api/sessions/{sid}/reset` body `{}`、200；Modal 关闭、`Notice tone="ok"`「已重置会话」出现（2.5s 自动消失）；侧栏刷新后该会话 `lastMessagePreview` 消失（列表重拉）；重置当前打开会话时聊天区消息清空（`.bubble-row` 数归零或空态）；会话 busy（流式进行中）时点 `重置` → 409 `SESSION_BUSY`，横幅提示含错误码、**无** `Notice tone="ok"`、消息区不变 |
| V25 | 文档导出 Markdown（issue #42，仅形态 1 文档页） | 打开任一文档后工具条出现 `导出 Markdown` 按钮；点击后浏览器下载文件名 = 文档名（已含 `.md` 不重复追加）；下载内容 = 页面原始 Markdown 文本（不做渲染转换）；空内容文档点击不报错、产出空内容文件；读取中/读取失败时按钮 `disabled`；未选中文档（无 `:did`）时无该按钮 |
| V26 | 文件树过滤框（issue #49，仅形态 1 `/projects/:pid/files`） | `.file-tree` 内有过滤输入框（`input.file-tree-filter-input[type=search][aria-label=过滤文件]`）；输入关键词后树只显示名称/路径包含关键词的文件（大小写不敏感，如搜 `A.MD` 命中 `docs/a.md`），且仅保留含有命中文件的目录（无命中后代的目录隐藏）；`.` 开头条目仍隐藏；无命中时树区域显示 `没有匹配的文件`；清空输入后恢复完整树；过滤不改变 `?path=` 选中、预览区与上传入口；过滤逻辑为纯函数（`format.ts filterTreeNodes`），单测覆盖无命中/单命中/大小写不敏感/空过滤/目录因命中后代保留/`.` 仍隐藏 |

> 每轮取 10 条以内（V10 / V10b / V10c 三选一，按当轮页面）。

### 7.2 B/S（`gateway`，`WRITE_USER_IDS=alice,bob`）

| # | 定位 | 期望（可量测） |
|---|---|---|
| W1 | `http://127.0.0.1:5173/?uid=alice` 落地页 | `location.pathname === '/chat'`；地址栏不含 `?uid=`；侧栏 `innerText` 含 `alice`；无错误 `Notice` |
| W2 | `/chat` 全页 `innerText` 与 DOM | 不含 `项目`、`未归类`、`文档`、`文件`、`调用轨迹`、`原始事件流`、`存为文档`；`document.querySelectorAll('select').length === 0`；无 `.project-head`/`.tabs`/`.doc-list`/`.file-tree` 节点；底部导航只有 `设置` |
| W3 | 点 `+ 新会话` | Network `POST /api/sessions` 的 body **无 `projectId` 键**（`'projectId' in body === false`），201，响应 `projectId` 为 `p_` 开头的默认项目 id；URL 变 `/chat/<sid>`；侧栏首项出现并 `active` |
| W4 | 直接访问 `/projects`、`/projects/abc`、`/projects/abc/chat`、`/projects/abc/chat/s_1`、`/projects/abc/docs`、`/projects/abc/files` | 前四个的 `location.pathname` 停在 `/chat`（第 4 个为 `/chat/s_1`）；页面无 `.project-head`/`.tabs`；无文档编辑/文件树节点；控制台 error 0 |
| W5 | 侧栏折叠（B/S） | 点 `.sidebar-toggle` 后 `aside` 宽 `56`，重载后仍 `56`；`localStorage['murre.sidebarCollapsed'] === '1'`；折叠态 `+ 新会话` 可点（`getBoundingClientRect().width > 0`，`aria-label` 非空） |
| W6 | 聊天页布局 | `document.querySelectorAll('.trace-card,.trace-toggle,.raw-events').length === 0`；`messages-card` 占满内容区（宽差 ≤2px）；`innerText` 无 `调用轨迹` |
| W7 | 聊天气泡操作行 | `存为文档` 按钮数 = 0；`复制` 仍可用（若保留） |
| W8 | 无 uid / 非法 uid | 无头打开：`Notice` 标题 `未带身份`，无带 `X-User-Id` 的 `/api/*` 请求，页面可见空态（非空白）；`?uid=../etc`：红色横幅 `地址栏 uid 非法`，无 `/api/sessions` 请求 |
| W9 | `?uid=bob` 新标签页 | 只看到 bob 的会话；手动打开 alice 的 `/chat/<sid>` → 空态 `会话不存在`，按钮 `返回会话` 指向 `/chat`（不白屏、无 5xx 文案） |
| W10 | `/settings` 两形态回归 | 技能/MCP 页正常；`charlie`（不在 `WRITE_USER_IDS`）写按钮 disabled 或点击 403 → 横幅 §1.3-5，输入不丢 |
| W17 | 侧栏会话搜索（issue #15，两形态共用 `.session-search`；编号避开 09 分册 W11–W16） | 侧栏有 `input.session-search-input[type=search][aria-label=搜索会话]`；输入关键词停止 250ms 后 Network 出现 `GET /api/sessions?q=<词>`（`q` 已 trim）；列表只剩匹配会话；无匹配时显示 `没有找到匹配「<词>」的会话`（B/S）/ 各项目下 `没有匹配「<词>」的会话`（local，且全部项目自动展开）；清空输入后 250ms 内恢复 `GET /api/sessions`（无 `q`）且列表全量；搜索期间列表为骨架态；控制台 error 0 |
| W18 | 「导出 Markdown」（issue #13，B/S） | 同 V12；下载文件名不含 `项目/文档/文件` 字样（标题本身除外）；越权会话（他人 sid）点击 → `.bubble-error` 提示导出失败，不白屏 |
| W19 | 侧栏会话重命名（issue #12） | hover 会话行出现 `✎`（`.session-rename`）；点击或双击标题进入编辑态（`.session-edit-input` 出现并聚焦）；改标题按 Enter → Network `PATCH /api/sessions/<sid>` body `{title}`、200；侧栏该行与聊天页头标题即时更新；刷新后仍为新标题；空标题 Enter 不发请求；Esc 取消不发请求；越权（他人 sid）→ 404 且标题不变 |
| W20 | 侧栏会话行最后消息预览（issue #22，B/S） | 同 V15；另：bob 标签页（`?uid=bob`）看不到 alice 会话的预览（列表本身隔离，预览随列表隔离）；`<768px` 抽屉态与折叠态不渲染预览行（折叠态本就不渲染会话列表） |
| W21 | 聊天输入草稿持久化（issue #26，B/S） | 同 V16；另：bob 标签页（`?uid=bob`）的草稿与 alice 隔离（键按 sid，sid 本身按 uid 隔离）；多标签页并发写同一 sid 为 last-write-wins（可接受） |
| W22 | 「从此分支」（issue #28，B/S） | 同 V18；另：跳转 URL 为 `/chat/<新sid>`（无 `/projects` 前缀）；bob 标签页 fork alice 的会话（手改 URL 构造）→ 404 且 `.bubble-error` 提示，不白屏 |
| W23 | 侧栏会话置顶 / 取消置顶（issue #24，B/S） | 同 V19；另：bob 标签页（`?uid=bob`）置顶 alice 的会话（手改 URL 构造）→ 404 且 alice 侧状态不变；`<768px` 抽屉态会话行同样出 `📌` 按钮；折叠态（56px）不渲染会话行，置顶不出现入口 |
| W24 | 侧栏会话搜索命中高亮（issue #36，B/S） | 同 V20；另：bob 标签页（`?uid=bob`）的高亮只作用于 bob 自己的会话行（列表本身隔离）；清空搜索框后高亮消失（`document.querySelectorAll('.search-hit').length === 0`） |
| W25 | 长会话分页加载（issue #34，B/S） | 同 V21；另：越权会话（他人 sid）打开 → 空态 `会话不存在`，不白屏、无 5xx 文案；`<768px` 抽屉态下「加载更早消息」按钮可见可点 |
| W26 | 会话复制到另一项目（issue #39，B/S） | 同 V22；另：B/S 侧栏项目列表来自 `GET /api/projects`（gateway 模式同样可用）；bob 标签页复制 alice 的会话（手改构造）→ 404 `SESSION_NOT_FOUND` 且 Modal 内提示，不白屏；`<768px` 抽屉态会话行同样出 `⇥` 按钮；折叠态（56px）不渲染会话行，复制不出现入口 |
| W27 | 会话重置（issue #44，B/S） | 同 V24；另：bob 标签页重置 alice 的会话（手改构造）→ 404 且横幅提示，不白屏；`<768px` 抽屉态会话行同样出 `↻` 按钮；折叠态（56px）不渲染会话行，重置不出现入口 |

### 7.3 模型供应商 tab（v1.2）→ 已拆出

见 `docs/design/09_model_providers.md` §7.3（W11–W16）。

### 7.4 Desktop 第一期（v1.3）→ 已拆出

见 `docs/design/10_desktop_packaging.md` §7.4（W17–W22）。

**否决项**（出现即打回，不列入 10 条）：全屏 Spin 遮罩；形态 1 出现 `业务系统` 文案或 app 下拉；**B/S 界面出现「项目/未归类/文档/文件」字样或项目下拉**；聊天页仍有轨迹卡/「调用轨迹」；折叠态文字溢出或横向滚动；硬编码 hex 颜色；页面 404 变白屏；写操作 403 时清空用户输入；折叠状态刷新丢失；**v1.2 新增：界面/标题/日志里出现明文 API Key（`sk-`…），或给 Key 输入框做「显示明文」按钮；只读身份下出现可点的写按钮；连通性测试结果用整页 Modal/全局 Notice 代替就地 `.test-state`**；**v1.3 新增：首启引导在 `gateway` 形态弹出；引导弹窗没有「跳过」或必须测通才能保存；关于块出现「检查更新」或发出更新请求；sidecar 失败时页面只有「后端未连通」没有「重试」按钮；清空确认框默认焦点落在「清空」上**。

---

## 8. 交接给 Forge 的注意点

| # | 注意点 | 说明 |
|---|---|---|
| H1 | 文档/项目/会话写权限口径 | 依据 docs/requirements/01_product_framework.md §3.6-6 与 owner Q2–Q3：**实例设置（技能/MCP）写操作限 `WRITE_USER_IDS`；项目/会话/文档/文件属于用户自己的数据，对所有已识别 uid 开放**。若后端实现与这句不一致，以本文为准改后端，不改界面。403 只在 `/settings` 出现 |
| H2 | 建议 `/api/health` 增 `auth.canWrite`（布尔） | 只读身份靠它禁用写按钮（§2.5）；不返回该字段时界面退化为「点击后 403」，不算缺陷，但请在 health 里加 |
| H3 | 会话列表数据源 | 侧栏与聊天页共用 `GET /api/sessions?projectId=`（docs/requirements/01_product_framework.md §3.7）；项目切换/新建/删除会话后要重拉（`ProjectLayout` 提供 `reloadSessions`） |
| H4 | 文件树隐藏 `.` 开头条目 | 在前端过滤；接口原样返回即可。别把 `.git` 之类吐到树里 |
| H5 | 文档名的 `did` 是 URL 段 | 用 `encodeURIComponent`；后端要能解中文文件名（A4 验收要求落盘 `docs/*.md`） |
| H6 | 品牌与文案清理 | `frontend/index.html` `<title>`、`package.json` description、`App.tsx:107-108`、`styles.css:1` 注释、README 界面段——全部改成 Murre / 智能体工作台 |
| H7 | 不改的东西 | `/api/chat` SSE 事件形状、`runs/events` 落库、`/api/sessions/{sid}/detail`、`/openapi/v1/*`、`identity.ts` 的 sessionStorage 契约、`/api/skills*`、`/api/mcp/*` 的现有请求体（只搬位置）。v1.1 删的只是前端轨迹 UI 与状态，不是这些 |
| H8 | 走查由我（Pixel）在 Forge 交付后按 §7 跑 | Forge 交付时贴：`build` 结果、`/api/health`、`/api/projects` 实测响应、以及 A1–A7 的 curl 返回码 |
| H9 | v1.1 `isBS` 单点 | `isBS = health?.auth?.mode === 'gateway'` 只在 `App.tsx` 算一次，经 context/props 下传；`Sidebar` / `ChatPage` / 路由分支不得各自读 `health`（否则 health 慢返回时首屏会闪两套布局） |
| H10 | v1.1 B/S 下 `ChatPage` 的 `useProject` | 现在 `ChatPage` 依赖 `ProjectCtx`（`pid`、`confirmLeave` 等）；B/S 不走 `ProjectLayout`，所以 `useProject()` 必须变成可选（返回 `null` 不抛错），`ChatPage` 对 `pid`/`confirmLeave` 判空；`isBS` 时 404 按钮与建议文案按 §2.2 切。二选一：可选 hook 或给 B/S 包一层轻量 Provider（无项目头） |
| H11 | v1.1 新会话的顺序与边界 | ① `+ 新会话` 点击顺序：先走当前页离开确认（DocsPage `setGuard`）→ 再 `POST /api/sessions` → 再跳转；取消确认则**不发请求**。② 形态 1 目标项目解析：URL `pid` → `localStorage['murre.lastProjectId']` **且该 id 仍在 `projects` 清单内**（否则丢弃该键）→ 不传 `projectId`（后端 `ensure_default`）。③ 写 `murre.lastProjectId` 的时机 = 项目下拉选中或进入 `/projects/:pid/*`。④ 全局 `projects` 清单在形态 1 里拉一次即可（侧栏下拉与解析共用同一份） |
| H12 | v1.1 折叠态可用性 | 折叠态是**不渲染文字节点**（不是 `opacity:0`），所有图标按钮必须有 `title` + `aria-label`；折叠按钮 `aria-expanded`；`<768px` 抽屉态不渲染折叠按钮；折叠状态只存 `localStorage['murre.sidebarCollapsed']`，不要写到后端/不要放 sessionStorage（换标签页应保持） |
| H13 | v1.1 不预建默认项目 | B/S 不调 `/api/projects`，也不提前建默认项目；`GET /api/sessions` 在首次 `+ 新会话` 前返回 `[]` 属正常空态。`docs/requirements/01_product_framework.md` §3.9 为口径来源 |

> v1.2 的 H14–H17 见 `docs/design/09_model_providers.md` §8；v1.3 的 H18–H22 见 `docs/design/10_desktop_packaging.md` §8。

---

## 9. 未决 / 风险

- 文档列表接口若只返回文件名数组（无 mtime/大小），列表项就只显示文件名——**不要**在界面写「刚刚/2 小时前」这类假时间。
- 现有 `@media (max-width: 1280px)` 与 `(max-width: 1080px)` 里对 `.sessions-panel`、`.app-picker` 的规则在会话列表移入侧栏后可能失效或不适用，需清理，否则 1199 断点的读数会被老规则抢先命中。
- `ProjectLayout` 的 404 空态与全局横幅叠加时，横幅仍可能显示（如 401）——按 §1.3 优先顺序只显示第一条即可。
- P1 的终端入口本期不渲染；若 owner 介意「看不到路线图」，等 P1 spec 再加，不在 P0 放灰按钮。
- **v1.1 折叠态 vs `<768` 抽屉**：两者互斥；抽屉态（现状 `nav-open` + `.scrim`）下不出现折叠按钮，也不保留 `collapsed` 类（避免 `width:56` 与抽屉 `width:260` 打架）。
- **v1.1 默认项目未建**：B/S 新用户首次打开时 `GET /api/sessions` 返回 `[]`、侧栏只有空态——这是正常，不要为「看起来有数据」去调 `/api/projects`。
- **v1.1 `lastProjectId` 可能失效**：项目被删后 `localStorage['murre.lastProjectId']` 仍指向旧 id → 必须用 `projects` 清单校验，失效则忽略并改选第一项/默认项目。
- **v1.1 折叠态可发现性**：折叠后 `≡ 会话` 点击只展开侧栏不跳路由（用户原意是「继续看会话列表」）；若 owner 反馈「折叠态不知道点哪」，再考虑加 hover 浮层会话列表（P1），本轮不做。
- v1.2（模型供应商）与 v1.3（Desktop 第一期）的未决/风险随各自 UI 迁出：见 `docs/design/09_model_providers.md` §9 与 `docs/design/10_desktop_packaging.md` §9。

---

## 10. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-29 | v1.0 | 首版（原 docs/42，随 docs 基线重整迁入 `docs/design/04_ui_ux_design.md`）：IA/9 路由、5 页面布局与组件属性表、三态矩阵、断点 1199/767、走查判据 V1–V10、Forge 落点表、交接注意点 H1–H8 |
| 2026-12-29 | v1.0.1 | 按 `docs/conventions.md` 对齐：frontmatter 引用改仓库根相对路径；补变更记录节 |
| 2026-12-29 | v1.1 | 布局与交互调整（owner 5 条，方案 `docs/archive/2026-12-29_布局交互调整_方案.md` R1–R5 / Q1–Q5 按推荐）：§0 两形态视图；§1 shell 三图（形态 1 / B/S / 折叠 56px）；§1.1 新增 D-7–D-11；§1.2 侧栏两态 + 会话面板合并头行 + 全局 `+ 新会话`；§1.4 B/S 路由与旧路径重定向；§2.2 单列删轨迹、两形态差异表、「存为文档」仅形态 1；§2.3/2.4/2.6 标注仅形态 1；§3.1b 文件级 delta；§3.2 Sidebar / ChatPage 属性表；§3.3 CSS 增删；§4.2 56px 折叠与单列；§5 状态矩阵补 B/S 行；§6 F1–F9；§7 判据拆 7.1（V1–V10b）/ 7.2（W1–W10），V7 轨迹卡作废、V1 `select` 计数按形态拆；§8 H7 修订 + H9–H13；§9 补 4 条 v1.1 风险 |
| 2026-12-30 | v1.4 | 拆分为总纲：v1.2 模型供应商 UI → `docs/design/09_model_providers.md`、v1.3 Desktop 第一期 UI → `docs/design/10_desktop_packaging.md`（同号分册）；新增「迭代 UI 索引」+ 旧 04 节号 → 新位置映射表；§1.1 的 D-12–D-28、§1.3 优先级 0、§1.5、§2.5.1–2.5.3、§2.7、§3.1c/d、§3.2 的 v1.2/v1.3 组件、§3.3/§4.2/§5 的 v1.2·v1.3 行、§7.3/7.4、§8 H14–H22、§9 的 v1.2·v1.3 条、§10 的 v1.2.x·v1.3 行全部迁出，原位留指针 |
| 2026-12-30 | v1.5 | 迭代 11（local 侧栏改版）指针：顶部迭代 UI 索引加 11 行；§1.2 顶部加「local 以 `design/11` 为准（B/S 仍按本节）」；正文未改 |
| 2026-12-31 | v1.6 | 会话搜索（issue #15）：§3.2 Sidebar 属性表加 `sessionQuery` / `onSessionQueryChange`；§7.1 加 V11、§7.2 加 W17（两形态共用判据）；实现 = 侧栏搜索框（防抖 250ms）+ `GET /api/sessions?q=`（契约 `docs/specs/03` v1.5） |
| 2026-12-31 | v1.7 | 会话导出 Markdown（issue #13）：§2.2 交互表加「导出 Markdown」行（`panel-head` 按钮、前端拼 Markdown + Blob 下载、文件名清理规则、空会话可用）；§7.1 加 V12、§7.2 加 W18 判据（编号避开 #15 的 V11/W17）；契约注记见 `docs/specs/03_data_and_api_contract.md` §2（v1.6，不新增端点） |
| 2026-12-31 | v1.8 | 会话重命名（issue #12）：§7.1 加 V13、§7.2 加 W19（侧栏会话行就地重命名判据，两形态通用，编号避开 #15/#13 的 V11/V12/W17/W18）；无路由/组件结构变化 |
| 2027-01-01 | v1.9 | 项目归档（issue #21）：§2.1 卡片菜单加 `归档`/`取消归档` 与 `已归档` 徽标、头部 `显示已归档` 切换；§3.2 Sidebar 属性表加 `defaultProjectId` / `onArchiveProject` / `archiveError` / `showArchivedProjects` / `onToggleShowArchived`；§7.1 加 V14 判据（编号避开 #12 的 V13）；契约见 `docs/specs/03_data_and_api_contract.md` v1.8（`PATCH /api/projects/{pid}` 加 `archived` 字段，不新增端点） |
| 2027-01-01 | v1.10 | 会话列表消息预览（issue #22）：§1.2 会话面板行加「最后消息预览」描述（`.session-preview`，null 不渲染）；§7.1 加 V15、§7.2 加 W20 判据（编号避开 #21 的 V14 / #12 的 W19）；无路由/组件属性变化（预览数据来自 `GET /api/sessions` 的 `lastMessagePreview`，契约见 `docs/specs/03_data_and_api_contract.md` v1.9） |
| 2027-01-01 | v1.11 | 聊天输入草稿持久化（issue #26）：§2.2 composer 加草稿持久化说明（localStorage 键规则、4KB 截断、30 天清理、静默降级）；§7.1 加 V16、§7.2 加 W21 判据（编号避开 #22 的 V15/W20）；纯前端，不改后端/契约 |
| 2027-01-01 | v1.12 | 操作结果即时反馈（issue #27）：删除会话/文档/项目失败提示带错误码（`format.ts operationErrorText`）；重命名/归档/取消归档/删除成功后 `Notice tone="ok"` 轻量提示（`useFlash` 钩子，2.5s 自动消失 + 可手动关闭；全局横幅区与 `.page-flash` 两种落点）；§7.1 加 V17 判据（编号避开 #26 的 V16/W21）；纯前端，不改后端/契约 |
| 2027-01-01 | pending | 从历史消息分支新会话（issue #28）：§2.2 交互表加「从此分支」行（assistant 历史消息操作行 `复制` 右侧入口、`POST /api/sessions/{sid}/fork`、跳转新会话不 replace、pi 上下文不继承注记）；§7.1 加 V18、§7.2 加 W22 判据（编号避开 #27 的 V17）；契约见 `docs/specs/03_data_and_api_contract.md`（`POST /api/sessions/{sid}/fork`，pending 行） |
| 2027-01-01 | v1.13 | 会话置顶（issue #24）：§1.2 会话面板行加置顶标记与 `📌` 按钮描述（`.session-pin-mark` / `.session-pin`）；§3.2 Sidebar 属性表加 `onPinSession`；§7.1 加 V19、§7.2 加 W23 判据（编号避开 #28 的 V18/W22）；契约见 `docs/specs/03_data_and_api_contract.md` v2.0（`PATCH /api/sessions/{sid}` 加 `pinned` 字段，不新增端点） |
| 2027-01-02 | pending | 会话搜索结果高亮命中词（issue #36）：§1.2 会话面板行加「搜索态命中词高亮」描述（`<mark class="search-hit">`）；§3.2 `sessionQuery` 用途注记（传给 `SessionRow` 做高亮）；§7.1 加 V20、§7.2 加 W24 判据（编号避开 #24 的 V19/W23）；高亮纯函数 `format.ts highlightSegments` + 单测；纯前端展示层，不改后端/契约、不新增依赖 |
| 2027-01-02 | v1.15 | 长会话分页加载（issue #34）：§2.2 交互表加「加载更早消息」行（首屏只取最近 50 条，顶部入口向前追加一页 + 滚动位置保持）；§7.1 加 V21、§7.2 加 W25 判据（编号避开 #24 的 V19/W23 与 #36 的 V20/W24）；契约见 `docs/specs/03_data_and_api_contract.md` v2.1（`GET /api/sessions/{sid}/detail` 加可选 `limit`/`beforeSeq`，向后兼容） |
| 2027-01-02 | pending | 会话复制到另一项目（issue #39）：§2.2 交互表加「会话『复制到…』」行（侧栏会话行 `⇥` 入口 + 项目选择 Modal + `POST /api/sessions/{sid}/fork {upToSeq, projectId}`）；§3.2 Sidebar 属性表加 `onCopySession`；§7.1 加 V22、§7.2 加 W26 判据（编号避开 #34 的 V21/W25）；契约见 `docs/specs/03_data_and_api_contract.md` v2.2（fork body 加可选 `projectId`，向后兼容） |
| 2027-01-02 | pending | 代码块一键复制（issue #40）：`Markdown` 组件覆写 `pre` 渲染 `.md-pre-wrap` 包裹层 + `.md-copy` 复制按钮（hover 显性、点击 `navigator.clipboard.writeText`、短暂显示「已复制」）；纯函数 `codeBlock.ts codeBlockText` 提取代码块原始文本 + 单测 `codeBlock.test.ts`；§7.1 加 V23 判据（编号避开 #39 的 V22）；纯前端，不改后端/契约、不新增依赖（react-markdown v10 `components` 覆写） |
| 2027-01-02 | pending | 会话重置入口（issue #44）：侧栏会话行 hover 出 `↻`（`.session-reset`，置顶与重命名之间）+ 确认 Modal（复用删除会话语义）→ `POST /api/sessions/{sid}/reset`；成功后 `useFlash`「已重置会话」+ 重拉侧栏列表；重置当前打开会话时 `ChatPage` 经 `resetSeq` 增量同步清空消息/runs/分页；busy（409 `SESSION_BUSY`）走 `sideError` 横幅链路；§2.2 交互表加行、§3.2 Sidebar 属性表加 `onResetSession`、§7.1 加 V24、§7.2 加 W27 判据（编号避开 #40 的 V23）；纯前端，不改后端/契约、不新增依赖（reset 端点为既有能力） |
| 2027-01-02 | pending | 文档导出 Markdown（issue #42）：§2.3 工具条加 `导出 Markdown` 按钮（当前文档原始 Markdown 经 Blob 下载为 `<文档名>.md`，读取中/读取失败禁用，空文档可用）；纯函数 `format.ts docExportFileName`（`.md` 后缀不重复追加）+ 单测 `format.test.ts`；§7.1 加 V25 判据（编号避开 #44 的 V24；仅形态 1，B/S 无文档页故不加 W 行）；纯前端，不改后端/契约、不新增依赖 |
| 2027-01-03 | pending | 文件树过滤框（issue #49）：§2.4 规格表加「过滤」行（树面板头行下方可清空过滤输入框、路径子串大小写不敏感、目录因命中后代保留、空态 `没有匹配的文件`）；§7.1 加 V26 判据（编号避开 #42 的 V25；仅形态 1，B/S 无文件页故不加 W 行）；纯函数 `format.ts filterTreeNodes` + 单测 `format.test.ts`；纯前端，不改后端/契约、不新增依赖 |
