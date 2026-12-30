---
title: UI 设计 11：App 侧栏改版（local：工作区 / 配置两段）
status: ✅ 已实施 v1.1（2026-12-30：按本设计落地；W23–W28 实跑读数与偏差见 docs/_inbox/2026-12-30_迭代11_App侧栏_实施报告.md §3–§4）
version: v1.1
date: 2026-12-30
related: docs/requirements/11_app_sidebar.md、docs/specs/11_app_sidebar.md、docs/design/04_ui_ux_design.md（UI 总纲 §1.2 侧栏）、docs/design/10_desktop_packaging.md（§1.5 数据区菜单）
inputs: frontend/src/components/Sidebar.tsx（267 行现状）、frontend/src/App.tsx（侧栏 props 与 sessions 加载）、frontend/src/api.ts（projects/sessions 函数）、desktop/main.js（IPC 清单）、desktop/preload.js
---

# UI 设计 11：App 侧栏改版（local）

> 只改 **`local` 形态** 的左侧 `<aside class="sidebar">`；B/S（`gateway`）侧栏按 `docs/design/04_ui_ux_design.md` §1.2 保持现状。通用约定（Token、断点规则、判据口径、Modal/Notice 等）见 04。本文是新分册，节号沿用 04 的段号口径（§1.2 布局、§3 CSS、§4.2 断点、§5 状态矩阵、§7.5 走查、§8 交接），便于和 04 对照。

## 0 一句话

local 侧栏从「品牌 → 身份 → 会话面板（项目下拉）→ 底部导航」改成「品牌 → **工作区**（项目列表，可滚动）→ **配置**（设置，固定贴底）」：去掉「本地模式」文字与项目下拉，项目行右端 `+` 直接在该项目下开新会话，项目名点开收起会话；工作区头部右端文件夹图标调壳层选本地项目目录。

## 1 设计裁决（D-29–D-37）

| # | 设计裁决 | 依据 |
|---|---|---|
| D-29 | **`local` 不渲染身份块**（不出现「本地模式」文字，也不留头像行）：`Sidebar.tsx:144-162` 的 `.sidebar-identity` 在 `localMode` 时整体不渲染；B/S 原样（头像 + `当前用户：<uid>` + 切换） | owner 第 1 点；local 无身份概念 |
| D-30 | **删两样东西（仅 local）**：`aside` 里的项目下拉 `<select class="app-picker-select">`（`Sidebar.tsx:169-184`）与底部导航里的 `项目`/`设置` 链接（`Sidebar.tsx:249-264`）；全局 `+ 新会话`（`:197-204`）也删（改成每条项目行自己的 `+`）。B/S 侧栏不动（仍有 `会话` 标签 + `+ 新会话` + 设置） | owner 第 2/3/4 点；也顺带满足「无项目下拉」的 W 判据 |
| D-31 | **两段结构**：`.sidebar` 改 `display:flex; flex-direction:column; height:100%`；`工作区` 段 `flex:1 1 auto; min-height:0`（内部列表 `overflow-y:auto`）；`配置` 段 `flex:0 0 auto`（不参与压缩，贴底，顶部 `1px solid var(--line)`）。**滚动只发生在工作区列表**，侧栏外壳自身不滚（`overflow:hidden`） | owner 第 2 点「工作区…上下滚动；配置…固定高度、底部对齐」 |
| D-32 | **项目行** = `[项目名按钮（flex:1, ellipsis, aria-expanded）] [＋ 图标按钮（28px, title=在 <name> 新建会话, aria-label 同）]`；当前项目行加 `.active` 底色；**不显示描述、不显示重命名/删除**（去 `/projects` 做） | owner 第 3 点；行窄（200–248px） | 
| D-33 | **手风琴**：同屏只展开一个项目（点 B 自动收起 A），默认展开当前项目（URL `pid` 或 `localStorage['murre.lastProjectId']` 解析出的 `effectivePid`）；展开态在项目行下方渲会话列表（沿用现有 `.session-item` 的标题 + 相对时间 + hover 删除），缩进 12px + 左侧 1px 竖线 | owner 第 3 点未说多开；单开避免长列表把设置顶下去；状态不持久化（下次打开按当前项目） |
| D-34 | **`+` 行为**：先走 `confirmLeave()`（未保存文档确认，取消则**不发请求**）→ `POST /api/sessions {projectId}` → 刷新侧栏会话 → 跳 `/projects/<pid>/chat/<sid>`；该行 `+` 在请求期间 disabled；失败在**该行下方** `.bubble-error small` 显示（沿用 Sidebar 现有 `newSessionError` 位置，改为按 pid 存） | 复用 04 §8 H11-① 的顺序规则；替换现有全局 `onNewSession` |
| D-35 | **文件夹按钮**只在 `typeof window.murre?.pickDirectory === 'function'` 时渲染（Electron local；`vite preview` 的 local 与 B/S 不渲染，避免点了没反应）；点击 → `pickDirectory()` → `{canceled:true}` 什么都不做；`{path}` → 前端 `POST /api/projects {name: basename(path), sourceDir: path}` → 刷新 `GET /api/projects` → 新项目出现并**自动展开**（并设为当前项目？不切路由，只高亮 + 展开）；失败（400 `PROJECT_DIR_INVALID`）在 `工作区` 头部下方一行红字 `.field-error`（不弹窗） | owner 第 2 点；`specs/11` §1–§3 |
| D-36 | **空/加载/错三态**：加载 = 3 条 `.skeleton.session-skeleton`；错 = 一行 `加载失败` + `↻ 重试`（沿用 `Sidebar.tsx:186-196` 的做法）；空 = `还没有项目` + 第二行 `点右上角文件夹图标选择本地目录`（有 `pickDirectory` 时）或「去项目页新建」（无能力时） | 与 04 D-5 骨架/行内态一致 |
| D-37 | **折叠态（56px）**：local 只渲染 `展开按钮 ›` → `LogoMark` → `文件夹（选目录，无能力时隐藏）` → `设置`；**去掉**头像、`+ 新会话`、`≡ 会话`、`项目` 四个 rail 按钮（身份行已删、项目列表与 `+` 在展开态、设置仍在底部）。B/S 折叠态不变 | D-29/D-30 的直接后果；折叠态不渲染文字节点（04 §1.2 规则） |

