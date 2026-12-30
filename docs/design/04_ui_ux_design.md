---
title: P0 UI/UE 设计：B/S 基本产品形态（项目 → 会话 → 文档 / 文件）
status: ✅ 基线 v1.2.3（v1.2 模型供应商已实施，见 `docs/specs/09_model_providers.md` v1.1；v1.2.1–v1.2.3 订正预设条数说法为 4 条、预设区骨架按实装）
version: v1.2.3
date: 2026-12-30
branch: liuxuan/dual-form（PR #5 已合并到工作区 HEAD ed89a7e）
related: `docs/archive/2026-12-29_布局交互调整_方案.md`、`docs/requirements/01_product_framework.md`（v1.3 §3.5、§3.9、§九）、`docs/specs/03_data_and_api_contract.md`（v1.1）、`docs/specs/09_model_providers.md`（v1.1）
inputs: `docs/requirements/01_product_framework.md`（§3.3–§3.8、§4 P0 A1–A9、§九 I11–I17）、`docs/specs/03_data_and_api_contract.md`、`docs/specs/09_model_providers.md`、frontend/src（React 18 + Vite + react-router-dom v6，零 UI 库）、`docs/archive/35_m1_manual_verify.md`
owner 决定: Q1–Q5 全按 Atlas 推荐（终端/编程不进 P0；uid 维持；移除 apps；文档=项目内 md；代码文件只读、文档可编辑）；v1.1 Q1–Q5 按推荐（形态判定=health.auth.mode；折叠=56px 图标轨；B/S 旧路径重定向 `/chat`；无 pid 时新会话走「上次选中项目→默认项目」；原始事件流随轨迹一起删）；v1.2 模型供应商 5 条按 owner 拍板（配置存 `runtime/model_providers.json` 0600 不建表；Key 明文存文件、界面只显示打码值、编辑留 `***` 表示不改；默认供应商/模型全局一个；每会话只把解析出的那一个供应商写进 `models.json`；只做连通性测试、模型 id 手填、预设带初值） |
---

# P0 UI/UE 设计

## 0. 一句话

把「Pi 能力演示控制台」（对话 / 技能 / MCP 三页 + 业务系统下拉）改成「Murre 工作台」：**侧栏是身份 + 项目 + 会话；主区是项目下的会话 / 文档 / 文件；技能与 MCP 退到 `/settings`；业务系统维度从界面彻底消失。**

**v1.1（布局与交互调整）**：同一套 core 出两种界面视图——**形态 1（`auth.mode=local`）** 保留项目/文档/文件；**B/S（`auth.mode=gateway`）** 只做问答：没有项目入口、项目头、文档/文件页与「存为文档」，会话落在后端自动建的默认项目里但界面不出现「项目」二字。侧栏可折叠成 **56px 图标轨**；「当前项目」下拉并入「会话」面板头行（不再有独立块）；`+ 新会话` 全局可用；**调用轨迹与原始事件流整块删除**（两种形态都删，SSE 与落库不动）。

**v1.2（模型供应商）**：`/settings` 在「MCP」与「实例信息」之间插入 **「模型供应商」** tab：预设三家（DeepSeek / Qwen / MiniMax，点一下带初值进表单）+ 自定义；卡片列表 + 表单弹窗 + 连通性测试三态；默认供应商/模型全局一个（`Badge 默认`）；只读身份写按钮禁用、**测试按钮不禁用**；API Key 全站只显示 `***`。不含会话级模型下拉、不含模型列表拉取（契约 `docs/specs/09_model_providers.md` C1–C6 / Q6–Q10 全选 A）。

复用现有实现，不引依赖、不引组件库：
- 视觉变量沿用 `styles.css` `:root`（`--bg/--panel/--panel-2/--panel-3/--line/--text/--muted/--brand/--ok/--warn/--error/--info/--radius/--radius-sm/--mono/--ring`），**不新增颜色字面量**。
- 原子组件沿用 `components/ui.tsx`（`Badge/Toggle/Notice/Modal/Field/Spinner/Empty/Code`）、`components/icons.tsx`、`components/Markdown.tsx`。
- 路由保持 `react-router-dom` v6，`BrowserRouter` 不变。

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
| D-12 | **供应商表单用现有 `Modal`（宽 560），不做抽屉**：仓里没有抽屉原语，`Modal` 自带遮罩/ESC/焦点圈；新增一个抽屉组件只为一处 | 复用优先（v1.0 起「不引依赖」）。抽屉是 Atlassian 的说法，落到这里＝`Modal` |
| D-13 | **「默认」用 `Badge tone="ok"` `默认`，「已启用」用 `Toggle`，协议用 `Badge tone="neutral"` `openai` / `anthropic`**（展示名 `openai-completions` / `anthropic-messages` 原文放 `title`）。不新造状态点、不加新颜色 | §4.1「禁止自建圆点+文字状态点」「禁止新增状态色」 |
| D-14 | **预设不是预生成的记录**：列表空时显示 **4 张**预设快捷卡（契约 §4 四条：DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际）；**「自定义」不是预设卡**，走 toolbar 的 `+ 新增供应商`；点预设卡＝打开表单并带入 `api`/`baseUrl`/`models` 初值，保存后才成为一条供应商。已添加的预设快捷卡显示 `已添加`（按 `id` 与 `items` 匹配）且不可再点 | 契约 §4「预设只是新建表单的初值，不预置任何 Key」；预生成无 Key 的记录会出现「列表里有、一测就 401」的假数据。I11 要的「列表默认含预设」由这 4 张快捷卡满足（实跑 `.preset-card` = 4） |
| D-15 | **默认模型选在卡片里**：每张卡一行「模型」= `<select>`（列出该供应商 `models`，默认选中 `defaultModelId` 或 `models[0]`）+ `设为默认` 按钮；已是默认的卡显示 `已设为默认`（disabled）而不是再给一个按钮。点 `设为默认` → `POST /api/model-providers/{id}/default {modelId: select.value}` | 全局只有一个默认（owner 第 3 条），多模型供应商需要指定哪个模型；一个 select 解决，不弹第二层选择框。**连带改 V1 的 select 计数**（见 §7.1） |
| D-16 | **Key 输入框 `type=password`，没有「显示」按钮**：新建态空、placeholder `粘贴 API Key（sk-…）`；编辑态回填 `***`，hint `保留 *** 表示不修改`，聚焦即全选（`onFocus` → `select()`），不改就原样提交 `"***"`。空 Key 允许保存（契约 `apiKey` 可空），但该卡 `测试` 按钮 disabled + `title="先填写 API Key"` | owner 第 2 条「界面回显只显示打码值」；给显示按钮等于绕回明文 |
| D-17 | **连通性测试结果就地显示在卡片操作行下方**，不进 Modal、不弹全局 Notice、不改列表：`进行中` → `连通 · 320ms`（ok）/ `HTTP 401 · <脱敏消息截断 120 字>`（error）/ `超过 8s 未响应`（error，无 `httpStatus`）。同一时刻只测一张卡（测别的卡时前一张结果保留） | 结果属于那一张卡，全局讲不清是谁的；`/test` 不落库（契约 §3），状态不该持久化 |
| D-18 | **「默认开关」在表单里，落成两步请求**：保存成功后再 `POST /{id}/default {modelId: models[0].id}`；第二步失败不回滚已保存的供应商，只在表单底部红字 | 契约 `PATCH` 没有 `defaultProviderId` 字段，「保存并设为默认」只能串两次调用；先落供应商再切默认，失败可重试且不丢输入 |
| D-19 | **只读身份下 `测试` 也 disabled**（`title="需要写权限"`）：契约 §3 的 `/test` 是 `POST`，按 `require_writer` 走 | 不给点了必然 403 的按钮（D-3）。若后端把 `/test` 放宽成读权限，去掉这一个条件即可（H16） |

