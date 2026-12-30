---
title: 模型供应商契约：设置页管理（内置预设 + 自定义）+ 默认模型 + 与 pi 衔接
status: ✅ 已实施 v1.1（代码：`backend/app/services/providers.py`、`backend/app/api/providers.py`；实施报告 docs/_inbox/2026-12-30_模型供应商_实施报告.md）
version: v1.1
date: 2026-12-30
related: docs/requirements/09_model_providers.md（原 01 §九；需求整理 + Q6–Q10）、docs/specs/03_data_and_api_contract.md、docs/specs/05_security_and_identity.md、docs/design/09_model_providers.md（UI；原 04 §2.5.1/§2.5.2）、backend/app/config.py、backend/app/pi/session.py
scope: 契约 + 实施状态（owner 已拍板 Q6–Q10 全选 A；I11–I17 实跑数字见实施报告）
---

# 模型供应商（LLM Provider）契约

## 0. 一句话与结论表

在「设置」里管理多个模型供应商（内置预设 + 自定义；协议 `openai-completions` / `anthropic-messages`），选定一个默认；会话启动时按默认生成 `<agent-dir>/models.json` 与 `--provider/--model`，Key 只经子进程 env 注入，接口与日志一律打码。

| # | 结论 | 依据 |
|---|---|---|
| C1 | 供应商是**实例级运维配置**，落文件 `runtime/model_providers.json`（0600），**不建数据库表** | 与 `runtime/mcp.json`(0600)、`runtime/skills/` 同层：`docs/specs/02_architecture.md` §6.2「平台侧文件唯一事实源」；不建表 → 不动 PG/SQLite 双写与 `backend/tests/test_store_contract.py` |
| C2 | 每个供应商必须存 `api` 字段，二选一：`openai-completions` ｜ `anthropic-messages` | 「协议按厂商支持为准」：pi 内置目录里 DeepSeek=`openai-completions`、MiniMax=`anthropic-messages`（§4 表） |
| C3 | 解析优先级：供应商文件默认 → env `PI_MODEL_*` → mock 默认 | 保留现状（env 回退）才能让现有 `pytest`、`dev.sh` 无真实端点时的 mock 链路**一行不改**继续绿 |
| C4 | 会话启动时把「解析出的那一个供应商」写进 `models.json`，`apiKey` 仍写 `${PI_API_KEY}`，真 Key 走 `build_env` 注入 | 现状 `session.py:194-221`（写 models.json）+ `session.py:260`（env 注入）已经是单 key 模型，改动最小、泄露面最小 |
| C5 | 写接口沿用 `require_writer`（local 恒可写 / gateway 只认 `WRITE_USER_IDS`）；读需要身份 | `backend/app/api/deps.py:70`；`docs/specs/03_data_and_api_contract.md` §2 首段 |
| C6 | Key 出站一律 `***`；`PATCH` 收到 `***` 视为未修改；日志/错误消息不得含 Key | 复用 MCP 的既有语义：`backend/app/services/mcp.py:26,122`、`backend/app/api/mcp.py:23-28` |

---

## 1. 存储：`runtime/model_providers.json`（0600，不加表）

```json
{
  "version": 1,
  "defaultProviderId": "deepseek",
  "defaultModelId": "deepseek-chat",
  "providers": [
    {
      "id": "deepseek",
      "name": "DeepSeek",
      "preset": "deepseek",
      "api": "openai-completions",
      "baseUrl": "https://api.deepseek.com",
      "apiKey": "<明文，只在本文件；接口回显 ***>",
      "models": [
        { "id": "deepseek-chat", "name": "DeepSeek Chat", "contextWindow": 64000, "maxTokens": 4096 }
      ],
      "enabled": true,
      "createdAt": "2026-12-30T10:00:00+08:00",
      "updatedAt": "2026-12-30T10:00:00+08:00"
    }
  ]
}
```

| 字段 | 必填 | 约束 |
|---|---|---|
| `id` | ✅ | `^[a-z0-9][a-z0-9-]{0,31}$`，文件内唯一；预设用厂商名（`deepseek`/`qwen`/`minimax`/`minimax-cn`） |
| `name` | ✅ | 1–64 字符，界面展示 |
| `preset` | ⚪ | 预置来源标识；自定义为 `null` |
| `api` | ✅ | `openai-completions` ｜ `anthropic-messages`（枚举外 400 `PROVIDER_INVALID`） |
| `baseUrl` | ✅ | `http://` 或 `https://` 开头，无尾斜杠规范化；非法 400 |
| `apiKey` | ⚪ | 允许空（先建后填）；出参一律 `***`；文件里 0600 |
| `models` | ✅ | 至少 1 条；每条 `id` 必填，同供应商内唯一 |
| `enabled` | ✅ | 默认 `true`；默认供应商被停用时，`defaultProviderId` 视为无效 → 回落 env |
| `defaultProviderId` / `defaultModelId` | ⚪ | 顶部字段；`defaultModelId` 必须属于 `defaultProviderId` 的 `models`，否则视为未设默认 |

