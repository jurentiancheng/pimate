---
title: Desktop 第一期契约：打包 + 运行时依赖 + 崩溃恢复 + 日志诊断 + 工作区/清空 + 关于
status: ✅ 已实施 v1.2（2026-12-30：I18–I26 全部实跑通过，I23/I25 由 `MURRE_E2E` 钩子在打包 App 上端到端验证；证据见 docs/_inbox/2026-12-30_Desktop第一期_实施报告.md）
version: v1.2
date: 2026-12-30
related: docs/requirements/10_desktop_packaging.md（原 01 §十）、docs/specs/02_architecture.md §3.3/§5.2、docs/specs/03_data_and_api_contract.md §2、docs/specs/06_deploy_and_ops.md、docs/specs/09_model_providers.md、docs/design/10_desktop_packaging.md（UI，原 04 §1.5/§2.7/§7.4）
scope: 只出契约；实现由 Forge 按 §12 文件清单做，UI 规格见同号 `docs/design/10_desktop_packaging.md`
---

# Desktop 第一期契约

标记约定：**已有** = 现在代码里就有（带 file:line）；**新增** = 本期要写的。

## 0. 一句话与结论表

让 `desktop/` 从「仓库里 `npm start` 的壳」变成「双击能装、能自愈、能查的 local 应用」：未签名 arm64 安装包（内含 sidecar + node + pi）、首启引导配模型、sidecar 崩溃自动恢复、日志落盘与诊断包、最小工作区与清空数据、关于页版本。

| # | 结论 | 依据 |
|---|---|---|
| C1 | 打包用 `electron-builder`，mac 目标 `dmg + zip`、`arch: arm64`、`identity: null`（不签名不公证） | owner W1 |
| C2 | `app.asar` 只放壳 JS；**可执行与 pi 的 node_modules 一律走 `extraResources` 到 `Contents/Resources/bin/`**（asar 内不能执行） | electron-builder 行为 + `desktop/sidecar.js:41-48` 的 `X_OK` 检查 |
| C3 | `resolveSidecar` 打包态首选 `process.resourcesPath/bin/murre-server`；`PI_BIN` 由壳层显式传 `process.resourcesPath/bin/pi` | 现在分别是 `desktop/sidecar.js:50-65`、`backend/app/config.py:121-134`（都是仓库相对路径，打包后不存在） |
| C4 | userData **不改名**：`package.json` 的 `name` 保持 `murre-desktop`，**不设 `productName`**（设了会改 `app.getPath('userData')`，已有用户数据找不到） | 本机已存在 `~/Library/Application Support/murre-desktop` |
| C5 | 崩溃恢复在主进程做：sidecar 非主动退出 → 自动重启最多 2 次（退避 1s / 3s）→ 仍失败发事件给渲染层显示横幅 + 「重试」 | 现在 `desktop/main.js:60-63` 只置 `child=null` 什么都不做 |
| C6 | 日志 `main.log` / `sidecar.log` 落 `<userData>/logs/`，5 MiB 轮转、最多 3 个文件 | 现在只 `console.log`（`desktop/main.js:9,57`），打包后无终端 |
| C7 | 诊断包 = `meta.json + health.json + logs/*`，**不含任何配置文件**（`model_providers.json` / `mcp.json` 都不放），导出前确认 | `09` §5 R1：Key 只在 0600 文件里，不进包 |
| C8 | 首启引导**不改后端**：前端读 `/api/health` 判定 + 复用 `/api/model-providers*` 与 `ProviderFormModal` | `09` §3 的 7 个端点已够用 |
| C9 | 清空数据只删当前工作区目录；`localStorage` 的 `murre.*` 键由渲染层在成功后清 | 不清 key 的话首启引导不会再弹（I25 负例） |
| C10 | 关于页版本 = `desktop/package.json` version + `process.versions` + `/api/health` 新增 `version` + 已有 `pi.version` | 现在 health 没有后端版本（`backend/app/api/health.py:84-116`），后端版本只硬编码在 `backend/app/main.py:96` |

---

## 1. 产物与目录布局

**构建命令（新增 scripts）**：`npm --prefix desktop run prep:runtime` → `npm --prefix desktop run dist`