## 1.2 local 侧栏布局

```
┌───────────────────────────────────┐
│ ▣ Murre                        ‹  │  品牌行（不变；点 logo → /projects）
│   智能体工作台                     │
├───────────────────────────────────┤
│ 工作区                         📁 │  标题 12px muted；📁 = 选目录（D-35，同高度 24px）
│ ▸ 项目一                        ＋ │  .project-row（当前项目 = .active）
│   └ 会话 A           3 分钟前   🗑 │  展开态（D-33）：.project-sessions
│     ……（超过则内部滚动）           │
│ ▸ 项目二                        ＋ │
│ 项目三…                            │  长名字 1 行 ellipsis，title 全名
├───────────────────────────────────┤ ← 1px var(--line)，配置段固定高度
│ ⚙ 设置                             │  .sidebar-config（单行，高 36px）
└───────────────────────────────────┘
   ↑ 工作区 .sidebar-workspace-body  overflow-y:auto；侧栏自身 overflow:hidden
```

- 顶部结构：`.sidebar` → `.brand`（现有，不动）→ `.sidebar-workspace`（`flex:1; min-height:0; display:flex; flex-direction:column`）→ `.sidebar-config`（`flex:0 0 auto`）。
- `工作区` 头行：`.sidebar-workspace-head`（`display:flex; align-items:center; gap:6px; padding:10px 10px 6px`）左 `工作区` 文案（`font-size:12px; color:var(--muted); letter-spacing:.02em`），右文件夹按钮（`.icon-btn` 28×28，`title="选择本地项目目录"`，`aria-label` 同）。
- 列表：`.sidebar-workspace-body { flex:1; min-height:0; overflow-y:auto; padding:0 6px 8px }`。
- 项目行：`.project-row`（高 30px，`display:flex; align-items:center; gap:2px; border-radius:var(--radius-sm)`）；`.project-row.active { background:var(--panel-2) }`；`.project-name`（`flex:1; min-width:0; text-align:left; padding:0 6px; height:28px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap`）；`.project-add`（`.icon-btn` 24×24，hover 才显性，但一直可点/可聚焦）。
- 展开的会话列表：`.project-sessions { padding:2px 0 4px 14px; border-left:1px solid var(--line); margin-left:8px }`，内部 session 头沿用 `.session-item`（高 28px、标题 ellipsis、时间 muted、hover 出 🗑）。空态文案 `当前项目还没有会话`（一行 muted 12px）。
- 配置段：`.sidebar-config { flex:0 0 auto; border-top:1px solid var(--line); padding:6px }`；`.sidebar-config .nav-item` 复用现有 `.nav-item`（高 32px，图标 16px + `设置`）；点击 `/settings`。
- 窄侧栏（200px，`@media (max-width:1199px)`）：项目名与 `＋` 仍同行；展开态时间列在 200px 时隐藏（同 04 §4.2 侧栏规则）。`<768px` 抽屉 260px 同展开态（无折叠按钮）。
- 长列表：项目 ≥ 15 个时只有 `.sidebar-workspace-body` 出滚动条；`配置` 段位置不变（I28）。

