---
title: P0 UI/UE 设计：B/S 基本产品形态（项目 → 会话 → 文档 / 文件）
status: ✅ 基线 v1.0（已按本文实施；落点表与走查读数见 `docs/archive/43_p0_impl_report.md`）
date: 2026-12-29
branch: liuxuan/dual-form（PR #5 已合并到工作区 HEAD ed89a7e）
inputs: `docs/requirements/01_product_framework.md`（§3.3–§3.8、§4 P0 A1–A9）、`docs/specs/03_data_and_api_contract.md`、frontend/src（React 18 + Vite + react-router-dom v6，零 UI 库）、`docs/archive/35_m1_manual_verify.md`
owner 决定: Q1–Q5 全按 Atlas 推荐（终端/编程不进 P0；uid 维持；移除 apps；文档=项目内 md；代码文件只读、文档可编辑）
---

# P0 UI/UE 设计

## 0. 一句话

把「Pi 能力演示控制台」（对话 / 技能 / MCP 三页 + 业务系统下拉）改成「Murre 工作台」：**侧栏是身份 + 项目 + 会话；主区是项目下的会话 / 文档 / 文件；技能与 MCP 退到 `/settings`；业务系统维度从界面彻底消失。**

复用现有实现，不引依赖、不引组件库：
- 视觉变量沿用 `styles.css` `:root`（`--bg/--panel/--panel-2/--panel-3/--line/--text/--muted/--brand/--ok/--warn/--error/--info/--radius/--radius-sm/--mono/--ring`），**不新增颜色字面量**。
- 原子组件沿用 `components/ui.tsx`（`Badge/Toggle/Notice/Modal/Field/Spinner/Empty/Code`）、`components/icons.tsx`、`components/Markdown.tsx`。
- 路由保持 `react-router-dom` v6，`BrowserRouter` 不变。

---

## 1. 全局框架（App shell）

```
┌───────────────┬────────────────────────────────────────────────────────┐
│ 侧栏 248px     │ 横幅区（按需：uid 非法 / 未带身份 / 后端未连通 / 403）      │
│ ┌───────────┐ ├────────────────────────────────────────────────────────┤
│ │◈ Murre    │ │ 项目头（项目名 + 操作） + ProjectTabs：会话 · 文档 · 文件   │
│ │智能体工作台 │ ├────────────────────────────────────────────────────────┤
│ └───────────┘ │                                                        │
│ 身份 alice [切换] │              页面主体（各页见 §2）                    │
│ ┌───────────┐ │                                                        │
│ │当前项目 ▾  │ │                                                        │
│ └───────────┘ │                                                        │
│ 会话列表       │                                                        │
│  [+ 新会话]    │                                                        │
│  · 会话 1      │                                                        │
│  · 会话 2      │                                                        │
│                │                                                        │
│ 项目   设置    │                                                        │
└───────────────┴────────────────────────────────────────────────────────┘
```

### 1.1 设计裁决（对 docs/requirements/01_product_framework.md §3.5 的细化，**以此文为准**）

| # | 裁决 | 理由 |
|---|---|---|
| D-1 | **会话列表只放在侧栏**；聊天页不再渲染 `sessions-panel`（现有 `ChatPage.tsx:500` 的 `.sessions-panel` 删除） | docs/requirements/01_product_framework.md §3.5 侧栏与聊天页都写了「左侧会话列表」，出现两份。侧栏是全局唯一入口，聊天页省一栏，宽屏给消息 + 轨迹 |
| D-2 | **文件入口放项目头 tabs，不放侧栏底部**。侧栏底部只有 `项目`、`设置` | docs/requirements/01_product_framework.md §3.5 底部是「项目 · 文档 · 设置」，但文件页没入口。文件/文档都是项目内页，收进 ProjectTabs 更一致 |
| D-3 | **`/projects/:pid/terminal` 本期不注册路由**（不显示灰按钮、不留占位页） | 点不动/空壳按钮是负体验；访问该路径落 404 页（带「返回项目」） |
| D-4 | **没有全局 Toast 体系**。「存为文档」「已保存」用**就地状态**（按钮文字 / 行内徽标）表达 | 少一套组件与 z-index 冲突；保存成功本身就是原地可见结果 |
| D-5 | **加载态用骨架/行内 `Spinner`，禁用全屏遮罩 Spin** | SOUL 验收否决项；页面骨架让「哪块在加载」可读 |
| D-6 | 侧栏「项目选择器」沿用现有 `.app-picker` 的 DOM 结构，只改 label 与数据源（`/api/projects`） | 最小 diff，样式不重写 |

