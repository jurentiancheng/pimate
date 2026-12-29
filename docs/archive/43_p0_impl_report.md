---
title: P0 实施与联调回归报告（项目 / 会话 / 文档 / 文件，去业务系统维度）
status: ✅ 交付；A1–A8 七绿一黄（A8 的 e2e 27 条中 1 条因上游 KB 故障 → 26/27）
date: 2026-12-29
branch: liuxuan/dual-form（未 commit / 未 push）
spec: ../01_product_framework.md（§3.4/§3.7/§4）、../04_ui_ux_design.md（§2/§3.1/§7）
related: ../02_architecture.md v1.2、37_desktop_history_storage_eval.md、38_dual_form_s0s4_impl_review.md、39_goal_delta_spec.md、40_goal_delta_impl_report.md
---

# P0 实施与联调回归报告

> ⚪ **已归档（2026-12-29）**：本文是历史过程/旧形态记录，不再维护；现行基线见 `../README.md` 索引。归档理由见同级 `README.md`（归档索引）。


## 汇报摘要（≤1500 字，worker_done 正文误发占位符，以此为准）

① 联调对账：11 组接口字段与前端假设逐项一致（§2），零改动。② 清扫：`apps/demo`、`apps/qingpu`（4 文件）已删，代码早已不读；
`frontend/mock/server.mjs` 补 projects/files/file/docs/`sessions?projectId`/`health.canWrite`（curl 实跑全通）；审计键名保留 `appId`（值已是 projectId），
与 `sessions.app_id` 列一起留 M2（§6-2）。③ 全量回归：pytest 123 passed（sqlite+PG）、typecheck 0、build 301 modules/800ms、identity 5/5、
format 2/2、desktop 5/5、sidecar 12/12、accept 8/8、openapi 7/7、gateway 31/31、真模型 22/22；e2e local 与 gateway 各 **26/27**。
④ 唯一未过：e2e「MCP 调用不是 error」——上游 guanlang-kb `kb_search` ReadTimeout（直连 MCP 复现 30.075s isError，initialize 0.03s 正常），非本仓代码。
⑤ A1–A8 七绿一黄（A8 因上条）；../04_ui_ux_design.md §7 V1–V10 全部量测（V2 248/200/-260→0+scrim 顶层；V7 1200 展开 340@x832、1199 下方 y743 全宽 943；
V9 confirm 触发且未保存不落盘）。⑥ A9 人工步骤在 `35_m1_manual_verify.md` §6。⑦ 服务在跑（nohup：dev.sh 13076 / uvicorn 13469 / vite 13606）：
8000+5173，`status=ok`、`driver=live`、babelark、`auth={gateway,hmac:false,schema:agent_demo}`、alice `canWrite=true`；
alice 的 sessions/projects 均 200，无头 sessions 401。进入：`5173/?uid=alice` → `/projects` → 新建项目 → 会话/文档/文件 → 设置。
遗留：SQLite 老库 `project_id` 可空、health 身份可选（探活）、`app_id/tenant_id` 列不写、P1 未做终端与代码编辑。

---

## 0. 一句话

「业务系统（apps）」维度从数据、接口、磁盘、脚本、测试五处一次性移除；新增「项目 → 会话 → 文档 / 文件」主线；
前后端字段**逐项对账一致**（见 §2）；13 条验收命令本次全部实跑，12 条全绿，唯一未过是 `e2e` 里 1 条依赖**上游知识库**的断言
（直连 MCP 复现 `ReadTimeout`，与本仓代码无关，见 §5-4）。

---

## 1. 验收数字（本机 2026-12-29，全部本次新跑，零复用旧日志）

日志：`/tmp/p0b_<name>.log`（阶段二）、`/tmp/p0_<name>.log`（阶段一）；驱动脚本在 scratch（不入库）。

