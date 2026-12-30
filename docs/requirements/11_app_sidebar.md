---
title: 迭代需求 11：App 侧栏改版（local 形态：工作区 / 配置两段 + 本地项目目录）
status: ❄ 计划（需求段；契约 `docs/specs/11_app_sidebar.md`、UI `docs/design/11_app_sidebar.md`）
version: v1.0
date: 2026-12-30
related: docs/specs/11_app_sidebar.md（IPC + 项目 `sourceDir` 契约）、docs/design/11_app_sidebar.md（UI 与 W23–W28）、docs/requirements/01_product_framework.md（总纲 §九 索引）、docs/design/04_ui_ux_design.md（侧栏总纲 §1.2）、docs/specs/10_desktop_packaging.md（10 期「工作区」数据根）
scope: 只出需求段；实现由 Forge 做（前端 + 后端小改 + 壳）
---

# 迭代需求 11：App 侧栏改版（local 形态）

状态：❄ **待实施**（无未决阻塞；两条假设 A11-1/A11-2 见 §3，owner 可推翻）

## 1 原文（owner，2026-12-30，经 Nexus 逐字转达）

> 1. 左侧 Slide 视图中不要出现「本地模式」的文字；
> 2. Slide 视图上下分 2 个区域，上边「工作区」，下边「配置」：
>    - 工作区（文件夹图标）→ 项目一 +、项目二 +、xxx
>    - 配置 → 设置
>    工作区右侧文件夹图标点击时选择本地项目目录；工作区视图根据项目个数上下滚动；配置视图固定高度、底部对齐；
> 3. 项目右侧「+」点击时在该项目下创建新会话；点击项目名时展开项目下会话列表；
> 4. Slide 视图中不需要项目下拉列表。

## 2 解读（D17–D22，供纠正）

| # | 解读 |
|---|---|
| D17 | **本迭代的「工作区」= 项目列表区**（`GET /api/projects` 的行），不是 10 期的 desktop workspace（`<userData>/workspaces/<ws>` 数据根，壳层原生菜单切换）。两者**不同层、共存**：见下表。`选择本地项目目录` 不会切数据根，只新建/绑定一个项目。 |
| D18 | 「Slide 视图」= `local` 形态（含 Electron 壳与 `vite preview` 的 local）左侧 `<aside class="sidebar">`；**B/S（gateway）侧栏不动**（仍 `会话` 标签 + 项目无关）。 |
| D19 | 「不要出现『本地模式』文字」：`local` 下**整行身份块（`.sidebar-identity`）不渲染**（local 没有「当前用户」概念，也不留空行）；B/S 照旧显示 `当前用户：<uid>` + 切换用户。 |
| D20 | 「上下 2 个区域」：上「工作区」区（**可滚动**：头部 + 项目列表）+ 下「配置」区（**固定高度、贴底**：只有「设置」一项）。原底部导航（`项目`/`设置`）与「会话面板头行」（项目下拉 + `+ 新会话`）取消；`/projects` 项目网格页仍存在，入口改为点品牌 logo。 |
| D21 | 「项目右侧 +」= 在该项目下**新建会话**（`POST /api/sessions {projectId}`）并跳到 `/projects/<pid>/chat/<sid>`；「点击项目名」= 展开/收起该项目下的会话列表（数据来自 `GET /api/sessions` 全量，按 `projectId` 分组；不再按当前 pid 单独拉）。同一时间只展开一个（手风琴），默认展开当前项目。 |
| D22 | 「选择本地项目目录」= 壳 IPC `murre:pick-directory`（`dialog.showOpenDialog`）→ 选中目录 → `POST /api/projects {name, sourceDir}` **新建一个绑定该目录的项目**（项目文件根 = 该目录）；取消/无 Electron 能力时不发请求。后端加 `sourceDir` 契约（`specs/11`），**不改**现有 `POST /api/projects` 无 `sourceDir` 的行为。 |

**「工作区」一词的三层，别混（D17 展开）**：

| 说法 | 实体 | 在哪 | 界面 | 表现 |
|---|---|---|---|---|
| 数据区（迭代 10 的 workspace） | `<userData>/workspaces/<ws>/`（db + runtime） | 磁盘 | 壳层原生菜单「工作区」子菜单；`window.murre.workspace` | 切换 = 停 sidecar→换 `MURRE_DB`/`PI_RUNTIME_DIR`→重建窗口；**整套库换掉** |
| 项目（本迭代侧栏「工作区」区的行） | `projects` 表一行 + 一个目录 | 库 + 磁盘 | 侧栏「工作区」区 | 一个项目 = 一组会话 + 文件/文档根 |
| 项目目录（本迭代新绑定） | 用户在文件夹图标里选的本地目录（`sourceDir`） | 磁盘任意位置 | 文件页/文档页的根 | 只影响这一个项目；删项目**不删**该目录 |