> v1.2 决策口径来自 owner 5 条（前缀见 frontmatter）与 `docs/specs/09_model_providers.md` C1–C6；本节与契约冲突时不改契约、改这里。

### 1.2 侧栏（`App.tsx` 内，拆为 `components/Sidebar.tsx` 亦可）

**两态**：展开（248px，默认）/ 折叠（56px 图标轨，D-8）。状态写 `localStorage['murre.sidebarCollapsed']`（缺省 `'0'`）；折叠按钮在品牌行右端（`.sidebar-toggle`，`aria-label` / `title` = `折叠侧栏` / `展开侧栏`，`aria-expanded={!collapsed}`）；`<768px` 走现有抽屉（`nav-open` + `.scrim`），折叠按钮不渲染。

**展开态，自上而下 4 段**，段间 `gap: 16px`：

| 段 | 内容 | 行为 |
|---|---|---|
| 品牌行 | `LogoMark` + 主标题 `Murre` + 副标题 `智能体工作台` + 右侧折叠按钮 `‹` | 点击 logo 回 `/projects`（形态 1）或 `/chat`（B/S）。**删掉**「Pi 智能体基座 / Demo 控制台」（`App.tsx:107-108`） |
| 身份 | 一行：圆形字母头像（uid 首字母大写）+ `当前用户：<uid>` + 右侧 `切换` 按钮 | 形态 1（`local`）显示 `本地模式`，不显示切换；B/S 无 uid 时显示 `未带身份`（红字），`切换` 可用。`切换` 打开 Modal（见下） |
| 会话面板（R3 合并） | **头行**：形态 1 = `[当前项目 <select>]` + `[+ 新会话]`；B/S = 标签 `会话` + `[+ 新会话]`。**主体** = 会话历史列表（默认视图）：项 = 标题（1 行 ellipsis）+ 相对时间，hover 出删除图标；空态见 §5 | 项目下拉：选项 = `GET /api/projects`（`updatedAt` 倒序），无「全部项目」项（项目页走底部导航）；当前值 = URL `pid` → `localStorage['murre.lastProjectId']`（仍在清单内）→ 第一项；清单为空时显示禁用占位 `默认项目（未归类）`（仅展示，不落库）。选项目 → `navigate('/projects/:pid/chat')` + 写 `murre.lastProjectId`。**`+ 新会话` 全局可用**（仅 `creatingSession`/`!canRequest` 禁用）：形态 1 目标项目 = 当前 `pid` → `lastProjectId`（仍在清单内）→ 不传 `projectId`（后端默认项目）；B/S 不传 `projectId`；成功后跳 `/projects/<pid>/chat/<sid>`（形态 1）或 `/chat/<sid>`（B/S）。当前页有未保存修改时**先确认**，取消则不建会话。失败在面板头下方行内红字，不清空页面。删除：二次确认 Modal → `DELETE /api/sessions/:sid`。当前会话高亮 `.session-item.active` |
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
| 会话标题 | 侧栏项由会话列表接口返回的 `title`（空则 `未命名会话`） |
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

### 2.4 `/projects/:pid/files` 文件（新 `pages/FilesPage.tsx`，只读；**仅形态 1**，B/S 访问重定向 `/chat`）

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

### 2.5 `/settings` 实例设置（新 `pages/SettingsPage.tsx`，包住现有 SkillsPage / McpPage；两形态相同）

