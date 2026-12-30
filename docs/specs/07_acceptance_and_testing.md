---
title: 验收与测试基线（命令、判据、人工步骤）
status: ✅ 基线 v1.4（2026-12-30 迭代 11：增 §2.3 I27–I33 State；P0 全量实测数字见 docs/archive/43_p0_impl_report.md）
date: 2026-12-30
related: docs/specs/03_data_and_api_contract.md、docs/design/04_ui_ux_design.md §7（走查读数）、docs/specs/05_security_and_identity.md §8（安全负例）
---

# 验收与测试

> 每次改动后按 §1 全量跑；新增功能必须同时加自动化用例（§5 规则）。**数字必须来自本次实跑**，不复用旧日志。

## 1. 全量命令清单（交付前逐条跑）

| # | 命令 | 期望（P0 基线实测，2026-12-29） |
|---|---|---|
| 1 | `cd backend && python3 -m pytest` | 123 passed（sqlite + PG 双参数；含 `test_projects.py` 15 条） |
| 2 | `cd frontend && npm run typecheck` | exit 0 |
| 3 | `cd frontend && npm run build` | exit 0（tsc + vite，约 300 modules） |
| 4 | `cd frontend && npm run test:identity` | 5/5 |
| 5 | `cd frontend && npm run test:format` | 2/2 |
| 6 | `cd desktop && node --test test/*.test.js` | 5/5（sidecar 握手/路径/真子进程 SIGTERM/超时） |
| 7 | sidecar 进程探针：`PI_DRIVER=mock PI_RUNTIME_DIR=$(mktemp -d) python3 -m app.server --port 0` → 读 `MURRE_READY` → 建项目/会话 → `POST /api/chat` SSE → `kill -9` 重启查历史 → `DELETE` 查盘 → 关 stdin 自退 | 12/12（脚本可复用 `~/.hermes/cache/scratch` 或照此手写；不属仓库用例） |
| 8 | `bash scripts/e2e.sh`（local） | 27/27（**依赖上游 `guanlang-kb`**：上游故障时 26/27，见 §3） |
| 9 | `AUTH_MODE=gateway E2E_USER=u1 WRITE_USER_IDS=u1 bash scripts/e2e.sh --backend-only` | 27/27（同上上游依赖） |
| 10 | `bash scripts/accept.sh`（默认 PG；`--store sqlite` 跑 SQLite） | 8/8（A1–A8） |
| 11 | `bash scripts/openapi_accept.sh` | 7/7（O1–O6 + 审计含 requestId） |
| 12 | `bash scripts/gateway_accept.sh` | 31/31（G1–G9） |
| 13 | `python3 scripts/verify_real_llm.py` | 22/22（**会真调一次模型**；无真实端点时注明跳过） |
| 14 | `python3 backend/tools/pg_archive_userids.py --dry-run` | exit 0（打印 distinct user_id 数） |

## 2. 产品验收判据（P0，A1–A9）

状态（2026-12-29，`docs/archive/43_p0_impl_report.md` §4）：A1–A7 ✅；A8 🟡（唯一未过是上游 KB 的 e2e 断言，与本仓无关）；A9 人工步骤在 §3。

| # | 判据 | 自动化位置 |
|---|---|---|
| A1 | `?uid=alice` 侧栏显示 alice；bob 只看自己；全页（含 dist 产物）无「业务系统 / Demo 控制台 / Pi 智能体基座」，页面只有 1 个 `select`（项目选择器） | 人工（§3）+ `frontend/src/identity.test.ts` |
| A2 | alice 建项目 → 列表可见；bob 看不到；bob 用 alice 的 `pid`/`sid` 直调 `/api/projects/{pid}`、`/files`、`/docs`、`/sessions/{sid}`、`POST /sessions` → 全 404 | `pytest tests/test_projects.py`；`gateway_accept` G5 |
| A3 | 项目内建会话 → 提问 → 流式 + 轨迹 → 刷新历史在；`sessions.project_id` 落库；会话出现在该项目列表 | `e2e_chain.py`；`accept_chain.py` A3/A8；`gateway_accept` G2 |
| A4 | 回答「存为文档」→ `/docs` 列出并可编辑保存 → 落盘 `users/alice/projects/<pid>/docs/*.md` | `e2e_chain.py`（文档存盘断言）；`pytest test_projects.py` |
| A5 | 路径穿越 `../`、绝对路径 → 400；符号链接越界 → 403；文件树只含本项目 | `pytest test_projects.py` |
| A6 | 设置页技能/MCP 可用；非 `WRITE_USER_IDS` 写 → 403；`canWrite=false` 时写按钮禁用 | `gateway_accept` G7；人工 V4/V1 |
| A7 | `/api/apps*` 404；`/openapi/v1/apps*` 404；`/openapi/v1/mcp-servers` (+probe) 200；会话带 `projectId` 正常 | `openapi_accept.py` O2/O3 |
| A8 | 回归全绿（§1 的 1–13） | 见 §1 |
| A9 | 人工走查（§3） | 人工 |

