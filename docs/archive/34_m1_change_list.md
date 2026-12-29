# M1 改动清单与验收脚本骨架（murre 脚手架化）

> ⚪ **已归档（2026-12-29）**：本文是历史过程/旧形态记录，不再维护；现行基线见 `../README.md` 索引。归档理由见同级 `README.md`（归档索引）。


状态：**待开工**（等 liuxuan 明确说「开始」才动代码；本轮只出清单与骨架）
日期：2026-12-14
前置：`33_scaffold-upgrade_requirements.md`；5 条取舍已拍板（app 级隔离 / 文件优先 / 首期只做 HTTP+MCP / 角色→app→白名单 / 控制台+纯 API）

---

## 0. M1 的边界与完成判据

**一句话**：让「业务系统」成为一等实体——`apps/<id>/` 目录能加载、会话能绑定它、它的指令能进 system prompt、它的技能/MCP 能与会话隔离、控制台能选它。**M1 不改引擎层**（`backend/app/pi/proc.py`、`translator.py` 一行不改）。

完成判据（可机器验证，见 §4）：

1. 两个 app 同时存在时，A 的技能不会出现在 B 的 `session_ready.skills` 里。
2. 每个 app 的指令文件内容变了，重启后 `session_ready.instructionsHash` 随之变化（证明真进了 prompt 参数）。
3. 不传 `appId` 的老请求行为不变（落 `demo`）。
4. `pytest` 全绿（当前基线 `78 passed`）、前端 `typecheck` + `build` 通过。

---

## 1. 改动总览

| 层 | 新增 | 修改 |
|---|---|---|
| 业务系统实体 | `backend/app/services/apps.py`、`backend/app/api/apps.py` | `backend/app/config.py`、`backend/app/main.py` |
| 会话与引擎装配 | — | `backend/app/pi/session.py`、`backend/app/services/sessions.py`、`backend/app/api/sessions.py`、`backend/app/schemas.py` |
| 能力隔离 | — | `backend/app/services/skills.py`、`backend/app/services/mcp.py` |
| 持久化 | — | `backend/app/db.py`、`backend/app/services/history.py` |
| 观测 | — | `backend/app/api/health.py` |
| 前端 | — | `frontend/src/api.ts`、`frontend/src/types.ts`、`frontend/src/App.tsx`、`frontend/src/pages/ChatPage.tsx` |
| 资产与脚本 | `apps/demo/app.yaml`、`apps/demo/AGENTS.md`、`scripts/accept.sh`、`backend/tools/accept_chain.py` | `scripts/e2e.sh`（加一条「跑 accept.sh demo」） |

改动量估计：后端约 420 行新增 / 90 行修改，前端约 120 行，脚本骨架约 150 行。

---

## 2. 后端改动清单（精确到函数）

### 2.1 新增 `backend/app/services/apps.py`（约 160 行）

| 单元 | 内容 | 为什么必须新增 |
|---|---|---|
| `AppSpec`（dataclass） | `id, name, description, owner, instructions_path, instructions_hash, skills: list[str]│None, mcp_path: Path│None, limits: dict, raw: dict` | 现状没有任何「业务系统」对象；会话、技能、MCP、prompt 四处的 app 维度都要挂在这个对象上（`33_scaffold-upgrade_requirements.md` §4 G1/G2） |
| `AppService.__init__(settings)` | 持有 `settings.apps_dir`、内存 `dict[str, AppSpec]` | 装配点与 `SkillService`/`McpService` 同构，便于 `main.py` 注入 |
| `AppService.load()` | 扫 `apps/*/app.yaml`：校验 `id` 正则（`^[a-z0-9][a-z0-9-]{0,63}$`）且与目录名一致；必填 `id/name/description/owner`；`instructions` 文件存在则算 `sha256[:12]`；`skills` 缺省 `None`（=继承平台）；单条非法只记 warning 并跳过，不阻断启动 | 「文件优先」决策的落地：加载即校验，坏配置不能拖垮服务 |
| `AppService.get(app_id)` | 找不到抛 `ApiError("APP_NOT_FOUND", ...)`（404） | 越权与不存在同码，沿用 `services/sessions.py:71-78` 的既有约定 |
| `AppService.list_public()` | `[{id,name,description,owner,instructionsHash,skills,mcp}]` | 控制台选择器 + 验收脚本读取（断言 A） |

