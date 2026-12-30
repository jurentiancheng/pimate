---
title: UI 设计 10：Desktop 第一期（v1.3 迭代，已实施）
status: ✅ 已实施（原 docs/design/04_ui_ux_design.md v1.3 的 Desktop 第一期 UI 整段迁入；节号沿用 04 原号）
version: v1.0
date: 2026-12-30
related: docs/requirements/10_desktop_packaging.md、docs/specs/10_desktop_packaging.md、docs/design/04_ui_ux_design.md（总纲）
inputs: docs/specs/10_desktop_packaging.md（v1.2 契约）、docs/requirements/10_desktop_packaging.md、frontend/src、desktop/*
---

# UI 设计 10：Desktop 第一期（v1.3）

> 本文是 04 的迭代分册（**同号 10**）。**节号沿用 04 原节号**（`§1.5`、`§2.7`、`§7.4`、`H18`…）；通用约定在 `docs/design/04_ui_ux_design.md`。本文只写 `local` 形态 + Electron 壳的界面；B/S 界面零变化。

## 旧 04 位置 → 本文位置

| 04 原位置 | 本文 |
|---|---|
| §0 的「v1.3（Desktop 第一期）」段 | §0 |
| §1.1 的 D-20–D-28 行 | §1.1 |
| §1.3 的优先级 `0` 行（§1.3-0） | §1.3 |
| §1.5 壳层原生菜单与对话框 | §1.5 |
| §2.5.3 实例信息「关于」分组与工作区行 | §2.5.3 |
| §2.7 首次运行引导 | §2.7 |
| §3.1d 文件级 delta | §3.1d |
| §3.2 的 OnboardingModal / AboutBlock | §3.2 |
| §3.3 的 `.preset-card.active` / `.onboarding-note` / `.about-*` / `.notice-action` 行 | §3.3 |
| §4.2 的「首启引导弹窗」行 | §4.2 |
| §5 的首启引导 / sidecar 横幅 / 关于 三行 | §5 |
| §7.4 W17–W22 | §7.4 |
| §8 H18–H22 | §8 |
| §9 的 v1.3 条 | §9 |
| §10 的 v1.3 行 | §10 |

## 0

**v1.3（Desktop 第一期）**：只做 **local + Electron 壳**的产品化，B/S 界面零变化。新增：**首启引导弹窗**（`§2.7`，4 张预设卡 → 填 Key → 测试 → 保存并设为默认，可跳过，`localStorage['murre.onboarding.done.<ws>']` 记标记）；**sidecar 失败横幅**（`§1.3-0`，红色不可关 + `重试`，`window.murre.onSidecarState` 驱动）；**关于块**（`§2.5` 实例信息内，app/Electron/后端/pi 四行 + `导出诊断包`，无 Electron 降级两行，**无检查更新**）；**壳层原生菜单与对话框**（`§1.5`：工作区列表勾选 + 新建、导出诊断包、清空当前工作区数据——确认框逐条列删什么、默认焦点在「取消」）。契约 `docs/specs/10_desktop_packaging.md` v1.0，验收 I18–I26。
## 1.1 设计裁决（v1.3：D-20–D-28）

| # | 设计裁决 | 依据 |
|---|---|---|
| D-20 | **首启引导是「一屏 Modal」，不做多步向导**：宽 560，复用 `ProviderFormModal` 的字段与 `.preset-row` 视觉；顶部一行 4 张预设卡（点选即填初值、选中态 `.preset-card.active`），下方直接展开名称/协议/端点/Key/模型清单；底部 `跳过`（ghost）+ `测试`（ghost）+ `保存并设为默认`（primary）。**不渲染预设 `<select>`**（卡代替下拉，也避免和 W2 的 select 计数打架） | 一步填完就是一次表单提交；分步要额外状态机、回退与进度条，收益为零（owner：可跳过 → 填 Key → 测试 → 设默认） |
| D-21 | **引导里「测试」要先有 id**：新建态点 `测试` → 先 `POST /api/model-providers`（同 id 已存在则 `PATCH`）拿 `id`，再 `POST /{id}/test`；按钮上方一行 muted `「测试」会先保存这条供应商`。`保存并设为默认` 走 `POST`/`PATCH` → 直接 `POST /{id}/default {modelId: models[0].id}`，**不拦测试结果**（离线也能配好，401 用户自己看得见） | `/test` 只接受已存在的 `id`（契约 §3）；强制测通才让保存会把「网络暂时不通」变成死路 |
| D-22 | **标记只有两处写**：`保存并设为默认` 成功后写 `localStorage['murre.onboarding.done.'+ws] = '1'`，点 `跳过` 写 `'skipped'`；**关窗（Esc/点遮罩）不写标记**。判定只认「键存在」，两种值都算已完成。`ws = window.murre?.workspace ?? 'default'` | 关窗不表态，下次进落地页照弹，不会把「误关」当「已跳过」 |
| D-23 | **引导只在 `/projects` 与 `/chat` 弹**（落地页），`/settings` 与聊天会话页不弹（用户在设置里正配或正在聊）；判定成立时弹一次，弹着时不再重复触发 | 契约 §9「进 `/chat` 或 `/projects` 后弹一次」；设置页弹会打断正在配供应商的人 |
| D-24 | **关于块放 `/settings`「实例信息」内**，作为最后一个分组 `关于`：四行 `App / Electron / 后端 / pi`（值 `.mono` + `tabular-nums`）；`window.murre?.versions` 为空（B/S 或浏览器预览）只渲染 `后端 / pi` 两行。**无「检查更新」入口、不发任何更新请求**；另加一行 `工作区`（仅 `window.murre.workspace` 有值时渲染） | 契约 §10/§13；W4「不做自动更新」 |
| D-25 | **`导出诊断包` 按钮在关于分组底部**，与菜单「工具 → 导出诊断包…」同一 IPC；`window.murre?.exportDiagnostics` 不存在（B/S/浏览器）→ **不渲染**按钮；点击后按钮 `导出中…` disabled，壳层弹原生确认框（写「含对话日志与脱敏后的环境信息；不含 API Key 与 MCP 配置」），成功 → ok `诊断包已生成，已在访达中显示`，失败 → 行内红字（不弹 Modal） | 原生确认框由主进程弹（契约 §6），渲染层只管按钮状态与结果提示 |
| D-26 | **sidecar 失败横幅排 §1.3 优先级 0**（编号不重排，记作 `§1.3-0`，因为现有引用都在指 1–5）：`onSidecarState` 收到 `failed` → `Notice tone="error"` **不可关**，标题 `服务已停止`，正文 `后台服务连续 3 次重启未成功。点「重试」重新启动。` + 按钮 `重试`；点 → `restartSidecar()`，按钮变 `重试中…` disabled；收到 `restarting` → 横幅降为 `warn` 文案 `服务正在重启（第 <attempt> 次）`、无按钮；收到 `ready` → 横幅消失 + 3 秒自动消失的 ok `服务已重启` | 后端死了它必须盖住「后端未连通」那条，否则用户看不到「重试」；不可关是因为关掉就只剩白屏 |
| D-27 | **壳层菜单只登记文案与勾选规则，不加渲染层组件**：`工作区`（每个工作区一项 `type:'radio'`，当前项勾选；分隔线；`新建工作区…` 弹输入框，非法 id 就地报错）、`工具`（`导出诊断包…`、`清空当前工作区数据…`）、`关于 Murre`（`app.showAboutPanel()`）。当前工作区在渲染层的可见处只有 `实例信息 › 工作区` 一行与清空确认框标题 | 契约 §7/§8/§13：原生菜单不是渲染层 UI，04 只登记 |
| D-28 | **清空确认框是主进程原生对话框**（`type:'warning'`），不是渲染层 Modal：标题 `清空工作区 <ws>？`，正文逐条列 5 项（会话与消息 / 项目、文档、文件 / 技能与 MCP 配置 / 模型供应商与 API Key / pi 会话上下文与日志），最后一行 `不删日志与诊断包，也不影响其他工作区。`；按钮顺序 `取消`、`清空`，`defaultId:0 / cancelId:0`（**默认焦点在取消**）。确认后渲染层清掉所有 `murre.` 前缀 localStorage 键并 `location.reload()` | 契约 §8；危险操作不默认聚焦确认键（§4.1 同规则） |

## 1.3 横幅（v1.3 新增优先级 0；原 04 §1.3 的其余优先级仍在 04）

优先级从高到低，只显示第一条（本行排在最前，「编号记作 §1.3-0，不重排 1–5」）：

| 优先级 | 条件 | tone | 标题 | 正文 |
|---|---|---|---|---|
| **0** | Electron 壳报告 sidecar `failed`（`window.murre.onSidecarState`，D-26；**编号记作 §1.3-0，不重排后面 1–5**） | error | 服务已停止 | `后台服务连续 3 次重启未成功。点「重试」重新启动。` + 行为按钮 `重试`（`window.murre.restartSidecar()`）。**不可关**（无 `onClose`）；`restarting` 时降为 warn `服务正在重启（第 <attempt> 次）`、无按钮；`ready` 后消失并给 3 秒自动消失的 ok `服务已重启`。无 `window.murre`（B/S / 浏览器）时不订阅、不渲染 |

## 1.5 壳层原生菜单与对话框（Electron，v1.3；B/S 不出现）

原生菜单与 `dialog.showMessageBox` 都在主进程，**不是渲染层 UI**——本节只登记文案、勾选规则与危险态，界面样式由系统决定；04 不为它们加组件。

> **与迭代 11 的侧栏「工作区」区区分**：本菜单的「工作区」= **数据区**（`<userData>/workspaces/<ws>`，切它 = 换 `MURRE_DB`/`PI_RUNTIME_DIR` 并重建窗口）；迭代 11（`docs/design/11_app_sidebar.md`）在渲染层侧栏加的「工作区」区 = **项目列表**（`GET /api/projects`），两者同名不同物，菜单名不变、互不触发。选本地项目目录（迭代 11 `murre:pick-directory`）**不会**切数据区。

**菜单结构**（契约 `docs/specs/10_desktop_packaging.md` §7/§8/§13）

| 菜单 | 项 | 规则 |
|---|---|---|
| `工作区` | 每个 `<userData>/workspaces/*` 一项，`type:'radio'` | 当前工作区 `checked:true`；点非当前项 → `murre:switch-workspace`（停旧 sidecar → 起新 → 重建窗口）；列表来自 `window.murre.listWorkspaces()`，菜单打开前刷新一次，不缓存 |
| `工作区` | 分隔线 + `新建工作区…` | 弹输入框，占位 `工作区标识（小写字母/数字/-_.）`；校验 `^[a-z0-9][a-z0-9._-]{0,63}$`，不合法**就地**报错（`标识不合法：只允许小写字母、数字、-、_、.，首位不能是符号，最长 64 位`），不切；合法 → 建目录并切过去（窗口重建后走首启引导，I24） |
| `工具` | `导出诊断包…` | 与设置页按钮同一 IPC（D-25）；原生确认框正文 `将导出对话日志与脱敏后的环境信息；不含 API Key 与 MCP 配置。`，按钮 `取消` / `导出`，`defaultId:1`（导出是只读动作，可默认） |
| `工具` | `清空当前工作区数据…` | 见下（危险态） |
| `关于 Murre` | 单项 | `app.showAboutPanel()`；无「检查更新」项（W4） |

**清空当前工作区数据 · 确认框（D-28，危险态）**

```
[⚠️ 原生 warning 图标]  清空工作区 <ws>？
  将删除：
   · 会话与消息
   · 项目、文档、文件
   · 技能与 MCP 配置
   · 模型供应商与 API Key
   · pi 会话上下文与日志
  不删日志与诊断包，也不影响其他工作区。
  [ 取消 ]  [ 清空 ]        ← 默认焦点在「取消」；Esc = 取消
```

| 项 | 规格 |
|---|---|
| 图标 / 类型 | `type:'warning'`（系统自带警示图标；原生对话框不能改色，**不要**为了红色去写渲染层弹窗） |
| 标题 | `清空工作区 <ws>？`（`<ws>` 取当前工作区 id） |
| 正文 | 逐条列 5 项 + 一行「不删日志与诊断包，也不影响其他工作区。」；**不写**「此操作不可撤销」这类空话，直接说删什么 |
| 按钮 | 顺序固定 `取消`、`清空`；`defaultId: 0`、`cancelId: 0`（默认焦点与 Esc 都落在取消） |
| 取消 | 什么都不做，返回 `{cleared:false}`，界面不变化 |
| 确认 | 壳层：停 sidecar → 删 `<userData>/workspaces/<ws>/` → 重建并重启 → 重建窗口；渲染层收到 `{cleared:true}` → 清掉**所有** `murre.` 前缀 localStorage 键（含 `murre.onboarding.done.<ws>`）→ `location.reload()` → 重新走首启引导（I25） |
| 失败 | 返回 `{error}`：不重启、不清 localStorage、不 reload（**不半清**）；壳层原生错误框显示 `清空失败：<message>` |

> 危险态原则：**默认焦点不在确认键**、按钮文案写动作（`清空` 不是 `确定`）、正文逐条列删什么（§4.1 同规则）。这三个原生对话框都**不做**自定义渲染层样式。

## 2.5.3 「实例信息」tab 的「关于」分组与工作区行（v1.3）

`/settings` → tab「实例信息」（§2.5 的只读卡片）**底部追加**「关于」分组；顶部只读身份提示与 401/403 规则不变。

```
实例信息（既有行不动）
  …模型 / Pi / 身份 / 存储 / 技能 / MCP
  ── 工作区 ──────────────────────────   ← 仅 window.murre?.workspace 有值时渲染
  工作区    default
  ── 关于 ────────────────────────────
  App       0.1.0
  Electron  40.0.0
  后端      1.0.0
  pi        1.8.0
  [ 导出诊断包 ]                          ← window.murre?.exportDiagnostics 不存在时不渲染
```

| 行 / 控件 | 取值来源 | 缺值（降级） |
|---|---|---|
| `工作区` | `window.murre.workspace`（preload 从 `--murre-workspace=` 注入） | 无 `window.murre`（B/S、浏览器预览）→ **整行不渲染** |
| `App` | `window.murre.versions.app`（`desktop/package.json` version，`0.1.0`） | 无 `versions` → **整行不渲染**（不是显示 `—`：非 Electron 根本没有这个来源） |
| `Electron` | `window.murre.versions.electron` | 同上 |
| `后端` | `/api/health` 新增字段 `version` | 字段缺失或 health 未回 → 值 `—`（`undefined`/`null` 一律 `—`，**不得**渲染 `undefined`） |
| `pi` | `/api/health` 的 `pi.version` | 同上 → `—`；未安装 pi 时显示 `未安装` |
| `导出诊断包` | 按钮（`.btn .btn-ghost .tiny`，D-25） | `window.murre?.exportDiagnostics` 不存在 → 按钮不渲染；点击中 `导出中…` disabled；成功 → 行内 ok `诊断包已生成，已在访达中显示`；失败 → 行内红字 `导出失败：<message>` |

- 版本值统一 `.mono` + `font-variant-numeric: tabular-nums`（§4.1 数值规则）。
- **无「检查更新」按钮、无版本比较、不发任何更新请求**（owner W4）。
- 只读身份（`auth.canWrite === false`）：`导出诊断包` **照常可点**（只读动作，不写配置），不加 `disabled`；这与 §2.5 的「写按钮 disabled」不冲突。
- 三态：health 未回 → `后端`/`pi` 显示 `—`（不阻塞其余行）；health 失败 → 沿用实例信息既有错误块，`关于` 分组仍渲染 App/Electron 两行（不依赖后端）。

## 2.7 首次运行引导（local，Electron 壳；v1.3）

**判定与触发**（`App.tsx` 一处算，`health` 首次到手后）

```
弹 ⇔ health.auth.mode === 'local'
   ∧ (health.model.mockEndpoint === true ∨ health.model.source === 'default')
   ∧ localStorage['murre.onboarding.done.' + ws] 不存在
   ∧ 当前路由 ∈ { '/projects', '/chat' }        （D-23：/settings 与会话页不弹）
ws = window.murre?.workspace ?? 'default'
```

| 场景 | 弹不弹 |
|---|---|
| local 首次启动（`source==='default'` 或 `mockEndpoint===true`，该工作区无标记） | **弹**（落地页首屏，一次） |
| 已配真实模型（`source==='provider'` 且 `mockEndpoint===false`） | 不弹 |
| `auth.mode==='gateway'`（B/S 起栈 / 网关） | **不弹**（判定第一项就 false） |
| 该工作区已有标记（`'1'` 或 `'skipped'`） | 不弹 |
| 用户已点「跳过」又刷新 / 又回来 | 不弹（标记在） |
| 清空工作区数据后重载（标记被清） | **重新弹**（I25） |
| 切换工作区（`ws` 变了，新工作区没标记） | 弹（新工作区首次，I24） |

**布局**（`Modal` 复用，宽 560，复用 `ProviderFormModal` 的字段与 `.preset-row` 视觉；**不分步、不渲染预设 `<select>`**，D-20）

```
┌ Modal（宽 560）──────────────────────────────────────────────────┐
│ 先配一个模型                                              [× 关闭]│
│ 选一个供应商、填上 API Key，就能开始对话。也可以稍后在「设置 →      │
│ 模型供应商」里配置。                                              │
│                                                                  │
│ 预设快捷卡（.preset-row，4 张，点选即带入初值；选中项 .active）      │
│ ┌ DeepSeek ────┐ ┌ Qwen ────────┐ ┌ MiniMax 国内 ┐ ┌ MiniMax 国际 ┐│
│ │ openai       │ │ openai       │ │ anthropic    │ │ anthropic     ││
│ │ api.deepseek…│ │ dashscope…   │ │ api.minimaxi…│ │ api.minimax…  ││
│ └──────────────┘ └──────────────┘ └──────────────┘ └───────────────┘│
│                                                                  │
│ 名称     [ DeepSeek                          ]                   │
│ 协议     ( openai ) ( anthropic )                                │
│ 端点     [ https://api.deepseek.com           ] mono             │
│ API Key  [ ••••••••••••                       ] password          │
│          仅存在本机 runtime/model_providers.json（0600）            │
│ 模型     [ deepseek-chat ] [ DeepSeek Chat ]            [删行]     │
│          + 加一行                                                 │
│                                                                  │
│           「测试」会先保存这条供应商                                 │
│           ● 连通 · 320ms            ← .test-state（三态见下）       │
│ ────────────────────────────────────────────────────────────────│
│ [ 跳过 ]                              [ 测试 ] [ 保存并设为默认 ]  │
└──────────────────────────────────────────────────────────────────┘
```

| 元素 | 规格 |
|---|---|
| 标题 / 说明 | `先配一个模型` / `选一个供应商、填上 API Key，就能开始对话。也可以稍后在「设置 → 模型供应商」里配置。`（说明里给出退路，降低「被拦住」的感觉） |
| 预设卡 | 4 张（`presets` 来自 `GET /api/model-providers`，与 §2.5.1 同一份数据）；点选 → 带入 `api/baseUrl/models` 与名称，卡片加 `.active`（边框 `--brand`）；**没有预设 `<select>`**（D-20） |
| 字段 | 与 §2.5.2 完全同一套校验与文案（名称/标识/协议/Base URL/API Key/模型清单）；**不渲染**「预设下拉」与「保存后设为默认」复选（引导的默认是主按钮本身） |
| Key 提示 | 一行 muted：`仅存在本机 runtime/model_providers.json（0600）`；输入框 `type=password`、无「显示明文」按钮（D-16 同规则） |
| `跳过` | ghost，左端；写 `localStorage['murre.onboarding.done.'+ws] = 'skipped'` → 关窗 → 不再弹（D-22）。**不弹二次确认**（跳过不是破坏性动作） |
| `测试` | ghost，右端；**先保存再测**（D-21）：`POST`/`PATCH` 拿 `id` → `POST /{id}/test`；按钮 `测试中…` disabled；结果就地显示在 `.test-state`：`连通 · <ms>`（ok）/ `HTTP 401 · <脱敏消息>`（error）/ `超过 8s 未响应`（error），文案与 §2.5.1 三态表一致 |
| `保存并设为默认` | primary；顺序：`POST`/`PATCH` 供应商 → `POST /{id}/default {modelId: models[0].id}` → 写标记 `'1'` → 关窗 → 刷新 `GET /api/health`（`model.source` 应变为 `provider`）；按钮 `保存中…` disabled；**不拦测试结果**（D-21）；失败 → 不关窗，错误行内/字段红字（409 `标识已存在：<id>`、400 按后端 message、其余 `保存失败 <code>：<message>`） |
| 关闭（× / Esc / 点遮罩） | 直接关，**不写标记**（D-22）；下次进落地页照弹。再弹时**不回填**已存的供应商，保持空表单——避免让用户以为「已经配好了」（配好的东西在设置页可见） |
| 只读身份 | local 形态 `canWrite` 恒真，引导不出现只读态；若 `health.auth.canWrite === false`（网关错配）→ 判定第一项已为 false，不弹 |
| 断点 | 与 §2.5.2 一致：≥1200 宽 560；768–1199 宽 520；≤767 全屏（`width:100%`、`max-height:100vh`、内容区滚动、底部按钮吸底 `env(safe-area-inset-bottom)`）；预设卡一行 4 张 / 2×2 / 1 列（同 §4.2 模型供应商行） |

**三态（弹窗本身）**

| 状态 | 表现 |
|---|---|
| loading（`GET /api/model-providers` 未回） | 弹窗先开，预设区 4 张 `.preset-card.skeleton`（高 76），字段区禁用；`保存并设为默认` 与 `测试` disabled |
| 空（`presets` 为空或接口失败） | 预设区不渲染，字段区照常可填（自定义供应商）；接口失败给一行 `.field-error` `预设加载失败：<message>` + `重试` 链接，不阻断手填 |
| 已提交（`保存并设为默认` 成功） | 关窗 + 写标记；`/api/health` 的 `model.source` 变 `provider`；**不再弹**（W19） |
| 失败 | 弹窗不关；字段红字 / 底部一行；已填内容不丢；可再点 |

**不加常驻横幅**（契约 §9）：跳过之后界面不出现「还没配模型」的常驻提示——空会话建议文案（§2.2）已经够指路。

## 3.1d 文件级 delta（v1.3 Desktop 第一期）


| 文件 | 动作 | 改动 |
|---|---|---|
| `frontend/src/types.ts` | 改 | `Health` 加 `version?: string`；声明 `window.murre`：`apiBase`、`workspace?`、`versions?{app,electron,chrome,node}`、`listWorkspaces()`、`createWorkspace(id)`、`switchWorkspace(id)`、`restartSidecar()`、`clearWorkspace()`、`exportDiagnostics()`、`onSidecarState(cb) => () => void`（全部可选，浏览器/B/S 下不存在） |
| `frontend/src/App.tsx` | 改 | ① 首启引导判定与渲染（§2.7，一处算，含 `ws` 取值与标记读写）；② `onSidecarState` 订阅 + 失败横幅（§1.3-0）+ 卸载时调用取消函数；`window.murre` 不存在时两条都跳过 |
| `frontend/src/pages/SettingsPage.tsx` | 改 | 实例信息 tab：加 `工作区` 行（`window.murre?.workspace` 有值才渲染）、`关于` 分组四行（§2.5.3）、`导出诊断包` 按钮（`window.murre?.exportDiagnostics` 有值才渲染） |
| `frontend/src/pages/ModelProvidersPanel.tsx` / `components/ProviderFormModal.tsx` | 改（唯一允许的改动点） | 为引导加 `mode='onboarding'`：隐藏「预设下拉」与「保存后设为默认」复选、主按钮文案 `保存并设为默认`、副按钮 `跳过`；**不改**已有保存/测试语义与 §2.5.2 的校验 |
| `frontend/src/components/OnboardingModal.tsx` | 新（推荐） | §2.7 外壳：标题/说明/4 张预设卡/`跳过`/`测试`/`保存并设为默认`/`.test-state`；字段块复用 `ProviderFormModal` |
| `frontend/src/styles.css` | 改 | 追加 `.preset-card.active{border-color:var(--brand)}`、`.onboarding-note{font-size:12px;color:var(--muted)}`、`.about-group`（复用 `.status-list` 的 `dl` 结构）；不改 `:root`、不写 hex |
| `desktop/` `backend/` 契约 / `03` `06` `07` | 不改 | 见 `docs/specs/10_desktop_packaging.md` §12（另一张单子） |
## 3.2 组件属性表（v1.3）

**OnboardingModal**（v1.3，§2.7）

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `open` | `boolean` | — | 是 | 判定成立时由 `App.tsx` 置 `true` |
| `ws` | `string` | `'default'` | 否 | 写标记用的工作区 id（`window.murre?.workspace ?? 'default'`） |
| `presets` | `ProviderPreset[]` | `[]` | 否 | 与 `GET /api/model-providers` 同一份数据；空则预设区不渲染 |
| `presetsLoading` | `boolean` | `false` | 否 | 骨架 4 张 |
| `presetsError` | `string \| null` | `null` | 否 | 一行 `.field-error` + `重试`，不阻断手填 |
| `onDone` | `(mark: '1') => void` | — | 是 | `保存并设为默认` 成功后：调用方写标记、关窗、重拉 health |
| `onSkip` | `(mark: 'skipped') => void` | — | 是 | 点 `跳过`：调用方写标记、关窗 |
| `onClose` | `() => void` | — | 是 | 关窗**不写标记**（D-22）；调用方只置 `open=false` |

**AboutBlock**（v1.3，§2.5.3，可在 `SettingsPage.tsx` 内联）

| 属性 | 类型 | 默认值 | 必填 | 说明 |
|---|---|---|---|---|
| `health` | `Health \| null` | `null` | 否 | 取 `version` 与 `pi.version`；`null` 时两行显示 `—` |
| `murre` | `Window['murre'] \| undefined` | `undefined` | 否 | 提供 `workspace`/`versions`/`exportDiagnostics`；`undefined` 时只渲染 `后端`/`pi` 两行、不渲染 `工作区` 行与按钮 |
| `onExport` | `() => Promise<void>` | — | 否 | 调 `murre.exportDiagnostics()`；缺省时用内置实现（直接调用 + 维护 `exporting`/结果文案） |

| 类 | 关键样式 |
|---|---|
| `.preset-card.active`（v1.3） | `border-color:var(--brand); box-shadow:inset 0 0 0 1px var(--brand)`（引导里选中的预设卡；不改文字色、不新增颜色） |
| `.onboarding-note`（v1.3） | `font-size:12px; color:var(--muted)`（Key 存储提示与「『测试』会先保存这条供应商」那一行） |
| `.about-group` / `.about-title`（v1.3） | 行复用 `.status-list` + `.status-row`；`.about-title{font-size:12px; color:var(--muted); margin:12px 0 6px}`；版本值 `.mono` + `font-variant-numeric:tabular-nums` |
| `.notice-action`（v1.3） | `Notice` 内的行为按钮容器：`margin-left:auto; display:flex; gap:8px; align-items:center`（失败横幅的 `重试` 放这里，不改 `.notice` 既有布局） |

## 4.2 布局尺寸（v1.3 行）

| 元素 | ≥1200px | 768–1199px | ≤767px |
|---|---|---|---|
| 首启引导弹窗（v1.3） | Modal 宽 560；预设卡一行 4 张；底部三按钮一行（`跳过` 左、`测试`+`保存并设为默认` 右） | Modal 宽 520；预设卡 2 列 ×2 行 | Modal 全屏（同 `ProviderFormModal` 规则）；预设卡 1 列；底部按钮允许换行（`跳过` 独占一行、`测试` 与 `保存并设为默认` 同行） |

## 5 状态矩阵（v1.3 行）

| 页面 | 加载 | 空 | 错误（含重试） | 无 uid / 非法 uid | 401 | 403 | 404 |
|---|---|---|---|---|---|---|---|
| 全局 · 首启引导弹窗（v1.3，仅 `local`） | 预设区 4 张 `.preset-card.skeleton`（高 76），字段区禁用 | 无预设（接口空/失败）→ 预设区不渲染、字段照常可填 | 预设加载失败 → 一行 `.field-error` + `重试`（不阻断手填）；保存失败 → 不关窗、字段红字/底部一行 | — | — | — | — |
| 全局 · sidecar 状态横幅（v1.3，仅 Electron） | 启动中无横幅 | — | `failed` → §1.3-0 红横幅 + `重试`（不可关）；`restarting` → warn `服务正在重启（第 N 次）`；`ready` → 横幅消失 + 3 秒 ok `服务已重启` | — | — | — | — |
| `/settings` › 关于（v1.3） | `后端`/`pi` 显示 `—` | 无 `window.murre` → 只渲染 `后端`/`pi` 两行，无 `工作区` 行与 `导出诊断包` 按钮 | health 失败 → 沿用实例信息错误块，`关于` 仍渲染 App/Electron 两行 | banner，不请求 | 横幅 | 只读身份下 `导出诊断包` 仍可点（只读动作） | — |

## 7.4 走查判据：Desktop 第一期（W17–W22）

> 位置：`local` 形态（Electron 壳与 `vite preview` 各跑一遍，标「壳」的只在 Electron 里可测）；`gateway` 只跑负例。一轮取 ≤6 条，`error` / `unhandledrejection` 监听口径同 §7 开头。

| # | 定位 | 期望（可量测） |
|---|---|---|
| W17 | local 首次打开（该工作区无 `murre.onboarding.done.<ws>`，`health.model.source==='default'` 或 `mockEndpoint===true`） | 落地页首屏出现 `.modal`，标题 `先配一个模型`；`.preset-card` 数 === 4；`document.querySelectorAll('.modal select').length === 0`（无预设下拉）；三个按钮文案 = `跳过` / `测试` / `保存并设为默认`；此时 Network **无** `POST /api/model-providers` |
| W18 | 点 `跳过` → 刷新 | `localStorage['murre.onboarding.done.<ws>'] === 'skipped'`；`.modal` 数 === 0（不再弹）；`document.body.innerText` 不含 `先配一个模型`；无新增常驻横幅；**负例**：用 Esc 关窗后刷新 → `.modal` 仍在（关窗不写标记，D-22），且 `localStorage` 无该键 |
| W19 | 走完引导（预设卡 → 填 Key → 点 `测试` → `保存并设为默认`） | 点 `测试` 时先出现 `POST /api/model-providers` 再出现 `POST /api/model-providers/<id>/test`，`.test-state` 含 `连通`；点 `保存并设为默认` 后 `POST /api/model-providers/<id>/default` 发出，`.modal` 消失，`localStorage[...done.<ws>] === '1'`，`GET /api/health` 的 `model.source === 'provider'`；**负例**：`AUTH_MODE=gateway` 起栈 → `.modal` 数 === 0 且 `localStorage` 无 `murre.onboarding.done.*` 键；已配真实模型（`source==='provider'` 且 `mockEndpoint===false`）→ 同样不弹 |
| W20 | sidecar 状态横幅（壳；或浏览器里手动 `window.murre.onSidecarState` 注入 `{state:'failed'}`） | `failed` → `Notice` 标题 `服务已停止`、含按钮 `重试`、**无**关闭按钮（`.notice` 内 `button[aria-label=关闭]` 数 === 0）；点 `重试` → 调用 `restartSidecar()` 且按钮文案变 `重试中…` 且 disabled；注入 `{state:'ready'}` → 横幅消失并出现 ok `服务已重启`（≤4s 后自动消失）；**负例**：无 `window.murre`（B/S 浏览器打开 `/chat`）→ 不渲染该横幅、控制台 error 0 |
| W21 | `/settings` → `实例信息` 底部（壳） | 出现分组 `关于`，行名 `App`/`Electron`/`后端`/`pi` 四行且值均非空、与 `desktop/package.json` version、`process.versions.electron`、`GET /api/health` 的 `version`、`health.pi.version` 一致；有 `工作区` 一行值 = `window.murre.workspace`；`导出诊断包` 按钮存在；`innerText` 不含 `检查更新`，全程无更新类请求；**负例**：浏览器（无 `window.murre`）打开同页 → 只有 `后端`/`pi` 两行，无 `工作区` 行、无 `导出诊断包` 按钮，页面不出现 `undefined` 字样 |
| W22 | 壳层菜单与清空确认（壳） | `工作区` 菜单项数 === `window.murre.listWorkspaces()` 的 `items.length` + 1（`新建工作区…`），当前项带勾选；`新建工作区…` 输入 `../x` → 报错且工作区不变（`window.murre.workspace` 原值）；`工具 → 清空当前工作区数据…` 弹原生 warning 框：标题含当前 `<ws>`、正文含 5 条删除项、按钮顺序 `取消`/`清空`、默认焦点在 `取消`；确认后 `localStorage` 里 `murre.` 前缀键数 === 0 且页面重载后 `.modal` 重新出现；**负例**：点 `取消` → 目录仍在、`localStorage` 键数不变、页面不重载 |

## 8 交接注意（v1.3：H18–H22）

| # | 注意点 | 说明 |
|---|---|---|
| H18 | v1.3 首启引导判定只用 health + localStorage | 判定式照 §2.7：`auth.mode==='local' ∧ (mockEndpoint===true ∨ source==='default') ∧ 无 'murre.onboarding.done.'+ws ∧ 路由∈{'/projects','/chat'}`；`ws = window.murre?.workspace ?? 'default'`。标记只在两处写（`保存并设为默认` → `'1'`、`跳过` → `'skipped'`），**关窗不写**；别新增后端字段或接口 |
| H19 | v1.3 引导里「测试」与「保存」的顺序 | `/test` 需要已存在的 `id`（契约 §3）：点 `测试` → 先 `POST`（同 id 已存在则 `PATCH`）→ 再 `POST /{id}/test`，界面要写明「『测试』会先保存这条供应商」；`保存并设为默认` → `POST`/`PATCH` → `POST /{id}/default {modelId: models[0].id}`，**不拦**测试结果。不要为了「先测再存」去改后端端点 |
| H20 | v1.3 清空数据后渲染层必须清干净 | 收到 `{cleared:true}` → 遍历 `localStorage` 删掉所有 `murre.` 前缀键（`murre.onboarding.done.<ws>`、`murre.settingsTab`、`murre.sidebarCollapsed`、`murre.lastProjectId` 都要清）→ `location.reload()`。漏一个键就会让引导不重弹（I25 负例） |
| H21 | v1.3 关于块的降级不许出现 `undefined` | 版本来源三套：`window.murre?.versions`（App/Electron）、`health.version`（后端）、`health.pi.version`（pi）。`window.murre` 不存在 → **整行不渲染**（不是 `—`）；health 未回或字段缺失 → 值 `—`。`Health.version` 是可选的，别写成必填 |
| H22 | v1.3 `window.murre` 的每个能力都要判空 | `onSidecarState` 订阅写在 `useEffect` 里，返回的取消函数必须在 cleanup 调用；`restartSidecar` / `exportDiagnostics` / `listWorkspaces` / `createWorkspace` 都按可选调用。B/S 起栈与 `vite preview` 都没有这个对象，缺它时**不渲染按钮、不订阅事件、不抛错**（控制台 error 0） |

## 9 未决 / 风险（v1.3）

- **v1.3 引导里点「测试」会先落库**：`/test` 需要已存在的 `id`（D-21），所以点过测试就多出一条供应商（即使随后点跳过）——设置页能看到它，只是没设默认。界面用「『测试』会先保存这条供应商」明说，不再加一步确认。
- **v1.3 引导依赖 health 首次响应**：health 慢时落地页会先渲染再弹窗（可能闪一下）。不要为了不闪就在 health 之前弹——那时 `auth.mode` 未知，`gateway` 会误弹。
- **v1.3 标记按工作区存**：切工作区各弹一次（新工作区没标记，I24 要求如此）；同一工作区的多个窗口共用标记。local 形态只有 Electron 一条真机路径，`vite preview` 里 `ws` 恒为 `default`。
- **v1.3 原生对话框不能改样式**：工作区/工具/清空确认框都是主进程 `dialog.showMessageBox`，视觉跟系统、不跟主题；要统一视觉就得写渲染层弹窗，会和「默认焦点在取消」「确认框由主进程弹」（契约 §8）打架，不做。
- **v1.3 关于块的非 Electron 降级只在浏览器里能验**：W21 的负例要在 `vite preview` 或 B/S 起栈里跑，Electron 里永远有四行。
- **v1.3 清空后必须清干净 localStorage**：壳层返回 `{cleared:true}` 但渲染层漏清 `murre.onboarding.done.<ws>` → 引导不重弹（I25 负例）；H20 是硬约束，不是可选项。

## 10 变更记录（v1.3）

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-30 | v1.3 | Desktop 第一期设计（`docs/specs/10_desktop_packaging.md` v1.0 §13、`docs/requirements/01_product_framework.md` v1.5 §十 I18–I26、owner W1–W5 全 A）：§0 v1.3 段；§1.1 新增 D-20–D-28；§1.3 新增优先级 `0` sidecar 失败横幅；新增 §1.5 壳层原生菜单与对话框（工作区菜单/新建校验/导出诊断包/清空确认框逐条文案与默认焦点）；§2.5.3「实例信息」的 `工作区` 行 + `关于` 分组（四行版本 + 导出诊断包，无检查更新）；新增 §2.7 首次运行引导（判定式、触发时机、一屏 Modal 布局、跳过/测试/保存并设为默认、三态、断点）；§3.1d 前端文件级 delta、§3.2 OnboardingModal/AboutBlock 属性表、§3.3 四个新 CSS 类；§4.2 引导弹窗断点；§5 状态矩阵补 3 行；§7.4 W17–W22 与 5 条 v1.3 否决项；§8 H18–H22；§9 补 6 条 v1.3 风险 |
| 2026-12-30 | v1.0 | 从 `docs/design/04_ui_ux_design.md` v1.3 拆出（同号 10）；正文节号未改 |