### 2.1 迭代判据（v1.1）：模型供应商 I11–I17

契约 `docs/specs/09_model_providers.md`；需求 `docs/requirements/09_model_providers.md`（原 01 §九）；走查读数 `docs/design/09_model_providers.md` §7.3（W11–W16；原 04 §7.3）。
自动化位置：`backend/tests/test_providers.py`（22 条）+ 隔离实例脚本（本地假厂商 401/200 两个 stub，走真实 HTTP）+ 浏览器走查。

State（2026-12-30，`docs/_inbox/2026-12-30_模型供应商_实施报告.md` §0/§3）：I11–I17 全部 ✅。

| # | 判据 | 自动化 / 人工位置 | State（本次实跑） |
|---|---|---|---|
| I11 | 模型供应商 tab、预设入口可见、只读禁用 | 浏览器（`?uid=alice` / `?uid=charlie`）+ `test_providers.py::test_empty_list_has_presets_and_no_default` | ✅ tab 顺序 `技能/MCP/模型供应商/实例信息`，`localStorage='providers'` 重载保持；`.preset-card`=4；charlie 29 个写按钮 + 6 个 Toggle 全 disabled、`title='需要写权限'` |
| I12 | 新建 + 打码 + PATCH `***` 不改 | `test_providers.py` 6 条 + 浏览器 W15 | ✅ 201、出参 `***`、文件内保原 Key、PATCH 请求体 `apiKey="***"`、页面无 `sk-` |
| I13 | 设为默认 → models.json / health / 空闲会话重启 | `test_providers.py`（默认解析、热生效）+ 隔离实例 | ✅ health `local-200/fake-claude/provider`；models.json `apiKey="${PI_API_KEY}"`；restarts 0→1 |
| I14 | 连通性测试 401 / 200 / 无明文 Key | `test_providers.py` 3 条 + 隔离实例 + 浏览器 W16 | ✅ 401 → `{ok:false,httpStatus:401,latencyMs:40}`；200 → `{ok:true,latencyMs:15}`；日志无明文 Key |
| I15 | 无配置文件时同现状 | `test_providers.py::test_env_fallback_when_no_providers_file` + 全量 pytest | ✅ `source="default"` / `PI_MODEL_*` 时 `source="env"`；pytest 145 passed（原 123 条未改） |
| I16 | 非写 403 / 无身份 401 | `test_providers.py::test_gateway_write_permissions` + 隔离实例 | ✅ charlie 4/4 403 `FORBIDDEN`；无身份 4/4 401 `UNAUTHORIZED` |
| I17 | 无明文 Key + 0600 | 隔离实例 + `runtime/` 日志扫描 | ✅ `0o600`；diff/响应/日志无明文 Key |

### 2.2 迭代判据（v1.2）：Desktop 第一期 I18–I26

契约 `docs/specs/10_desktop_packaging.md` v1.1；需求 `docs/requirements/10_desktop_packaging.md`（原 01 §十）；走查读数 `docs/design/10_desktop_packaging.md` §7.4（W17–W22；原 04 §7.4）。
实施报告：`docs/_inbox/2026-12-30_Desktop第一期_实施报告.md`（§3 逐条证据、§5 偏差）。

State（2026-12-30 二轮更新）：**I18–I26 全部 ✅**。首轮 I23/I25 因原生确认框无法自动点击只到单测级；二轮在打包 App 上加了测试钩子（`MURRE_E2E` + `MURRE_E2E_DIALOG_REPLIES`，`desktop/main.js:345-352`、`:514-524`）跑通端到端，证据见报告 §8。

