# 归档索引（archive）

> 这里是被基线取代、流程已结束或与现产品形态不符的文档。**正文保持原样**（仅把指向仓库内 `docs/` 的路径改成新位置），结论不再维护；现行口径看 `../README.md` 指向的基线文档。
> 归档日期统一为 **2026-12-29（docs 重整）**。下表「现位置」列均为相对 `docs/` 的路径。

## 旧编号 → 现位置

| 旧编号 | 现位置 | 说明 |
|---|---|---|
| 32 | `archive/32_user-and-history_requirements.md` | 被 01/03 取代 |
| 33 | `archive/33_scaffold-upgrade_requirements.md` | 被 01/02 取代 |
| 34 | `archive/34_m1_change_list.md` | M1 过程清单 |
| 35 | `archive/35_m1_manual_verify.md` | 人工步骤现行版在 `07` §3 |
| 36 | `../02_architecture.md` | **基线**（更名，未归档） |
| 37 | `archive/37_desktop_history_storage_eval.md` | 选型结论已入 02/03 |
| 38 | `archive/38_dual_form_s0s4_impl_review.md` | 评审报告 |
| 39 | `archive/39_goal_delta_spec.md` | delta 规格 |
| 40 | `archive/40_goal_delta_impl_report.md` | 实施报告 |
| 41 | `../01_product_framework.md` | **基线**（更名，未归档） |
| 42 | `../04_ui_ux_design.md` | **基线**（更名，未归档） |
| 43 | `archive/43_p0_impl_report.md` | P0 实施与验收报告 |
| `pi-integration-spec.md` | `archive/pi-integration-spec.md` | 初版接入契约；现行契约见 `03` |

旧编号（如 `docs/39 §7`、`docs/36 §4.6`）在归档正文和旧代码注释里仍会出现，按上表对应到现位置；新文档不再用旧编号（规则见 `../08_iteration_process.md` §5）。

## 归档清单（逐份去留与理由）

| 文件 | 什么内容 | 为什么归档 | 现行替代 |
|---|---|---|---|
| `32_user-and-history_requirements.md` | 首版需求：内建账号密码、PG-only、apps/tenant、会话历史 | 内建账号已删（36）、存储双栈（36 §5）、apps 已删（41 §3.4） | `01`、`03`、`05` |
| `33_scaffold-upgrade_requirements.md` | M1 脚手架升级需求（skills / MCP / apps / AGENTS.md） | apps 与 app 级技能/MCP 已移除 | `01` §3.4、`03` |
| `34_m1_change_list.md` | M1 变更清单（过程文档） | 过程结束 | — |
| `35_m1_manual_verify.md` | M1 手工验证步骤（含 apps 步骤） | 步骤主体已过期；§5 uid 入口、§6 P0 走查已并入 | `07` §3 |
| `37_desktop_history_storage_eval.md` | JSONL vs SQLite 选型评估 | 结论已沉淀 | `02` §5、`03` §1；3 条缺口已在 P2-4 等落地 |
| `38_dual_form_s0s4_impl_review.md` | S0–S4 实现评审（P1/P2 清单） | 问题已全部定性/修复 | `archive/39` §5、`archive/40` |
| `39_goal_delta_spec.md` | 4 目标 delta 规格（uid 入口、HMAC 范围、删盘、openapi） | 已实施并验收 | `01`/`03`/`05`/`07` |
| `40_goal_delta_impl_report.md` | 上条的实施报告 | 过程结束 | `archive/43`（更新的一份） |
| `43_p0_impl_report.md` | **P0 实施与联调回归报告**：改动 file:line、13 条验收实跑数字、偏差 4 处、遗留 7 项、走查读数 | 过程结束；**最近一次全量验收数字以此为准**（`07` §1 引用） | `07`（判据）、`01` §4（A1–A8） |
| `pi-integration-spec.md` | 初版 Pi 接入规范：选型、REST/SSE 契约、页面字段、风险、实测证据 | 契约已随 P0 演进（去掉 apps/账号、加 projects/docs、HMAC 范围）；SSE 事件现见 `03` §4 | `03`、`02` |
| `pi-validation-report.md` | Pi 适用性验证报告（2026-12-09） | 一次性验证 | 02 §12 引用要点 |
| `frontend-verify-20261209.md`（原 `frontend/VERIFY.md`） | M1 期前端自测记录（三页控制台、mock 后端、构建产物） | 页面结构已改为项目制 | `04` §1、`07` |
| `diagnosis-mock-llm-bf208f8f.md`、`fix-mock-llm-wiring-2cd4d71f.md`、`verify-real-llm-6586a2b4.md`、`diag-bf208f8f/`、`verify-6586a2b4/` | 2026-12-12 mock 模型接线排障与真模型验证证据 | 一次性排障证据 | 排障手法并入 `06` §8 |
| `2026-12-29_布局交互调整_方案.md` | 界面布局与交互调整（R1–R5 / Q1–Q5）任务级方案 | 已实施并合并（PR #8），过程结束 | `01` §3.9/§4、`04` v1.1、`03` v1.1 |
| `2026-12-29_布局交互调整_实施报告.md` | 上条的实施报告：改动 file:line、实跑数字、偏差、走查读数 | 过程结束；最近一次验收数字以此为准 | `07`（判据）、`04` v1.1 |
| `2026-12-29_四层目录规范与迁移方案-已废止.md` | `01_Requirements→04_Code` 四层目录方案 | 评估后废止，owner 定方案 B：代码留仓库根；实际落地为按角色分目录 | `conventions.md`、`08` §1 |
