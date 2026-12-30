---
title: 迭代需求 10：Desktop 第一期（2026-12-30）
status: ✅ 已实施（正文自 docs/requirements/01_product_framework.md §十 原样迁入，节号沿用 10.x）
version: v1.0
date: 2026-12-30
related: docs/specs/10_desktop_packaging.md（契约）、docs/design/10_desktop_packaging.md（UI）、docs/requirements/01_product_framework.md（总纲 §九 迭代索引）
scope: 本文件是迭代 10 的需求段；不改代码
---

> 本文件 = 原 `01_product_framework.md` §十 原文（同号 10：需求 ↔ 契约 ↔ UI），**节号沿用 10.1–10.7**；总纲（两形态、分期、Q1–Q5）见 `docs/requirements/01_product_framework.md`。

## 十、迭代需求（2026-12-30）：Desktop 第一期（安装包 + 首启 + 运行期健壮性）

状态：**已实施**（2026-12-30；8 项 D1–D20 全部落地，契约 v1.2 `docs/specs/10_desktop_packaging.md`；I18–I26 全部实跑通过，详见 `docs/_inbox/2026-12-30_Desktop第一期_实施报告.md`）

### 10.1 原文（owner 决策，经 Nexus 转达）

> 差距评估（`docs/_inbox/2026-12-30_Desktop产品化差距评估.md`）的 W1–W5 全按推荐 A：
> W1 先出 macOS arm64 未签名开发版内部分发（签名/公证推到对外分发前）；W2 首次启动弹引导弹窗（可跳过）：选预设卡 → 填 Key → 测试 → 设为默认；W3 工作区只做「壳层菜单列出工作区 + 切换」最小闭环；W4 不做自动更新，只加「关于页 + 版本」；W5 本地 Key 维持 `runtime/model_providers.json` 0600，只加「清空本地数据」入口。

### 10.2 解读（D11–D16，供纠正）

| 序号 | 解读 |
|---|---|
| D11 | 本期只做 **local 形态**（`AUTH_MODE=local` + Electron 壳）的产品化；B/S（gateway）行为不变（首启引导、清空数据、诊断包在 B/S 不出现）。 |
| D12 | 「内部分发」= `desktop/dist/` 下的 `murre-<version>-arm64.dmg` / `.zip`，**不签名不公证**（electron-builder `identity: null`）；拿到包的人第一次打开要 `xattr -dr com.apple.quarantine /Applications/Murre.app`，这句话写进交付说明。 |
| D13 | 「首启」判据用现成的 `/api/health`：`auth.mode==='local'` 且（`model.mockEndpoint===true` 或 `model.source==='default'`）且该工作区没打过标记；一键走完「预设卡 → 填 Key → 测试 → 设为默认」，**不新增后端接口**（复用 `/api/model-providers*` 与 `ProviderFormModal`）。 |
| D14 | 「工作区最小闭环」只做壳层：列出 `<userData>/workspaces/*`、新建（校验 id）、切换（复用已有 IPC `murre:switch-workspace`）；**不做** `02` §5.2 的 `workspaces.json`、重命名/删除、root 白名单、跨区历史合并。 |
| D15 | 「清空本地数据」的**范围 = 当前工作区目录**（`<userData>/workspaces/<ws>/`，含会话/项目/技能/MCP/供应商 Key/pi 会话），不含 `<userData>/logs` 与 `<userData>/diagnostics`；清完复现首启引导。 |
| D16 | 版本来源只读现成的：壳版本（`desktop/package.json` version）、Electron 版本（`process.versions`）、pi 版本（`/api/health` 的 `pi.version`）、后端版本（`/api/health` **新增** `version` 字段）。无「检查更新」按钮（W4）。 |

### 10.3 范围（本期做）