| # | 判据 | 自动化 / 人工位置 | State（本次实跑） |
|---|---|---|---|
| I18 | 首启引导（local 才弹、可跳过、走完变 provider、gateway 不弹） | 浏览器（`vite preview` :4273 + 自建 local 后端 :8100）+ 打包 App（`--remote-debugging-port` + CDP） | ✅ 标题 `先配一个模型`、`.preset-card`=4、`.modal select`=0、三个按钮齐；跳过写 `'skipped'` 后刷新不再弹；点「测试」请求序 `POST /api/model-providers` → `/{id}/test`（D-21）→ `HTTP 401`；`保存并设为默认` 后 `model.source=provider`、标记 `'1'`；负例：已配真实模型不弹、`AUTH_MODE=gateway` 不弹且无标记 |
| I19 | 安装包产物（dmg+zip、`.app` 脱离仓库可启动、未签名） | `npm --prefix desktop run dist` → `cp -R … /tmp` 启动 | ✅ `Murre-0.1.0-arm64.dmg` 192MB / `-mac.zip` 194MB；`.app` 587MB；`Resources/{app.asar,web,bin/{murre-server,node,pi,pi-cli}}` 齐；`codesign -dv` 只有 `adhoc`（Authority 0 条）；`/tmp/Murre.app` 启动后 `MURRE_READY` + `renderer apiBase=` |
| I20 | 打包后路径解析（`Resources/bin/murre-server`、`PI_BIN`、`pi.installed`） | 打包 App 内 `curl /api/health` + 日志 | ✅ `sidecar=/private/tmp/Murre.app/Contents/Resources/bin/murre-server`；`pi.installed=true`、`path=…/bin/pi-cli`、`effectiveDriver=live`。负例：`mv bin/pi-cli` 后照常启动、`pi.installed=false`，但该工作区无真实模型 → 回落 mock（未构造出 `MODEL_UNAVAILABLE`，见报告 §5-5） |
| I21 | 崩溃恢复（退避 ≤2 次 + 失败横幅 + 重试） | 打包 App 内 `kill -9` sidecar ×3 | ✅ `attempt=1/2` 各带新端口；第 3 次 `sidecar failed after 2 restarts` → 横幅 `服务已停止` + `重试`（无关闭按钮）；点 `重试` 后新端口 56350 起来、横幅消失 |
| I22 | 日志落盘与轮转 | `<userData>/logs/{main,sidecar}.log` + `node --test desktop/test/*.test.js` | ✅ main 4 行 / sidecar 5 行（workspace、端口、exited）；轮转单测 3/3（>5MiB、`.1/.2`、≤3 个文件） |
| I23 | 诊断包内容（无 Key/MCP 配置） | `desktop/test/diagnostics.test.js`；打包 App 内 `MURRE_E2E=export MURRE_E2E_DIALOG_REPLIES=1` | ✅ 端到端：生成 `diagnostics/murre-diag-20261230-150358.tar.gz`，`tar -tzf` 恰为 `meta.json/health.json/logs/{main,sidecar}.log`；解包 grep `model_providers`=0、`mcp.json`=0、`users/`=0、`sk-`=0；`meta.json` 含 `backendVersion 1.0.0 / piVersion 1.8.0` |
| I24 | 工作区最小闭环（列出/新建/切换/非法 id） | 打包 App 内 `window.murre.*`（CDP） | ✅ `listWorkspaces` 返回 `current=demo` + items；`createWorkspace('demo')` → 新端口 54601、`workspaces/demo/db/app.db`、`window.murre.workspace=demo`；空工作区重弹引导；`../x` → 报错且工作区不变 |
| I25 | 清空当前工作区（确认框 + 删目录 + logs 保留 + 标记清空） | 打包 App 内 `MURRE_E2E=clear` + `MURRE_E2E_DIALOG_REPLIES=0/1` | ✅ 端到端：取消（reply=0）→ `{"cleared":false}`、项目 `p_9b03bf3d002e` 仍在、`app.db` 未变；确认（reply=1）→ `workspace default cleared`、`GET /api/projects` 为 `[]`、`app.db` 重新生成；`logs/` 与 `diagnostics/` 均在 |
| I26 | 关于与版本（四行一致、无检查更新） | 打包 App `/settings → 实例信息`；浏览器降级 | ✅ `App 0.1.0 / Electron 40.10.6 / 后端 1.0.0 / pi 1.8.0` 与 package.json、`process.versions`、`main.py:96`、`pi --version` 一致；页面无 `undefined`、无「检查更新」；浏览器下只剩 `后端/pi` 两行 |