| # | 命令 | 实际结果 |
|---|---|---|
| 1 | `cd backend && python3 -m pytest` | **123 passed**（sqlite + PG 双参数，19.2s；含新增 `test_projects.py` 15 条） |
| 2 | `cd frontend && npm run typecheck` | **exit 0** |
| 3 | `cd frontend && npm run build` | **exit 0**，`301 modules transformed`，`built in 800ms` |
| 4 | `npm run test:identity` | **5/5 pass** |
| 5 | `npm run test:format` | **2/2 pass** |
| 6 | `cd desktop && node --test test/*.test.js` | **5/5 pass** |
| 7 | sidecar 进程探针（`python -m app.server --port 0`） | **12/12**：握手 → 建项目（磁盘 AGENTS.md/docs）→ 建会话（projectId）→ SSE → kill -9 重启项目/会话/文档仍在 → DELETE 会话三处无残留 → DELETE 项目目录消失 → stdin EOF 0.3s |
| 8 | `bash scripts/e2e.sh`（local） | **26/27**（4.0s 级），见 §5-4 |
| 9 | `AUTH_MODE=gateway E2E_USER=u1 WRITE_USER_IDS=u1 bash scripts/e2e.sh --backend-only` | **26/27**，同上 |
| 10 | `bash scripts/accept.sh` | **8/8**（A1–A8，A8 核 PG `sessions.project_id`） |
| 11 | `bash scripts/openapi_accept.sh` | **7/7** |
| 12 | `bash scripts/gateway_accept.sh`（G1–G9） | **31/31** |
| 13 | `python3 scripts/verify_real_llm.py` | **22/22**（真模型 babelark，`usage={"input":1817,"output":2}`，3.8s） |

前端 `tsc`/`build`/单测由前端交付方跑通后我复跑确认（本次数字即上面第 2–5 条）。

---

## 2. 前后端字段对账（联调核对，逐项一致）

| 接口 | mock/前端假设 | 后端实际 | 状态 |
|---|---|---|---|
| `GET /api/projects` | `{items}` | `{items:[{id,name,description,createdAt,updatedAt}]}` | ✅ |
| `POST/GET/PATCH /projects/{pid}` | 单对象（前端 `unwrap` 兼容 `{item}`） | 单对象 | ✅ |
| `GET /projects/{pid}/files` | `{items}` 嵌套 `kind/children/size` | `{items:[{path,name,kind:'dir'\|'file',size?,children?}]}`（跳过 `.` 开头） | ✅ |
| `GET /projects/{pid}/file?path=` | `{path,name,size,isText,content}` | 同；`>512KB`/非 UTF-8 → `isText:false,content:null` | ✅ |
| `GET /projects/{pid}/docs` | `{items:[{name}]}` | 同 | ✅ |
| `GET/PUT/DELETE /docs/{name}` | `{name,content}` / `{content}` / 204 | 同 | ✅ |
| `POST /docs` | `{name,content}` | 201 `{name}`（自动补 `.md`） | ✅ |
| `GET /api/sessions?projectId=` | `{items}` | 同；别人的 pid → 404 | ✅ |
| `POST /api/sessions` | `{projectId,title?,clientId?}` | 201，回 `projectId`（无 `appId`） | ✅ |
| `GET /api/health` | `auth.canWrite` | `auth:{mode,hmac,schema,canWrite}` | ✅ |
| 错误码 | 前端按 `ApiError.code` 分支 | `PROJECT_NOT_FOUND`404、`DOC_EXISTS`409、`PATH_INVALID`400、`PATH_FORBIDDEN`/`FILE_NOT_WRITABLE`403 等 | ✅ |

真实响应样张（本机联调实测，节选）：

```json
POST /api/projects {"name":"报销制度","description":"差旅与报销规则"}
→ 201 {"id":"p_e19c9a99d9e9","name":"报销制度","description":"差旅与报销规则",
       "createdAt":"2026-12-29T04:05:25.984000+00:00","updatedAt":"..."}
GET  /api/projects/p/files → {"items":[{"path":"docs","name":"docs","kind":"dir","children":[]},
                                      {"path":"AGENTS.md","name":"AGENTS.md","kind":"file","size":44}]}
GET  /api/projects/p/file?path=AGENTS.md → {"path":"AGENTS.md","name":"AGENTS.md","size":44,
       "isText":true,"content":"# 项目：报销制度\n\n更新后的说明\n"}
```

