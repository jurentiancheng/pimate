---
title: 迭代 11 契约：侧栏「选本地目录建项目」（壳 IPC `pick-directory` + `POST /api/projects.sourceDir`）
status: ✅ 已实施 v1.1（2026-12-30：按本契约落地；`projects.source_dir` sqlite/PG 双迁移、`sourceDir` 校验与 9 条负例、删除不删用户目录、`murre:pick-directory` IPC + `MURRE_E2E_PICK_DIR` 钩子；证据见 docs/_inbox/2026-12-30_迭代11_App侧栏_实施报告.md）
version: v1.1
date: 2026-12-30
related: docs/requirements/11_app_sidebar.md（I27–I33）、docs/design/11_app_sidebar.md（D-29–D-37 / W23–W28）、docs/specs/03_data_and_api_contract.md §2/§5、docs/specs/10_desktop_packaging.md §7（数据区）
scope: 只出契约；实现由 Forge 按 §8 文件清单做
---

# 迭代 11 契约：选本地目录建项目

标注：**已有** = 现仓库有（`file:line`）；**新增** = 本期要写。

## 0. 一句话与结论表

侧栏工作区头部文件夹图标 → 壳层 `dialog.showOpenDialog` 选一个本地目录 → `POST /api/projects {name, sourceDir}` 新建**绑定该目录**的项目：文件页/文档页根 = 该目录；生成的项目说明 `AGENTS.md` 仍放托管目录（**不写进用户目录**）；删除项目**不删**该目录。

| # | 结论 | 依据 |
|---|---|---|
| C1 | 壳层新增一个只读型 IPC `murre:pick-directory`，返回 `{canceled:true}` 或 `{canceled:false, path}` | 现有 IPC 列表 `desktop/main.js:471-494`；preload `desktop/preload.js:11-31` |
| C2 | `POST /api/projects` 新增**可选** `sourceDir`；不带时行为与现在完全一致（根 = `runtime/users/<uid>/projects/<pid>`） | 现有 `api/projects.py:30-33`、`ProjectService.create`（`services/projects.py:140`） |
| C3 | `projects` 表加可空列 `source_dir text`；`GET /api/projects`、`POST/PATCH/GET /{pid}` 的 `public()` 加 `sourceDir`（`string \| null`） | 现 DDL `db_sqlite.py:24-33`、`db.py:18-27`；`public()` `services/projects.py:107-116` |
| C4 | `sourceDir` 仅 `auth.mode==='local'` 允许；gateway 传 → 400 `PROJECT_DIR_INVALID`；路径校验失败同码 | 契约 `specs/05` 身份矩阵；`Settings.auth_mode` |
| C5 | 绑定项目的 `Project.root` = `sourceDir`；**托管目录**仍是 `<runtime>/users/<uid>/projects/<pid>/`（放 `AGENTS.md`）；`docs/` 跟随 `root`（仅写文档时创建） | 现 `Project.root/docs_dir/instructions_path`（`services/projects.py:51-64`）、`_ensure_dirs`（`:195-203`）、`write_instructions`（`:209-216`） |
| C6 | `DELETE /api/projects/<pid>` 对绑定项目**只删库行 + 托管目录，不 `rmtree` sourceDir** | 现 `delete()` 会 `shutil.rmtree(project.root)`（`services/projects.py:171`）——必须加分支，否则删用户目录 |
| C7 | 与迭代 10 的「工作区」无关：不调 `murre:switch-workspace`、不换库、不重建窗口 | `specs/10` §7、`design/10` §1.5 |

---

## 1. 壳 IPC：`murre:pick-directory`（新增）

