---
title: UI 设计 09：模型供应商（v1.2 迭代，已实施）
status: ✅ 已实施（原 docs/design/04_ui_ux_design.md v1.2–v1.2.3 的模型供应商 UI 整段迁入；节号沿用 04 原号）
version: v1.0
date: 2026-12-30
related: docs/requirements/09_model_providers.md、docs/specs/09_model_providers.md、docs/design/04_ui_ux_design.md（总纲）
inputs: docs/specs/09_model_providers.md（v1.1 契约）、docs/requirements/09_model_providers.md、frontend/src
---

# UI 设计 09：模型供应商（v1.2）

> 本文是 04 的迭代分册（**同号 09**）。**节号沿用 04 原节号**（`§2.5.1`、`§3.1c`、`§7.3`、`H14`…），源码注释里的旧引用按节号仍可读；通用约定（设计 Token、断点规则、判据口径、组件规范）在 `docs/design/04_ui_ux_design.md`。

## 旧 04 位置 → 本文位置

| 04 原位置 | 本文 |
|---|---|
| §0 的「v1.2（模型供应商）」段 | §0 |
| §1.1 的 D-12–D-19 行 + v1.2 决策注 | §1.1 |
| §2.5.1 模型供应商 tab、§2.5.2 表单 | 同名节 |
| §3.1c 文件级 delta | §3.1c |
| §3.2 的 ModelProvidersPanel / ProviderCard / ProviderFormModal | §3.2 |
| §3.3 的 `.preset-*` / `.provider-*` / `.test-state` / `.model-row*` 行 | §3.3 |
| §4.2 的「设置 › 模型供应商」行 | §4.2 |
| §5 的「`/settings` › 模型供应商」行 | §5 |
| §7.3 W11–W16 | §7.3 |
| §8 H14–H17 | §8 |
| §9 的 v1.2 条 | §9 |
| §10 的 v1.2 / v1.2.1 / v1.2.2 / v1.2.3 行 | §10 |

## 0

**v1.2（模型供应商）**：`/settings` 在「MCP」与「实例信息」之间插入 **「模型供应商」** tab：**4 条预设快捷卡**（DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际，点一下带初值进表单，见 §2.5.1、D-14）+ 自定义（`+ 新增供应商` 按钮，不是预设卡）；卡片列表 + 表单弹窗 + 连通性测试三态；默认供应商/模型全局一个（`Badge 默认`）；只读身份写按钮禁用（`测试` 也禁用，D-19）；API Key 全站只显示 `***`。不含会话级模型下拉、不含模型列表拉取（契约 `docs/specs/09_model_providers.md` C1–C6 / Q6–Q10 全选 A）。
> 决策口径：v1.2 的 5 条按 owner 拍板（前缀见 04 frontmatter）；本节与契约冲突时不改契约、改这里。

## 1.1 设计裁决（v1.2：D-12–D-19）