```jsonc
// desktop/package.json「build」段（新增）
"build": {
  "appId": "com.murre.desktop",
  "productName": "Murre",          // 只影响 .app 名字，不改 userData（name 字段不变）
  "directories": { "output": "dist", "buildResources": "build" },
  "files": ["main.js", "preload.js", "sidecar.js", "package.json"],
  "extraResources": [
    { "from": "../frontend/dist", "to": "web" },
    { "from": ".build/runtime",   "to": "bin" }
  ],
  "mac": {
    "identity": null,              // 不签名（W1）
    "hardenedRuntime": false,
    "target": [
      { "target": "dmg", "arch": ["arm64"] },
      { "target": "zip", "arch": ["arm64"] }
    ]
  }
}
```

**packaged 后的 `.app` 布局**：

```
Murre.app/Contents/Resources/
  app.asar                 # main.js / preload.js / sidecar.js / package.json
  web/index.html,…         # = 仓库 frontend/dist（DIST_DIR 指这里）
  bin/murre-server         # PyInstaller onefile（scripts/build_sidecar.sh 产出）
  bin/node                 # Node v22 arm64（与 pi 1.8.0 实测 v22.22.3 对齐）
  bin/pi                   # 启动脚本（见 §2）
  bin/pi/node_modules/…    # @earendil-works/pi-coding-agent@1.8.0 及其依赖
```

**DIST_DIR 解析（改 `desktop/main.js:7`）**：`app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(REPO_ROOT, 'frontend', 'dist')`。`app://` 协议处理器（`main.js:32-45`）与 `main.js:142` 的 dist 存在性检查都改用它。

**`prep:runtime` 做什么（新增 `desktop/scripts/prepare-runtime.sh`）**：

| 步骤 | 产物（都在 `.build/runtime/` 下） | 说明 |
|---|---|---|
| 1 | `murre-server` | 调 `bash scripts/build_sidecar.sh`（已有）产出 `dist/murre-server`，拷进 `.build/runtime/` 并 `chmod +x` |
| 2 | `node` | 拷本机 `node`（`which node`；要求 `v22.*`，版本不符直接报错退出） |
| 3 | `pi/node_modules/…` | `npm install --omit=dev --prefix .build/runtime/pi @earendil-works/pi-coding-agent@1.8.0`；入口 = `pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js`（其 `package.json` 的 `bin.pi`） |
| 4 | `pi-cli`（启动脚本） | 见 §2；`chmod 0755` |

> 命名约定：**启动脚本 `bin/pi-cli`**，pi 的安装目录 **`bin/pi/`**；壳层传 `PI_BIN=<resources>/bin/pi-cli`。

---

## 2. 运行时依赖查找顺序

| 依赖 | 现有顺序 | 打包态（本期） |
|---|---|---|
| sidecar | `MURRE_SIDECAR` → `backend/.venv/bin/murre-server` → `dist/murre-server` → `python3 -m app.server`（`desktop/sidecar.js:50-65`） | `MURRE_SIDECAR` → **`process.resourcesPath/bin/murre-server`** → 仓库两处（dev）→ `python3 -m` 兜底。判断用 `app.isPackaged`，`resolveSidecar(repoRoot, env, {packaged, resourcesPath})` 加参数，纯函数便于测试 |
| pi | `PI_BIN` → 仓库 `node_modules/.bin/pi` → `PATH`（`backend/app/config.py:121-134`） | **壳层在 `workspaceEnv` 返回的 env 里显式写 `PI_BIN=<resources>/bin/pi-cli`**，后端无需改 `_resolve_pi_bin`（它的 `PI_BIN` 分支已生效） |
| node | 无（pi 用 PATH 上的 node） | `bin/pi-cli` 自己带 node，不依赖系统 PATH |

**`bin/pi-cli` 内容（新增）**：

```sh
#!/bin/sh
DIR="$(cd "$(dirname "$0")" && pwd)"
exec "$DIR/node" "$DIR/pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js" "$@"
```

- `chmod 0755`；pi 的入口是 ESM（`#!/usr/bin/env node`，`node_modules/@earendil-works/pi-coding-agent/package.json` 的 `bin.pi = dist/bundle/cli.js`），直接用 `node` 跑该文件可行（本机 `node_modules/.bin/pi` 就是这个文件的软链）。
- 验收信号：打包后 `/api/health` 的 `pi.installed===true`（`health.py:74-76` 用 `pi --version` 探到即真）。