| 项 | 契约 |
|---|---|
| 通道 | `ipcMain.handle('murre:pick-directory', ...)`（main.js，与现有 6 个 handler 并列，`main.js:471-494`） |
| 入参 | 无（若以后要默认目录可加 `{defaultPath?: string}`，本期不传） |
| 主进程实现 | `dialog.showOpenDialog(win, { title: '选择项目目录', buttonLabel: '选择此目录', properties: ['openDirectory', 'createDirectory'], defaultPath: os.homedir() })`；`win` 为空则用无父窗口重载（参照 `askDialog` 现有写法 `main.js:352`） |
| 返回 | 取消 → `{canceled: true}`；选中 → `{canceled: false, path: filePaths[0]}`（绝对路径，不 resolve 符号链接——交后端做权威校验） |
| 错误 | 异常 → `{canceled: true, error: <message>}`（渲染层把 `error` 当失败显示） |
| 测试钩子 | 复用迭代 10 的 `MURRE_E2E` 开关族：**`MURRE_E2E_PICK_DIR=<绝对路径>`** 时 `murre:pick-directory` 直接返回 `{canceled:false, path}` 而不弹框；设 `MURRE_E2E_PICK_DIR=CANCEL` 返回 `{canceled:true}`（对应 10 §14 的 `MURRE_E2E_DIALOG_REPLIES` 写法，`main.js:345-352`） |
| 权限 | 只读型（不改磁盘、不重启）——不受任何开关限制 |

**preload 面（新增一行，`desktop/preload.js` 的 `exposeInMainWorld('murre', {...})`）**：

```js
pickDirectory: () => ipcRenderer.invoke('murre:pick-directory'),
```

- 渲染层只用 `window.murre?.pickDirectory`；不存在（浏览器 / B/S / 未更新的壳）→ `design/11` D-35 不渲染文件夹按钮。
- 该参数**不落盘、不写 localStorage**；只有选完拿到的 `path` 会被前端提交给 `POST /api/projects`。

---

## 2. 渲染层调用序（参考，判据见 §9）

1. 点文件夹 → `const r = await window.murre.pickDirectory()`。
2. `r.canceled || !r.path` → 什么都不做（`r.error` 则显示红字）。
3. `POST /api/projects {name: basename(r.path) || '未命名项目', sourceDir: r.path}`。
4. 201 → 重拉 `GET /api/projects` → 新项目行出现并展开（不跳路由，`design/11` D-35）。
5. 失败 → 头行下红字显示后端 `message` 原文（`PROJECT_DIR_INVALID` 等）。

---

## 3. HTTP 接口变更

### 3.1 `POST /api/projects`（改：可选 `sourceDir`）

| 项 | 现状（已有） | 本期（新增） |
|---|---|---|
| 请求体 | `{name, description?}`（`schemas.py:16-18` `ProjectCreateRequest`） | 加 `sourceDir?: string \| null` |
| 校验 | `validate_project_name(name)`（`services/projects.py:66-72`，1–64 字、非空） | 有 `sourceDir` 时**追加** §4 的目录校验；`name` 仍然必填（前端传 basename；后端不替它取） |
| 响应 201 | `public(project)` = `{id,name,description,createdAt,updatedAt}`（`services/projects.py:107-116`） | 加 `sourceDir`（`string \| null`） |
| 错误 | 400 `PROJECT_NAME_INVALID` | 加 400 `PROJECT_DIR_INVALID`（§4） |

### 3.2 其它项目端点（响应加字段，不改路径/语义）

| 端点 | 变化 |
|---|---|
| `GET /api/projects` | 每项加 `sourceDir`（`null` 或绝对路径字符串） |
| `GET /api/projects/{pid}`、`PATCH /api/projects/{pid}` | 同上（`PATCH` 不许改 `sourceDir`：请求体不收该字段） |
| `DELETE /api/projects/{pid}` | 响应仍 204；行为见 §5.4 |
| `GET /api/projects/{pid}/files`、`/file`、`/docs*` | **不变**（落点根变成 `root`，见 §5） |

### 3.3 前端类型（`frontend/src/types.ts`）

`ProjectItem`（已有）加 `sourceDir?: string | null`；`api.createProject` 入参类型加 `sourceDir?: string`（`frontend/src/api.ts:131`）。

---

## 4. `sourceDir` 校验与错误码（新增 `PROJECT_DIR_INVALID` 400）