**布局**
```
page-head：h1「设置」/ 副标题「技能、MCP、模型供应商与实例信息属于整个实例；只有写权限用户可修改」
tabs：技能 | MCP | 模型供应商 | 实例信息
tab 内容：
  技能 → SkillsPage 现有卡片区（去掉其页头与独立滚动容器，作为嵌入）
  MCP  → McpPage 现有卡片区（同上）
  模型供应商 → ModelProvidersPanel（§2.5.1，v1.2）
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

### 2.5.1 「模型供应商」tab（v1.2，新 `pages/ModelProvidersPanel.tsx`；两形态相同）

**布局**
```
embed-page
embed-toolbar：[Badge 实例级配置] [Badge 默认：DeepSeek / deepseek-chat ｜ 未设默认]  <spacer>  [刷新] [+ 新增供应商]
预设快捷区（.preset-row，4 张 .preset-card＝契约 §4 四条预设；「自定义」不是预设卡，见 toolbar 的「+ 新增供应商」）：
  ┌ DeepSeek ──────────┐ ┌ Qwen（通义千问）───┐ ┌ MiniMax（国内）────┐ ┌ MiniMax（国际）────┐
  │ openai · api.deepseek.com │ │ openai · dashscope.aliyuncs… │ │ anthropic · api.minimaxi.com/anthropic │ │ anthropic · api.minimax.io/anthropic │
  │ 1 个模型：deepseek-chat │ │ 1 个模型：qwen-plus │ │ 1 个模型：MiniMax-M2 │ │ 1 个模型：MiniMax-M2 │
  │ [添加]（或 已添加）    │ │ [添加]             │ │ [添加]             │ │ [添加]             │
  └─────────────────────┘ └────────────────────┘ └────────────────────┘ └────────────────────┘
列表区（section.item-list，每张卡 article.item-card）：
  ┌──────────────────────────────────────────────────────────────────────┐
  │ item-head：DeepSeek [默认] [openai] [已停用?]                [Toggle] │
  │ item-meta：标识 deepseek ｜ 端点 https://api.deepseek.com ｜ Key *** │
  │            默认模型 [deepseek-chat ▾] [设为默认]                       │
  │ item-foot：操作行 [测试] [编辑] [删除]                                │
  │            .test-state：● 连通 · 320ms   /   ● HTTP 401 · Invalid key │
  └──────────────────────────────────────────────────────────────────────┘