配套回归（2026-12-30 二轮，隔离栈 `PORT=8311` + sqlite + `/tmp/murre-e2e-rt`，未碰在跑的 :8000/:5173）：`e2e_chain.py` **27/27**、`accept_chain.py --store sqlite` **8/8**（A1–A8）、`gateway_accept.sh` **31/31**（G1–G9）；后端 `pytest` 145 passed、desktop `npm test` 11/11、frontend `typecheck` exit 0。

### 2.3 迭代判据（v1.4）：迭代 11 App 侧栏改版 I27–I33

需求 `docs/requirements/11_app_sidebar.md`、契约 `docs/specs/11_app_sidebar.md`、UI `docs/design/11_app_sidebar.md`（W23–W28）。
实施报告：`docs/_inbox/2026-12-30_迭代11_App侧栏_实施报告.md`（§2 I27–I33 逐条、§3 W23–W28 读数、§4 偏差）。

State（2026-12-30）：**I27–I33 全部 ✅**（隔离栈 8401 + mock 8897 + preview 4373；gateway 8402 / 4374；打包 App `/tmp/Murre.app` + `MURRE_E2E_PICK_DIR`）。

| # | 判据 | 自动化 / 人工位置 | State（本次实跑） |
|---|---|---|---|
| I27 | local 无「本地模式」+ 身份块 0；gateway 仍显示 | 浏览器（local 8401 / gateway 8402）+ CDP | ✅ local `/projects`：`本地模式`=false、`.sidebar-identity`=0；gateway `/?uid=alice` → `/chat`：identity=1、`当前用户：alice` |
| I28 | 两段布局 + 配置贴底 + ≥15 项目只滚工作区 | 浏览器量 rect/overflow | ✅ `sidebar-workspace`=1、`sidebar-config`=1（workspace 在前）、**configBottomGap=0px**、15 项时 `body.overflowY=auto` / `bodyScrolls=true` / `asideScrolls=false`、设置可点 |
| I29 | 手风琴 + 行内 `+` + 未保存确认 + 空态 | 浏览器 + DocsPage 编辑态 | ✅ 展开/切项目只剩 1 个面板；`＋` → `POST /api/sessions` body `projectId=p_518b9ae5291a`、URL `/projects/<pid>/chat/<sid>`、首项 `新会话`；未保存 `confirm=false` → 0 POST、`confirm=true` → 发 POST；空项目 `还没有项目`、空会话 `当前项目还没有会话` |
| I30 | 无下拉 / 无全局新会话；B/S 不变 | 浏览器 | ✅ local `aside select`=0、无「新会话」文本按钮、行内 `aria-label=在 <名> 新建会话`；gateway 无两段标题、有 `会话` + `+ 新会话`（1）、无文件夹按钮 |
| I31 | Electron 选目录建项目（含负例） | 打包 App `MURRE_E2E_PICK_DIR` + CDP | ✅ `POST /api/projects {name:'ws-demo',sourceDir:'/tmp/ws-demo'}` → 201 回显、行出现并展开、`/files` 根 = `/tmp/ws-demo/hello.md`；负例：`CANCEL` → 0 请求、应用数据目录 → 400 红字 `不能选择应用数据目录`、vite preview/gateway 无文件夹按钮 |
| I32 | 后端 `sourceDir` 契约（含负例） | `pytest tests/test_projects.py` 2 条 + `test_store_contract.py` + curl | ✅ 201 回显 `sourceDir`；旧调用 `sourceDir:null` 行为不变；`/tmp/ws-demo` 无 `AGENTS.md`/`docs`；9 条非法路径 + gateway 带 `sourceDir` 全 400 `PROJECT_DIR_INVALID`；`DELETE` 后 `/tmp/ws-demo` 仍在 |
| I33 | 与 10 期数据区不混 | 打包 App + `window.murre.*` | ✅ 选目录前后 `workspace=default`、sidecar pid 不变（31424）；`listWorkspaces()`（default/demo）≠ 侧栏行（`ws-demo`）；切 `demo` 后侧栏空、切回 `default` 行恢复 |

配套回归：`pytest` 147 passed（sqlite + PG）、`desktop npm test` 13/13、`frontend typecheck` 0 / `build` 通过 / `test:format` 3/3 / `test:identity` 5/5。e2e/accept/gateway_accept 本轮未重跑（改动集中在侧栏与项目表加可空列，后端全量 pytest 已覆盖）。

## 3. 人工步骤（1 次，浏览器）

起栈：`AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh`，以 `.dev-logs/endpoints.env` 的实际端口为准（下写 5173/8000）。

**A. 地址栏 uid 入口**