**为什么不建表**（Annex 到 C1）：① 实例配置与 `mcp.json` / `skills/` 同层，架构文档已定「平台侧文件唯一事实源」（`docs/specs/02_architecture.md` §6.2）；② 建表要同时改 `db.py`(PG) 与 `db_sqlite.py` + 迁移 + `test_store_contract.py` 列集合断言，成本与收益不成比；③ 供应商配置不含用户数据，不需要按 user_id 过滤或 SQL 查询。

**文件路径**：`settings.providers_path = runtime_dir / "model_providers.json"`（对应 env `MURRE_MODEL_PROVIDERS` 可覆盖，写权限 0600，与 `runtime/mcp.json` 一致：`-rw-------`）。

---

## 2. 解析优先级与 pi 衔接

```
resolve_model(settings) →
  1) providers 文件：defaultProviderId 指向 enabled 供应商，且 defaultModelId ∈ 其 models  → 用它（source=provider）
  2) env：settings.model_provider / model_id / model_base_url / model_api 是「真实端点」（real_model_configured）  → 用它（source=env）
  3) 其余  → 现状 mock 默认（source=default）
```

| 面 | 现状 | 改动后 |
|---|---|---|
| `<agent-dir>/models.json` | `providers[settings.model_provider] = {baseUrl, api, apiKey:"${PI_API_KEY}", models:[...]}`（`session.py:194-221`） | 用解析结果：`providers[resolved.providerId]`，字段同上；`apiKey` **仍写 `${PI_API_KEY}`**（不落明文） |
| `--provider/--model` | `settings.model_provider/model_id`（`session.py:247`） | `resolved.providerId` / `resolved.modelId` |
| 子进程 env | `build_env({settings.api_key_env: settings.api_key_value})`（`session.py:260`） | `build_env({resolved.apiKeyEnv: resolved.apiKey})`，`apiKeyEnv` 恒为 `PI_API_KEY`（与 models.json 占位一致） |
| `/api/health` | `model.{provider,id,name,baseUrl,baseUrlSource,mockEndpoint,realModelConfigured}`（`health.py:85-93`） | 追加 `model.providerId`、`model.source`（`provider｜env｜default`）；原有字段保留，`provider/id` 反映解析结果 |
| `runs.model_provider` / `runs.model_id` | 已落库（`db.py:61-62`） | 不改；值随解析结果写入 |
| 会话热生效 | 既有 `pendingRestart`（`services/sessions.py` 的 `apply_config_change`） | 供应商默认/配置变化 → 复用同一机制：空闲会话重启、busy 会话本轮结束后重启 |

**`id` 与 pi 内置 provider 同名时的语义**（已核 pi 文档 `node_modules/@earendil-works/pi-coding-agent/docs/models-configuration.md`）：
> "A built-in provider ID changes that provider. Any other ID adds a provider, which needs `baseUrl` and an `api`."

→ 预设 `deepseek`/`minimax` 与 pi 内置同名时是「改内置」，兼容；自定义 id 是「新增」。两种都由我们显式写 `baseUrl` + `api`，不依赖 pi 内置目录。

---

## 3. 控制台 API（`/api/model-providers`）

权限：读要身份（`current_user`），写要 `require_writer`（`deps.py:70`）；非写权限 403 `FORBIDDEN`，无身份 401 `UNAUTHORIZED`。

