---
title: 迭代流程与文档规范（docs 即基线）
status: ✅ 基线 v1.3（2027-01-01 §3 契约变更规则补「并行分支同改基线文档」条款：分支上不递增版本号/判据编号，合并时统一重排）
date: 2027-01-01
---

# 迭代流程与文档规范

## 1. 文档结构（基线 vs 归档）

> 落盘权限、命名、引用以 **`docs/conventions.md` 为唯一事实源**（owner 维护）；本文与它冲突时以 conventions 为准。

| 文件 | 主题 | 何时改它 |
|---|---|---|
| `docs/requirements/01_product_framework.md` | 需求**总纲**：两形态、范围、分期、功能框架、用户/记忆模型、§九 迭代索引表 | 全局框架/分期变化 |
| `docs/requirements/NN_*.md` | 迭代需求分册（同号 09、10…）：原文、解读、非目标、范围、I 判据、影响面 | 每次新迭代 |
| `docs/specs/02_architecture.md` | 技术架构：形态切换、运行时、身份、存储、SSE 链路、风险、设计决策（含历史章节号，代码注释按 § 引用） | 架构决策变化 |
| `docs/specs/03_data_and_api_contract.md` | 数据模型与接口契约（as-built）：表、端点、SSE 事件、错误码、磁盘布局 | 任何字段/端点/错误码/表结构变化（先改这里） |
| `docs/design/04_ui_ux_design.md` | UI**总纲**：路由、壳、页面通用布局、组件、三态、断点、走查口径 + 迭代 UI 索引 | 全局 UI 约定变化 |
| `docs/design/NN_*.md` | 迭代 UI 分册（同号 09、10…）：页面/弹窗布局、D-x 裁决、CSS/断点/状态行、W/V 判据、H-x 注意 | 每次新迭代（有界面时） |
| `docs/specs/05_security_and_identity.md` | 安全与权限：身份、HMAC、来源、隔离、红线、负例 | 身份/权限/边界变化 |
| `docs/specs/06_deploy_and_ops.md` | 部署运维：形态、环境变量、迁移、备份、排障 | 环境变量/部署/运维变化 |
| `docs/specs/07_acceptance_and_testing.md` | 验收与测试：命令清单、判据、人工步骤、加用例规则 | 新增/调整验收项 |
| `docs/specs/08_iteration_process.md` | 本文：流程、规则、归档 | 流程规则变化 |
| `docs/conventions.md` | 文档落盘规约（权限矩阵、命名、引用） | 目录/权限/命名规则变化 |
| `docs/archive/` | 归档：被取代/已结束/与现形态不符的文档 | 只增不改正文；索引在 `docs/archive/README.md` |
| `docs/acceptance/e2e/` | 验收产物（截图入库；`.log` 已 gitignore） | 验收时写入 |
| `docs/_inbox/` | 过程文档（提问/调研/方案对比/草稿） | 任务过程中写入，定稿并入基线 |

**规则**
1. `docs/` 按角色分子目录：`requirements/`（需求）`specs/`（架构·契约·安全·运维·验收·流程）`design/`（UI）`acceptance/e2e/`（验收产物）`_inbox/`（过程文档）`docs/archive/`（归档），权限矩阵见 `docs/conventions.md`。基线只放这三个基线目录，新主题接 `09_…` 起，编号不复用；**一次迭代 = 一个编号三件套（requirements/specs/design 同号同主题），`01`/`04` 只是总纲 + 索引**（`docs/conventions.md` §7）。
2. **docs 即基线**：改需求或实现，就在同一次任务里改对应基线文档（及其版本/日期/变更记录），不另开平行描述。过程性文档（评审、delta spec、实施报告）只作一次性记录，先落 `docs/_inbox/`，完成后移入 `docs/archive/` 并在索引登记。
3. 引用一律用仓库根相对路径（如 `docs/specs/03_data_and_api_contract.md`、`docs/archive/37_desktop_history_storage_eval.md`），不写旧编号（`docs/36` 这类历史编号只在归档里出现）。
4. 代码注释里的契约引用指向基线文档（仓库根相对路径，见 `docs/conventions.md` §4）：`docs/specs/02_architecture.md §x` / `docs/specs/03_data_and_api_contract.md §x` / `docs/design/04_ui_ux_design.md §x` / 迭代专属 `docs/design/NN_*.md §x`（拆出分册时节号沿用不变）。

## 2. 标准迭代流程（七个环节）

| # | 环节 | 产出（落盘） | 谁主责 | 通过条件 |
|---|---|---|---|---|
| 1 | 需求澄清 | 迭代需求分册 `requirements/NN_<topic>.md`（原文 + 解读 + 非目标 + I 判据）+ 未决问题（≤5，带推荐）；01 §九 只加一行索引 | Atlas | owner 对未决项拍板 |
| 2 | 存量摸底 | 现状表（界面/接口/数据/磁盘，带 `file:line`）+ 差距表（保留/改/删/新建） | Atlas（读码） | 关键结论有 file:line |
| 3 | 功能设计 | 同号三件套：`specs/NN_<topic>.md`（契约）+ `design/NN_<topic>.md`（UI 有界面时）；只有改全局口径才动 01/04，并留指针（落盘规则见 `conventions.md` §7） | Atlas | owner 确认口径 |
| 4 | 规约交接 | 文件级改动清单 + 接口契约（含负例）+ 验收命令与判据（方案文档在 `docs/_inbox/`，基线文档同步改好） | Atlas → Nexus → Forge | 规格含：改什么文件、判据、不做清单 |
| 5 | 实施 | 代码 + 新增测试（代码区：`backend/ frontend/ desktop/ scripts/ spike/`）；实施报告落 `docs/_inbox/YYYY-MM-DD_<主题>_实施报告.md`（改动 file:line、实跑数字、偏差、未过项） | Forge（可拆 worker 并行，按文件所有权不重叠） | 不 commit 未批准 |
| 6 | 验收 | 按 `07` §1 逐条实跑并贴数字；人工步骤（07 §3） | Forge 跑自动化；owner 做人工 1 步 | 全绿或未过项有非本仓证据 |
| 7 | 归档与合入 | 过程文档移入 `docs/archive/` + 索引登记；基线文档归并结论；提交/PR 经 owner 指示 | Nexus/Forge | `docs/README.md` 索引与目录一致 |