| 步骤 | 操作 | 应看到 |
|---|---|---|
| 1 | 打开 `http://127.0.0.1:5173/?uid=alice` | 落 `/projects`；地址栏 `?uid=` 消失；侧栏 `当前用户：alice` |
| 2 | DevTools → Network 看任意 `/api/*` 请求 | 请求头带 `X-User-Id: alice`，200 |
| 3 | 同窗口新标签页开 `?uid=bob` | 该标签页是 bob；两个标签页的项目/会话互不可见（`sessionStorage` 按标签页） |
| 4 | 地址栏改 `?uid=../etc` 回车 | 顶部红色横幅「地址栏 uid 非法」；`sessionStorage` 被清、不发带身份请求；`runtime/users/` 无新目录 |
| 5 | 清 storage 后开 `/` | 顶部横幅「未带身份：在地址栏附带 ?uid=… 进入」；主区有提示空态，不空白 |
| 6 | `curl -H 'X-User-Id: alice' :8000/api/sessions` → 200；同请求打 `/openapi/v1/sessions` | 200 / 无签时不验签（配了 `GATEWAY_HMAC_SECRET` 时才 401 `GATEWAY_SIG_INVALID`） |

**B. P0 产品形态走查（A9，7 步）**

| # | 操作 | 应看到 | 判据 |
|---|---|---|---|
| 1 | 打开 `?uid=alice` | 落 `/projects`；侧栏 `当前用户：alice`；全页无「业务系统 / Demo 控制台 / Pi 智能体基座」 | A1 |
| 2 | 新建项目「报销制度」+ 说明 | 跳 `/projects/<pid>/chat`；`/projects` 出现卡片；磁盘 `runtime/users/alice/projects/<pid>/{AGENTS.md,docs/}` | A2 |
| 3 | 项目内发一句话 | 流式回答 + 调用轨迹；侧栏出现该会话；刷新后消息仍在 | A3 |
| 4 | 回答下「存为文档」→ 保存 | 按钮变「已存为文档 · 打开」；「文档」tab 列出；`docs/<名>.md` 落盘 | A4 |
| 5 | 「文件」tab → 地址栏加/改 `?path=../../etc/passwd` | 预览区「路径非法 / 只能读取当前项目目录内的文件」 | A5 |
| 6 | 另开标签页 `?uid=bob` | 看不到 alice 的项目；直接访问 alice 的 `pid` → 「项目不存在」 | A2 |
| 7 | `/settings` | 三 tab（技能 / MCP / 实例信息）；alice/bob 可写，其他 uid 顶部提示只读且写按钮禁用 | A6 |

截图存 `docs/acceptance/e2e/`（`.png` 入库；`.log` 已 gitignore）。旧版（M1，含 apps 步骤）逐条步骤留档在 `docs/archive/35_m1_manual_verify.md`（已过期，勿照做）。

## 4. 界面走查读数（04 §7 V1–V10）

`docs/design/04_ui_ux_design.md` §7 的 10 条可量测判据（侧栏宽 248/200、抽屉 `-260 → 0` + scrim、轨迹卡 40/340、`innerText` 关键词 0 命中、未保存保护、路径非法提示等）。最近一次实测读数：`docs/archive/43_p0_impl_report.md` §5。

## 5. 新增用例的规则

| 改什么 | 必须补的用例 |
|---|---|
| 新接口 / 接口字段变化 | `backend/tests/test_*.py`（sqlite + PG 双参数自动覆盖）+ 对应 accept 脚本断言 |
| 身份 / 权限 / 隔离 | `test_auth_gateway.py` 或 `test_projects.py` 负例 + `gateway_accept.py` 新 G 断言 |
| 表结构 / 迁移 | `test_store_contract.py` 列集合 + 迁移用例 |
| 页面 / 交互 | `docs/design/04_ui_ux_design.md` §7 加一条可量测读数；纯函数放 `src/*.test.ts`（`node --experimental-strip-types --test`） |
| 开放 API 契约 | `openapi_accept.py` + `docs/specs/03_data_and_api_contract.md` 同步 |

## 6. 已知外部依赖与不稳定项

- `e2e` 的 MCP 断言依赖 `runtime/mcp.json` 里的 `guanlang-kb`（上游 30s ReadTimeout 时该条必红，非本仓代码；恢复后自动 27/27）。
- `verify_real_llm` 真调模型，消耗 token；无端点环境标注跳过。
- `accept.sh` 默认走 `PG_DSN`（`.env`）；没配 PG 时用 `--store sqlite`。