| 方法 | 路径 | 请求 | 响应 / 说明 |
|---|---|---|---|
| GET | `/api/model-providers` | — | `{items:[ProviderItem], defaultProviderId, defaultModelId, presets:[PresetItem]}`；`apiKey` 一律 `"***"`（有值）/`""`（空） |
| POST | `/api/model-providers` | `{id?, name, preset?, api, baseUrl, apiKey?, models[]}`；`id` 缺省由 `name` 生成 slug | 201 `ProviderItem`；重名 409 `PROVIDER_EXISTS`；字段非法 400 `PROVIDER_INVALID` |
| GET | `/api/model-providers/{id}` | — | `ProviderItem`（`apiKey` 打码）；不存在 404 `PROVIDER_NOT_FOUND` |
| PATCH | `/api/model-providers/{id}` | `{name?, api?, baseUrl?, apiKey?, models?, enabled?}` | 200 `ProviderItem`；`apiKey == "***"` 视为不改（`mcp.py:122` 同款语义）；改配置后按 C6/§2 触发热生效 |
| DELETE | `/api/model-providers/{id}` | — | 204；删的是当前默认 → 默认置空并回落 env（响应外以 `GET` 确认 `defaultProviderId: null`） |
| POST | `/api/model-providers/{id}/default` | `{modelId?}` | 200 `{defaultProviderId, defaultModelId}`；`modelId` 缺省取该供应商第一条模型；模型不属于该供应商 → 400 `PROVIDER_INVALID`；停用的供应商不能设默认 → 400 |
| POST | `/api/model-providers/{id}/test` | `{}` | 200 `{ok, httpStatus?, latencyMs, errorMessage?}`：按 `api` 发一次最小请求（`openai-completions` → `POST {baseUrl}/chat/completions`，`anthropic-messages` → `POST {baseUrl}/v1/messages`，`max_tokens=1`）；**不抛 5xx**，失败写在体内 |
| GET | `/api/model-providers/presets` | — | `{items: PresetItem[]}`（与 GET 列表里的 `presets` 同一数据，便于前端单独拉） |

`ProviderItem` = `{id, name, preset, api, baseUrl, apiKey, models[], enabled, isDefault, createdAt, updatedAt}`；`PresetItem` = `{preset, name, api, baseUrl, models[]}`。

**连通性测试的硬约束**：超时 8s；错误信息里若回显请求头/Key 必须替换为 `***`（§5）；测试不写 `runs`/`events`，不落库。

---

## 4. 内置预设（`GET /api/model-providers/presets` 的静态数据）

| 预设 `preset` | 展示名 | `api` | `baseUrl` | 依据 |
|---|---|---|---|---|
| `deepseek` | DeepSeek | `openai-completions` | `https://api.deepseek.com` | pi 内置目录实测（`dist` 内 `createProvider({id:"deepseek", baseUrl:"https://api.deepseek.com" ...})`，模型条 `api:"openai-completions"`） |
| `minimax-cn` | MiniMax（国内） | `anthropic-messages` | `https://api.minimaxi.com/anthropic` | pi 内置目录实测（`minimax-cn`，模型条 `api:"anthropic-messages"`） |
| `minimax` | MiniMax（国际） | `anthropic-messages` | `https://api.minimax.io/anthropic` | 同上（`minimax`） |
| `qwen` | 通义千问（DashScope） | `openai-completions` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 阿里云官方文档「Base URL 总览」（同文档给出 Anthropic 兼容端点 `https://dashscope.aliyuncs.com/apps/anthropic`，可作自定义）；⚠️ pi 内置目录里**没有**该标准端点（只有 `qwen-token-plan*` 套餐端点 `https://token-plan.maas.qwencloudapi.com/compatible-mode/v1`） |

- 预设只是「新建表单的初值」：可改 `baseUrl`/`api`/`models`；不预置任何 Key。
- 模型 id 也作为初值给 1–2 个常用项，[ASSUMPTION A-p1] 以实施当日厂商文档为准（模型名会变，不写死在业务逻辑里，只在预设常量里）。
- 其它国内平台（Moonshot/Kimi、智谱 Z.AI）pi 内置目录里有 coding 专属端点（`api.kimi.com/coding/v1`、`api.z.ai/api/coding/paas/v4`），**不作为本期预设**，用「自定义」接；要加预设是纯数据改动（§9 影响面小）。

---

## 5. 密钥、日志与脱敏红线

| 红线 | 规则 | 落点 |
|---|---|---|
| R1 | Key 只存在 `runtime/model_providers.json`（0600）；**不入库、不进 `docs/`、不进 `.env` 示例** | 文件权限 `chmod 0600`（对齐 `runtime/mcp.json` 现状 `-rw-------`） |
| R2 | 所有出参 `apiKey` 打码 `***`；`PATCH` 收到 `***` 不覆盖原值 | 复用 `services/mcp.py:26,122`、`api/mcp.py:23-28` |
| R3 | `models.json` 只写变量名 `${PI_API_KEY}`，真值经 `build_env` 注入子进程 | `session.py:199-207,260`（现状已如此，不改） |
| R4 | 错误消息 / 日志 / `/api/model-providers/{id}/test` 的 `errorMessage` 必须过脱敏（`sk-*`、`Bearer`、`key=` 等） | `services/history.py:29 redact()` 已有实现，直接复用 |
| R5 | `runs`/`events` 只记 `model_provider`/`model_id`，不记 Key | 现状 |
| R6 | 写接口仅 `WRITE_USER_IDS`（local 恒可写） | `deps.py:70 require_writer` |