| # | 项 | 对应差距评估 |
|---|---|---|
| 1 | 首启引导弹窗（预设卡 → Key → 测试 → 设为默认，可跳过；local 才弹） | D1 |
| 2 | 桌面安装包（electron-builder，macOS arm64，dmg + zip，未签名） | D2 |
| 3 | 运行时依赖打包（`murre-server` sidecar + `node` + `pi` 进 `Contents/Resources/bin/`） | D3 |
| 4 | sidecar 崩溃恢复（自动重启 ≤2 次 + 失败横幅可手动重试） | D5 |
| 5 | 日志落盘与轮转 + 诊断包导出 | D7 |
| 6 | 工作区最小闭环（菜单列出 / 新建 / 切换） | D9 |
| 7 | 清空当前工作区数据（菜单 + 确认） | D13 |
| 8 | 关于页与版本（app / Electron / 后端 / pi） | D20 |

### 10.4 非目标（本期不做，别顺手加）

| 不做 | 依据 |
|---|---|
| 代码签名 / 公证（D4） | W1：留到对外分发前；本期交付说明写 `xattr` 一行 |
| 自动更新 / 检查更新（D15） | W4 |
| 长期记忆（D16） | 01 §四 P2 |
| 终端与编程执行（D17） | 01 §四 P1，安全边界要单独评估 |
| 项目模板（D18） | 01 §3.1 后期 |
| 托盘 / 全局快捷键 / 深链（D19） | P2 |
| 会话重命名/搜索/归档/导出（D10）、上下文与用量可见（D11）、离线与错误细分（D12） | P1，下一期 |
| 系统钥匙串加密 Key（D13 的 B 方案）、工作区全套（W3-B）、`workspaces.json` | 见 §10.2 D14/D15 |
| 窗口状态记忆（D6）、系统 Keychain、备份/还原 UI（D8） | P1，下一期 |
| B/S 形态的任何行为变化 | D11 |

### 10.5 验收判据（I 编号续 I11–I17，起 I18；含负例）

| # | 判据（可验证） |
|---|---|
| I18 | **首启引导**：local 形态首次打开（该工作区无 `localStorage['murre.onboarding.done.<ws>']`）且 `/api/health` 满足 `model.mockEndpoint===true ‖ model.source==='default'` → 弹引导弹窗；走完「预设卡→Key→测试成功→设为默认」后关窗，`/api/health` 的 `model.source==='provider'`；点「跳过」后本次不再弹。**负例**：已配真实模型（`source==='provider'` 且 `mockEndpoint===false`）不弹；`auth.mode==='gateway'` 不弹；同一工作区再次进入不重复弹 |
| I19 | **安装包产物**：`npm --prefix desktop run dist` 产出 `desktop/dist/murre-<version>-arm64.dmg` 与 `…-mac.zip`；把 `.app` 复制到 `/tmp` 脱离仓库目录仍能启动（`.app/Contents/Resources/bin/murre-server`、`bin/node`、`bin/pi`、`Resources/web/index.html` 均在包内）；`codesign -dv` 显示未签名（`identity: null`）。**负例**：删除 `Resources/bin` 后启动不静默崩：弹启动失败对话框并给出缺失项 |
| I20 | **打包后路径解析**：打包态 `resolveSidecar` 首选 `process.resourcesPath/bin/murre-server`（不再找仓库 `dist/`、`backend/.venv/`）；壳层把 `PI_BIN=<resources>/bin/pi` 传给 sidecar 的 env；`/api/health` 的 `pi.installed===true` 且 `effectiveDriver!=='unavailable'`（有真实模型时）。**负例**：把 `bin/pi` 改名 → 应用照常启动，`pi.installed:false`，发消息返回 `MODEL_UNAVAILABLE` 且 UI 有明确提示，不白屏 |
| I21 | **崩溃恢复**：运行中 `kill -9 <murre-server pid>` → 壳自动重启（最多 2 次，退避 1s / 3s），重启成功后窗口重建且历史会话仍可读；前 2 次内恢复则 UI 只提示「服务已重启」。**负例**：连续 3 次起不来 → 窗口内横幅「服务已停止」+「重试」按钮，点「重试」发起新一次启动；主动退出 / 切工作区 / 清空数据触发的不算失败次数 |
| I22 | **日志落盘与轮转**：`<userData>/logs/main.log` 与 `<userData>/logs/sidecar.log` 存在，含启动、端口、退出/重启记录；单文件超过 5 MiB 时轮转为 `.1`、`.2`，总共不超过 3 个文件（`.log` / `.log.1` / `.log.2`）；单测覆盖轮转函数 |
| I23 | **诊断包**：菜单「导出诊断包…」→ 确认框（写明含对话日志）→ 生成 `<userData>/diagnostics/murre-diag-<YYYYMMDD-HHmmss>.tar.gz`，内含 `meta.json`（app/electron/chrome/node/backend/pi 版本、平台、架构、当前工作区）、`health.json`、`logs/main.log*`、`logs/sidecar.log*`。**负例**：包内**不得**出现 `model_providers.json`、`mcp.json` 或任何 `apiKey` 明文（`tar -xzOf … \| grep -c 'apiKey'` 必须为 0） |
| I24 | **工作区最小闭环**：菜单「工作区」列出 `<userData>/workspaces/*`（当前项勾选）；点另一项 → sidecar 重启 + 窗口重建 → `window.murre.workspace` 为新 id、`/api/health` 正常、数据目录是该工作区；「新建工作区…」接受 `^[a-z0-9][a-z0-9._-]{0,63}$` 的 id 并切换。**负例**：非法 id（`../x`、大写、空）被拒并有提示；切到刚建的空工作区 → 走 I18 首启引导 |
| I25 | **清空当前工作区数据**：菜单项 → 确认框列出将删内容（会话与消息、项目/文档/文件、技能与 MCP 配置、模型供应商与 API Key、pi 会话与日志）→ 确认后停 sidecar、删 `<userData>/workspaces/<ws>/`、重建空工作区并重启；删后重新走首启引导（I18）。**负例**：`<userData>/logs/` 与 `diagnostics/` 不被删；`localStorage` 里 `murre.*` 键被清（否则引导不重弹）；取消则什么都不动 |
| I26 | **关于与版本**：设置页「实例信息」显示 app 版本（`0.1.0`）、Electron 版本、后端版本（`/api/health` 新字段 `version`）、pi 版本（`pi.version`）；四项与 `desktop/package.json`、`process.versions`、`main.py` 的 `version`、`pi --version` 实测一致。**负例**：页面无「检查更新」入口（W4）；无更新请求发出 |