| 规则 | 不满足时 |
|---|---|
| 仅在 `auth.mode === 'local'` 接受 | 400 `PROJECT_DIR_INVALID`（`只能在本地模式绑定目录`） |
| 必须是绝对路径（以 `/` 开头；拒绝 `~`、相对路径、空串） | 400 `PROJECT_DIR_INVALID` |
| `Path(raw).is_dir()` 存在且是目录（`realpath` 后判断） | 400 `PROJECT_DIR_INVALID` |
| 不能是文件系统根 `/` | 400 `PROJECT_DIR_INVALID` |
| 不能落在应用数据目录内：`<runtime_dir>`（含 `PI_RUNTIME_DIR`、`users/`、`projects/`）与 `<db 所在目录>` 之下 | 400 `PROJECT_DIR_INVALID` |
| 不能与任何已有项目的 `source_dir`（`realpath` 后）相同 | 400 `PROJECT_DIR_INVALID`（`该目录已绑定到其它项目`） |
| 建议拒绝家目录本身 `Path.home()`（否则文件树 = 整个 HOME） | 400 `PROJECT_DIR_INVALID`（`请选择家目录下的子目录`） |

- 错误码登记：`backend/app/errors.py` 的 `ERROR_CODES` 加 `"PROJECT_DIR_INVALID": (400, False)`（现表在 `errors.py:9-10` 附近）；实施时同步 `docs/specs/03` §5。
- 校验函数放 `services/projects.py`（新 `validate_source_dir(settings, raw, existing) -> str`，纯函数 + 单测），**不把绝对路径回显进错误信息以外的地方**（错误信息可带路径，日志不用）。
- `realpath`：比较去重、判应用目录都按 `os.path.realpath`；返回给前端的 `sourceDir` 保留用户选的原串（不规范化展示）。

---

## 5. 存储与 `ProjectService` 行为

### 5.1 迁移（**新增**：`projects.source_dir text`，可空）

| 驱动 | 位置 | 语句 |
|---|---|---|
| SQLite | `db_sqlite.py` 的 `DDL`（`projects` 建表语句）加 `source_dir text` | 建表内加列 |
| SQLite 老库 | `db_sqlite.py:140` `_migrate` 追加：`cols = {row["name"] for row in conn.execute("pragma table_info(projects)")}`；`if "source_dir" not in cols: conn.execute("alter table projects add column source_dir text")` | 紧跟现有 `sessions.project_id` 迁移之后 |
| PG | `db.py:18-27` 建表加列；`db.py` 迁移段（`:114-116` 附近）追加：`cur.execute("alter table projects add column if not exists source_dir text")` | |
| 契约测试 | `backend/tests/test_store_contract.py`（`test_columns_match_contract` 断言列集合） | 预期列集合同步加 `source_dir` |

- 旧数据：`source_dir` 全为 `NULL` → 根不变（零迁移回填）。

### 5.2 `Project` dataclass 与根解析（改）

| 字段 | 现状 | 本期 |
|---|---|---|
| `root` | `<runtime>/users/<uid>/projects/<pid>`（`services/projects.py:96`） | `source_dir` 非空时 = `Path(source_dir)`；否则原值 |
| `managed_dir`（**新增字段**） | 无 | 恒 = `<runtime>/users/<uid>/projects/<pid>`（托管：说明文件、将来任何元数据） |
| `instructions_path` | `root/AGENTS.md`（`:54-56`） | **只对 `source_dir` 项目改**为 `managed_dir/AGENTS.md`；普通项目保持 `root/AGENTS.md`（不动现有行为与测试）。实现：`instructions_path = (managed_dir if source_dir else root) / "AGENTS.md"` |
| `docs_dir` | `root/docs`（`:58-59`） | 不变（跟 `root`；绑定项目即 `<sourceDir>/docs`） |

### 5.3 创建/读取（改）

- `create()`（`:140`）：签名加 `source_dir: str | None = None`；插库多一列；`_ensure_dirs` 对 `source_dir` 项目**只建 `managed_dir`（0700），不建 `<sourceDir>/docs`**、`write_instructions` 写 `managed_dir/AGENTS.md`（不碰 `sourceDir`）；`GET/POST` 返回含 `sourceDir`。
- `_project()`（`:93-105`）：`select` 带 `source_dir`，映射进 dataclass（`source_dir = row.get("source_dir")`）。
- `list()`（`:118`）：`select id, user_id, name, description, created_at, updated_at, source_dir from projects ...`。
- 其余（`tree/resolve/read_file/write_file/docs/*`）**不改逻辑**，自动跟着 `root` 走（`resolve` 的越界规则 `services/projects.py:218-235` 天然按 `root` 生效）。

### 5.4 删除（改：防删用户目录）