```

| 区域 | 规格 |
|---|---|
| toolbar | 三个 Badge 复用 MCP 页写法（`.embed-toolbar`）：`实例级配置`(warn)、`默认：<名称> / <modelId>`(ok，无默认时 `未设默认` + tone neutral)、`刷新`（ghost，loading 时 disabled）、`+ 新增供应商`（primary，`disabled={readOnly}`，`title="需要写权限"`）。**不加**「拉取模型列表」按钮（owner 第 5 条） |
| 预设快捷区 | 数据来自 `GET /api/model-providers` 的 `presets`（契约 §4 四条：DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际，**共 4 张 `.preset-card`**；「自定义」不是预设卡，是 toolbar 的 `+ 新增供应商`）；每张 `.preset-card` 宽 `flex: 1 1 220px`，内容 = 展示名(16/600) + 协议 Badge + `baseUrl`(mono 12.5 ellipsis, title 全) + `N 个模型：<前两个 id>`。按钮 `添加`（`.btn .btn-primary .tiny`）→ 打开表单并带入 `api/baseUrl/models`（名称 = 预设展示名）。`items` 里已有同 `id`（`deepseek`/`qwen`/`minimax-cn`/`minimax`）→ 该卡按钮变 `.btn-chip` `已添加`（disabled）。`readOnly` → 按钮 disabled + `title="需要写权限"`。响应里没有 `presets` 字段 → 整区不渲染、不报错 |
| 卡片 · 头部 | `名称`（`.item-name`，1 行 ellipsis，`title` 全名）+ `默认`（`isDefault===true` → `Badge tone="ok"`）+ 协议（`Badge tone="neutral"`：`openai` / `anthropic`，`title` 为 `openai-completions` / `anthropic-messages`）+ `enabled===false` → `Badge tone="neutral"` `已停用` 且卡片加 `is-off` 类（复用 MCP 写法）；右端 `Toggle`（checked=`enabled`，`PATCH {enabled}`），disabled = `readOnly` 或 `busy` |
| 卡片 · meta | 三行 `.meta-row`：`标识`= `id`（mono）、`端点`= `baseUrl`（mono，ellipsis，`title` 全）、`Key`= `apiKey === '***' ? '***' : '未填写'`（**任何情况不得渲染真实 Key 字符**）。第四行 `默认模型`：`<select>`（选项 = `models.map(m => m.id)`，选中值 = 该供应商为默认时取 `defaultModelId`，否则取 `models[0].id`）+ 右侧按钮：非默认 → `设为默认`（ghost tiny，disabled=`readOnly` 或 `busy`）→ `POST /api/model-providers/{id}/default {modelId: select.value}`；已是默认 → `已设为默认`（ghost tiny，disabled） |
| 卡片 · 操作行 | `测试`（ghost tiny，见下表三态；disabled 当 `apiKey !== '***'`（`title="先填写 API Key"`）或 `readOnly`（`title="需要写权限"`，见下注））、`编辑`（ghost tiny，disabled=readOnly → 打开表单，带入该条全部字段，Key 回填 `***`）、`删除`（`.btn-ghost .tiny .danger`，disabled=readOnly，打开 `ConfirmModal`：标题 `删除供应商「<name>」？`，正文 `删除后默认供应商会被清空（会话回落 env 配置）；历史记录里的模型快照保留。`，确认 → `DELETE /api/model-providers/{id}` → 重拉列表 + 行内 ok Notice `已删除 <name>`） |
| 停用/设默认成功提示 | 成功后就地一行 `.notice` 级提示（`Notice tone="ok"`，可关）：启停 → `已启用/已停用 <name>`；若停用的是默认供应商，追加 `；默认已清除，会话回落 env 配置`。设默认 → `默认已切到 <name> / <modelId>；已开空闲会话将重启`（文案不猜会话数，后端响应没有就不写数字） |
| 删除默认供应商 | 不额外拦：删完按上面提示「默认已清除」，toolbar 默认 Badge 变 `未设默认` 并重拉 `GET` 确认 `defaultProviderId: null` |

**连通性测试三态**（D-17；就地显示在卡片操作行下方 `.test-state`，不进 Modal）：

| 态 | 触发 | 表现（可量测） |
|---|---|---|
| idle | 未测 / 刷新列表后 | 无 `.test-state` 节点；按钮文案 `测试` |
| 进行中 | 点 `测试` → `POST /api/model-providers/{id}/test` | 按钮 `disabled` 且文案 `测试中…`；`.test-state` 显示行内 `Spinner` + `正在测试 <baseUrl>`；同一卡不可重复点（其它卡的按钮可点） |
| 成功 | `{ok:true, latencyMs}` | `.test-state` = `Badge tone="ok"` `连通` + `<latencyMs>ms`（12px muted）；保留到下次测试或刷新 |
| 失败 | `{ok:false, httpStatus?, errorMessage?}` | `.test-state` = `Badge tone="error"` `失败` + 一行 `HTTP <httpStatus> · <errorMessage 截断 120 字>`；无 `httpStatus` → `网络错误 · <同上>`；`errorMessage` 里仍出现 `sk-`/`Bearer`/`key=` 时前端按 `services/history.py:29 redact()` 同规则再打码后才渲染（双保险） |
| 超时 | 请求 > 8s 未回 | 前端计时到 8s → `.test-state` 显示 `Badge tone="error"` `失败` + `超过 8s 未响应`（后端也会超时返回，两条路径文案一致） |
| 401 / 403（接口级） | 请求本身被拒 | 不写 `.test-state`：401 → 横幅 §1.3-4；403 → 横幅 §1.3-5 |

> 注：契约 §3 的 `/test` 是 `POST`，按 `require_writer` 走（写接口）。所以**只读身份下 `测试` 也 `disabled` + `title="需要写权限"`**——不给用户一个点了必然 403 的按钮（同 D-3）。若 Forge 把 `/test` 放开成读权限，只需把 `测试` 的 disabled 条件去掉 `readOnly` 一项，其余不动（H16）。

**三态**

| 状态 | 表现 |
|---|---|
| loading | toolbar 下 2 张 `.item-card.skeleton`（高 96，脉冲）；**预设区不单独渲染骨架**（`presets` 与列表同一个 `GET` 响应，到货后一起渲染，实装如此）；toolbar `刷新` disabled |
| empty（`items.length === 0`） | 列表区 `Empty`：`还没有供应商` + 一行 `从上面的预设添加，或点「+ 新增供应商」`；`readOnly` 时第二行改 `需要写权限用户添加`。预设快捷区仍显示 |
| error（列表拉取失败） | toolbar 下 `Notice tone="error" title="加载失败 <code>"` + `message` + `重试` 按钮（`.btn-ghost .tiny`，重跑 `GET`）；预设区与列表区不渲染假数据 |
| 写操作失败 | 行内 `Notice tone="error"`（表格上方）`title="<动作>失败 <code>"` + `message`；**不清空已填表单**、不丢当前 tab；`PROVIDER_EXISTS`(409) 标题 `标识已存在`、正文 `换一个名称或标识`；`PROVIDER_INVALID`(400) 按后端 `message`；`PROVIDERS_UNAVAILABLE`(500) 正文加一行 `配置文件读写失败（磁盘/权限），默认未改变` + `重试`；`PROVIDER_NOT_FOUND`(404) 正文 `该供应商已不存在，正在刷新列表` + 自动重拉 |
| 401 / 403 | 同 §2.5 顶部规则 |

---

### 2.5.2 「新增 / 编辑供应商」表单（`components/ProviderFormModal.tsx`，`Modal` 宽 560；v1.2）

**字段表**（组件属性见 §3.2；类型与校验对齐契约 §1）

| 字段 | 控件 | 类型 / 取值 | 必填 | 默认值 | 校验与错误文案（就地 `.field-error`，不发请求） |
|---|---|---|---|---|---|
| 预设（仅新建） | `<select>`：`自定义` / `DeepSeek` / `Qwen（通义千问）` / `MiniMax（国内）` / `MiniMax（国际）` | 预设 key | 否 | `自定义`（从预设快捷卡进来时预选对应项） | 选中即覆盖 `api/baseUrl/models/名称`；覆盖时表单内一行 muted `已带入 <预设名> 初值，可继续修改`；编辑态不渲染该字段 |
| 名称 | `<input type=text>` | `string` | 是 | 预设展示名 或 空 | trim 后 1–64 字 → `名称必填（1–64 字）` |
| 标识 | `<input type=text class=mono>`；编辑态为只读一行 | `string` | 否 | 留空（后端按 name 生成 slug） | `^[a-z0-9][a-z0-9-]{0,31}$` → `只允许小写字母、数字、连字符，首位不能是连字符，最长 32 位`；编辑态不可改（只显示，`title="标识不可修改"`） |
| 协议 | 分段 `.btn-chip` ×2：`openai` ｜ `anthropic` | `'openai-completions' \| 'anthropic-messages'` | 是 | `openai-completions` | 总有值，无错误态；选 `anthropic` → 端点 placeholder 变 `https://api.minimaxi.com/anthropic` |
| Base URL | `<input type=text class=mono>` | `string` | 是 | 预设的 `baseUrl` 或 空 | 必须 `http://` 或 `https://` 开头 → `地址需以 http:// 或 https:// 开头`；保存前 trim 并去尾斜杠 |
| API Key | `<input type=password>` | `string` | 否 | 新建：空；编辑：`***`（占位值） | 无格式校验（不猜厂商前缀）；hint 新建 `可留空，之后再填` / 编辑 `保留 *** 表示不修改原 Key`；聚焦全选；`***` 原样提交 = 不改 |
| 模型清单 | 行式列表 `.model-rows`：每行 `[id 输入 class=mono] [显示名输入（可选）] [删行]`，底部 `+ 加一行` | `Array<{ id: string; name?: string }>` | 是（≥1） | 预设的 `models` 或 `[{id:''}]` | 空 → `至少填一个模型`；某行 id 空 → `模型 id 必填`；同一表单内 id 重复 → `模型 id 重复：<id>`；删到只剩 1 行时删行按钮 disabled |
| 默认开关 | 复选 `<label><input type=checkbox> 保存后设为默认</label>` | `boolean` | 否 | 新建：`items.length === 0` 时为 `true`；其余 `false`；编辑态初始=是否当前默认（勾选框只增不减：已默认时显示为勾选且 disabled） | 保存成功后若勾选 → 追加 `POST /api/model-providers/{id}/default {modelId: models[0].id}`；该调用失败 → Modal 不关，底部一行红字 `已保存，但设为默认失败：<message>`（不回滚供应商） |