---

## 3. userData 布局

`<userData>` = `app.getPath('userData')` = `~/Library/Application Support/murre-desktop`（**已有**该目录，C4 不改名）。

```
<userData>/
  workspaces/<ws>/                          # 已有：desktop/sidecar.js:21-39
    db/app.db                               #   SQLite（MURRE_DB）
    runtime/                                #   PI_RUNTIME_DIR
      model_providers.json                  #   已有：供应商+Key（0600，09 §1）
      mcp.json  skills/  users/local/…      #   已有
  logs/                                     # 新增（主进程写，壳级、跨工作区）
    main.log  main.log.1  main.log.2
    sidecar.log  sidecar.log.1  sidecar.log.2
  diagnostics/                              # 新增：导出的诊断包
    murre-diag-<YYYYMMDD-HHmmss>.tar.gz
  window-state.json                         # 本期不做（D6 留 P1）
```

---

## 4. 崩溃恢复状态机（主进程）

状态：`ready` → `restarting(n)` → `ready` ｜ `failed`

| 触发 / 事件 | 行为 |
|---|---|
| sidecar `exit` 且**非主动**（`quitting=false ∧ 不在 switchWorkspace/clearWorkspace 中`） | `attempts+1`；`attempts ≤ 2` → 延迟 `[1000, 3000][attempts-1]` ms 后 `bootSidecar()`；成功后 `createWindow()` 重建窗口（新 `apiBase` 才能生效，`main.js:83` 的 `--murre-api-base` 是启动参数）并关旧窗（复用 `restartSidecar` 的窗口重建段，`main.js:95-106`） |
| 重启成功且稳定 60s | `attempts = 0`（`setTimeout`，sidecar 再死时重新计数） |
| `attempts` 用尽（第 3 次仍失败） | 置 `failed`；`win.webContents.send('murre:sidecar-state', {state:'failed', attempts})` |
| 渲染层点「重试」→ IPC `murre:restart-sidecar` | `attempts = 0`；`restartSidecar()`（已有函数） |
| 主动退出 / 切工作区 / 清空数据 | 置 `quitting=true`（或等效标志）后再 stop，**不计入 attempts、不触发重启** |
| 首次启动 sidecar 失败 | 保留现有 `dialog.showErrorBox`（`main.js:67-71`）并 `app.exit(1)`；若窗口已存在则同时发 `murre:sidecar-state{state:'failed'}` |

事件与订阅：`murre:sidecar-state`（main → renderer），payload `{state:'ready'|'restarting'|'failed', attempt?:number, port?:number}`；preload 暴露 `window.murre.onSidecarState(cb)`（返回取消函数）。

---

## 5. 日志

| 项 | 规格 |
|---|---|
| 文件 | `<userData>/logs/main.log`（壳）、`<userData>/logs/sidecar.log`（sidecar stdout+stderr） |
| 行格式 | `<ISO8601> <level> <msg>`（主进程 `log()` 改为写文件 + `console`，`main.js:9`） |
| 轮转 | 单文件 > **5 MiB** 时：`.log.2` 删 → `.log.1`→`.log.2` → `.log`→`.log.1` → 新建 `.log`；**最多 3 个文件** |
| 实现 | 纯函数 `rotateIfNeeded(file, {maxBytes, keep})` 放 `desktop/logfile.js`（新增），`node --test` 覆盖（I22） |
| 内容 | 启动/工作区/端口/`MURRE_READY`/退出码/重启尝试/失败、诊断包导出、清空数据操作 |
| 红线 | 不写 API Key、不写请求/响应原文（那是 `users/local/logs/<sid>.jsonl` 的事） |

---

## 6. 诊断包

- 入口：菜单「工具 → 导出诊断包…」+ 设置页「实例信息」同名按钮（同一 IPC）。
- 流程：确认框（`dialog.showMessageBox`，文案写明「含对话日志与脱敏后的环境信息；不含 API Key 与 MCP 配置」）→ 生成 → `shell.showItemInFolder(path)`。
- 产物：`<userData>/diagnostics/murre-diag-<YYYYMMDD-HHmmss>.tar.gz`（用系统 `/usr/bin/tar -czf`，不引依赖）。
- 内容（**只有这四个**）：