`delete()`（`:167-171`）：
- `source_dir` 为空 → 现状：删库行 + `shutil.rmtree(project.root)`。
- `source_dir` 非空 → 删库行 + `shutil.rmtree(managed_dir, ignore_errors=True)`；**绝不** `rmtree(source_dir)`，也**不**清 `sourceDir` 里任何文件（含 `<sourceDir>/docs` 与用户自己的 `AGENTS.md`）。

### 5.5 会话/说明注入

`write_instructions` / `instructions_hash` 走 `instructions_path`（上面）；`PATCH /projects/{pid}` 里的 `write_instructions` + `restart_project` 逻辑（`api/projects.py:37-42`）不变。pi 的 `cwd` 仍是 `settings.session_cwd or agent_dir`（`pi/session.py:277`），**不**改成 `project.root`（本迭代不改执行面）。

---

## 6. 与迭代 10 数据区（desktop workspace）的关系

| 概念 | 迭代 10（`specs/10` §7） | 迭代 11（本文） |
|---|---|---|
| 名字 | 壳层「工作区」= `<userData>/workspaces/<ws>` 数据根 | 侧栏「工作区」区 = 项目列表 |
| 切换方式 | 原生菜单 → `murre:switch-workspace` → 停 sidecar→换 env→重建窗口 | 不涉及 |
| 库 | 每个数据区一个 SQLite（`MURRE_DB`） | 项目属于当前数据区的库；换数据区后列表跟着换（I33） |
| 绑定目录 | 不涉及 | 一个项目一个 `sourceDir`；存在**该数据区**的 `projects` 表里 |

**本轮结论：共存、不互替**。壳层菜单、`specs/10` §7、`window.murre.workspace` 全部不变；`design/10` §1.5 加一行指针说明与侧栏「工作区」区不同物。`design/10` §1.5 的「工作区」菜单不因本迭代改名。

---

## 7. 影响面（文件级）

| 文件 | 动作 |
|---|---|
| `desktop/main.js` | 加 `ipcMain.handle('murre:pick-directory', ...)`（含 `MURRE_E2E_PICK_DIR` 钩子） |
| `desktop/preload.js` | 加 `pickDirectory` |
| `desktop/test/sidecar.test.js`（或新 `pickdir.test.js`） | 钩子函数单测（env 直返 / 取消 / 缺省） |
| `backend/app/schemas.py` | `ProjectCreateRequest.sourceDir: str \| None = None` |
| `backend/app/errors.py` | `PROJECT_DIR_INVALID: (400, False)` |
| `backend/app/services/projects.py` | `validate_source_dir()`；`Project` 加 `source_dir`/`managed_dir`；`instructions_path` 分支；`create/list/_project/delete/public/_ensure_dirs` 调整 |
| `backend/app/api/projects.py` | `create_project` 传 `source_dir`；响应 `public()` 自动带 |
| `backend/app/db_sqlite.py` / `backend/app/db.py` | 建表列 + 老库迁移 |
| `backend/tests/test_projects.py` | 新测：带 `sourceDir` 建项目/根正确/不写 AGENTS.md 到 sourceDir/`GET/POST` 带字段/删除不删 sourceDir/gateway 拒绝/6 条非法路径各 400 |
| `backend/tests/test_store_contract.py` | 列集合加 `source_dir` |
| `frontend/src/types.ts` / `api.ts` | `ProjectItem.sourceDir`；`createProject` 入參 |
| `frontend/src/App.tsx` | 全量会话加载、`expandedPid`/`onAddSession`/`onPickDirectory`/`pickError` 等 state 与回调（`design/11` §2、H23–H26） |
| `frontend/src/components/Sidebar.tsx` | 两段布局 + 项目行 + 文件夹按钮（`design/11` D-29–D-37） |
| `frontend/src/styles.css` | `design/11` §3 的类 |
| `docs/` | 实施后：`03`（项目表/端点/错误码/DDL）、`06`（备份说明一行）、`07`（§2.3 I27–I33）、`design/04` §1.2 指针、`design/10` §1.5 指针、`README` |

---

## 8. 验收映射（I27–I33 → 怎么跑）