对账结论：**零字段不一致**，无需改任何一端；唯一「前端会兜底」的地方是 `listDocs` 同时接受 `string` 与 `{name}`（后端回 `{name}`）。

---

## 3. 改动清单（file:line）

### 3.1 后端（新增）

| 文件 | 内容 |
|---|---|
| `backend/app/services/projects.py`（新，1–330） | `Project` 实体 + `ProjectService`：CRUD（140）、默认项目幂等 `ensure_default`（173）、路径校验 `resolve`（218）、文件树 `tree`（237）、文件读 `read_file`（261）、文档 CRUD（302 起）；`AGENTS.md` 由 name/description 生成 |
| `backend/app/api/projects.py`（新） | 控制台 11 个端点：列表 23、创建 29、详情 37、PATCH 42（改说明后就地重启空闲会话）、DELETE 51（先关内存会话再删库行）、文件树 60、读文件 66、写文件 77（仅 `.md`）、文档列表 90、创建 96、读/写/删 101–113 |
| `backend/tests/test_projects.py`（新，15 条） | 项目 CRUD/AGENTS.md、跨用户 404（pid/sid/文件/文档/建会话）、`?projectId=` 过滤、默认项目兜底、删项目级联删会话、路径穿越 400、符号链接越界 403、文件树/读、PUT 仅 md、文档 CRUD/名称校验、`canWrite`、health 身份可选 |
| `frontend/mock/server.mjs` | 补 `/api/projects`（列表/创建/PATCH/DELETE）、`/files`、`/file`、`/docs`（含名称校验/409）、`GET /api/sessions?projectId=`、`POST /api/sessions {projectId}`、`health.auth.canWrite` |

### 3.2 后端（修改）

| 文件 | 改动 |
|---|---|
| `backend/app/db.py` | `projects` 表 DDL + `sessions.project_id not null references projects(id) on delete cascade`（33）；迁移 `_backfill_default_projects`（149）：老库补列→回填「未归类」→`set not null`→补外键→重建索引 |
| `backend/app/db_sqlite.py` | 同 DDL（41）+ `_migrate`：补 `project_id`、回填、重建索引（SQLite 无法给已有列加 NOT NULL，老库列保持可空） |
| `backend/app/config.py` | `UserRuntime.projects_dir`（144/232/237），删 `apps_dir` / `default_app_id` |
| `backend/app/pi/session.py` | `app` → `project`；AGENTS.md 来自项目目录；`sync_to(agent_dir)` 不再按 app 过滤技能/MCP；`to_public` 输出 `projectId`（369/406） |
| `backend/app/services/sessions.py` | `create(project=…)` 不传项目落默认；恢复会话时按项目校验（项目被删 = 会话 404）；新增 `close_project` / `restart_project`；删除仍清磁盘三处 |
| `backend/app/services/history.py` | `list_sessions(project_id=)` 过滤（294–300）；`projectId` 替代 `appId`（321/389） |
| `backend/app/api/sessions.py` | `POST {projectId}`（25–26）、`GET ?projectId=` 且先校验归属（40） |
| `backend/app/api/openapi.py` | 删 apps 路由与 app 级限流；新增实例级 `GET /mcp-servers`（203）、`POST /mcp-servers/{name}/probe`（211）；会话收 `projectId`（128）；审计键名说明（88–89） |
| `backend/app/api/health.py` | `auth.canWrite`（102）；身份可选：带头按 uid 判写权限，不带头 `canWrite=false`（存活探针，52） |
| `backend/app/errors.py` | 新错误码：`PROJECT_NOT_FOUND/PROJECT_NAME_INVALID/DOC_*/FILE_*/PATH_*`；删 `APP_NOT_FOUND` |
| `backend/app/main.py` | 装配 `ProjectService`、挂 `projects` 路由、去掉 apps 服务与加载 |
| 删除 | `backend/app/services/apps.py`、`backend/app/api/apps.py`、`backend/tests/test_apps.py`、`backend/tests/test_app_isolation.py`、`apps/demo/`、`apps/qingpu/`（样例业务系统配置） |