### 10.6 影响面（实施时一起改）

| 文档 | 要改什么 |
|---|---|
| `docs/specs/10_desktop_packaging.md`（本次新建） | 打包与运行期契约（产物/路径/状态机/日志/诊断包/工作区/清空/版本/引导） |
| `docs/specs/03_data_and_api_contract.md` | `/api/health` 增 `version` 字段（§2 health 行 + §7 变更记录） |
| `docs/specs/06_deploy_and_ops.md` | 打包/分发步骤（`npm --prefix desktop run dist`、`xattr` 一行）、userData 下 logs/diagnostics 位置 |
| `docs/specs/07_acceptance_and_testing.md` | 新增 §2.2 Desktop 第一期判据 I18–I26 与实跑命令 |
| `docs/design/04_ui_ux_design.md` | 首启引导弹窗、关于块、sidecar 失败横幅、工作区菜单（明细见 `10` §11，给 Pixel） |
| 代码 | 见 `docs/specs/10_desktop_packaging.md` §11 文件级清单 |

### 10.7 参考

- 差距评估：`docs/_inbox/2026-12-30_Desktop产品化差距评估.md`（D1–D20、W1–W5）
- 契约：`docs/specs/10_desktop_packaging.md`
- 现状证据：`desktop/main.js:47-93`（spawn/握手/加载）、`:108-140`（单实例/IPC）、`desktop/sidecar.js:21-39`（工作区目录）、`:50-65`（sidecar 查找）、`backend/app/config.py:121-134`（pi 查找）、`backend/app/api/health.py:85-100`（health 字段）、`backend/app/main.py:96`（后端 version）

---

## 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-30 | v1.0 | 从 `docs/requirements/01_product_framework.md` §十 原样拆出（同号 10）；正文未改，仅加头部与本节 |