依赖：`PyYAML` 已在 `backend/requirements.txt`（`backend/README.md:9` 已列出），无需新增依赖。

### 2.2 `backend/app/config.py`

| 位置 | 改动 | 为什么 |
|---|---|---|
| `Settings`（`:144-185` 区块） | 加 `apps_dir: Path`（默认 `REPO_ROOT/"apps"`，env `PI_APPS_DIR`）、`default_app_id: str = "demo"`（env `PI_DEFAULT_APP_ID`） | 文件优先的根目录必须可配（测试要指向 `tmp_path`），默认 app 决定老请求落到哪 |
| `ensure_dirs()`（`:254`） | 只 `mkdir` `apps_dir` 本身，**不**创建任何 app 子目录 | 目录是人的资产，程序不该凭空生成业务配置 |
| property 区（`:191` `skills_dir` 旁） | 加 `apps_dir` 的 `PI_APPS_DIR` 解析（与 `skills_dir` 同写法） | 与现有 env 解析风格一致 |

### 2.3 `backend/app/pi/session.py`（只改装配，不改事件逻辑）

| 函数 | 改动 | 为什么 |
|---|---|---|
| `AgentSession.__init__`（`:57-84`） | 加关键字参数 `app: AppSpec │ None = None`；存 `self.app_id`、`self.instructions_hash` | 会话必须知道自己属于哪个 app，`to_public()` 与 `start()` 都要用 |
| `AgentSession.start()`（`:135-143`） | ①若 `app.instructions_path` 存在 → 复制成 `<agent-dir>/AGENTS.md`（保留原文件，agent-dir 是每会话副本，沿用 `models.json`/`mcp.json` 的做法）；②`self.mcp_svc.sync_to(self.agent_dir, app=self.app)`；③`self.skills_svc.sync_to(self.agent_dir, names=self.app.skills if self.app else None)` | 这是 G1（能力串味）与 G2（无业务指令）的落地点；agent-dir 已是「每会话唯一配置目录」，不需要新机制 |
| `AgentSession._argv()`（`:204-224`） | 在 `--agent-dir` 之后追加 `["--append-system-prompt", str(self.agent_dir / "AGENTS.md")]`（仅当文件存在） | `pi --help` 实测有该参数（`--append-system-prompt <text│file>`）；目前 argv 里一条 prompt 相关参数都没有，业务规则只能靠用户重复。选 append 而非 `--system-prompt`：保留 Pi 内置约定，风险更低（`33_scaffold-upgrade_requirements.md` §9） |
| `AgentSession.to_public()`（`:323-347`） | 加 `"appId": self.app_id`、`"instructionsHash": self.instructions_hash` | `session_ready` 首帧就是由 `to_public()` 组装的（`_run_live` 里发），**这是「指令真的生效」唯一的可断言信号**；不加就只能靠人工看回答 |

不给 `--no-context-files`：显式 `--append-system-prompt` 已经够；若将来发现 Pi 自动发现的 AGENTS.md 与 append 叠加导致重复，再补这个开关（列入 §6 观察项）。

### 2.4 `backend/app/services/skills.py`

| 函数 | 改动 | 为什么 |
|---|---|---|
| `sync_to(agent_dir)`（`:233-245`） | 签名改 `sync_to(self, agent_dir, names: list[str] │ None = None)`：`names is None` → 全量（现状）；否则只复制名单内的目录，名单里有但磁盘上没有的技能记 warning 跳过 | 现在是无条件全量复制（`shutil.copytree` 遍历 `skills_dir` 全部）→ A 系统的技能必然出现在 B 系统会话里，隔离无从谈起 |
| `names()`（`:171`） | 不变（平台级清单） | app 清单来自 `app.yaml`，不再另造数据源 |

### 2.5 `backend/app/services/mcp.py`