### 3.3 脚本与验收工具

| 文件 | 改动 |
|---|---|
| `backend/tools/accept_chain.py` | 单实例化（去 `--app`）；A1 项目创建+磁盘、A2 health（auth/无 apps）、A3 会话绑项目、A4 SSE 首帧 projectId、A5 文档落盘、A6 文件树+穿越 400、A7 项目说明进 prompt、A8 核库 `project_id` |
| `backend/tools/openapi_accept.py` | O2 改「`/apps` 404 且 `/mcp-servers` 200（7 字段/无凭据）」；O3 建项目 + 会话 `projectId` |
| `backend/tools/gateway_accept.py` | G7 改实例级 `/mcp-servers[/{name}/probe]`；G2 会话断言落默认项目 |
| `scripts/accept.sh` | 去 app 参数；产物 `../e2e/accept-<ts>.log` |
| `scripts/e2e.sh` | 尾部改「单实例验收」 |
| `scripts/e2e_chain.py` | 建项目 + 会话 `projectId`；新增「文档存盘」断言；两条重复的技能卸载断言合并（保持 27 条） |

### 3.4 前端（交付方实现，本报告仅登记）

`frontend/src/api.ts`（projects/docs/files/sessions，126–206）、`types.ts`（`ProjectItem`/`ProjectFileNode`/`DocItem`/`ProjectFileContent`，53–80）、
`App.tsx`（新 shell + 路由 411–440）、`components/ProjectLayout.tsx`、`components/ProjectTabs.tsx`、
`pages/ProjectsPage.tsx`、`DocsPage.tsx`、`FilesPage.tsx`、`SettingsPage.tsx`、`NotFoundPage.tsx`、`ChatPage.tsx`（去 sessions-panel/appId、存为文档）、
`styles.css`（新段）、`index.html`/`package.json`（品牌文案）。

---

## 4. ../01_product_framework.md §4 A1–A8 逐条状态

| # | 判据 | 状态 | 证据 |
|---|---|---|---|
| A1 | `?uid=alice` 侧栏显示 alice；bob 只看自己；全文无「业务系统/Demo 控制台」，无下拉 | ✅ | 浏览器实测：`/?uid=vprobe` → `/projects`、地址栏 `?uid=` 消失、侧栏「当前用户：vprobe」；`innerText` 对 4 个关键词 0 命中；`select` 数量 = 1（项目选择器）；`dist/assets/*.js` grep 0 命中 |
| A2 | alice 建项目→列表可见；bob 看不到；bob 猜 pid/sid → 404 | ✅ | 浏览器建「视觉走查项目」→ 卡片 1 = `GET /api/projects` 1；`bob GET /projects/<pid>`、`/files`、`/docs`、`/sessions/<sid>`、`POST /sessions{projectId}` 全 **404**；pytest 覆盖 |
| A3 | 项目内建会话→提问→流式+轨迹→刷新历史在；`sessions.project_id` 落库；出现在该项目会话列表 | ✅ | 浏览器发「用一句话介绍你自己」→ URL 变 `/chat/s_A557480C9C`、轨迹卡「1 条」；accept A8 核 PG `project_id`；探针 kill -9 重启后历史/项目仍在 |
| A4 | 存为文档→docs 列出→可编辑保存→真实落盘 | ✅ | 浏览器「存为文档」→ 按钮变「已存为文档 · 打开」，`docs/` 列表 + 磁盘 `runtime/users/vprobe/projects/<pid>/docs/未命名会话-….md` |
| A5 | 路径穿越 400/403；文件树只含本项目 | ✅ | `?path=../../etc/passwd` → 400 `PATH_INVALID`；`/etc/passwd`、`C:\…` 同样 400；符号链接越界 → 403 `PATH_FORBIDDEN`（pytest）；树里只有 AGENTS.md/docs |
| A6 | 设置页技能/MCP 可用；非 `WRITE_USER_IDS` 写 → 403 | ✅ | `alice PATCH /api/skills/calculator → 200`；`vprobe → 403`；`/settings` 三 tab 渲染，`canWrite=false` 时写按钮禁用 |
| A7 | `/api/apps*` 404；`/openapi/v1/apps*` 404；`/openapi/v1/mcp-servers`+probe 200；openapi 会话带 projectId | ✅ | curl：`/api/apps` 404、`/api/apps/demo` 404、`/openapi/v1/apps` 404；`/openapi/v1/mcp-servers` 200（含 guanlang-kb 8 工具）；`openapi_accept` O2/O3 通过 |
| A8 | 回归全绿 | 🟡 | pytest/tsc/build/identity/format/desktop/探针/accept/openapi/gateway/真模型 全绿；`e2e` **26/27**（唯一失败见 §5-4，上游 KB） |
| A9 | 人工 1 步 | 📝 | 已写 `35_m1_manual_verify.md` §6（7 步，含截图位置），未代跑 |