| # | 设计裁决 | 依据 |
|---|---|---|
| D-12 | **供应商表单用现有 `Modal`（宽 560），不做抽屉**：仓里没有抽屉原语，`Modal` 自带遮罩/ESC/焦点圈；新增一个抽屉组件只为一处 | 复用优先（v1.0 起「不引依赖」）。抽屉是 Atlassian 的说法，落到这里＝`Modal` |
| D-13 | **「默认」用 `Badge tone="ok"` `默认`，「已启用」用 `Toggle`，协议用 `Badge tone="neutral"` `openai` / `anthropic`**（展示名 `openai-completions` / `anthropic-messages` 原文放 `title`）。不新造状态点、不加新颜色 | §4.1「禁止自建圆点+文字状态点」「禁止新增状态色」 |
| D-14 | **预设不是预生成的记录**：列表空时显示 **4 张**预设快捷卡（契约 §4 四条：DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际）；**「自定义」不是预设卡**，走 toolbar 的 `+ 新增供应商`；点预设卡＝打开表单并带入 `api`/`baseUrl`/`models` 初值，保存后才成为一条供应商。已添加的预设快捷卡显示 `已添加`（按 `id` 与 `items` 匹配）且不可再点 | 契约 §4「预设只是新建表单的初值，不预置任何 Key」；预生成无 Key 的记录会出现「列表里有、一测就 401」的假数据。I11 要的「列表默认含预设」由这 4 张快捷卡满足（实跑 `.preset-card` = 4） |
| D-15 | **默认模型选在卡片里**：每张卡一行「模型」= `<select>`（列出该供应商 `models`，默认选中 `defaultModelId` 或 `models[0]`）+ `设为默认` 按钮；已是默认的卡显示 `已设为默认`（disabled）而不是再给一个按钮。点 `设为默认` → `POST /api/model-providers/{id}/default {modelId: select.value}` | 全局只有一个默认（owner 第 3 条），多模型供应商需要指定哪个模型；一个 select 解决，不弹第二层选择框。**连带改 V1 的 select 计数**（见 §7.1） |
| D-16 | **Key 输入框 `type=password`，没有「显示」按钮**：新建态空、placeholder `粘贴 API Key（sk-…）`；编辑态回填 `***`，hint `保留 *** 表示不修改`，聚焦即全选（`onFocus` → `select()`），不改就原样提交 `"***"`。空 Key 允许保存（契约 `apiKey` 可空），但该卡 `测试` 按钮 disabled + `title="先填写 API Key"` | owner 第 2 条「界面回显只显示打码值」；给显示按钮等于绕回明文 |
| D-17 | **连通性测试结果就地显示在卡片操作行下方**，不进 Modal、不弹全局 Notice、不改列表：`进行中` → `连通 · 320ms`（ok）/ `HTTP 401 · <脱敏消息截断 120 字>`（error）/ `超过 8s 未响应`（error，无 `httpStatus`）。同一时刻只测一张卡（测别的卡时前一张结果保留） | 结果属于那一张卡，全局讲不清是谁的；`/test` 不落库（契约 §3），状态不该持久化 |
| D-18 | **「默认开关」在表单里，落成两步请求**：保存成功后再 `POST /{id}/default {modelId: models[0].id}`；第二步失败不回滚已保存的供应商，只在表单底部红字 | 契约 `PATCH` 没有 `defaultProviderId` 字段，「保存并设为默认」只能串两次调用；先落供应商再切默认，失败可重试且不丢输入 |
| D-19 | **只读身份下 `测试` 也 disabled**（`title="需要写权限"`）：契约 §3 的 `/test` 是 `POST`，按 `require_writer` 走 | 不给点了必然 403 的按钮（D-3）。若后端把 `/test` 放宽成读权限，去掉这一个条件即可（H16） |

## 2.5.1 「模型供应商」tab（v1.2，新 `pages/ModelProvidersPanel.tsx`；两形态相同）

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


## 2.5.2 「新增 / 编辑供应商」表单（`components/ProviderFormModal.tsx`，`Modal` 宽 560；v1.2）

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


## 3.1c 文件级 delta（v1.2 模型供应商）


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

## 3.2 组件属性表（v1.2）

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

| 类 | 关键样式 |
|---|---|
| `.preset-row` / `.preset-card`（v1.2） | `.preset-row{display:flex; flex-wrap:wrap; gap:12px; margin:12px 0}`；`.preset-card{flex:1 1 220px; min-width:0; background:var(--panel); border:1px solid var(--line); border-radius:var(--radius); padding:12px 14px; display:flex; flex-direction:column; gap:6px}`；卡内按钮 `align-self:flex-start` |
| `.provider-model-select`（v1.2） | 复用 `.app-picker select` 写法，加 `max-width:220px; min-width:0`（与 `设为默认` 同处 `.meta-row dd > .row.gap`） |
| `.provider-actions`（v1.2） | `display:flex; flex-wrap:wrap; gap:8px; align-items:center`（卡片操作行） |
| `.test-state`（v1.2） | `display:flex; align-items:center; gap:6px; font-size:12px; color:var(--muted); margin-top:6px; overflow-wrap:anywhere`；失败文案沿用 `.err-text`（`color:var(--error)`） |
| `.model-rows` / `.model-row`（v1.2） | `.model-rows{display:flex; flex-direction:column; gap:8px}`；`.model-row{display:grid; grid-template-columns:1.2fr 1fr auto; gap:8px; align-items:center}`；`@media (max-width:767px){.model-row{grid-template-columns:1fr}}` |