---

## 6. 错误码（新增，加进 `backend/app/errors.py` 的 `ERROR_CODES`）

| code | HTTP | retryable | 场景 |
|---|---|---|---|
| `PROVIDER_INVALID` | 400 | false | 字段非法（id 正则、api 枚举、baseUrl 协议、models 为空/重复、modelId 不属于供应商、给停用供应商设默认） |
| `PROVIDER_NOT_FOUND` | 404 | false | 供应商不存在（含已删除） |
| `PROVIDER_EXISTS` | 409 | false | id 重复 |
| `PROVIDERS_UNAVAILABLE` | 500 | true | 供应商文件读写失败（磁盘/权限）；**不允许静默回落 env**，否则「以为改了默认其实没变」 |

---

## 7. 影响面（实施时一起改；本轮不动）

| 层 | 文件 | 动作 |
|---|---|---|
| 新 | `backend/app/services/providers.py` | `ProviderService`：load/save（0600）、校验、预设常量、`resolve_model(settings)`、连通性测试（用已装 `httpx`，不新增依赖） |
| 新 | `backend/app/api/providers.py` | §3 的 7 个端点，写 `require_writer` |
| 改 | `backend/app/config.py` | 加 `providers_path`（`runtime/model_providers.json`，env `MURRE_MODEL_PROVIDERS`） |
| 改 | `backend/app/pi/session.py` | `_write_models_json()` / `_argv()` / `model_info` / `_spawn()` 的 env 改用解析结果（保留 env 回退） |
| 改 | `backend/app/api/health.py` | `model` 块加 `providerId`、`source` |
| 改 | `backend/app/main.py` | 装配 `ProviderService`；`POST/PATCH /api/model-providers*` 变更后触发 `registry.apply_config_change()` |
| 改 | `backend/app/errors.py` | §6 四个错误码 |
| 改 | `backend/app/__init__.py` 不涉及 | — |
| 改 | `frontend/src/api.ts` `types.ts` `SettingsPage.tsx` | 新 tab「模型供应商」+ 表单抽屉 + 测试按钮 + 设为默认；类型 `ModelProvider` / `ProviderPreset` |
| 改 | `backend/tests/`（新 `test_providers.py`） | 校验/打码/默认解析/回退 env/热生效 5 组；不连真实厂商（用 mock 端点） |
| 改 | `docs/specs/03_data_and_api_contract.md` | §2 端点表加 `/api/model-providers*`、§5 加四个错误码、§6 前端类型 |
| 改 | `docs/specs/06_deploy_and_ops.md` | env 表补 `MURRE_MODEL_PROVIDERS`；备份清单加 `runtime/model_providers.json` |
| 改 | `docs/specs/07_acceptance_and_testing.md` | 命令与 I11–I17 判据 |
| 改 | `docs/design/09_model_providers.md`（原 04 的 §2.5.1/§2.5.2/§7.3） | 见 §9（UI 已拆为同号分册） |
| 不动 | `openapi.py`（`/openapi/v1`） | 本期不开放供应商管理给外部系统（写 Key 的接口不进开放 API） |
| 不动 | `db.py` / `db_sqlite.py` | 不建表、不改列 |

---

## 8. 未决问题（与 `docs/requirements/09_model_providers.md` §9.6 同一组，这里给影响差异）

| # | 问题 | A（推荐） | B（备选） | 选 A 时本契约 §几 直接落地 | 选 B 时多出的活 |
|---|---|---|---|---|---|
| Q6 | 供应商配置存哪 | 文件 `runtime/model_providers.json`（0600） | 数据库新表 `model_providers` | §1、§3 照写 | 加表 + PG/SQLite 双迁移 + `test_store_contract.py` 列集合 + 密钥入库存备份风险 |
| Q7 | API Key 存哪 | 同文件 0600，接口打码 `***` | 文件只存 env 变量名，UI 不可填 Key | §1、§5 照写 | 设置页去掉 Key 输入，改「选 env 名」；用户体验差 |
| Q8 | 默认模型的粒度 | 全局一个默认（实例级） | 会话级可选（聊天页加模型下拉） | §2 照写 | 会话表加列、前端下拉、SSE/审计带 model 维度 |
| Q9 | models.json 写几个供应商 | 每会话只写解析出的那一个（现状形状） | 全部启用的都写（会话内 `/model` 可切） | §2 表照写 | `build_env` 要多 key 注入（`session.py:260` 现在单 key），Key 进子进程 env 的面变大 |
| Q10 | 模型列表获取 | 只做连通性测试 + 手工填 models | 再加 `GET {baseUrl}/models` 拉列表 | §3 `/test`、§4 预设照写 | 每家 `/models` 形状/鉴权不一，要逐家适配 |