同号「11」的 UI 分区名「工作区」与 10 期菜单「工作区」同名不同物：**侧栏的「工作区」区不列数据区，数据区仍只在菜单里**（`design/10` §1.5）。

## 3 假设 / 未决（≤2；按推荐推进，文档标 [ASSUMPTION]）

| # | 问题 | 假设（推荐） | 备选 |
|---|---|---|---|
| A11-1 / Q11-1 | 绑定目录的项目，**项目说明 `AGENTS.md` 与 `docs/` 目录放哪** | **不往用户目录写生成的 `AGENTS.md`**：说明仍写托管目录 `runtime/users/<uid>/projects/<pid>/AGENTS.md`（系统提示照旧）；`docs/` 只在用户真的建/存文档时写到 `<sourceDir>/docs/` | 把 `AGENTS.md` 也写进用户选中的目录（简单，但会覆盖用户自己的 `AGENTS.md`，**有数据丢失风险**） |
| A11-2 / Q11-2 | 允许选择的目录范围 | **任意本地目录**，拒绝：`/`、家目录本身?（允许任意子目录）、应用自己的数据目录（`<userData>` 与 `<runtime>` 之内）、已绑定给别的项目的目录、resolve 后不存在的路径；符号链接按 `realpath` 判定 | 只允许 `~/Documents`、`~/Projects` 白名单（更安全但用户马上会问为什么不能选桌面） |

## 4 范围（本期做）

| # | 项 | 落点 |
|---|---|---|
| 1 | `local` 侧栏去掉「本地模式」+ 身份行不渲染 | `Sidebar.tsx`、`design/11` D-29 |
| 2 | 侧栏上下两段：工作区（可滚动）/ 配置（固定贴底，只有设置） | `design/11` §1.2 |
| 3 | 工作区头部右端文件夹图标 → 选本地目录（壳 IPC） | `specs/11` §1–§2 |
| 4 | 项目行：项目名点开/收起会话；右侧 `+` 建会话 | `design/11` D-31/D-32；会话数据 `GET /api/sessions` 全量分组 |
| 5 | 去掉项目下拉与全局 `+ 新会话`（local） | `design/11` D-30 |
| 6 | 后端 `sourceDir`：列 + 校验 + 项目根 + 删除不动用户目录 + 错误码 | `specs/11` §3–§6 |
| 7 | 壳：`murre:pick-directory` IPC + preload `pickDirectory()` + E2E 钩子 | `specs/11` §1–§2 |

## 5 非目标（本期不做，别顺手加）

| 不做 | 说明 |
|---|---|
| 侧栏里重命名 / 删除项目 | 仍走 `/projects` 项目卡片页（现状）；侧栏行只做展示 + 展开 + `+` |
| 拖拽排序 / 置顶 / 颜色图标 / 收藏 | 未提；项目列表固定 `updatedAt` 倒序（现状） |
| 重命名/搜索/归档/导出会话 | 旧 P1，仍未做；本迭代不动会话管理 |
| B/S（gateway）侧栏任何变化 | D18；B/S 无工作区/配置分段、无文件夹图标 |
| `.gitignore` / `node_modules` 等忽略规则与文件树深度限制 | 沿用现有 `tree()`；大目录可能慢，放下期 |
| 打开目录后监视文件变化 / 自动重扫 | 无 watcher |
| 把本地目录内容导入托管项目 / 双向同步 | 绑定是「就用这个目录」，不复制 |
| 「最近打开的目录」书签 / 目录记忆 | 不做 |
| 删除绑定项目时删除用户目录 | **禁止**（`specs/11` §5） |
| 多窗口同时改同一目录的冲突处理 | 本地单用户；不做锁 |
| 项目模板、项目图标、`.murre/` 元数据目录 | 10 期非目标 |
| Electron 菜单「工作区」改名 | 菜单项仍叫「工作区」（数据区），只加文档指针说明与侧栏「工作区」区不同物 |

## 6 验收判据（I 编号续 I18–I26，起 I27；每条含负例）