## 4.2 布局尺寸（v1.2 行）

| 元素 | ≥1200px | 768–1199px | ≤767px |
|---|---|---|---|
| 设置 › 模型供应商（v1.2） | 预设卡一行 4 张（`flex:1 1 220px`）；供应商卡全宽、`.item-head` 一行放得下（名称 ellipsis）；`ProviderFormModal` 宽 560 | 预设卡 2 列 ×2 行；卡片 meta 行照常；Modal 宽 520 | 预设卡 1 列；`.item-head` / `.provider-actions` 允许换行（`flex-wrap:wrap`）；模型 select 与 `设为默认` 纵向；`.model-row` 单列；Modal 全屏（`width:100%`、`max-height:100vh`、内容区滚动、底部按钮吸底 `env(safe-area-inset-bottom)`） |

## 5 状态矩阵（v1.2 行）

| 页面 | 加载 | 空 | 错误（含重试） | 无 uid / 非法 uid | 401 | 403 | 404 |
|---|---|---|---|---|---|---|---|
| `/settings` › 模型供应商（v1.2） | 卡片骨架 ×2（高 96），预设区不单独渲染骨架 | `还没有供应商` + 指向预设快捷区 | 列表失败 `Notice error` + `重试`；写操作失败行内 `Notice error`（409 `标识已存在`、400 按后端 message、500 `PROVIDERS_UNAVAILABLE` 提示默认未改变、404 自动重拉） | banner，不请求 | 横幅 | 横幅 + 写按钮与 `测试` disabled（`title=需要写权限`）、表单内红字 | `PROVIDER_NOT_FOUND` → 行内「该供应商已不存在，正在刷新列表」+ 自动重拉（无整页 404） |

## 7.3 走查判据：模型供应商 tab（W11–W16）

> 位置：`/settings` → tab「模型供应商」，两形态界面相同；`local` 与 `gateway`（`WRITE_USER_IDS=alice,bob`）各跑一遍，一轮取 ≤6 条。`error` / `unhandledrejection` 监听口径同 §7 开头。

| # | 定位 | 期望（可量测） |
|---|---|---|
| W11 | `/settings` tab 条 | `role=tab` 文案顺序 = `技能 / MCP / 模型供应商 / 实例信息`；点「模型供应商」→ `localStorage['murre.settingsTab'] === 'providers'`，**重载后仍停在该 tab**；`.embed-toolbar` 内 Badge 文案含 `实例级配置`，以及 `默认：` 或 `未设默认` 之一 |
| W12 | 预设快捷区与列表 | `GET /api/model-providers` 返回 n 条 → `.item-list .item-card` 数 === n；`.preset-card` 数 === `presets.length`（契约 §4 的 4 条预设：DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际；**「自定义」不是预设卡**，是 toolbar 的 `+ 新增供应商`）；已存在同 id 的预设卡按钮文案 `已添加` 且 `disabled`；`items` 为空时出现 `还没有供应商` 且 `.preset-card` 仍在（空态不清掉预设入口） |
| W13 | 只读身份 `charlie`（不在 `WRITE_USER_IDS`） | 顶部 `Notice` 文案含 `模型供应商`；`+ 新增供应商`、每张卡 `编辑`/`删除`/`设为默认`、`Toggle`、`测试` 全 `disabled` 且 `title === '需要写权限'`；`.embed-toolbar` 里除 `刷新` 外无可点按钮 |
| W14 | 表单校验（写权限用户 `alice`） | 打开 `+ 新增供应商`：名称留空点 `添加` → 名称下 `.field-error` 且 Network **无** `POST /api/model-providers`；Base URL 填 `ftp://x` → `地址需以 http:// 或 https:// 开头`；模型行删空 → `至少填一个模型`；两行同 id → `模型 id 重复：<id>`；标识填 `Bad_ID` → 正则文案。四条都只出红字、不提交 |
| W15 | 编辑态 Key 打码（I12） | 打开既有供应商 `编辑`：`input[type=password].value === '***'`；**不动 Key 直接保存** → Network `PATCH /api/model-providers/<id>` 请求体 `apiKey === '***'`；随后 `GET /api/model-providers` 响应与卡片 meta 行 `apiKey` 仍是 `***`；`document.body.innerText` 与所有请求/响应体不含 `sk-` 开头的字符串 |
| W16 | 连通性测试三态（I14） | 点 `测试`：按钮立刻 `disabled` 且文案 `测试中…`，`.test-state` 出现 `Spinner`；错误 Key 的供应商 → `.test-state` 含 `失败` 与 `HTTP 401`；可用供应商 → 含 `连通` 与正整数 `ms`；测完按钮文案回 `测试`；`apiKey === ''` 的卡 `测试` 为 `disabled` 且 `title === '先填写 API Key'` |
| W17 | 模型可读名（issue #31） | 模型 `<option>` 展示可读名：有 `name` 时显示 `name`，无则回退显示 `id`；`option.title` 保留完整 `id` 便于核对；预设快捷卡摘要 `N 个模型：…` 同步展示可读名（有 `name` 时显示 `name`，无则回退 `id`）；键盘：下拉聚焦后 ↑/↓ 可移动选项、Enter 确认、Esc 取消，焦点不丢失；`npm run typecheck` 通过；不新增依赖 |