---

## 5. ../04_ui_ux_design.md §7 走查读数（浏览器实测，1600/1200/1199/700 设宽后重载）

| # | 读数 |
|---|---|
| V1 | `/projects`、chat、docs、files、settings 五个页面 `innerText` 对「业务系统/Demo/Pi 智能体基座/控制台」0 命中；`select` 数 = 1 且为项目选择器；`dist` 产物同样 0 命中 |
| V2 | 1600 → `aside.width=248`；1199 → `200`；700 → 关闭态 `left=-260`（`position:fixed`、`z-index:40`、`transform:translateX(-100%)`）→ 点「展开侧栏」`left=0` 且 `.scrim` 在顶层（`elementFromPoint` 命中 `.scrim`）→ 点遮罩 `nav-open` 移除、抽屉回 `-260` |
| V3 | `/?uid=vprobe` → 落 `/projects`；`location.search` 为空；`sessionStorage['murre.uid']='vprobe'`；侧栏「当前用户：vprobe」；无 `Notice` |
| V4 | 清空 storage 开 `/` → `Notice`「未带身份 / 在地址栏附带 ?uid=… 进入」；`main` 非空（含「需要先带身份进入」空态）；`sessionStorage` 为 null |
| V5 | `/?uid=../etc` → `Notice`「地址栏 uid 非法 / 「../etc」不是合法用户标识…」；storage 清空；不发带身份请求 |
| V6 | 卡片数 1 = `GET /api/projects` 1 条（「视觉走查项目」）；下拉选项「全部项目 \| 视觉走查项目」 |
| V7 | 1200 宽：轨迹卡收起 `40px @ x=1132`（消息卡右缘 1118），展开后 `340px @ x=832`；1199 宽：轨迹卡 `y=743`（消息卡 `y=135`），宽 943 全宽在下方 |
| V8 | 「存为文档」→ 按钮「已存为文档 · 打开」；docs 列表出现；`GET` 200 且含回答原文 |
| V9 | 编辑后切文档 → `confirm('有未保存的修改，确定离开？')` 触发；确认离开后磁盘仍是旧内容（API 读回 `# B 已保存`）；保存后徽标「已保存」且内容落盘 |
| V10 | `?path=../../etc/passwd` → 「路径非法 / 只能读取当前项目目录内的文件」；猜 alice 的 pid → 「项目不存在 / 它可能已被删除，或不属于当前用户」 |

---

## 6. 与 ../01_product_framework.md / ../04_ui_ux_design.md 的偏差（4 处，均为口径细化）

