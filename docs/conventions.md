# Murre 项目文档规约（`docs/conventions.md`）

> 本文件是 Murre 文档落盘的**唯一事实源**：谁写哪个目录、怎么命名、引用怎么指。优先级：owner 指令 > 本文件 > 其他。仓库根 `AGENTS.md` 是入口索引，不改规则只指向本文。

## 1 目录与权限矩阵

代码在仓库根（`backend/ frontend/ desktop/ scripts/ spike/`），**没有 `04_Code/` 目录**。

| 路径 | 放什么 | Atlas 产品 | Pixel 设计 | Forge 开发 | Nexus 牵头 |
|---|---|---|---|---|---|
| `docs/requirements/` | 原始需求 / 产品需求基线（`01_product_framework.md`）、迭代需求 | **读写** | 只读 | 只读 | 只读 |
| `docs/specs/` | 技术架构、数据与接口契约、安全、部署运维、验收判据、迭代流程 | **读写** | 只读 | 只读 | 只读 |
| `docs/design/` | UI/UE 设计（`04_ui_ux_design.md`）、组件与走查判据 | 只读 | **读写** | 只读 | 只读 |
| `docs/acceptance/` | 验收产物与结论：`e2e/` 下的截图（入库）与 `*.log`（gitignore） | 只读 | 只读 | **读写** | 只读 |
| `docs/archive/` | 归档（冻结，不再改结论）+ `archive/README.md` 索引 | 只读 | 只读 | 只写自己的实施报告 | 只读 |
| `docs/_inbox/` | 过程文档：提问/调研/方案对比/草稿/废弃方案 | 读写 | 读写 | 读写 | 读写 |
| `docs/README.md` | 文档索引 | 维护 | 只读 | 只读 | 只读 |
| `docs/conventions.md` | 本文件 | 只读 | 只读 | 只读 | 只读 |
| 代码区（仓库根） | `backend/ frontend/ desktop/ scripts/ spike/` | 只读 | 只读（走查） | **读写** | 只读 |
| 根 `AGENTS.md` / `README.md` / `CLAUDE.md` | 入口与红线 | 只读 | 只读 | 只读 | 只读 |

- 下游发现上游文档有问题：不改上游文件，提消息/事项给主写人；由主写人改。
- 只读区是硬约束，改错别字也算越权（要改就交给主写人）。

## 2 命名与编号

| 类型 | 位置 | 命名 |
|---|---|---|
| 基线文档 | `docs/requirements/` `docs/specs/` `docs/design/` | `NN_主题.md`（`01`–`08` 已占）；新主题接 `09_` 起，编号不复用 |
| 迭代过程稿 | `docs/_inbox/` | `YYYY-MM-DD_<主题>_<类型>.md`（类型＝需求/方案/调研/草稿） |
| 归档件 | `docs/archive/` | 保留原文件名，不再改名 |
| 验收产物 | `docs/acceptance/e2e/` | 脚本输出 `accept-<时间戳>.log`、`openapi-accept-*.log`、截图 `*.png` |

- 禁止 `最终版` / `v2` / `new` / `副本` / `(1)` 之类后缀。
- 基线文档**原地更新**：头部 `版本`/`日期`/变更记录跟着改，不建副本、不建 `xxx_new.md`。

## 3 落盘规则

1. **基线即事实源**：需求、契约、UI 判据只写在 `docs/{requirements,specs,design}/` 的基线文档里；聊天、issue、代码注释只引用不复述。
2. **先契约、后代码**：改字段 / 端点 / SSE 事件 / 错误码 / 表结构 → 先改 `docs/specs/03_data_and_api_contract.md` 并写影响面，再改代码，同一提交对齐。
3. **过程文档一律进 `docs/_inbox/`**：提问、调研、方案对比、中间稿、draft 不进基线目录；定稿后再把结论并入基线（基线提交里体现），`_inbox/` 原件留着不删。
4. **归档**：整文件移入 `docs/archive/`，保留原文与结论，在 `docs/archive/README.md` 登记「旧文件名 / 归档日期 / 归入哪份基线 / 原因」。
5. **验收产物**：脚本落 `docs/acceptance/e2e/`；`.log` 不入库（`.gitignore`），`.png` 入库当证据；数字必须来自本次实跑，不复用旧日志。
6. **评审机制**：本仓库用「基线原地更新 + 变更记录」，不引入 `source_sha256` 式评审稿副本；跨角色评审结论写进文档「评审/变更记录」一节，不只在对话里说。

## 4 引用规范

- 代码注释、脚本、文档里引用基线用**仓库根相对路径**：`docs/specs/02_architecture.md §4.6`、`docs/specs/03_data_and_api_contract.md §5`、`docs/design/04_ui_ux_design.md §2.3`。
- 旧编号（`docs/32`–`43`）只在 `docs/archive/` 出现，新写文档禁用。
- 归档件里的旧路径与旧编号视为历史快照，不回改。

## 5 交付前自检

- `grep -rn "docs/0[1-8]_" --include='*.py' --include='*.ts' --include='*.tsx' --include='*.sh' --include='*.md' . | grep -v node_modules | grep -v 'docs/archive/'` 只剩说明性文字，没有旧路径
- 新文档落在正确目录、命名合规、编号不重复
- 文档互链能对上（`docs/README.md` 索引与实际文件一致）
- 改完文档后跑对应验收命令；跳过要写明「跳过」与风险

## 6 禁止

- 不在仓库根新建 `01_Requirements/` `02_Specs/` `03_Design/` `04_Code/` 四层目录（已废止，见 `docs/_inbox/2026-12-29_四层目录规范与迁移方案-已废止.md`）。
- 不把文档写进 Obsidian/vault 再复制一份进仓库——双写必漂移。
- 不改 `docs/archive/` 里已有的结论；不在基线文档里残留对话式表述（「你说」「如上所述讨论过」）。
- 不把密钥、口令、token 写进任何文档。