| 文件 | 内容 |
|---|---|
| `meta.json` | `{generatedAt, appVersion, electron, chrome, node, backendVersion, piVersion, platform, arch, osVersion, workspace}` |
| `health.json` | `GET http://127.0.0.1:<port>/api/health` 原样（local 下 `identity` 可选，`health.py:48-55`；`env` 已是脱敏预览 `session_env_preview`） |
| `logs/main.log*` | 现有 3 个文件 |
| `logs/sidecar.log*` | 现有 3 个文件 |

- **禁止**打进包：`model_providers.json`、`mcp.json`、`users/**`、`sessions`/`messages` 库文件。负例断言：`tar -xzOf <包> | grep -c apiKey` = 0（I23）。
- 临时 staging 目录在导出后删除。

---

## 7. 工作区（最小闭环）

> 命名区分：本节「工作区」= **数据区**（`<userData>/workspaces/<ws>` 数据根）。迭代 11（`docs/specs/11_app_sidebar.md`）里的侧栏「工作区」区是**项目列表**，与本节无关、互不触发。

| 面 | 契约 |
|---|---|
| 目录与 id | 工作区 = `<userData>/workspaces/<id>/`；`id` 规则 `^[a-z0-9][a-z0-9._-]{0,63}$`（已有 `desktop/sidecar.js:6` 的 `WS_ID`）；当前 id 默认 `default`（`main.js:14` 读 `MURRE_WORKSPACE`） |
| 列出 | IPC `murre:list-workspaces` → `{current, items:[{id, current}]}`：读 `<userData>/workspaces/*` 目录名（**不引 `workspaces.json`**，W3-A） |
| 新建 | IPC `murre:create-workspace` `{id}` → 校验 `WS_ID`（不合法返回 `{error}`）→ `mkdir -p` → 切换 |
| 切换 | 复用已有 IPC `murre:switch-workspace`（`main.js:134-140`）→ `restartSidecar(id)`（`main.js:95-106`：停旧 sidecar → `bootSidecar` 带新 env → 重建窗口） |
| 数据隔离 | 靠 `workspaceEnv` 传的 `MURRE_DB` / `PI_RUNTIME_DIR`（`sidecar.js:29-38`），**后端不需要读 `MURRE_WORKSPACE`**（`02` §5.2 说的是这套没做；本期也不做） |
| 渲染层可见 | preload 新增 `window.murre.workspace`（从 `additionalArguments` 注入 `--murre-workspace=<id>`，与 `apiBase` 同法，`main.js:83`） |
| 菜单 | 「工作区」子菜单：列出全部（当前项 `type:'radio'` 勾选）+ 分隔线 + 「新建工作区…」（弹输入框/`Prompt`） |

---

## 8. 清空当前工作区数据

| 项 | 契约 |
|---|---|
| 入口 | 菜单「工具 → 清空当前工作区数据…」 |
| 确认 | `dialog.showMessageBox`：`type:'warning'`，标题「清空工作区 <ws>？」，detail 逐条列出：会话与消息、项目/文档/文件、技能与 MCP 配置、模型供应商与 API Key、pi 会话上下文与日志；按钮 `['取消','清空']`，`defaultId:0, cancelId:0` |
| 动作序列 | 取消 → 返回；确认 → `quitting=true` → `stopSidecar(child)` → `fs.rmSync(wsDir, {recursive:true, force:true})` → `quitting=false` → `bootSidecar()`（`workspaceEnv` 会重建目录，`sidecar.js:27-28`）→ `createWindow()` → 返回 `{cleared:true}` |
| 不删 | `<userData>/logs/`、`<userData>/diagnostics/`、其他工作区 |
| 渲染层 | 收到 `{cleared:true}` 后：清 `localStorage` 里所有 `murre.` 前缀键（含 `murre.onboarding.done.<ws>`），然后重新加载页面 → 重新走首启引导（I25） |
| 失败 | 删除失败返回 `{error}`，不重启、不动 UI（不半清） |

---

## 9. 首启引导（前端契约，无后端改动）