| 函数 | 改动 | 为什么 |
|---|---|---|
| `sync_to(agent_dir)`（`:183-190`） | 签名改 `sync_to(self, agent_dir, app=None)`：app 声明了 `tools/mcp.json` 就写该文件内容（app 覆盖），否则写全局 `runtime/mcp.json`（现状） | 同上，MCP 现在是全局复制；app 级覆盖是最小改动（不引入 MCP 继承树） |
| `load_config()` / `probe()` | 不变 | 状态查询仍以真实 `pi mcp list --json` 为准，不需要 app 维度 |

### 2.6 `backend/app/services/sessions.py`

| 函数 | 改动 | 为什么 |
|---|---|---|
| `create(...)`（`:37-68`） | 加参数 `app_id: str = settings.default_app_id`；`app = self.apps_svc.get(app_id)`；构造 `AgentSession(..., app=app)`；`insert into sessions (id,user_id,title,app_id,tenant_id)` 落库 | 会话↔app 绑定（G7）；`tenant_id` 现在只写 `null`（决策 1 预留） |
| `__init__`（`:17-29`） | 多注入一个 `apps_svc: AppService` | 依赖注入位置，`main.py` 同步改 |
| `get_for_user(...)`（`:80-105`） | 从 `load_session()` 的行里取 `app_id`（缺省 `default_app_id`），再 `apps_svc.get()` 重建 spec 传给 `AgentSession(..., app=app, resumed=True)` | 进程重启/空闲回收后会话从库恢复，若不还原 app，恢复出来的会话会退回「无 app」= 能力全开，是最危险的静默错误 |

### 2.7 `backend/app/api/apps.py`（新增，约 45 行）

| 端点 | 行为 | 为什么 |
|---|---|---|
| `GET /api/apps` | 返回 `{"items": AppService.list_public()}`，登录可读（`optional_user`） | 控制台选择器、验收脚本断言 A |
| `GET /api/apps/{app_id}` | 单条 + 该 app 的技能/MCP 清单（合并真实状态：`mcp_svc.merge_state`） | 控制台展示「这个系统有哪些能力」；M1 不提供写接口（配置在文件里） |

### 2.8 `backend/app/api/sessions.py`

| 函数 | 改动 | 为什么 |
|---|---|---|
| `create_session`（`:23-28`） | 传 `app_id=payload.appId or settings.default_app_id` | 请求入口，缺省保持非破坏性 |
| `get_session`（`:48-68`） | 库兜底分支补 `"appId": row.get("app_id")` | 关闭状态的历史会话也要能显示属于哪个系统 |
| 其他端点 | 不改 | M1 不判权（M3 才加 `require_app_role`） |

### 2.9 `backend/app/schemas.py`

`SessionCreateRequest`（`:22-24`）加 `appId: str │ None = None`。为什么：非破坏性——老前端不传就是 `demo`（`33_scaffold-upgrade_requirements.md` §8）。

### 2.10 `backend/app/db.py` 与 `backend/app/services/history.py`

| 位置 | 改动 | 为什么 |
|---|---|---|
| `DDL`（`:16-80`）`sessions` 表 | 加 `app_id text not null default 'demo'`、`tenant_id text`（可空）；索引改 `idx_sessions_user on sessions(user_id, app_id, updated_at desc)` | 会话↔app 绑定要能查；`tenant_id` 按决策 1 预留，本期只建列不用 |
| `Database._init_sync()`（`:96-113`） | 在 `create table if not exists` 之后补 `alter table sessions add column if not exists app_id ...`、`... tenant_id ...`（PG 支持 `add column if not exists`） | `create table if not exists` 对已存在的库不会补列；现有库（`agent_demo`）里已有数据，必须幂等迁移 |
| `history.list_sessions`（`:293`）、`_session_row`（`:309`）、`load_session`（`:321`）、`session_detail`（`:345`） | select 增 `app_id`，返回体增 `appId` | 列表页要按系统显示/筛选；`load_session` 的 `app_id` 是 §2.6 恢复逻辑的输入 |
| `RunRecorder`（`:52`）与 `runs`/`events` 表 | **不动** | 审计按 app 切片是 M4 的事；M1 通过 `runs.session_id → sessions.app_id` join 就够，避免本轮扩散 |

### 2.11 `backend/app/main.py`