## 1.3 交互细则

| 操作 | 结果 | 边界 |
|---|---|---|
| 点项目名 | 展开/收起（单开）；不跳路由 | 点当前项目名 = 收起；再点展开 |
| 点 `＋` | D-34 新建会话并跳转 | `creatingSession` 时全部 `＋` disabled；离开确认取消 → 不发请求 |
| 点展开态里的会话 | 跳 `/projects/<pid>/chat/<sid>`（同 04 §1.2 现状） | 删除会话按钮沿用现有 `onDeleteSession`（删除当前会话 → 回 `/projects/<pid>/chat`） |
| 点 📁 | `pickDirectory()` → 建项目 | 无 `pickDirectory` 不渲染（D-35）；失败红字在头行下 |
| 点 logo | `/projects`（项目网格页；项目的重命名/删除/新建仍在这页） | 形态 1 才有该页；B/S 回 `/chat` |
| 点设置 | `/settings` | B/S 同（B/S 走现有底部导航） |

## 2 组件属性（改 `components/Sidebar.tsx`）

| prop | 变化 | 类型 | 说明 |
|---|---|---|---|
| `projects` / `projectsLoading` / `projectsError` / `onReloadProjects` | 保留 | 同现状 | 不变 |
| `sessions` | **语义变化**：从「当前项目的会话」改为**全部项目**（`GET /api/sessions` 无 `projectId`），组件内按 `session.projectId` 分组 | `SessionSummary[]` | 由 `App.tsx` 改加载方式（H23） |
| `pid` | 保留 = 当前项目（高亮 + 默认展开） | `string \| null` | `onSelectProject` 不再由下拉调用（保留 prop 供会话点击跳转逻辑用；下拉已删） |
| `expandedPid` | 新 | `string \| null` | 受控手风琴（`App.tsx` state；初始 `effectivePid`；`effectivePid` 变化时同步） |
| `onToggleProject` | 新 | `(pid: string) => void` | 展开/收起 |
| `onAddSession` | 新（替 `onNewSession`） | `(pid: string) => void` | 项目行 `＋`；`App.tsx` 里先 `confirmLeave` 再 POST |
| `creatingSessionFor` | 新（替 `creatingSession`） | `string \| null` | 哪一行的 `＋` 在 loading（用 `disabled`） |
| `newSessionErrorFor` | 新（替 `newSessionError`） | `{ pid: string; error: string } \| null` | 显示在该项目行下 |
| `onPickDirectory` | 新 | `() => void` | 由 `App.tsx` 调 `window.murre.pickDirectory` + `api.createProject` + 重拉 |
| `pickError` | 新 | `string \| null` | 工作区头行下方红字（D-35） |
| `localMode` / `isBS` | 保留 | 同现状 | `localMode === authMode==='local'`；`isBS` 单点（04 H9） |
| `onSwitchUser` | 保留 | 同现状 | B/S 用；local 不渲染该按钮 |
| `onNewSession` | **删除** | — | local 不再有全局新会话；B/S 分支若仍需要，改用 `onNewSession={…}` 由 `isBS` 内部保留（见 H24） |

## 3 CSS（追加到 `styles.css` 末尾新段）

| 类 | 关键样式 |
|---|---|
| `.sidebar`（改） | `display:flex; flex-direction:column; height:100%; overflow:hidden`（原为 `display:flex; flex-direction:column` 即可，核一下现有规则；不要动 `.sidebar.collapsed`） |
| `.sidebar-workspace` | `flex:1 1 auto; min-height:0; display:flex; flex-direction:column` |
| `.sidebar-workspace-head` | `display:flex; align-items:center; gap:6px; padding:10px 10px 6px; font-size:12px; color:var(--muted)`；标题 `flex:1; min-width:0` |
| `.sidebar-workspace-body` | `flex:1; min-height:0; overflow-y:auto; padding:0 6px 8px` |
| `.project-row` | `display:flex; align-items:center; gap:2px; height:30px; border-radius:var(--radius-sm)`；`.project-row.active { background:var(--panel-2) }` |
| `.project-name` | `flex:1; min-width:0; height:28px; padding:0 6px; text-align:left; background:transparent; border:0; color:var(--text); font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis` |
| `.project-add` | `flex:0 0 auto; width:24px; height:24px; display:inline-flex; align-items:center; justify-content:center; border-radius:var(--radius-sm); color:var(--muted)`；hover `background:var(--panel-2); color:var(--text)` |
| `.project-sessions` | `margin-left:8px; padding:2px 0 4px 10px; border-left:1px solid var(--line)`；内部 `.session-item` 高 28px、`.session-meta` 在 ≤1199px 隐藏 |
| `.sidebar-config` | `flex:0 0 auto; border-top:1px solid var(--line); padding:6px`；项目 `display:flex; flex-direction:column` |
| `.sidebar-workspace-empty` | `padding:8px 10px; font-size:12px; color:var(--muted); line-height:1.5` |
| `.sidebar-workspace-err` | `padding:0 10px 6px; font-size:12px; color:var(--error)` |