**按钮与提交**

| 元素 | 规格 |
|---|---|
| 标题 | 新建 `新增供应商`；编辑 `编辑供应商 · <name>` |
| 取消 | ghost；有改动（dirty）时点取消/关闭 → `window.confirm('放弃未保存的修改？')`，未改动直接关 |
| 提交 | primary；新建 `添加`、编辑 `保存`；提交中 `保存中…` 且两个按钮都 disabled；成功 → 关 Modal → 重拉列表 → 行内 ok `已添加 <name>` / `已保存 <name>`；失败 → **不关**，`409 PROVIDER_EXISTS` → 名称/标识字段下红字 `标识已存在：<id>`，其余 4xx → Modal 底部一行 `保存失败 <code>：<message>`（Key 已脱敏，不在红字里回显输入内容） |
| 布局 | 单列 `gap: 12px`；`模型清单` 行 `.model-row` 用 grid `1.2fr 1fr auto`；≤767px 时 `.model-row` 改单列堆叠、Modal 全屏（`width: 100%`，`max-height: 100vh`，内容区自己滚） |

---

### 2.6 NotFound（`pages/NotFoundPage.tsx`）

`Empty` 居中：`页面不存在` + `这个地址没有对应的页面` + 按钮 `返回项目列表`（`/projects`；B/S 为 `返回会话` → `/chat`）。用于 `*` 路由与 `/projects/:pid/terminal`。

> `/projects` 项目列表页（§2.1）**仅形态 1 可达**；B/S 下该路径重定向 `/chat`（§1.4）。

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

### 3.1c v1.2 模型供应商 · 文件级 delta（Forge 按此施工）

| 文件 | 动作 | 改动 |
|---|---|---|
| `frontend/src/types.ts` | 改 | 加 `ProviderApi = 'openai-completions' \| 'anthropic-messages'`、`ProviderModel { id: string; name?: string; contextWindow?: number; maxTokens?: number }`、`ModelProvider { id; name; preset: string \| null; api: ProviderApi; baseUrl; apiKey; models: ProviderModel[]; enabled: boolean; isDefault: boolean; createdAt?; updatedAt? }`、`ProviderPreset { preset; name; api; baseUrl; models: ProviderModel[] }`、`ModelProvidersResponse { items: ModelProvider[]; defaultProviderId: string \| null; defaultModelId: string \| null; presets?: ProviderPreset[] }`、`ProviderTestResult { ok: boolean; httpStatus?: number; latencyMs: number; errorMessage?: string }` |
| `frontend/src/api.ts` | 改 | 加 7 个函数（路径按 `docs/specs/09_model_providers.md` §3）：`listModelProviders()`、`createModelProvider(body)`、`getModelProvider(id)`、`patchModelProvider(id, body)`、`deleteModelProvider(id)`、`setDefaultModelProvider(id, modelId?)`、`testModelProvider(id)`。`testModelProvider` 用 `AbortController` 设 8s 超时；HTTP 200 即返回 `ProviderTestResult`（失败在 body 里，不抛错），4xx/5xx 仍按 `request<T>` 抛 `ApiError` |
| `frontend/src/pages/SettingsPage.tsx` | 改 | `Tab` 加 `'providers'`；`TABS` 顺序 `技能 / MCP / 模型供应商 / 实例信息`；localStorage 读取认 `'providers'`；只读 Notice 文案按 §2.5；`tab === 'providers'` 渲染 `<ModelProvidersPanel readOnly={readOnly} />` |
| `frontend/src/pages/ModelProvidersPanel.tsx` | 新 | §2.5.1：toolbar + 预设快捷区 + 卡片列表 + 测试三态 + 删除确认（`ConfirmModal` 复用）；表单交给 `ProviderFormModal` |
| `frontend/src/components/ProviderFormModal.tsx` | 新 | §2.5.2 表单；props 见 §3.2 |
| `frontend/src/components/ui.tsx` | 不改 | 复用 `Modal/Badge/Notice/Field/Toggle/Empty/Skeleton/Spinner` |
| `frontend/src/styles.css` | 改 | 末尾新段 `.preset-row/.preset-card`、`.model-rows/.model-row`、`.test-state`、`.provider-actions`（§3.3）；不改 `:root`、不写 hex |
| 后端 / 契约 / openapi / `03` / `06` / `07` | 不改 | 见 `docs/specs/09_model_providers.md` §7 影响面（另一张单子），此处只列前端 |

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
| `creatingSession` | `boolean` | `false` | 否 | `+ 新会话` 进行中（禁用） |
| `canCreateSession` | `boolean` | `true` | 否 | `!canRequest` 时为 `false` |
| `newSessionError` | `string \| null` | `null` | 否 | 头行下方行内红字 |
| `onNewSession` | `() => void` | — | 是 | 全局新会话 |
| `onOpenSession` | `(sid: string) => void` | — | 是 | 点会话项 |
| `onDeleteSession` | `(sid: string) => void` | — | 是 | 删除会话（调用方做二次确认） |
| `onSwitchUser` | `() => void` | — | 是 | 打开切换用户 Modal |