| 位置 | 改动 | 为什么 |
|---|---|---|
| `create_app()`（`:41-50`） | 新增 `apps_svc = AppService(settings)`，传给 `SessionRegistry` | 装配 |
| `lifespan`（`:52-63`） | `apps_svc.load()`（在 `skills_svc.ensure_builtins()` 之前或之后均可，但必须在 `yield` 前） | 启动即加载，坏配置在启动日志里可见 |
| `app.state`（`:84-89`） | 加 `app.state.apps = apps_svc` | 与现有 `state.skills_svc` 等一致 |
| 路由装配（`:99`） | 加 `apps.router` | 新端点生效 |

### 2.12 `backend/app/api/health.py`

在 `/api/health` 响应里加 `"apps": {"count": N, "ids": [...]}`（`:92` 区块旁）。为什么：验收脚本与排障第一现场都从这里确认「app 真的被加载了」，成本 5 行。

---

## 3. 前端改动清单

| 文件 | 改动 | 为什么 |
|---|---|---|
| `frontend/src/types.ts` | 加 `AppItem`（`id,name,description,owner,instructionsHash,skills,mcp`）；`SessionInfo` 加 `appId?: string`、`instructionsHash?: string` | 类型先行，`typecheck` 才能守住 |
| `frontend/src/api.ts` | 加 `listApps()`；`createSession(payload)`（`:130`）的 payload 类型加 `appId?: string` | 后端新端点/新字段 |
| `frontend/src/App.tsx` | 顶部工具条加 app 下拉（数据来自 `listApps()`，选中值存 `localStorage['murre.appId']`，缺省 `demo`）；侧栏「新建会话」按钮带上当前 app | 控制台形态（决策 5）；切换 app 的语义是「换一个系统的会话」 |
| `frontend/src/pages/ChatPage.tsx` | `openSession()`（`:161-165`）→ `api.createSession({ title: '新会话', appId })`；app 变化时不复用当前会话，直接新建（并在 UI 上提示「已切换到 X 系统」）；会话头部显示 `session.appId` | 会话必须显式属于某系统，禁止一个会话中途换 app（否则历史与审计错乱） |
| `frontend/src/pages/SkillsPage.tsx` / `McpPage.tsx` | 顶部显示「平台级配置」标签，不改行为 | M1 的技能/MCP 写操作仍是平台级（管理员），避免用户误以为在改某个 app |

---

## 4. 验收脚本骨架

### 4.1 入口

```bash
bash scripts/accept.sh <app-id> [--base http://127.0.0.1:8000] [--skip-mutate]
```

- 复用 `scripts/e2e.sh` 的「没起栈就自己拉起来」逻辑（已存在，直接调，不复制）；
- 断言实现放 `backend/tools/accept_chain.py`（纯标准库，和 `scripts/e2e_chain.py` 同风格，可直连 `:8000` 或经前端代理）；
- 产物落 `../e2e/<app-id>/accept-<时间戳>.log`，退出码 0 = PASS。

### 4.2 断言清单（M1 共 8 条，每条对应 §0 的一个判据）

| # | 断言 | 怎么验 | 失败信息 |
|---|---|---|---|
| A1 | 加载器生效 | `GET /api/apps` 的 `items` 里存在 `<app-id>`，且 `instructionsHash` 非空（12 位） | `app <id> 未加载：检查 apps/<id>/app.yaml 的 id 是否与目录名一致` |
| A2 | 服务健康带 app 计数 | `GET /api/health` → `apps.count >= 2`、`apps.ids` 含 `<app-id>` 与 `demo` | 打出实际 `apps` 字段 |
| A3 | 建会话绑定 app | `POST /api/sessions {"appId": "<id>"}` → 201，响应 `appId == <id>`，`instructionsHash == A1 的值` | 打出响应体 |
| A4 | SSE 首帧一致 | `POST /api/chat` 读第一帧 `session_ready`：`appId` / `instructionsHash` 与 A3 相同；`seq == 1` | 打出该帧 data |
| A5 | 能力隔离（**核心**） | 建两个会话（`demo` 与 `<id>`），各自 `GET /api/sessions/<sid>` 的 `skills[].name` 集合 = 该 app `app.yaml` 声明的集合；`demo` 的集合 ≠ `<id>` 的集合（`<id>` 声明 `skills: []` 时断言为空） | 两侧技能名列表并排打出 |
| A6 | 无 appId 不回归 | `POST /api/sessions {}` → `appId == "demo"`，且能正常跑一轮问答（`done` 帧到达） | 打出 `session_ready` 的 appId |
| A7 | 指令真进 prompt（`--skip-mutate` 时跳过） | 往 `apps/<id>/AGENTS.md` 追加一行 `<!-- accept probe -->` → 重启后端（或 `POST /api/sessions/<sid>` 新建会话）→ `instructionsHash` 变化 → 还原文件 → 再新建会话，hash 复原 | 打出前后两个 hash |
| A8 | 库落库 | 有 `PG_DSN` 时：`select app_id from <schema>.sessions where id = '<sid>'` 等于 `<id>`；无库时跳过并打 `SKIP`（单机模式不是失败） | 打出实际库值 |