### 1.2 侧栏（`App.tsx` 内，拆为 `components/Sidebar.tsx` 亦可）

自上而下 5 段，段间 `gap: 16px`，与现状一致：

| 段 | 内容 | 行为 |
|---|---|---|
| 品牌 | `LogoMark` + 主标题 `Murre` + 副标题 `智能体工作台` | 点击回 `/projects`。**删掉**「Pi 智能体基座 / Demo 控制台」（`App.tsx:107-108`） |
| 身份 | 一行：圆形字母头像（uid 首字母大写）+ `当前用户：<uid>` + 右侧 `切换` 按钮 | `local` 模式显示 `本地模式`，不显示切换。`切换` 打开 Modal（见下）。**无 uid** 时显示 `未带身份`（红字），`切换` 按钮仍可用 |
| 项目选择器 | label `当前项目` + `<select>`（选项：`全部项目` + 用户项目按 `updated_at` 倒序） | 选项目 → `/projects/:pid/chat`；选 `全部项目` → `/projects`。**无「业务系统」字样** |
| 会话列表 | 头部 `会话` + `+ 新会话` 按钮；列表项：标题（1 行 ellipsis）+ 相对时间（`format.ts` 现有格式化）；hover 出现删除图标 | 只在「当前在某个项目路由内」时显示；否则整段显示空提示「选择一个项目后查看会话」。新会话：`POST /api/sessions {projectId}` → 跳 `/projects/:pid/chat/:sid`。删除：二次确认 Modal → `DELETE /api/sessions/:sid`。当前会话高亮沿用 `.session-item.active` |
| 底部导航 | 两个 `NavLink`：`项目`(→`/projects`)、`设置`(→`/settings`) | 不是 3 个：没有 `文档`（在项目 tabs 内，D-2） |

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
| `*` | `NotFoundPage` | 「页面不存在」+ 返回 `/projects` |

**项目上下文 Provider（`hooks/useProjectContext.ts` 或 `components/ProjectLayout.tsx`）**：路由参数 `pid` → 拉 `GET /api/projects/{pid}` 与 `GET /api/sessions?projectId={pid}`；`404` → 渲染「项目不存在」空态（不跳转，避免与横幅打架）；`loading` → 项目头骨架。所有 `/projects/:pid/*` 共用此 Layout（项目头 + ProjectTabs + `<Outlet/>`）。

**ProjectTabs**（tabs 样式复用 `.btn-chip` 语法，新增 `.tabs`/`.tab`，激活项底部 2px `--brand` 下划线）：

| 顺序 | 文案 | 目标 | 激活条件 |
|---|---|---|---|
| 1 | 会话 | `/projects/:pid/chat`（保留当前 sid，没有则不带） | 路径以 `/chat` 开头 |
| 2 | 文档 | `/projects/:pid/docs` | `/docs` |
| 3 | 文件 | `/projects/:pid/files` | `/files` |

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
| 更多操作 | — | 右上角 `⋯` 按钮 → 下拉两项：`重命名`、`删除`（点开不触发卡片跳转 `stopPropagation`） |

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

### 2.2 `/projects/:pid/chat/:sid?` 会话（改 `pages/ChatPage.tsx`）

**布局（`.chat-page` 内，flex 横向）**
```
┌ messages-card (flex:1) ──────────────────────────┬ trace-card 340px ┬
│ panel-head: 会话标题（可空→「新会话」） · 状态徽标   │ 折叠时 40px     │
│ messages（滚动区）                                 │ ↓ 展开见下     │
│ composer（底部固定）                               │                │
└──────────────────────────────────────────────────┴────────────────┘
```