**ChatPage（v1.1 prop delta）**

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `isBS` | `boolean` | — | 是 | 由 `App.tsx` 传入；控制「存为文档」、`suggest-grid` 文案、建会话是否传 `projectId` |
| `canSaveAsDoc` | `boolean` | `!isBS` | 否 | 形态 1 为 `true`；B/S 为 `false`（不渲染按钮） |

**ModelProvidersPanel**（v1.2，§2.5.1）

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `readOnly` | `boolean` | `false` | 否 | `auth.canWrite === false`；写按钮与 `测试` 全 disabled |

**ProviderCard**（Panel 内，可不单独抽文件）

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `provider` | `ModelProvider` | — | 是 | 卡片数据（`apiKey` 已是 `***` 或 `''`） |
| `defaultModelId` | `string \| null` | `null` | 否 | `provider.isDefault` 时为当前全局默认模型 |
| `readOnly` | `boolean` | `false` | 否 | 写权限 |
| `busy` | `boolean` | `false` | 否 | 该卡正在启停/设默认/删除 |
| `testing` | `boolean` | `false` | 否 | 该卡正在测试（按钮 `测试中…`） |
| `testResult` | `{ ok: boolean; latencyMs?: number; httpStatus?: number; message?: string } \| null` | `null` | 否 | 已脱敏、已截断的结果；`null` = 未测 |
| `onToggle` | `(enabled: boolean) => void` | — | 是 | 启停 |
| `onSetDefault` | `(modelId: string) => void` | — | 是 | 设为默认（模型取自卡内 `<select>`） |
| `onTest` | `() => void` | — | 是 | 连通性测试 |
| `onEdit` | `() => void` | — | 是 | 打开编辑表单 |
| `onDelete` | `() => void` | — | 是 | 调用方弹 `ConfirmModal` |

**ProviderFormModal**（v1.2，§2.5.2）

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `open` | `boolean` | — | 是 | 是否显示 |
| `mode` | `'create' \| 'edit'` | `'create'` | 否 | 决定标题、是否渲染预设下拉、标识是否只读 |
| `initial` | `ModelProvider \| null` | `null` | 否 | 编辑态回填；`apiKey` 已为 `'***'` |
| `presetKey` | `string \| null` | `null` | 否 | 从预设快捷卡进来时的预选预设 key |
| `presets` | `ProviderPreset[]` | `[]` | 否 | 预设下拉与初值来源 |
| `submitting` | `boolean` | `false` | 否 | 提交中禁用按钮 |
| `serverError` | `string \| null` | `null` | 否 | Modal 底部一行（不含 Key） |
| `isCurrentDefault` | `boolean` | `false` | 否 | 编辑态的「默认开关」初值 |
| `onSubmit` | `(v: ProviderFormValue) => void` | — | 是 | 已 trim/去尾斜杠的合法值 |
| `onClose` | `() => void` | — | 是 | 取消/关闭（dirty 时调用方先确认） |

```ts
type ProviderFormValue = {
  name: string;
  id?: string;                 // 仅新建态；空 = 后端按 name 生成 slug
  api: 'openai-completions' | 'anthropic-messages';
  baseUrl: string;
  apiKey: string;              // 编辑态未改则原样为 '***'
  models: Array<{ id: string; name?: string }>;
  makeDefault: boolean;        // 保存成功后追加 POST /{id}/default {modelId: models[0].id}
};
```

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
| `.preset-row` / `.preset-card`（v1.2） | `.preset-row{display:flex; flex-wrap:wrap; gap:12px; margin:12px 0}`；`.preset-card{flex:1 1 220px; min-width:0; background:var(--panel); border:1px solid var(--line); border-radius:var(--radius); padding:12px 14px; display:flex; flex-direction:column; gap:6px}`；卡内按钮 `align-self:flex-start` |
| `.provider-model-select`（v1.2） | 复用 `.app-picker select` 写法，加 `max-width:220px; min-width:0`（与 `设为默认` 同处 `.meta-row dd > .row.gap`） |
| `.provider-actions`（v1.2） | `display:flex; flex-wrap:wrap; gap:8px; align-items:center`（卡片操作行） |
| `.test-state`（v1.2） | `display:flex; align-items:center; gap:6px; font-size:12px; color:var(--muted); margin-top:6px; overflow-wrap:anywhere`；失败文案沿用 `.err-text`（`color:var(--error)`） |
| `.model-rows` / `.model-row`（v1.2） | `.model-rows{display:flex; flex-direction:column; gap:8px}`；`.model-row{display:grid; grid-template-columns:1.2fr 1fr auto; gap:8px; align-items:center}`；`@media (max-width:767px){.model-row{grid-template-columns:1fr}}` |
| 删（v1.1） | `.trace-card` `.trace-toggle` `.trace-list` `.trace-item` `.trace-head` `.trace-desc` `.trace-detail` `.raw-events` `.raw-list` `.raw-row` 整段；`.agent-shell` 由两列改单列（`display:flex`，唯一子项 `messages-card` `flex:1; min-width:0`） |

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
| 设置 › 模型供应商（v1.2） | 预设卡一行 4 张（`flex:1 1 220px`）；供应商卡全宽、`.item-head` 一行放得下（名称 ellipsis）；`ProviderFormModal` 宽 560 | 预设卡 2 列 ×2 行；卡片 meta 行照常；Modal 宽 520 | 预设卡 1 列；`.item-head` / `.provider-actions` 允许换行（`flex-wrap:wrap`）；模型 select 与 `设为默认` 纵向；`.model-row` 单列；Modal 全屏（`width:100%`、`max-height:100vh`、内容区滚动、底部按钮吸底 `env(safe-area-inset-bottom)`） |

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
| `/settings` › 模型供应商（v1.2） | 卡片骨架 ×2（高 96），预设区不单独渲染骨架 | `还没有供应商` + 指向预设快捷区 | 列表失败 `Notice error` + `重试`；写操作失败行内 `Notice error`（409 `标识已存在`、400 按后端 message、500 `PROVIDERS_UNAVAILABLE` 提示默认未改变、404 自动重拉） | banner，不请求 | 横幅 | 横幅 + 写按钮与 `测试` disabled（`title=需要写权限`）、表单内红字 | `PROVIDER_NOT_FOUND` → 行内「该供应商已不存在，正在刷新列表」+ 自动重拉（无整页 404） |
| `*` / `terminal` | — | — | — | — | — | — | `页面不存在` + 返回（形态 1 `/projects`；B/S `/chat`） |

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