### 4.3 骨架（示意，不实现）

```bash
# scripts/accept.sh  —— 只写骨架，函数体在 M1 实现
set -euo pipefail
APP_ID="${1:?用法: bash scripts/accept.sh <app-id> [--base URL] [--skip-mutate]}"
bash scripts/e2e.sh --backend-only --ensure-only      # 复用既有起栈逻辑（新增 --ensure-only 开关）
python3 backend/tools/accept_chain.py --app "$APP_ID" --base "${BASE:-http://127.0.0.1:8000}" ${SKIP_MUTATE:+--skip-mutate}
echo "PASS ✅ app=$APP_ID  证据: ../e2e/$APP_ID/"
```

```python
# backend/tools/accept_chain.py  —— 骨架：每条断言一个函数，失败即抛 + 打实测值
CASES = [check_app_loaded, check_health_apps, check_session_bound, check_sse_first_frame,
         check_isolation, check_default_app, check_instructions_hash, check_db_row]
# check_isolation 的唯一难点：两个会话的 skills 集合必须来自各自 app.yaml，
# 而不是「都拿到平台的技能」——断言要写「等于」而不是「包含」。
```

### 4.4 测试计划（M1 交付时必须全绿）

| 层 | 用例 |
|---|---|
| `backend/tests/test_apps.py`（新） | app.yaml 加载与非法配置跳过；id 与目录名不一致被拒；`instructionsHash` 随内容变化；`skills: []` 与缺省 `null` 语义不同 |
| `backend/tests/test_app_isolation.py`（新） | 两个 app 的 `sync_to` 结果互不含；`AgentSession._argv()` 含 `--append-system-prompt`（且在有指令文件时才含）；`to_public()` 带 `appId/instructionsHash`；会话恢复后 `app_id` 不丢 |
| `backend/tests/`（既有 78 项） | 全绿，不改断言 |
| 前端 | `npm --prefix frontend run typecheck` + `build` |
| 端到端 | `bash scripts/accept.sh demo`（无真实模型时走 mock 栈，A1–A6 仍必须 PASS；A7 需重启后端） |

---

## 5. 资产

| 文件 | 内容 |
|---|---|
| `apps/demo/app.yaml` | `id: demo`、`name: 演示系统`、`owner: liuxuan`、`instructions: AGENTS.md`、`skills: null`（继承平台 `runtime/skills`）、`mcp` 缺省（用全局 `runtime/mcp.json`） |
| `apps/demo/AGENTS.md` | 5–8 行：你是「演示系统」的业务助手；可用技能=calculator；回答前先说明依据；不许写文件/执行无关命令 |
| `apps/qingpu/app.yaml`（**示例，不接真实接口**） | `app_id` 只用于 A5 隔离断言：`skills: [calculator]`，其余留空；AGENTS.md 写「只读，禁止任何写操作」 |

M1 的 `apps/qingpu` 只是「第二个 app」的占位，不接真接口（真接口是 M2）；它的存在是为了让隔离断言有对比物。

---

## 6. M1 明确不做（范围挡板）