| # | 判据（可验证） |
|---|---|
| I27 | **无「本地模式」文字**：`local` 下 `/projects` 与 `/chat` 的 `document.body.innerText` 不含 `本地模式`，且 `aside .sidebar-identity` 节点数 === 0。**负例**：`gateway` 下 `aside .sidebar-identity` 仍渲染且含 `当前用户：<uid>`（`/?uid=alice`） |
| I28 | **两段布局 + 滚动语义**：local 侧栏自上而下 = 品牌行 → `工作区`（头部 + 项目列表）→ `配置`（`设置`）；`配置` 区底边距侧栏底 ≤ 1px（`getBoundingClientRect`），且不随项目数变化；项目 ≥ 15 个时 `工作区` 的列表容器 `scrollHeight > clientHeight` 且 `overflow-y:auto`（侧栏自身不出纵向滚动）。`/settings` 可点达 |
| I29 | **项目行交互**：点项目名展开该项目的会话列表（`aria-expanded=true`，再点收起）；点另一项目 → 前一个收起（手风琴，同时只开 1 个）；点该项 `+` → Network `POST /api/sessions` 且 `'projectId' === pid`，201 → URL 为 `/projects/<pid>/chat/<sid>` 且新会话出现在该项目的会话列表首项；有未保存文档时先走离开确认（取消则**不发** POST）。**负例**：项目 0 条时工作区区显示空态（`还没有项目` + 提示点文件夹图标），不出现下拉；某项目无会话时展开显示 `当前项目还没有会话` |
| I30 | **无项目下拉**：local 下 `document.querySelectorAll('aside select').length === 0`；且 local 侧栏内无「新会话」全局按钮（只有各项目行内的 `+`，`aria-label` 形如 `在 <项目名> 新建会话`）。**负例**：B/S 下没有 `工作区`/`配置` 两个区标题、没有文件夹图标，`aside` 内仍有 `会话` 标签与 `+ 新会话`（现状回归） |
| I31 | **选目录建项目（Electron）**：点工作区头部文件夹图标 → 弹原生目录选择（`MURRE_E2E_PICK_DIR` 可注入）；选中 `/tmp/ws-demo` → Network `POST /api/projects` body `sourceDir === '/tmp/ws-demo'` 且 `name` 默认 `ws-demo`，201 → 工作区列表出现该项、`sourceDir` 原样返回 → 进该项目的文件页，`GET /api/projects/<pid>/files` 树根 = `/tmp/ws-demo` 的内容。**负例**：选择框取消 → 无请求、列表不变；选应用数据目录或已绑定给别的项目的目录 → 400 `PROJECT_DIR_INVALID` 且界面有红字提示、不新增；`vite preview` local（无 `window.murre.pickDirectory`）→ 文件夹图标**不渲染**，其余布局照常；B/S 不渲染该图标 |
| I32 | **后端 `sourceDir` 契约**：`POST /api/projects {name:'x', sourceDir:'/tmp/ws-demo'}` → 201 且 `sourceDir === '/tmp/ws-demo'`；`GET /api/projects` 该项带同值；旧调用不带 `sourceDir` → 行为不变（`sourceDir: null`，根仍在 `runtime/users/<uid>/projects/<pid>`）；也写 `AGENTS.md` 到用户目录 **0 次**（`ls /tmp/ws-demo` 不出现 `AGENTS.md`，除非用户自己写的）。**负例**：`AUTH_MODE=gateway` 下带 `sourceDir` → 400 `PROJECT_DIR_INVALID`；`sourceDir: '../x'`、`/`、不存在路径、文件路径 → 400 `PROJECT_DIR_INVALID`；`DELETE /api/projects/<pid>` 后 `/tmp/ws-demo` 仍在（**只删库与托管目录**） |
| I33 | **与 10 期数据区不混**：侧栏「工作区」区内容 = `GET /api/projects` 的项，**不**等于 `window.murre.listWorkspaces()`；在数据区 A 绑定的 `/tmp/ws-demo` 项目，切到数据区 B 后侧栏**不出现**（项目在另一个库）；`window.murre.workspace` 值不受选目录影响。**负例**：选目录不会 `murre:switch-workspace`、不重建窗口、不重启 sidecar（Network/进程观测：sidecar pid 不变） |

## 7 影响面（实施时一起改）

| 文档 | 要改什么 |
|---|---|
| `docs/specs/03_data_and_api_contract.md` | `projects` 表加 `source_dir`；`GET/POST /api/projects` 响应与请求加 `sourceDir`；错误码表加 `PROJECT_DIR_INVALID` 400；§1.1 DDL 与迁移注明 |
| `docs/specs/06_deploy_and_ops.md` | 备份/迁移：`sourceDir` 项目不随 `<runtime>` 备份带走用户目录（备份说明加一行） |
| `docs/specs/07_acceptance_and_testing.md` | 新增 §2.3 迭代 11 判据 I27–I33 与实跑命令 |
| `docs/design/04_ui_ux_design.md` | 只加指针（§1.2 顶部注明 local 侧栏自迭代 11 起以 `design/11` 为准；迭代 UI 索引加 11 行）。**不改** §1.2 正文（B/S 仍成立） |
| `docs/design/10_desktop_packaging.md` | §1.5 加一行：菜单「工作区」= 数据区，与侧栏「工作区」区（迭代 11 的项目列表）不同物 |
| `docs/specs/10_desktop_packaging.md` | §7 工作区契约加同一句区分 |
| 代码 | 见 `docs/specs/11_app_sidebar.md` §8 文件级清单 |

## 8 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-30 | v1.0 | 首版：owner 4 点原文 + 解读 D17–D22（工作区=项目列表 vs 数据区）+ A11-1/A11-2 假设 + 范围/非目标 + I27–I33（含负例）+ 影响面 |