> 每轮取 10 条以内（V10 与 V10b 二选一，按当轮页面）。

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

### 7.3 模型供应商 tab（v1.2，两形态共用；编号续 W 组：W11–W16）

> 位置：`/settings` → tab「模型供应商」，两形态界面相同；`local` 与 `gateway`（`WRITE_USER_IDS=alice,bob`）各跑一遍，一轮取 ≤6 条。`error` / `unhandledrejection` 监听口径同 §7 开头。

| # | 定位 | 期望（可量测） |
|---|---|---|
| W11 | `/settings` tab 条 | `role=tab` 文案顺序 = `技能 / MCP / 模型供应商 / 实例信息`；点「模型供应商」→ `localStorage['murre.settingsTab'] === 'providers'`，**重载后仍停在该 tab**；`.embed-toolbar` 内 Badge 文案含 `实例级配置`，以及 `默认：` 或 `未设默认` 之一 |
| W12 | 预设快捷区与列表 | `GET /api/model-providers` 返回 n 条 → `.item-list .item-card` 数 === n；`.preset-card` 数 === `presets.length`（契约 §4 的 4 条预设：DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际；**「自定义」不是预设卡**，是 toolbar 的 `+ 新增供应商`）；已存在同 id 的预设卡按钮文案 `已添加` 且 `disabled`；`items` 为空时出现 `还没有供应商` 且 `.preset-card` 仍在（空态不清掉预设入口） |
| W13 | 只读身份 `charlie`（不在 `WRITE_USER_IDS`） | 顶部 `Notice` 文案含 `模型供应商`；`+ 新增供应商`、每张卡 `编辑`/`删除`/`设为默认`、`Toggle`、`测试` 全 `disabled` 且 `title === '需要写权限'`；`.embed-toolbar` 里除 `刷新` 外无可点按钮 |
| W14 | 表单校验（写权限用户 `alice`） | 打开 `+ 新增供应商`：名称留空点 `添加` → 名称下 `.field-error` 且 Network **无** `POST /api/model-providers`；Base URL 填 `ftp://x` → `地址需以 http:// 或 https:// 开头`；模型行删空 → `至少填一个模型`；两行同 id → `模型 id 重复：<id>`；标识填 `Bad_ID` → 正则文案。四条都只出红字、不提交 |
| W15 | 编辑态 Key 打码（I12） | 打开既有供应商 `编辑`：`input[type=password].value === '***'`；**不动 Key 直接保存** → Network `PATCH /api/model-providers/<id>` 请求体 `apiKey === '***'`；随后 `GET /api/model-providers` 响应与卡片 meta 行 `apiKey` 仍是 `***`；`document.body.innerText` 与所有请求/响应体不含 `sk-` 开头的字符串 |
| W16 | 连通性测试三态（I14） | 点 `测试`：按钮立刻 `disabled` 且文案 `测试中…`，`.test-state` 出现 `Spinner`；错误 Key 的供应商 → `.test-state` 含 `失败` 与 `HTTP 401`；可用供应商 → 含 `连通` 与正整数 `ms`；测完按钮文案回 `测试`；`apiKey === ''` 的卡 `测试` 为 `disabled` 且 `title === '先填写 API Key'` |

**否决项**（出现即打回，不列入 10 条）：全屏 Spin 遮罩；形态 1 出现 `业务系统` 文案或 app 下拉；**B/S 界面出现「项目/未归类/文档/文件」字样或项目下拉**；聊天页仍有轨迹卡/「调用轨迹」；折叠态文字溢出或横向滚动；硬编码 hex 颜色；页面 404 变白屏；写操作 403 时清空用户输入；折叠状态刷新丢失；**v1.2 新增：界面/标题/日志里出现明文 API Key（`sk-`…），或给 Key 输入框做「显示明文」按钮；只读身份下出现可点的写按钮；连通性测试结果用整页 Modal/全局 Notice 代替就地 `.test-state`**。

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
| H14 | v1.2 `apiKey` 只有两种合法前端取值 | `'***'`（有 Key，后端回显）与 `''`（没填）。前端**不缓存**用户刚输入的明文 Key（保存成功即丢，不进 `localStorage`/state 之外的任何地方）；卡片 meta 行与任何文案都不读真值（前端也拿不到）。测试失败消息渲染前再按 `redact` 规则过一遍（§2.5.1 表） |
| H15 | v1.2 表单两步提交与并发 | 保存 → 关 Modal → 重拉；`makeDefault` 勾选时追加 `POST /{id}/default {modelId: models[0].id}`，第二步失败只红字、不回滚。启停/设默认/删除各自 `busy` 锁该卡，避免连点；删除默认供应商后必须重拉一次 `GET` 确认 `defaultProviderId: null`（契约 §3 DELETE 行要求） |
| H16 | v1.2 `/test` 的权限与超时 | 本设计按契约把 `/test` 当写接口（`require_writer`）：只读身份下 `测试` disabled（D-19）。若实现把 `/test` 放开为读权限，把 `测试` 的 disabled 去掉 `readOnly` 一项即可，判据 W13 同步改。前端 `AbortController` 8s 与后端超时一致，两边文案都是 `超过 8s 未响应`。`/test` 不写 `runs`/`events`（契约 §3），界面也不要把它当持久状态（W16 断言刷新后 `.test-state` 消失） |
| H17 | v1.2 预设快捷卡不是预生成记录（D-14） | 后端**不要**为了「列表默认有 4 条预设」去 seed 四条空 Key 记录；前端用 `presets` 渲染快捷卡，按 `id` 与 `items` 匹配显示 `已添加`。当前 4 条预设的 key 是 `deepseek`/`qwen`/`minimax-cn`/`minimax`（契约 §4，v1.1）；若后端改 key 或加预设，前端映射不能写死展示名与条数 |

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
- **v1.2 I11 与契约的张力**：I11 写「列表默认含 3 个内置预设」，契约 §4 写「预设只是新建表单的初值，不预置任何 Key」。本设计按契约，用预设快捷卡满足 I11（D-14）；若要「预生成三条空 Key 记录」，得改契约 §4 与后端 `GET` 行为，会多出 3 条一测就 401 的数据——不建议。
- **v1.2 预设里的模型 id 会过期**：`deepseek-chat` / `qwen-plus` / `MiniMax-M2` 只是常量（契约 A-p1）；厂商改名后预设卡显示旧 id，界面不校验模型是否存在（本期不拉 `/models`），靠用户在表单里手改。
- **v1.2 只读身份测不了连通性**：`/test` 是 POST（D-19），只读用户看不到可点的测试按钮；若 owner 要只读也能测，得后端把 `/test` 放开成读权限（H16）。
- **v1.2 测试结果不持久**：`/test` 不落库，刷新/切 tab 就没了；这是设计意图（测试结果属于当下操作，不是配置）。
- **v1.2 设「非首个模型」当默认要两步**：表单的「默认开关」用 `models[0]`（D-18），换另一个模型得保存后在卡片 select 里选再点 `设为默认`；本期接受，不把默认模型选择塞进表单（否则要多一个联动 select）。

