# Murre 开发文档索引（基线）

> **Murre** —— B/S 架构的个人智能体工作台（项目 → 会话 → 文档 / 文件），同一套 core 支撑两种产品形态：
> 形态 1 个人智能体助理（Electron 壳 + 本机 sidecar）、形态 2 智能体微服务（远程多用户，每个业务系统一个实例）。
> 当前阶段：**P0 B/S 基本产品形态已交付**（2026-12-29）；**迭代 09 模型供应商**、**迭代 10 Desktop 第一期**（安装包 / 首启引导 / 崩溃恢复 / 日志诊断 / 工作区 / 关于页）与**迭代 11 App 侧栏改版**（local 工作区/配置两段 + 选本地目录建项目）已实施（2026-12-30）；终端/编程执行、长期记忆、gateway/SSO 接入在后续期。

**`docs/` 按角色分目录，规约见 [`conventions.md`](conventions.md)（唯一事实源）**：需求 → `requirements/`，契约与验收判据 → `specs/`，UI → `design/`，验收产物 → `acceptance/e2e/`，过程文档 → `_inbox/`，归档 → `archive/`。**迭代文档三件套同号对应**（`requirements/NN` ↔ `specs/NN` ↔ `design/NN`，`01`/`04` 只是总纲 + 索引，见 conventions §7）。改需求或实现时改对应基线文档（并升版本/日期/变更记录）。完整流程见 `docs/specs/08_iteration_process.md`。

---

## 1. 基线文档（按阅读顺序）

| # | 文件 | 写什么 | 状态 |
|---|---|---|---|
| 01 | `docs/requirements/01_product_framework.md` | **需求总纲**：两形态定义、本期范围、功能框架（页面/路由/流程）、用户与记忆模型、与旧实现差距、分期与验收（A1–A9）、已确认的 Q1–Q5、§九 **迭代索引表**（→ requirements/09、10、11） | ✅ v1.9 |
| 02 | `docs/specs/02_architecture.md` | 技术架构：形态切换（`AUTH_MODE`）、运行时、身份与鉴权、存储抽象（SQLite/PG）、SSE 链路、风险表 R1–R18、14 条实现细节、参考实现 | ✅ v1.3 |
| 03 | `docs/specs/03_data_and_api_contract.md` | **as-built 契约**：5 张表与迁移、`/api/*` 与 `/openapi/v1/*` 端点（`/api/health` 含 `version`）、SSE 事件、错误码、磁盘布局（含 `model_providers.json`）、文档/文件规则；模型供应商端点指向 09 | ✅ v1.3 |
| 04 | `docs/design/04_ui_ux_design.md` | **UI 总纲**：路由 9 条、壳（侧栏/横幅）、页面通用布局与组件、三态矩阵、断点 1199/767、Design Token、走查方式与判据口径（形态 1 V1–V10b / B/S W1–W10）、**迭代 UI 索引**（→ design/09、10、11） | ✅ v1.5 |
| 05 | `docs/specs/05_security_and_identity.md` | 安全与权限：身份来源与边界、HMAC 范围、端点矩阵、写权限、隔离/路径安全、部署红线、负例位置 | ✅ v1.0 |
| 06 | `docs/specs/06_deploy_and_ops.md` | 部署运维：起服务命令、B/S 生产要点、环境变量全表（含 `MURRE_MODEL_PROVIDERS`）、迁移步骤、备份（含 `model_providers.json` 与 Key 红线）、日志与排障、脚本索引 | ✅ v1.1 |
| 07 | `docs/specs/07_acceptance_and_testing.md` | 验收：14 条命令清单与期望数字、A1–A9 判据与状态、§2.1 迭代 09 判据 I11–I17 与 State、§2.2 迭代 10 判据 I18–I26 与 State（含 e2e 27/27、accept 8/8、gateway 31/31）、§2.3 迭代 11 判据 I27–I33 与 State、人工步骤（uid 入口 + P0 走查）、走查读数、加用例规则 | ✅ v1.4 |
| 08 | `docs/specs/08_iteration_process.md` | 迭代流程：七环节、提交/PR 规则、写作规范、归档规则、角色分工（v1.2 对齐迭代三件套同号） | ✅ v1.2 |

**迭代分册（同号三件套：需求 ↔ 契约 ↔ UI；编号从 12 续，不复用）**