| # | 偏差 | 原因 / 处理 |
|---|---|---|
| 1 | `health` 身份**可选**（不带头 200 且 `canWrite=false`），../02_architecture.md 说 gateway 下 `/api/*` 都要 `X-User-Id` | health 是存活探针：`dev.sh` / `e2e.sh` / 监控的 curl 不带身份。若强制 401，gateway 形态下去程就绪检测永远失败（阶段一实测踩到）。前端仍每请求带头，`canWrite` 语义不变 |
| 2 | 审计 JSONL 键名**保留 `appId`**（值已换成 projectId），未改名 `projectId` | ../02_architecture.md §6.3 冻结了 11 个字段（测试也按字段集断言），改名要同步改契约文档；本阶段不动 ../02_architecture.md。**决定留到 M2 与 `sessions.app_id` 列一起改**，已记入 §7 |
| 3 | `POST /api/sessions` 不传 `projectId` 时落用户默认项目「未归类」 | ../01_product_framework.md §3.8 的兜底语义；老脚本/手工 curl 不传也能量。默认项目 id 由 uid 派生（`p_`+sha256(uid:default)[:12]），幂等、改名不重建 |
| 4 | `e2e` 27 条里 1 条失败（MCP 工具返回 `isError`） | 上游 `guanlang-kb` 检索后端 ReadTimeout，见下 |

---

## 7. 未过项与遗留

1. **未过（非本仓问题）**：`e2e` 断言「MCP 调用有返回且不是 error」失败。证据链：浏览器/脚本侧 `mcp_call_finished` 收到
   `{"server":"guanlang-kb","tool":"kb_search","isError":true,"durationMs":30057,"outputText":"知识库检索失败（ReadTimeout）"}`；
   直连 MCP 复现：`initialize`/`tools/list` 0.03s 正常，`tools/call kb_search` **30.075s** 后返回同一 `isError`。本仓代码只负责转发。
   待 KB 服务恢复后 `bash scripts/e2e.sh` 即 27/27（无需改代码）。
2. **`apps/` 已删除**：`apps/demo`、`apps/qingpu`（含 AGENTS.md/app.yaml）连同样例业务系统配置一并下线；`runtime/` 无 apps 残留；
   `Settings.apps_dir` / `PI_APPS_DIR` 已移除。`README.md` 仍有一句「业务系统」描述（品牌文档归交付方，未改）。
3. **`sessions.app_id` / `tenant_id` 列保留不写**（../01_product_framework.md §3.4）：老库 PG 仍有 `default 'demo'`，新写入不给值；M2 drop。
4. **SQLite 老库 `project_id` 可空**：SQLite 不支持给已有列加 NOT NULL；新库 DDL 是 NOT NULL，PG 老库已 `set not null` + 外键。应用层写入一律给值。
5. **`/openapi/v1` 审计键名 `appId`**：留 M2（见 §6-2）。
6. **P1 未做**：终端/编程执行、代码文件编辑、文件下载、文档导出、`/projects/:pid/terminal` 路由（访问落 404 页）。
7. **历史会话归属**：PG 老库的既有会话被迁移到各自用户的「未归类」项目（幂等回填），前端首次进入即可见。
8. **e2e 依赖上游**：MCP 断言依赖 `guanlang-kb`（`runtime/mcp.json`）；KB 不健康时 e2e 必失败 1 条，这是设计上的外部依赖。

---

## 8. 运行态（当前正在跑）

```
bash scripts/dev.sh   # AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32
```

| 项 | 值 |
|---|---|
| 后端 / 前端 | `http://127.0.0.1:8000` / `http://127.0.0.1:5173` |
| health | `status=ok`、`driver=live`、模型 `babelark/deepseek-v4-1-flash-261017`（来源 dotenv）、`auth={mode:gateway,hmac:false,schema:agent_demo,canWrite:<按uid>}` |
| 端口来源 | `.dev-logs/endpoints.env` |
| 带 `X-User-Id: alice` | `GET /api/sessions` → 200；`GET /api/projects` → 200（1 个「未归类」） |
| 不带身份 | `/api/sessions` → 401；`/api/health` → 200 |

进入步骤：`http://127.0.0.1:5173/?uid=alice` → `/projects` → 新建项目 → 项目内「会话 / 文档 / 文件」→ 左下「设置」管技能与 MCP（写权限仅 alice/bob）。