**显式假设（选 A 时按此推进，owner 可推翻）**

- [ASSUMPTION A-p1] 预设里的模型 id 以实施当日厂商文档为准，写在常量里，不进业务逻辑。
- [ASSUMPTION A-p2] 供应商「默认」变更即时影响新建会话；已开会话按现有 `pendingRestart` 机制在空闲/本轮结束后重启（不打断正在跑的回合）。
- [ASSUMPTION A-p3] 删除供应商不删历史：`runs.model_provider/model_id` 是字符串快照（`db.py:61-62`），历史详情照旧可读。
- [ASSUMPTION A-p4] 连通性测试不做限流（写入侧已是白名单用户），但超时 8s 且不重试。

---

## 9. UI 设计落点（同号分册 `docs/design/09_model_providers.md`；原为 04 的 §2.5.1/§2.5.2/§7.3，2026-12-30 拆出）

| 节 | 要改成什么 |
|---|---|
| `§2.5 /settings 实例设置` | tabs 从「技能｜MCP｜实例信息」扩成「技能｜MCP｜**模型供应商**｜实例信息」（`SettingsPage.tsx:11-16` 的 `TABS` 与 `localStorage['murre.settingsTab']` 取值加 `providers`）；补新 tab 的布局：卡片列表（名称 / 协议徽标 / 端点 / 模型数 / 默认徽标 / 启停 / 测试 / 设为默认 / 编辑 / 删除）+ 空态 + loading + 错误重试 |
| `§2.5` 新增「新增/编辑供应商抽屉」规格 | 字段：名称、预设下拉（选了带出协议/端点/模型的初值）、协议二选一（`openai-completions｜anthropic-messages`）、Base URL、API Key（`type=password`，编辑态显示 `***`，聚焦才可覆盖）、模型清单（id/别名，可增删）；校验提示（id 正则重复、URL 协议、至少一个模型）；保存后失败按 409/400 就地报错 |
| `§2.5` 只读身份规则 | 复用现有：`auth.canWrite=false` → 顶部 Notice + 所有写按钮 `disabled`（含「测试」是否禁用：建议**不禁用**——测试是只读动作，但需要 Key 已存） |
| `§3.1 / §3.1b` 文件落点 | 新增 `frontend/src/components/ProviderForm.tsx`（或 `pages/ModelProvidersPanel.tsx`），`api.ts` 加 7 个函数，`types.ts` 加 `ModelProvider`、`ProviderPreset`、`ProviderTestResult`；`styles.css` 末尾新增类（不引 UI 库、不改 `:root` 变量） |
| `§4.1` Design Token | 协议徽标用现有灰阶 + 语义色变量，不新增色值 |
| `§5 状态矩阵` | 新 tab 的 loading（`.skeleton` 2 块）/ empty（「还没有供应商，先加一个预设」）/ error（错误块 + 重试） |
| `§7 走查判据` | 新增 3 条可量测判据（建议编号 W11–W13 或按形态归并）：① 新 tab 可达且只读身份按钮禁用、提示可见；② 新建自定义供应商标单校验（空名/非法 URL/重复 id）各有明确红字；③ 编辑态 Key 显示 `***`，未聚焦直接保存不改变 Key（网络请求体里 `apiKey` 为 `"***"`） |
| `§10 变更记录` | v1.2 行：模型供应商 tab |

---

## 10. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-30 | v1.1 | 实施完成（I11–I17 全绿，见 `docs/_inbox/2026-12-30_模型供应商_实施报告.md`）：`services/providers.py`（0600 读写/校验/slug/解析/`***` 语义/8s 连通性测试）+ `api/providers.py` 7 端点；`session.py` 按解析结果写 models.json 与 `--provider/--model`、Key 走 `build_env`；`health.model` 增 `providerId`/`source`；前端设置页新 tab + 表单抽屉 + 测试三态。唯一偏差：`04 §7.3` W12 的「presets.length（3）」按本契约 §4 的 4 条预设应为 4 |
| 2026-12-30 | v1.0 | 首版：文件存储（0600）、解析优先级与 pi 衔接、`/api/model-providers*` 7 端点、4 个预设（含证据）、密钥六条红线、4 个错误码、影响面、Q6–Q10 的 A/B 差异、04 待改节清单 |