| 不做 | 归期 | 原因 |
|---|---|---|
| 声明式 HTTP 工具 YAML → Pi 工具 | M2 | 需要生成器 + 真实接口联调，是 M2 的全部内容 |
| 只读 SQL 数据源 | M2 | 决策 3 已明确后置 |
| 角色 / `require_app_role` / 工具白名单判权 | M3 | M1 只记录 `app_id`，不做判定；越权测试也在 M3 |
| 嵌入 widget（iframe + postMessage） | M3 | 决策 5 |
| `tenant_id` 的任何使用（只建列） | 未定 | 决策 1 只要求预留 |
| `runs`/`events` 加 `app_id`（按 app 审计切片） | M4 | join `sessions` 即可，本期不扩散 |
| app 配置热加载（watch 文件自动生效） | 未定 | 与 RPC 无 reload 冲突，改配置重启是唯一干净做法（`pi-integration-spec.md` §8.7） |
| 控制台在线编辑 app.yaml / AGENTS.md | 未定 | 决策 2 是文件优先；在线编辑等于绕开 code review |
| app 级模型覆盖（`models` 字段） | 未定 | M1 只解析不生效，等有成本诉求再做 |
| 容器隔离、限流、审计导出 | M4 | `33_scaffold-upgrade_requirements.md` §7 |

---

## 7. 风险与回滚

| 风险 | 说明 | 对策 |
|---|---|---|
| `--append-system-prompt` 与 Pi 自动发现的 AGENTS.md 重复注入 | agent-dir 是 cwd，Pi 可能自己读 `AGENTS.md`（`--no-context-files` 的存在说明它会读） | M1 先显式 append；若观察到重复（回答里同一句规则出现两遍），补 `--no-context-files` 或改用 `AGENTS.md` 单一通道——两条路都在 `_argv()` 一处可切 |
| 老库迁移 | 已存在的 `agent_demo` schema 有数据，`create table if not exists` 不补列 | `alter table ... add column if not exists` + 默认值 `'demo'`；上线前在 `test_auth_history.py` 的临时 schema 上跑一遍（已有该模式） |
| 会话恢复丢 app | 若 `load_session` 没带 `app_id`，恢复的会话能力全开 | `get_for_user` 缺省回落 `settings.default_app_id` 而不是 `None`；单测覆盖「库里 app_id 为空 → 落 demo」 |
| 技能白名单写错导致「无技能可用」 | `app.yaml` 的 `skills` 名字拼错 → 会话零技能，看起来像模型不会用工具 | `AppService.load()` 加载时校验清单内每个名字在 `skills_dir` 存在，缺的记 warning；`accept.sh` A5 用「等于」断言，拼错当场失败 |
| 前端切换 app 行为误解 | 用户以为切换只换显示 | 切 app 一律新建会话，并在消息区插一条分隔提示（沿用 ChatPage 现有提示样式） |

回滚：M1 全是「加列 + 加参数 + 加目录」，无删除改动；`PI_APPS_DIR` 指向空目录即退化为「只有一个 demo app」，与现状等价。

---

## 8. 实施顺序（建议，便于中途停下评审）

1. `services/apps.py` + `config.py` + `tests/test_apps.py`（不接线，可独立评审）
2. `skills.sync_to` / `mcp.sync_to` 加参数 + 单测
3. `session.py`（`app` 参数、AGENTS.md 复制、`--append-system-prompt`、`to_public`）+ 单测
4. `sessions.py` / `api/sessions.py` / `schemas.py` / `db.py` / `history.py`（绑定与迁移）
5. `api/apps.py` + `main.py` + `health.py` 装配
6. `apps/demo`、`apps/qingpu` 资产
7. `accept.sh` + `accept_chain.py`，跑通 A1–A8
8. 前端选择器与 appId 接线，`typecheck` + `build`
9. 回归：`pytest`、`scripts/e2e.sh`、`verify_real_llm.py`

---

## 9. 开工前置

等你（经 Nexus）回一句「开始」，我按上面 9 步做，每完成一步立刻跑该步的测试（`memory/owner-rules.md`：改一个文件验一个）。在此之前本轮不动任何代码——`git status` 应只有本文件与 `docs/33_...md` 两个新增文档。