| # | 迭代 | 需求 | 契约 | UI 设计 | 状态 |
|---|---|---|---|---|---|
| 09 | 模型供应商（2026-12-30） | `docs/requirements/09_model_providers.md`（原文/解读 D6–D10/非目标/I11–I17/Q6–Q10） | `docs/specs/09_model_providers.md`（`runtime/model_providers.json`、7 端点、4 预设、密钥红线、4 错误码） | `docs/design/09_model_providers.md`（§2.5.1/§2.5.2 页面、D-12–D-19、W11–W16、H14–H17） | ✅ 已实施 |
| 10 | Desktop 第一期（2026-12-30） | `docs/requirements/10_desktop_packaging.md`（原文/解读 D11–D16/范围/I18–I26/非目标） | `docs/specs/10_desktop_packaging.md`（`.app` 布局、依赖查找、崩溃恢复状态机、日志/诊断包、工作区/清空、首启引导、关于页、`MURRE_E2E`） | `docs/design/10_desktop_packaging.md`（§1.5 菜单、§2.7 首启引导、§2.5.3 关于、D-20–D-28、W17–W22、H18–H22） | ✅ 已实施 |
| 11 | App 侧栏改版（local，2026-12-30） | `docs/requirements/11_app_sidebar.md`（原文 4 点、解读 D17–D22、I27–I33、非目标） | `docs/specs/11_app_sidebar.md`（`murre:pick-directory` IPC、`POST /api/projects.sourceDir`、`projects.source_dir` 迁移、`PROJECT_DIR_INVALID`、与 10 期数据区区分） | `docs/design/11_app_sidebar.md`（local 侧栏两段布局、D-29–D-37、W23–W28、H23–H27） | ✅ 已实施（报告 `_inbox/2026-12-30_迭代11_App侧栏_实施报告.md`） |

其它目录：

| 路径 | 内容 | 写入者 |
|---|---|---|
| `docs/conventions.md` | 项目文档规约（权限矩阵 / 命名 / 落盘规则 / 引用规范 / §7 迭代三件套） | owner |
| `docs/requirements/` | 需求总纲（01）与迭代需求分册（09、10…） | Atlas |
| `docs/specs/` | 架构 / 契约 / 安全 / 运维 / 验收判据 / 迭代流程 / 迭代契约分册 | Atlas |
| `docs/design/` | UI 总纲（04）与迭代 UI 分册（09、10…） | Atlas（Pixel 常规角色 2026-12-30 停用） |
| `docs/acceptance/e2e/` | 验收产物：截图（入库）、`.log`（gitignore） | Forge |
| `docs/_inbox/` | 过程文档：提问 / 调研 / 方案对比 / 草稿 | 全员 |
| `docs/archive/` | 归档文档 + `archive/README.md`（逐份去留与理由、旧编号→现位置映射） | Atlas |

## 2. 我该读哪份？

| 我想… | 读 |
|---|---|
| 了解产品是什么、做到哪、后面怎么分期 | `01`、`08` §1 |
| 接接口 / 改表 / 改 SSE 事件 | `03`（先改它再改代码） |
| 改页面 / 对照 UI 判据 | `04`（UI 总纲）§2、§3、§7；迭代专属 UI 看同号 `design/NN`（09 §2.5.1/§7.3、10 §2.7/§7.4） |
| 追问身份/权限/能不能对公网 | `05`（§7 是红线） |
| 起服务 / 配环境变量 / 迁移 / 排障 | `06` |
| 跑验收 / 加用例 / 复现人工步骤 | `07` |
| 找旧文档（M1 需求、选型、评审、上一轮实施报告） | `docs/archive/README.md` |

## 3. 最近一次全量验收（2026-12-29，P0）

- 细节与偏差：`docs/archive/43_p0_impl_report.md`（§1 数字、§4 A1–A8、§5 走查读数、§6 偏差）。
- 摘要：pytest 123 passed（sqlite+PG）· typecheck/build ✅ · identity 5/5 · format 2/2 · desktop 5/5 · sidecar 探针 12/12 · accept 8/8 · openapi_accept 7/7 · gateway_accept 31/31 · verify_real_llm 22/22 · **e2e 26/27**（唯一未过为上游 `guanlang-kb` ReadTimeout，非本仓）。
- 已知遗留（M2）：`sessions.app_id/tenant_id` 列停写未 drop；SQLite 老库 `project_id` 可空；审计键名 `appId`（值已是 projectId）；终端/编程执行、`/sessions/{id}/detail` 开放 API、长期记忆、Desktop 打包、SSO。

## 4. 十秒上手

```bash
bash scripts/dev.sh                                    # local：后端 :8000 + 前端 :5173
AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh
# 浏览器：http://127.0.0.1:5173/?uid=alice   → /projects（换人开新标签页 ?uid=bob）
```

## 5. 文档规则速记

- 基线原地更新（`01`–`08`）；新主题接 `09_` 起；编号不复用；命名 `NN_主题.md`。
- **一次迭代 = 一个编号三件套**：`requirements/NN`（需求段）↔ `specs/NN`（契约）↔ `design/NN`（UI，有界面才有），同号同主题；`01`/`04` 只是总纲 + 迭代索引，不再往上堆迭代段落（conventions §7）；下一号从 `12` 续。
- 代码里的契约引用用 `docs/specs/02_architecture.md §x` / `docs/specs/03_data_and_api_contract.md §x` / `docs/design/04_ui_ux_design.md §x`（迭代专属：`docs/design/NN_*.md §x`，节号与拆出前一致，旧号对照见 04 的「迭代 UI 索引」）。
- 过程文档进 `docs/_inbox/YYYY-MM-DD_<主题>_<类型>.md`，定稿后把结论并入基线。
- 旧编号（`docs/32`–`43`）是历史引用，只在 `docs/archive/` 出现；映射表见 `docs/archive/README.md`。
- 归档：整文件移入 `docs/archive/` + 在 `docs/archive/README.md` 登记（旧名 / 归入哪份基线 / 原因）。
- 细则与权限矩阵：`docs/conventions.md`。