## 8 交接注意（v1.2：H14–H17）

| # | 注意点 | 说明 |
|---|---|---|
| H14 | v1.2 `apiKey` 只有两种合法前端取值 | `'***'`（有 Key，后端回显）与 `''`（没填）。前端**不缓存**用户刚输入的明文 Key（保存成功即丢，不进 `localStorage`/state 之外的任何地方）；卡片 meta 行与任何文案都不读真值（前端也拿不到）。测试失败消息渲染前再按 `redact` 规则过一遍（§2.5.1 表） |
| H15 | v1.2 表单两步提交与并发 | 保存 → 关 Modal → 重拉；`makeDefault` 勾选时追加 `POST /{id}/default {modelId: models[0].id}`，第二步失败只红字、不回滚。启停/设默认/删除各自 `busy` 锁该卡，避免连点；删除默认供应商后必须重拉一次 `GET` 确认 `defaultProviderId: null`（契约 §3 DELETE 行要求） |
| H16 | v1.2 `/test` 的权限与超时 | 本设计按契约把 `/test` 当写接口（`require_writer`）：只读身份下 `测试` disabled（D-19）。若实现把 `/test` 放开为读权限，把 `测试` 的 disabled 去掉 `readOnly` 一项即可，判据 W13 同步改。前端 `AbortController` 8s 与后端超时一致，两边文案都是 `超过 8s 未响应`。`/test` 不写 `runs`/`events`（契约 §3），界面也不要把它当持久状态（W16 断言刷新后 `.test-state` 消失） |
| H17 | v1.2 预设快捷卡不是预生成记录（D-14） | 后端**不要**为了「列表默认有 4 条预设」去 seed 四条空 Key 记录；前端用 `presets` 渲染快捷卡，按 `id` 与 `items` 匹配显示 `已添加`。当前 4 条预设的 key 是 `deepseek`/`qwen`/`minimax-cn`/`minimax`（契约 §4，v1.1）；若后端改 key 或加预设，前端映射不能写死展示名与条数 |

## 9 未决 / 风险（v1.2）