> 只新增上表类；颜色全部用现有变量，不写 hex；不改 `:root`。

## 4.2 断点

| 元素 | ≥1200px | 768–1199px | ≤767px |
|---|---|---|---|
| 侧栏宽 | 248（展开）/ 56（折叠） | 200 / 56 | 抽屉 260（无折叠） |
| 项目行 `.project-name` | 1 行 ellipsis，`title` 全名 | 同 | 同 |
| 展开的会话项 | 标题 + 时间并排 | 时间隐藏（只留标题） | 同（抽屉 260 够放） |
| `配置` 段 | 固定高度 36px 贴底 | 同 | 同 |

## 5 状态矩阵（local 侧栏）

| 区域 | 加载 | 空 | 错误 | 无 uid / 401 / 403 |
|---|---|---|---|---|
| `工作区` 项目列表 | 3 条 `.skeleton.session-skeleton` | `还没有项目` + `点右上角文件夹图标选择本地目录`（无 `pickDirectory`：「去项目页新建」，给 `/projects` 链接） | `加载失败` + `↻ 重试`（复用现状） | local 无 uid 概念；401/403 由全局横幅管 |
| 展开的项目会话 | 3 条 `.skeleton`（沿用现有 `sessionsLoading`） | `当前项目还没有会话` | 沿用现状（侧栏静默/空，不弹错） | 同上 |
| `+` 新建会话 | `＋` disabled（`creatingSessionFor === pid`） | — | 该行下红字（`newSessionErrorFor`） | — |
| `选目录` | 点击后文件夹按钮 disabled 至请求返回 | — | 头行下红字（`pickError`，如 `目录不可用`/`该目录已被其它项目使用`） | `pickDirectory` 不存在 → 按钮不渲染 |

## 7.5 走查判据（W 编号续 W22，起 W23；local，每轮取 ≤10 条）

| # | 定位 | 期望（可量测） |
|---|---|---|
| W23 | local `/projects` 全页 | `document.body.innerText` 不含 `本地模式`；`aside .sidebar-identity` 节点数 === 0；`aside select` 数 === 0；`aside .sidebar-workspace` 与 `aside .sidebar-config` 各 1 个，且在 DOM/视觉上 `工作区` 在 `配置` 之上；`配置` 底边距侧栏底 ≤ 1px |
| W24 | 项目 ≥ 15 个（造数据） | `.sidebar-workspace-body.scrollHeight > .clientHeight`，`getComputedStyle(...).overflowY === 'auto'`；`aside.scrollHeight <= aside.clientHeight`；`.sidebar-config` 的 `getBoundingClientRect().bottom` 不随滚动/数量变化 |
| W25 | 点项目名 / 点另一项目 | 第 1 次：该项目 `.project-sessions` 出现、`aria-expanded="true"`；点另一项目：前者消失（`.project-sessions` 数 ≤ 1） |
| W26 | 点项目行 `＋` | Network：`POST /api/sessions` body `projectId === 该项目 id`，201；URL = `/projects/<pid>/chat/<sid>`；展开列表首项 = 新会话；有未保存文档时点 `＋` → 弹离开确认，取消后 Network 无 POST |
| W27 | `window.murre.pickDirectory` 注入（浏览器里 stub） | 点头行文件夹 → `pickDirectory` 被调 1 次；返回 `{path:'/tmp/ws-demo'}` → Network `POST /api/projects` body 含 `sourceDir:'/tmp/ws-demo'`、`name:'ws-demo'`；201 后新项目行出现；列表 0 项目时点它 → `.sidebar-workspace-empty` 文案正确 |
| W28 | B/S（`?uid=alice`）回归 | `aside` 内仍无 `.sidebar-workspace` / `.sidebar-config` 节点；仍有 `会话` 标签、`+ 新会话`、头像 + `当前用户：alice`；`aside select` 数为 0（B/S 本来就没有下拉） |