**保留**：气泡、`▍` 流式光标、`thinking` details、`suggest-grid` 空会话建议、composer（Enter 发送 / Shift+Enter 换行、发送/停止）、SSE 帧解析、轨迹 `trace-item`（skill / mcp running/ok/error / agent / usage）、`raw-events` details。
**删除**：`sessions-panel`（D-1）、`appId` prop 与 `createSession({appId})`、页头那句「输入问题 → Pi 规划 → 技能/MCP 调用 → 最终回答」（`ChatPage.tsx:456`，营销口气，去掉）。

**新增交互**

| 交互 | 规格 |
|---|---|
| 未选会话直接输入 | URL 无 `:sid` 时，首次发送：`POST /api/sessions {projectId: pid}` → `navigate(/projects/:pid/chat/:sid, {replace:true})` → 立即 `POST /api/chat` |
| 回答「存为文档」 | 每条 assistant 消息（流结束且非流式中）底部操作行：`复制` + `存为文档`。点 `存为文档` 打开 Modal：`文档名` 输入（默认 `<会话标题或「新文档」>-<YYYYMMDD-HHmm>.md`，自动补 `.md`，校验规则同 §2.3）→ 提交 `POST /api/projects/{pid}/docs`（body：name + content=该条回答 markdown 原文）。成功后消息下方按钮变为 `已存为文档 · 打开`（链接 → `/projects/:pid/docs/<name>`）。失败留在 Modal 内 `Field error` |
| 轨迹折叠 | 沿用：`<details>` 类折叠；`trace-card` 折叠宽度 **340 → 40px**，保留竖排 toggle。**<1200px 时** escape：轨迹卡移到 messages-card 下方，全宽，默认折叠（见 §4 断点） |
| 会话标题 | 侧栏项由 `GET /api/sessions?projectId=` 返回的 `title`（空则 `未命名会话`） |
| 错误 | 流中断：消息气泡下方 `.bubble-error` 一行 `消息发送失败：<message>` + `重试`；401 → 全局横幅 §1.3-4 |

**三态**

| 状态 | 表现 |
|---|---|
| loading（打开 `:sid`） | 消息区 3 条 `.bubble.skeleton` 占位；composer 可用（不禁用） |
| empty（无会话，无消息） | 居中 `Empty`：标题 `开始第一轮对话` + `suggest-grid`（建议项改成 3 条通用：`总结当前项目文档`、`帮我起草一份方案`、`列出这个项目的文件`）；不出现任何业务系统字眼 |
| 不存在（项目/会话 404） | 整页空态：标题 `会话不存在`，正文 `它可能已被删除，或不属于当前用户。`，按钮 `返回项目` → `/projects/:pid/chat` |
| 项目 404 | 标题 `项目不存在` + `返回项目列表` |

**未发身份**（gateway 无 uid）：composer 禁用，placeholder 改 `需要先带身份进入（见顶部提示）`；不发请求。

---

### 2.3 `/projects/:pid/docs/:did?` 文档（新 `pages/DocsPage.tsx`）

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
| 工具条 | 左：文件名 + 状态徽标（`已保存` ok / `未保存` warn / `保存中…` neutral）。右：`编辑 / 预览` 分段切换（`.btn-chip` 两枚）、`删除`（`.btn-ghost.danger`） |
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

### 2.4 `/projects/:pid/files` 文件（新 `pages/FilesPage.tsx`，只读）