---

## 10. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-29 | v1.0 | 首版（原 docs/42，随 docs 基线重整迁入 `docs/design/04_ui_ux_design.md`）：IA/9 路由、5 页面布局与组件属性表、三态矩阵、断点 1199/767、走查判据 V1–V10、Forge 落点表、交接注意点 H1–H8 |
| 2026-12-29 | v1.0.1 | 按 `docs/conventions.md` 对齐：frontmatter 引用改仓库根相对路径；补变更记录节 |
| 2026-12-29 | v1.1 | 布局与交互调整（owner 5 条，方案 `docs/archive/2026-12-29_布局交互调整_方案.md` R1–R5 / Q1–Q5 按推荐）：§0 两形态视图；§1 shell 三图（形态 1 / B/S / 折叠 56px）；§1.1 新增 D-7–D-11；§1.2 侧栏两态 + 会话面板合并头行 + 全局 `+ 新会话`；§1.4 B/S 路由与旧路径重定向；§2.2 单列删轨迹、两形态差异表、「存为文档」仅形态 1；§2.3/2.4/2.6 标注仅形态 1；§3.1b 文件级 delta；§3.2 Sidebar / ChatPage 属性表；§3.3 CSS 增删；§4.2 56px 折叠与单列；§5 状态矩阵补 B/S 行；§6 F1–F9；§7 判据拆 7.1（V1–V10b）/ 7.2（W1–W10），V7 轨迹卡作废、V1 `select` 计数按形态拆；§8 H7 修订 + H9–H13；§9 补 4 条 v1.1 风险 |
| 2026-12-30 | v1.2 | 模型供应商（`docs/specs/09_model_providers.md` v1.0、`docs/requirements/01_product_framework.md` v1.3 §九 I11–I17；owner 5 条已拍板）：§0 v1.2 段；§1.1 新增 D-12–D-19；§2.5 tabs 扩为 4 个 + 只读 Notice 文案 + `providers` 存 localStorage；新增 §2.5.1「模型供应商」tab（toolbar / 预设快捷区 / 卡片五区 / 测试三态 / 空态 / 四个新错误码文案）与 §2.5.2 表单（8 字段表 + 校验文案 + 两步提交）；§3.1c 前端文件级 delta；§3.2 ModelProvidersPanel / ProviderCard / ProviderFormModal 属性表 + `ProviderFormValue`；§3.3 五个新 CSS 类；§4.2 三断点；§5 状态矩阵新行；§7.1 V1 `select` 计数收到侧栏（`aside select`），新增 §7.3 W11–W16 与 3 条 v1.2 否决项；§8 H14–H17；§9 补 5 条 v1.2 风险 |
| 2026-12-30 | v1.2.1 | 订正 §7.3 W12 的预设卡计数：`presets.length` 按契约 §4（v1.1）是 **4** 条（DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际），删掉误写的「（3）」；并注明「自定义」不是预设卡、是 toolbar 的 `+ 新增供应商`（实现 `services/providers.py` PRESETS 4 条、`ModelProvidersPanel.tsx` 每预设一张 `.preset-card`）。W11、W13–W16 无同类数字，未改。状态行同步 v1.2 已实施 |
| 2026-12-30 | v1.2.2 | 同源订正（Nexus 确认按 4 条预设计）：D-14、§2.5.1 预设快捷区图与表格行、§4.2 断点表改为 **4 张预设卡**（DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际）并写明「自定义」不是预设卡、是 toolbar 的 `+ 新增供应商`；§2.5.1 loading 行与 §5 状态矩阵的「预设区骨架 3 块」按实装改掉（`ModelProvidersPanel.tsx` 只渲染 2 张 `.item-card.skeleton`，预设区随同一个 `GET` 一起到、不单独出骨架）。`docs/requirements/01_product_framework.md` §9.5 I11 仍写「3 个内置预设（DeepSeek / Qwen / MiniMax）」，属 Atlas 的需求文档，未改，已报 Nexus |
| 2026-12-30 | v1.2.3 | 订正 §8 H17：「列表默认有 3 个预设」→「4 条预设」，seed 三条空 Key 记录 → 四条；预设 key 清单补全为 `deepseek`/`qwen`/`minimax-cn`/`minimax`（原句只列后三个，漏 `deepseek`，与契约 §4 v1.1 的 4 条对齐） |
