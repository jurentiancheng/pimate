---
title: 迭代需求 09：模型供应商（2026-12-30）
status: ✅ 已实施（正文自 docs/requirements/01_product_framework.md §九 原样迁入，节号沿用 9.x）
version: v1.0
date: 2026-12-30
related: docs/specs/09_model_providers.md（契约）、docs/design/09_model_providers.md（UI）、docs/requirements/01_product_framework.md（总纲 §九 迭代索引）
scope: 本文件是迭代 09 的需求段；不改代码
---

> 本文件 = 原 `01_product_framework.md` §九 原文（同号 09：需求 ↔ 契约 ↔ UI），**节号沿用 9.1–9.8**；总纲（两形态、分期、Q1–Q5）见 `docs/requirements/01_product_framework.md`。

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

## 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-30 | v1.0 | 从 `docs/requirements/01_product_framework.md` §九 原样拆出（同号 09）；正文未改，仅加头部与本节 |