- **v1.2 I11 与契约的张力**（历史；I11 已于 2026-12-30 v1.4 改为「4 条预设快捷卡、不预置空 Key 记录」）：I11 原写「列表默认含 3 个内置预设」，契约 §4 写「预设只是新建表单的初值，不预置任何 Key」。本设计按契约，用预设快捷卡满足 I11（D-14）；若要「预生成空 Key 记录」，得改契约 §4 与后端 `GET` 行为，会多出一测就 401 的数据——不建议。
- **v1.2 预设里的模型 id 会过期**：`deepseek-chat` / `qwen-plus` / `MiniMax-M2` 只是常量（契约 A-p1）；厂商改名后预设卡显示旧 id，界面不校验模型是否存在（本期不拉 `/models`），靠用户在表单里手改。
- **v1.2 只读身份测不了连通性**：`/test` 是 POST（D-19），只读用户看不到可点的测试按钮；若 owner 要只读也能测，得后端把 `/test` 放开成读权限（H16）。
- **v1.2 测试结果不持久**：`/test` 不落库，刷新/切 tab 就没了；这是设计意图（测试结果属于当下操作，不是配置）。
- **v1.2 设「非首个模型」当默认要两步**：表单的「默认开关」用 `models[0]`（D-18），换另一个模型得保存后在卡片 select 里选再点 `设为默认`；本期接受，不把默认模型选择塞进表单（否则要多一个联动 select）。

## 10 变更记录（v1.2 系列）

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-30 | v1.2 | 模型供应商（`docs/specs/09_model_providers.md` v1.0、`docs/requirements/01_product_framework.md` v1.3 §九 I11–I17；owner 5 条已拍板）：§0 v1.2 段；§1.1 新增 D-12–D-19；§2.5 tabs 扩为 4 个 + 只读 Notice 文案 + `providers` 存 localStorage；新增 §2.5.1「模型供应商」tab（toolbar / 预设快捷区 / 卡片五区 / 测试三态 / 空态 / 四个新错误码文案）与 §2.5.2 表单（8 字段表 + 校验文案 + 两步提交）；§3.1c 前端文件级 delta；§3.2 ModelProvidersPanel / ProviderCard / ProviderFormModal 属性表 + `ProviderFormValue`；§3.3 五个新 CSS 类；§4.2 三断点；§5 状态矩阵新行；§7.1 V1 `select` 计数收到侧栏（`aside select`），新增 §7.3 W11–W16 与 3 条 v1.2 否决项；§8 H14–H17；§9 补 5 条 v1.2 风险 |
| 2026-12-30 | v1.2.1 | 订正 §7.3 W12 的预设卡计数：`presets.length` 按契约 §4（v1.1）是 **4** 条（DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际），删掉误写的「（3）」；并注明「自定义」不是预设卡、是 toolbar 的 `+ 新增供应商`（实现 `services/providers.py` PRESETS 4 条、`ModelProvidersPanel.tsx` 每预设一张 `.preset-card`）。W11、W13–W16 无同类数字，未改。状态行同步 v1.2 已实施 |
| 2026-12-30 | v1.2.2 | 同源订正（Nexus 确认按 4 条预设计）：D-14、§2.5.1 预设快捷区图与表格行、§4.2 断点表改为 **4 张预设卡**（DeepSeek / Qwen / MiniMax 国内 / MiniMax 国际）并写明「自定义」不是预设卡、是 toolbar 的 `+ 新增供应商`；§2.5.1 loading 行与 §5 状态矩阵的「预设区骨架 3 块」按实装改掉（`ModelProvidersPanel.tsx` 只渲染 2 张 `.item-card.skeleton`，预设区随同一个 `GET` 一起到、不单独出骨架）。`docs/requirements/01_product_framework.md` §9.5 I11 仍写「3 个内置预设（DeepSeek / Qwen / MiniMax）」，属 Atlas 的需求文档，未改，已报 Nexus |
| 2026-12-30 | v1.2.3 | 订正 §8 H17：「列表默认有 3 个预设」→「4 条预设」，seed 三条空 Key 记录 → 四条；预设 key 清单补全为 `deepseek`/`qwen`/`minimax-cn`/`minimax`（原句只列后三个，漏 `deepseek`，与契约 §4 v1.1 的 4 条对齐） |
| 2026-12-30 | v1.0 | 从 `docs/design/04_ui_ux_design.md` v1.3 拆出（同号 09）；正文节号未改 |