| 项 | 规则 |
|---|---|
| 判定 | `health.auth.mode === 'local'` ∧ (`health.model.mockEndpoint === true` ∨ `health.model.source === 'default'`) ∧ `localStorage['murre.onboarding.done.' + ws]` 不存在（`ws = window.murre?.workspace ?? 'default'`） |
| 弹窗 | 进 `/chat` 或 `/projects` 后弹一次；内容 = 现成 `ProviderFormModal`（预置卡 → Key → 「测试」调 `POST /api/model-providers/{id}/test` → 保存 → `POST /api/model-providers/{id}/default`）；新增「跳过」按钮 |
| 完成 | 「设为默认」成功后写 `localStorage['murre.onboarding.done.' + ws] = '1'`，关窗；`/api/health` 的 `model.source` 变 `provider` |
| 跳过 | 写同一 key 为 `'skipped'`，关窗；横幅可见性沿用现有（不新增常驻横幅） |
| 不弹 | `auth.mode==='gateway'`；或已配真实模型（`mockEndpoint===false` 且 `source==='provider'`）；或该工作区已标记 |
| 不新增接口 | 全部走 `09` §3 已有端点（`GET /api/model-providers`、`POST /api/model-providers`、`POST /{id}/test`、`POST /{id}/default`） |

---

## 10. 关于 / 版本

| 版本 | 来源 | 现状 |
|---|---|---|
| app | `desktop/package.json` 的 `version`（`0.1.0`）→ `app.getVersion()` → preload `window.murre.versions.app` | 已有字段，**新增**注入 |
| Electron / Chrome / Node | `process.versions.electron / chrome / node` → preload `window.murre.versions.{electron,chrome,node}` | **新增** |
| 后端 | `/api/health` **新增** `version` 字段 = FastAPI `app.version`（`backend/app/main.py:96` 的 `"1.0.0"`，实现时用常量导入，别复制字符串） | **新增字段**（同步改 `03` §2 health 行与 `07`） |
| pi | `/api/health` 的 `pi.version` | 已有（`health.py:31-45`） |
| Fallback | 非 Electron（B/S 浏览器）时 `window.murre` 不存在 → 关于块只显示后端版本与 pi 版本 | 前端判空 |

展示位置：设置页「实例信息」块内加「关于」分组（另：菜单「关于 Murre」用 `app.showAboutPanel()`）。**不做**「检查更新」入口（W4）。

---

## 11. 渲染层可见面（preload）

| 能力 | 现状 | 本期 |
|---|---|---|
| `window.murre.apiBase` | 已有（`preload.js:3-9`） | 不变 |
| `window.murre.switchWorkspace(id)` | 已有（`preload.js:8`） | 不变（现在开始被 UI 用） |
| `window.murre.workspace` | 无 | **新增**（`--murre-workspace=` 注入） |
| `window.murre.versions` | 无 | **新增** `{app, electron, chrome, node}` |
| `window.murre.listWorkspaces()` / `createWorkspace(id)` | 无 | **新增**（IPC `murre:list-workspaces` / `murre:create-workspace`） |
| `window.murre.restartSidecar()` | 无 | **新增**（IPC `murre:restart-sidecar`） |
| `window.murre.clearWorkspace()` | 无 | **新增**（IPC `murre:clear-workspace`） |
| `window.murre.exportDiagnostics()` | 无 | **新增**（IPC `murre:export-diagnostics`） |
| `window.murre.onSidecarState(cb)` | 无 | **新增**（事件 `murre:sidecar-state`） |

---

## 12. 影响面（文件级）