**否决项（本迭代追加）**：local 侧栏出现「本地模式」字样或残留空的身份块；项目下拉 `<select>` 还在；`配置` 段被项目列表挤出视口或跟着滚；文件夹按钮在无 `pickDirectory` 的环境里渲染；`＋` 点击绕过未保存确认直接发 POST；选目录后切了数据区/重建窗口；把用户目录里的 `AGENTS.md` 覆盖或生成。

## 8 交接注意（H 编号续 H22，起 H23）

| # | 注意点 | 说明 |
|---|---|---|
| H23 | `App.tsx` 的会话加载改为**全量** | 现在 `loadSessions` 用 `listSessions(sessionsProjectId)`（`App.tsx:230-245`）；local 下改 `listSessions(null)` 一次取全部，按 `projectId` 分组传给 `Sidebar`；**B/S 分支保持现状**（`listSessions(null)` 本来就是全量 = 现状 B/S 行为，不用改）；删除/新建会话后仍 `loadSessions()` 重拉 |
| H24 | 全局 `+ 新会话` 在 B/S 仍要保留 | local 侧栏不再有全局新会话，但 B/S 侧栏有（04 §1.2）。实现时 `Sidebar` 里 `isBS` 分支保留 `+ 新会话`（复用 `onNewSession`）与 `会话` 标签；别把 B/S 一起删了 |
| H25 | `expandedPid` 状态放 `App.tsx` | 初始 = `effectivePid`；`effectivePid` 变化（点项目/换路由）时若之前展开的是别的项目 → 切到新 `effectivePid`；新建会话后也展开目标项目；`pickDirectory` 新建成功后展开新项目（不跳路由） |
| H26 | 选目录只经 `window.murre.pickDirectory` | 不要在前端调 `dialog` 或自己拼路径；`basename` 用 `/` 与 `\` 都切（mac 上主要是 `/`）；重名项目名后端允许（不唯一），不必前端去重；失败把后端 `PROJECT_DIR_INVALID` 的 `message` 原文显示在头行下 |
| H27 | 别动数据区/壳层既有能力 | 文件夹按钮 ≠ 菜单「工作区」（10 期数据区）；不调 `switchWorkspace` / `listWorkspaces`（那是 10 期）；`window.murre.workspace` 不变；`MURRE_E2E_PICK_DIR` 只用于测试（`specs/11` §1） |

## 9 未决 / 风险

- 展开项目的会话列表复用现有 `GET /api/sessions`（无 `projectId`）全量：会话多（几百条）时首屏多一次大响应；本迭代接受，不分页（会话分页/搜索仍是 P1）。
- 侧栏在 248px 下「项目名 + ＋」挤：名字用 ellipsis 处理，`title` 给全名；若名字 1–2 字时 `＋` 位置稳定（`flex:0 0 auto`）。
- 绑定目录项目的文件树可能很大（`node_modules` 等）：沿用 `tree()` 现状（跳过 `.` 开头；无 `.gitignore` 忽略），大目录首开会慢——已在需求 §5 列为非目标，下期再做忽略规则。
- 绑定目录项目里的 `docs/` 与 `AGENTS.md` 按 `requirements/11` A11-1：**不往用户目录写生成的 `AGENTS.md`**；文档只在用户真的建文档时落到 `<sourceDir>/docs/`（若该目录已有 `docs/` 会被当成项目的文档列表显示，这是预期）。
- 折叠态（56px）在 local 少两个按钮（无头像、无会话），折叠后只剩 logo/文件夹/设置——若 owner 觉得「折叠后看不到项目」不习惯，属产品取舍调整（下个迭代可改）。

## 10 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-30 | v1.0 | 首版：D-29–D-37、local 侧栏两段布局与滚动/贴底规则、项目行与手风琴、选目录按钮、折叠态、CSS、断点、状态矩阵、W23–W28（含否决项）、H23–H27、风险 |
| 2026-12-30 | v1.1 | 实施完成（W23–W28 全 ✅）：补一条实现细节——`.sidebar` 有 `padding:16px 14px`，local 根节点加 `.sidebar-local{padding-bottom:0}` 才能让 `配置` 段底边距为 0（§3 原表未列）；B/S 分支原样保留（`+ 新会话` 不受 `selectDisabled` 影响） |