**布局（两栏，结构同 DocsPage 但右栏是只读预览）**
```
┌ file-tree 260px ─────────┬ file-viewer flex:1 ────────────────────────────┐
│ 只读徽标 Badge + 说明     │ 路径面包屑（.mono）  [只读]                    │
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
| 只读声明 | 顶部 `Badge tone="neutral"` `只读`，页脚一行 12px muted：`代码文件编辑在 P1（编程模式）开放；文档请在「文档」里编辑` |
| 跳到文档 | 树里 `docs/*.md` 项 hover 出现 `在文档中打开` 链接 → `/projects/:pid/docs/<name>` |
| 预览判定 | ① `.md` → Markdown 渲染；② 其它文本（后端按 UTF-8 可解码判断，或按扩展名白名单 `txt json yaml yml js ts tsx py sh css html log`）→ `<pre class="file-pre mono">`；③ 二进制或 > 512KB → `Empty`：`不支持预览（<KB>）`，不给下载按钮（P0 不做下载） |
| 选中态 | URL query `?path=` 为准（刷新/分享保留） |

**三态**

| 状态 | 表现 |
|---|---|
| loading | 树 5 条 `.skeleton` 行；预览区 `Spinner label="读取文件…"` |
| empty | 空项目（只有 `AGENTS.md` + `docs/` 时不算空）：树正常显示；预览区 `Empty` `从左侧选择一个文件` |
| error | 树失败：`Notice error` + `重试`；单文件失败：预览区 `Notice error`（`文件读取失败：<message>`）；路径越界（400/403）：预览区 `Notice error` 标题 `路径非法`，正文 `只能读取当前项目目录内的文件`，不展示原始 path 拼接 |
| 404 | 预览区 `Empty`：`文件不存在` + `返回文件列表`（清 `?path=`） |

---

### 2.5 `/settings` 实例设置（新 `pages/SettingsPage.tsx`，包住现有 SkillsPage / McpPage）

**布局**
```
page-head：h1「设置」/ 副标题「技能、MCP 与实例信息属于整个实例；只有写权限用户可修改」
tabs：技能 | MCP | 实例信息
tab 内容：
  技能 → SkillsPage 现有卡片区（去掉其页头与独立滚动容器，作为嵌入）
  MCP  → McpPage 现有卡片区（同上）
  实例信息 → 只读卡片：模型 provider/id、Pi 版本、身份模式（local/gateway + hmac 开/关）、存储 schema、技能计数、MCP 计数（全部来自 /api/health）；底部 `.mono` 显示 API 前缀
```

| 项 | 规格 |
|---|---|
| tab 状态 | 存 `localStorage['murre.settingsTab']`（`'skills' | 'mcp' | 'instance'`，默认 `skills`） |
| 只读身份 | 建议 `/api/health` 增 `auth.canWrite: boolean`；为 `false` 时顶部 `Notice tone="info"`：`当前身份（<uid>）只读：技能与 MCP 的修改仅限写权限用户`；所有写按钮（新建/编辑/启停/删除/重连）`disabled` + `title="需要写权限"`。**若后端未提供该字段**：不预判，点击后按 403 处理（横幅 §1.3-5），不猜用户清单 |
| 403 | 写操作返回 403 → 全局横幅 §1.3-5 + 操作弹窗/表单内一行红字，不丢当前输入 |
| 401 | 同 §1.3-4 |

**三态**：loading = 卡片区 `.skeleton` 2 块；empty = 技能/MCP 无数据时沿用现有 `Empty` 文案；error = 沿用现有错误块（SkillsPage/McpPage 已有），嵌入时保留其重试按钮。

---

### 2.6 NotFound（`pages/NotFoundPage.tsx`）

`Empty` 居中：`页面不存在` + `这个地址没有对应的页面` + 按钮 `返回项目列表`（`/projects`）。用于 `*` 路由与 `/projects/:pid/terminal`。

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
| 侧栏 | 248 固定，分区各自滚 | 200 固定；身份块只显示头像 + `title`（hover 出 uid）；会话时间隐藏 | 收起：顶部 48px 条（汉堡 + 项目名 + 头像），点汉堡盖层侧栏（宽 260，遮罩点击关闭） |
| 聊天页 | 消息 `1fr` + 轨迹 `340px`（可折到 40px） | 单列：消息在上、轨迹卡在下（默认折叠，全宽） | 单列；消息气泡 padding 收 16px；composer 吸底（`env(safe-area-inset-bottom)`） |
| 项目网格 | 3 列（min 280） | 2 列 | 1 列 |
| 文档/文件 | 列表 240 / 树 260 + 内容 | 列表 200 / 树 200 + 内容 | 列表收到顶部下拉（`<select>` 选文档/文件），内容全宽；`?path=` 不变 |
| 项目头 | 项目名 + 说明（1 行 ellipsis）+ 更多菜单 + tabs | 同左，说明隐藏 | 项目名 + tabs（横向可滚） |

断点实现：新增 `@media (max-width: 1199px)`、`@media (max-width: 767px)`；现有 `@media (max-width: 1280px/1080px)` 段落里的规则若与新页冲突就删，别叠两层。

---

## 5. 状态矩阵（页面 × 状态）

| 页面 | 加载 | 空 | 错误（含重试） | 无 uid / 非法 uid | 401 | 403 | 404 |
|---|---|---|---|---|---|---|---|
| 侧栏/横幅（全局） | 项目选择器 disabled + `加载中…` | 无项目：选择器只 `全部项目` | 项目清单失败 → 选择器显示 `加载失败` + 重试 icon | 横幅 §1.3-1/2；不请求 | 横幅 §1.3-4 | 横幅 §1.3-5 | — |
| `/projects` | 骨架卡 ×3 | `还没有项目` + 新建 | Notice + 重试 | 空态「需要先带身份」 | 横幅 | — | — |
| `/projects/:pid/chat` | 消息骨架 / 项目头骨架 | 空会话建议 | 流中断行内错误 + 重试 | banner + composer disabled | 横幅 | 文案：问答对所有 uid 开放，不设 403 态 | 项目/会话不存在空态 |
| `/projects/:pid/docs` | 列表骨架 + 行内 Spinner | `还没有文档` | 读失败 Notice + 重试；保存失败行内红字 | banner，不请求 | 横幅 | 若接口返回 403 → Notice「没有编辑权限」+ 预览只读 | 文档不存在空态 |
| `/projects/:pid/files` | 树骨架 + 行内 Spinner | 未选中文件提示 | 树/文件读失败 Notice + 重试；路径非法专属文案 | banner，不请求 | 横幅 | 路径越界 403 → Notice「路径非法」 | 文件不存在空态（清 `?path=`） |
| `/settings` | 卡片骨架 ×2 | 沿用现有空态 | 沿用现有错误块 | banner，不请求 | 横幅 | 横幅 + 写按钮 disabled/行内红字 | — |
| `*` / `terminal` | — | — | — | — | — | — | `页面不存在` + 返回 |

> 401 清理规则：任一请求成功后清掉「401 横幅」；无 uid 横幅不因成功响应清除（它由身份状态决定）。

---

## 6. 关键交互流程（对齐 docs/requirements/01_product_framework.md §3.6）

| # | 流程 | 界面表现（逐步） |
|---|---|---|
| F1 进入 | `/?uid=alice` → `/projects` | `main.tsx` 原有逻辑写 sessionStorage、去地址栏参数不变；落地 `/projects`；无项目 → 空态引导新建 |
| F2 建项目 | `/projects` → 新建 Modal → 提交 | 按钮 `创建中…` → 成功关 Modal → 跳 `/projects/:pid/chat`（新建会话页，URL 无 sid） |
| F3 聊天 | 侧栏 `+ 新会话` 或直接输入 | 首次发送建会话 → URL 变 `…/chat/s_xxx`（replace，不留历史记录）→ SSE 流式 + 轨迹 → 侧栏会话项出现在顶部并高亮 |
| F4 存为文档 | assistant 消息 `存为文档` → Modal → 提交 | 按钮变 `已存为文档 · 打开`；`文档` tab 里列表可见；磁盘落 `users/<uid>/projects/<pid>/docs/<name>.md` |
| F5 文档 | `/projects/:pid/docs` 新建/编辑/保存 | 未保存 → 徽标 `未保存` + 离开确认；保存成功 → `已保存`；刷新后内容来自文件 |
| F6 文件 | `/projects/:pid/files?path=…` | 树只含本项目；点文件预览；越界请求 → 「路径非法」不显示后端拼接路径 |
| F7 设置 | `/settings` tabs | 写权限用户可改；只读身份见 §2.5；403 不丢输入 |
| F8 隔离 | 两标签页 alice / bob | 各自项目/会话/文档/树互不可见；猜别人的 pid/sid → 「项目不存在 / 会话不存在」空态（**不是白屏、不是 500 文案**） |

---

## 7. 走查判据（可量测，每轮 ≤10 条）

**走查方式（按 SOUL 口径）**：`npm run build` + `vite preview` 产物（不是 dev server）；浏览器挂 `window.addEventListener('error')` 与 `unhandledrejection` 两个监听器，**控制台 error = 0**；每个断点（1600 / 1440 / 1200 / 1199 / 767 / 700）**设宽后重载**再读数；一轮最多 2 个页面。读数用 `getComputedStyle` / `getBoundingClientRect` / `innerText`，不靠肉眼。

| # | 定位 | 期望（可量测） |
|---|---|---|
| V1 | `document.body.innerText` 全站（`/projects`、chat、docs、files、settings） | 不含 `业务系统`、`Demo`、`Pi 智能体基座`、`控制台` 子串；`<select>` 数量 ≤1 且其 `id/aria-label` 属于项目选择器 |
| V2 | 侧栏在 1600/1440/1200 宽度 | `aside.getBoundingClientRect().width === 248`；1199 宽度重载后 `=== 200`；700 宽度重载后侧栏为盖层（`position: fixed`，初始不可见） |
| V3 | `/?uid=alice` 进入 | 地址栏不含 `?uid=`；侧栏 `innerText` 含 `alice`；落在 `/projects`；无 `Notice` 错误横幅 |
| V4 | 无 uid 进入 `/?` | `Notice` 标题为 `未带身份`；Network 里**没有**带 `X-User-Id` 的 `/api/*` 请求；页面不是空白（可见空态文案） |
| V5 | `/?uid=../etc` | 红色横幅 `地址栏 uid 非法`；无 `/api/sessions` 请求发出 |
| V6 | `/projects` 卡片数 vs `GET /api/projects` 返回条数 | 相等；卡片内文字与接口 `name/description` 一致；空项目时卡片数为 0 且出现 `还没有项目` |
| V7 | 聊天页 1200 宽 vs 1199 宽重载 | ≥1200：轨迹卡宽 `340±2` 且在消息右侧（`x` 坐标大于消息卡）；1199：轨迹卡在消息卡下方（`y` 坐标更大，宽 = 容器宽） |
| V8 | 「存为文档」后 | 该消息按钮文本含 `已存为文档`；`/projects/:pid/docs` 列表出现该文件名；`GET /api/projects/{pid}/docs/{name}` 返回 200 且含回答原文 |
| V9 | 文档页 编辑→改一个字→不保存直接点另一文档 | 弹出离开确认；确认后原文件 `GET` 内容**不含**改动；点保存后 `GET` 内容含改动、徽标为 `已保存` |
| V10 | `/projects/:pid/files?path=../../etc/passwd` 与猜别人的 `:pid` | 前者预览区出现 `路径非法`；后者整页 `项目不存在`，无 5xx 文案、控制台无 error |

**否决项**（出现即打回，不列入 10 条）：全屏 Spin 遮罩；任一页面出现 `业务系统` 文案或 app 下拉；硬编码 hex 颜色；页面 404 变白屏；写操作 403 时清空用户输入。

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
| H7 | 不改的东西 | `/api/chat` SSE 事件形状、轨迹面板内部结构、`identity.ts` 的 sessionStorage 契约、`/api/skills*`、`/api/mcp/*` 的现有请求体（只搬位置） |
| H8 | 走查由我（Pixel）在 Forge 交付后按 §7 跑 | Forge 交付时贴：`build` 结果、`/api/health`、`/api/projects` 实测响应、以及 A1–A7 的 curl 返回码 |

---

## 9. 未决 / 风险

- 文档列表接口若只返回文件名数组（无 mtime/大小），列表项就只显示文件名——**不要**在界面写「刚刚/2 小时前」这类假时间。
- 现有 `@media (max-width: 1280px)` 与 `(max-width: 1080px)` 里对 `.sessions-panel`、`.app-picker` 的规则在会话列表移入侧栏后可能失效或不适用，需清理，否则 1199 断点的读数会被老规则抢先命中。
- `ProjectLayout` 的 404 空态与全局横幅叠加时，横幅仍可能显示（如 401）——按 §1.3 优先顺序只显示第一条即可。
- P1 的终端入口本期不渲染；若 owner 介意「看不到路线图」，等 P1 spec 再加，不在 P0 放灰按钮。

---

## 10. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-29 | v1.0 | 首版（原 docs/42，随 docs 基线重整迁入 `docs/design/04_ui_ux_design.md`）：IA/9 路由、5 页面布局与组件属性表、三态矩阵、断点 1199/767、走查判据 V1–V10、Forge 落点表、交接注意点 H1–H8 |
| 2026-12-29 | v1.0.1 | 按 `docs/conventions.md` 对齐：frontmatter 引用改仓库根相对路径；补变更记录节 |