| 文件 | 动作 |
|---|---|
| `desktop/package.json` | 加 `build` 段、`scripts.prep:runtime` / `scripts.dist`、devDep `electron-builder`；**不改 `name`/`version` 语义**（`productName` 只进 build 段） |
| `desktop/main.js` | 打包态路径（`DIST_DIR`、`resolveSidecar(packaged)`）、`PI_BIN` 注入 env、`--murre-workspace=` 注入、日志落盘与轮转调用、崩溃恢复状态机、菜单（工作区/工具/关于）、5 个新 IPC、诊断包导出、清空工作区、`app.showAboutPanel()` |
| `desktop/preload.js` | 按 §11 补 6 个 API |
| `desktop/sidecar.js` | `workspaceEnv` 可在打包态补 `PI_BIN`；`resolveSidecar` 加 `{packaged, resourcesPath}` 参数（保持纯函数 + `node --test`） |
| `desktop/logfile.js`（新增） | 日志写入 + `rotateIfNeeded(file,{maxBytes,keep})` |
| `desktop/scripts/prepare-runtime.sh`（新增） | §1 四步：murre-server / node / pi / pi-cli |
| `desktop/test/*.test.js` | 新测：`rotateIfNeeded`、`resolveSidecar` 打包态分支、`workspaces` 列表与 id 校验 |
| `backend/app/api/health.py` | 响应加 `version`（取 `request.app.version`） |
| `frontend/src/types.ts` | `Health.version?: string`；`window.murre` 类型补 §11 字段 |
| `frontend/src/api.ts` | 无（health 类型走 types） |
| `frontend/src/App.tsx` | 首启引导触发（§9）+ 失败横幅渲染（监听 `onSidecarState`，无 Electron 时跳过） |
| `frontend/src/pages/SettingsPage.tsx` | 「实例信息」加「关于」分组（§10）+ 「导出诊断包」按钮（`window.murre?.exportDiagnostics`） |
| `frontend/src/pages/ModelProvidersPanel.tsx` / `ProviderFormModal.tsx` | 复用进引导流程（若需要加 `mode='onboarding'` 这是唯一允许的改动点；不改已有保存/测试语义） |
| `docs/specs/03…` `06…` `07…` `04…`（Pixel） | 见 01 §10.6 |
| `scripts/build_sidecar.sh` | 不改（被 `prep:runtime` 调用） |

---

## 13. UI 设计落点（已落地为同号分册 `docs/design/10_desktop_packaging.md`；原为 04 的 §1.5/§2.5.3/§2.7/§7.4，2026-12-30 拆出）

| 节 | 要补什么 |
|---|---|
| 新增 `§2.7 首次运行引导（local）` | 弹窗规格（复用供应商表单视觉）：标题/一句话说明（「先配一个模型」）、预设卡行、Key 输入、测试结果三态、主按钮「保存并设为默认」、次要「跳过」；关闭规则（§9 表） |
| `§2.5 /settings 实例设置` | 「实例信息」区新增「关于」分组（app/Electron/后端/pi 四行 + 「导出诊断包」按钮；无 Electron 时只显示后两行）；只读身份下按钮语义 |
| `§1.3 横幅` | 新增一条横幅：sidecar 失败（`onSidecarState.state==='failed'`）→ 红色 Notice「服务已停止」+ 行为按钮「重试」（`window.murre.restartSidecar()`）；提供取消订阅与关闭后的行为 |
| `§1.2 侧栏` / 菜单 | 壳层原生菜单（工作区列表 + 当前勾选 + 新建工作区…；工具：导出诊断包…、清空当前工作区数据…；关于）——这是 Electron 菜单不是渲染层 UI，04 只需登记文案与勾选规则 |
| `§5 状态矩阵` | 引导弹窗的出现/跳过/失败三态；关于块在无 Electron 时的降级态 |
| `§7 走查判据` | 建议加 3 条：引导弹窗在 mock 下出现且「跳过」后不再出现；失败横幅出现且有「重试」；关于块四个版本非空（无 Electron 时两行） |

---

## 14. 验收映射（I18–I26 → 怎么跑）

| 判据 | 怎么验 |
|---|---|
| I18 | `bash scripts/dev.sh` 起 local（mock）→ 打开页面 → 弹窗出现；走完引导 → `curl -s localhost:8000/api/health \| jq .model.source` = `provider`；点「跳过」→ 刷新不再弹；`AUTH_MODE=gateway` 起栈 → 不弹 |
| I19 | `npm --prefix desktop run prep:runtime && npm --prefix desktop run dist` → `ls desktop/dist/*.dmg desktop/dist/*-mac.zip`；`cp -R desktop/dist/mac-arm64/Murre.app /tmp/` → `/tmp/Murre.app/Contents/MacOS/Murre` 能起；`ls /tmp/Murre.app/Contents/Resources/{web,bin}`；`codesign -dv /tmp/Murre.app 2>&1` 显示未签名 |
| I20 | 打包态启动后 `curl /api/health` 看 `pi.installed`；`mv .../bin/pi-cli .../bin/pi-cli.bak` 再启动 → 不崩，`pi.installed:false`，发消息返回 `MODEL_UNAVAILABLE` |
| I21 | 起打包态 → `pgrep -f murre-server` 取 pid → `kill -9` → 等 ≤3s 看窗口重建/日志有重启记录；连续 `kill -9` 3 次 → 出现失败横幅与「重试」 |
| I22 | 看 `<userData>/logs/{main,sidecar}.log` 有启动/端口/退出行；`node --test desktop/test/*.test.js` 覆盖轮转 |
| I23 | 菜单导出 → `tar -tzf <包>` 列出 4 个成员；`tar -xzOf <包> \| grep -c apiKey` = 0；`grep -c model_providers` = 0 |
| I24 | 菜单「新建工作区…」输入 `demo` → 窗口重建，`window.murre.workspace` = `demo`，`<userData>/workspaces/demo/` 出现；输入 `../x` → 报错 |
| I25 | 菜单清空 → 确认 → 目录消失并重建；`<userData>/logs` 仍在；刷新后首启引导重新出现 |
| I26 | 设置页关于块四个版本 vs `desktop/package.json`、`process.versions`、`main.py:96`、`pi --version` |