**硬规则**
- 未下达明确需求、未说「开始」不动手；模糊处先问（一条消息问完，每个问题给推荐）。
- 每个改动文件先过语法/类型再往下（改一个验一个）。
- 验收数字必须来自本次实跑，不引用旧日志；未跑就写明「跳过」。
- 结论先行、表格化、状态标识（见 §4）、关键依据带 `file:line`。

## 3. 改动与提交规则

| 项 | 规则 |
|---|---|
| commit / push / PR | 须 owner 明确指示；未获指示只留工作区改动，不动暂存区 |
| 验收日志 | `docs/acceptance/e2e/**/*.log` 不入库（`.gitignore`）；截图 `*.png` 可入库；`/dist/`、`.dev-logs/`、`runtime/` 不入库 |
| 密钥 | `.env` 永不入库；`models.json` 只写 `${PI_API_KEY}` |
| 契约变更 | 先改 `docs/specs/03_data_and_api_contract.md` 并写影响面（调用方/脚本/测试），再改代码；同一提交对齐。**并行分支同时改同一基线文档时**：分支上不递增 frontmatter `version`、不占新 `I`/`V`/`W` 编号，只在变更记录表末尾追加一行（`pending` + `issue #N`）并以 `issue #N` 为正文锚点；合并到 main 时由合并者统一重排版本号与判据编号（规则见 `docs/conventions.md` §2） |
| 破坏性迁移 | 先在 `06` §6 写清前置步骤（如 `pg_archive_userids.py`），再上默认行为 |
| 外部依赖失败 | 不静默降级/改断言；贴证据链（直连复现）并标为外部项（如 `guanlang-kb`） |

## 4. 写作规范

| 规则 | 说明 |
|---|---|
| 语言 | 中文；代码/字段/路径用反引号；`file:line` 作证据 |
| 结构 | 结论先行（§0 一句话 + 结论表），再依据；长文分节，表格优先 |
| 状态标识 | ✅ 已实现/已确认 · 🟡 部分/待办 · ⚪ 计划/M2 · ❄ 新建 · ⚠️ 风险/缺口 |
| 对 Agent 友好 | 标题固定、术语表唯一、表格列名稳定；同义概念只留一个名字（如「项目」不写「工作区」） |
| 未决与假设 | 未决项进「未决问题（带推荐）」；先按 `[ASSUMPTION]` 推进并显式标注 |
| 诚实边界 | 文末写「跳过/未验证 + 风险」，不掩盖跳过的命令与检查 |

## 5. 归档规则

1. **何时归档**：文档被新基线取代（如 36 的 apps 章节被 01 §3.4 取代的整份设计记录）、过程已结束（评审/实施报告、delta spec）、与现产品形态不符（内建账号、M1 过程清单）。
2. **怎么归档**：整文件移到 `docs/archive/`，**保留原文**（只调整指向新位置的链接），头部的 frontmatter 不改历史结论；在 `docs/archive/README.md` 登记：旧文件名、归档日期、归入哪份基线、原因、原编号。
3. **编号映射**：老 `docs/NN` 的归属见 `docs/archive/README.md` 的映射表（32→archive、36→02、41→01、42→04 等）。
4. **归档文档里保留的旧编号**（如 `docs/39 §7`）是当时的引用，不再改；新写文档禁用旧编号。

## 6. 角色

| 角色 | 职责 |
|---|---|
| owner | 需求与拍板；最终验收（人工 1 步） |
| Nexus-项目助手 | 拆任务、派工、跟踪、对账 |
| Atlas-产品专家 | 需求整理、摸底、产品/接口/安全/验收规格与文档基线（不写业务代码） |
| Pixel-设计专家 | 常规角色 2026-12-30 起停用；迭代 UI 设计与走查判据由 Atlas 写进 `design/NN` |
| Forge-开发专家 | 实施、测试、验收实跑、提交与 PR（经指示） |

## 7. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-29 | v1.0 | 首版：docs 重整为 01–08 基线 + docs/archive/ + e2e/；定迭代七环节、提交/写作/归档规则 |
| 2026-12-29 | v1.1 | 按 `docs/conventions.md` 对齐：目录迁到 `docs/{requirements,specs,design,acceptance,_inbox}/`；过程稿一律 `docs/_inbox/YYYY-MM-DD_<主题>_<类型>.md`（原 `docs/NN_…` 写法删除）；引用统一带 `.md`；先句写明以 conventions 为唯一事实源 |
| 2026-12-30 | v1.2 | 对齐「迭代三件套同号」（conventions §7）：环节 1/3 产出改为 `requirements/NN` / `specs/NN` / `design/NN`，01/04 降为总纲+索引；角色表标注 Pixel 停用（UI 判据 Atlas 写） |
| 2027-01-01 | v1.3 | §3 契约变更规则补「并行分支同改基线文档」条款：分支上不递增版本号/判据编号、变更记录表末尾追加 `pending` 行、合并时统一重排（规则见 `docs/conventions.md` §2）；起因：12-31~01-01 五个 issue 并行开发，`docs/specs/03` 与 `docs/design/04` 版本号原地递增导致 PR #12/#13/#15/#21 合并时文档版本行反复冲突、需人工 renumber |