| 判据 | 怎么验 |
|---|---|
| I27 / I28 / I29 / I30 | `bash scripts/dev.sh`（local）→ 浏览器走 `design/11` §7.5 的 W23–W26；B/S 回归跑 W28（`AUTH_MODE=gateway WRITE_USER_IDS=alice,bob bash scripts/dev.sh` + `/?uid=alice`） |
| I31 | 打包/本地 Electron：`MURRE_E2E_PICK_DIR=/tmp/ws-demo npm --prefix desktop start`（或打包 App同上 env）→ 点文件夹；负例：`MURRE_E2E_PICK_DIR=CANCEL`；`vite preview` 确认图标不渲染 |
| I32 | `curl -s -X POST localhost:8000/api/projects -H 'content-type: application/json' -d '{"name":"x","sourceDir":"/tmp/ws-demo"}'` → 201 且 `sourceDir` 回显；`ls /tmp/ws-demo` 无 `AGENTS.md`；负例：`/`、`../x`、不存在目录、runtime 目录各 400 `PROJECT_DIR_INVALID`；`curl -X DELETE …` 后 `ls /tmp/ws-demo` 仍在；`AUTH_MODE=gateway` 起栈带 `sourceDir` → 400 |
| I33 | 侧栏「工作区」区 ≠ `window.murre.listWorkspaces()`（Electron DevTools 比对）；在数据区 A 绑定目录 → 菜单切 B → 该行不出现 → 切回 A 出现；选目录前后 `pgrep -f murre-server` pid 不变 |

自动化位置建议：`pytest tests/test_projects.py`（含 `source_dir` 组）+ 浏览器走查 W23–W28 + Electron（`MURRE_E2E_PICK_DIR`）。

---

## 9. 假设 / 未验证 与 变更记录

- [ASSUMPTION A11-1] 绑定目录项目的 `AGENTS.md` 放托管目录（`requirements/11` A11-1）；`docs/` 跟 `root`（`<sourceDir>/docs`）。若 owner 选 B（都写用户目录），只需把 `instructions_path` 分支去掉 + `_ensure_dirs` 恢复统一创建——但会**覆盖用户自己的 `AGENTS.md`**，不建议。
- [ASSUMPTION A11-2] 目录范围按 `requirements/11` A11-2：任意本地目录，拒绝 `/`、家目录本身、应用数据目录、已绑定目录。
- 未验证：真实 Electron（macOS 15+）`showOpenDialog` 在打包 App 里的行为——本机 `desktop` 可直接 `npm start` 试；打包态行为与 10 期的 `dialog.showMessageBox` 相同路径，无额外权限（不需要 entitlements）。
- 风险：绑定用户目录后，`GET /api/projects/<pid>/files` 会按 `tree()` 全量遍历（`services/projects.py:237-259`，跳过 `.` 开头、无 `.gitignore`）——`node_modules` 等大目录可能一次返回很多节点；已在 `requirements/11` §5 列为非目标（下期做忽略规则）。
- 风险：`tree()`/`read_file` 对新根的权限错误（无读权限目录）目前没专门错误码，会走 500；如需更细错误在实施时再议（不加码）。

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-30 | v1.0 | 首版：`murre:pick-directory` IPC + preload + E2E 钩子；`POST /api/projects.sourceDir` 与 `PROJECT_DIR_INVALID`；`projects.source_dir` 迁移（sqlite/PG）；`Project.root/managed_dir/instructions_path`；删除不删用户目录；与 10 期数据区关系；文件级影响面；I27–I33 验法 |
| 2026-12-30 | v1.1 | 实施完成（I27–I33 全 ✅，见 `docs/_inbox/2026-12-30_迭代11_App侧栏_实施报告.md`）：后端 `services/projects.py` 增 `validate_source_dir`/`managed_dir`/删除分支/`_ensure_dirs` 分支，两侧 DDL + 迁移，`errors.py` 新码，`test_store_contract.py` 列集合 + `test_projects.py` 2 条；壳 `pickdir.js` + IPC（**实测订正**：`pickdir.js` 必须加进 `desktop/package.json` 的 `build.files` 白名单，否则打包 App 卡在 require；`MURRE_E2E_PICK_DIR` 取值如 §1）；前端 `Sidebar.tsx` 重写 + `App.tsx` 全量会话/手风琴/选目录；UI 实测补充 `.sidebar-local{padding-bottom:0}` 才能让配置段贴底（design/11 §3 未写） |