回归：`cd backend && python3 -m pytest`（现 145）、`cd frontend && npm run typecheck && npm run build`、`cd desktop && npm test`、`bash scripts/accept.sh`、`bash scripts/gateway_accept.sh`、`bash scripts/e2e.sh`（26/27 已知上游项）。

---

## 15. 假设 / 未验证 与 变更记录

- [ASSUMPTION A-d1] ✅ 成立：`identity: null` + `hardenedRuntime: false` 打出的包 `codesign -dv` 只有 `adhoc`（Authority 0 条），从仓库 `cp` 到 `/tmp` 后可直接启动；从 dmg/下载拿到的包仍需 `xattr -dr com.apple.quarantine`。
- [ASSUMPTION A-d2] ✅ 成立：`bin/node`（v22.22.3，113MB）被 `bin/pi-cli` 直接 exec，打包 App 内 `pi --version` = `1.8.0`。
- [ASSUMPTION A-d3] ✅ 成立：`npm install --omit=dev` 装 121 个包（164MB），`pi-cli --version` = `1.8.0`，打包 App 内 `health.pi.installed=true`。
- 实测补充（实施时才发现，已写进代码注释）：打包产物文件名用 `productName`（`Murre-0.1.0-arm64.dmg`，不是 §1 的 `murre-<version>-…`）；打包后首次执行未签名二进制要过 Gatekeeper 扫描（冷启动实测 ~10.8s、最慢一次 >20s），`bootSidecar` 握手超时因此定为 45s；`app://` 协议必须给「无扩展名路径」回 `index.html`（否则刷新 `/projects` 404，清空数据后的 `location.reload()` 会白屏）。
- 未验证：菜单里的原生确认框（导出诊断包 / 清空工作区 / 新建工作区输入框）在无人值守环境无法自动点击，端到端证据只在单测与代码级。
- 风险：`productName: Murre` 若不慎把 `package.json` 的 `name` 也改掉，userData 路径会变（历史数据「丢失」）——C4 把它列为红线，实施/评审都要核这一行。

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-30 | v1.0 | 首版：产物与 `.app` 布局、依赖查找顺序（sidecar/pi/node）、userData 布局、崩溃恢复状态机、日志轮转、诊断包、工作区最小闭环、清空工作区、首启引导、关于页版本、preload 面、文件级影响面、04 设计诉求、I18–I26 验收映射 |
| 2026-12-30 | v1.1 | 实施后订正：状态改 ✅ 已实施；§15 三条 ASSUMPTION 全部成立并补实测结论；记入实施期的 3 处实现细节（产物文件名、45s 握手超时、`app://` SPA fallback）与未验证项；实施报告 `docs/_inbox/2026-12-30_Desktop第一期_实施报告.md` |
| 2026-12-30 | v1.2 | 收尾：新增无人值守端到端测试钩子 `MURRE_E2E`（`export,clear` 按序跑菜单动作）+ `MURRE_E2E_DIALOG_REPLIES`（`askDialog()` 注入原生确认框返回值），I23/I25 由单测级升为端到端 ✅；`/api/health` 的 `version` 已同步进 `docs/specs/03_data_and_api_contract.md` v1.3；证据见实施报告 §8 |

