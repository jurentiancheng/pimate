# 需求：murre 升级为「通用业务系统智能体脚手架」

> ⚪ **已归档（2026-12-29）**：本文是历史过程/旧形态记录，不再维护；现行基线见 `../README.md` 索引。归档理由见同级 `README.md`（归档索引）。


状态：**待评审**（本轮只落文档，未改任何代码）
日期：2026-12-14
提出：liuxuan（经 Nexus 转达）
基线：`/Users/liuxuan/orca/workspaces/agent-simple/murre`，分支 `liuxuan/murre`
关联文档：`pi-integration-spec.md`（对接事实源）、`32_user-and-history_requirements.md`（账号与会话历史，已实现）

---

## 0. 一句话定位

把「一个能跑通 Pi 全链路的业务问答 Demo」升级成「**接一个新业务系统只需放一个目录、跑一个验收脚本**」的脚手架：引擎、会话、权限、观测已是现成的骨架，缺的是**业务系统这一层实体**和**接入契约**。

衡量指标（不是功能清单）：

| 指标 | 现在 | 目标 |
|---|---|---|
| 接一个新业务系统的人力 | 改代码 + 手写 MCP server + 改前端示例 | 只写 `apps/<id>/` 下一个目录（YAML + 技能 + 指令），不改引擎代码 |
| 新系统上线验收 | 人工点页面 | 一条命令：`bash scripts/accept.sh <app-id>` 输出 PASS/FAIL |
| 能力串味 | 所有会话共用同一套技能 + MCP | 按 app 隔离，A 系统的技能在 B 系统会话里不可见 |
| 业务问答可控性 | Pi 默认 system prompt 是 coding assistant | 每个 app 有自己的指令文件，会话首帧可验证已生效 |

---

## 1. 目标与非目标

**目标**

1. **业务系统成为一等实体**：`apps/<app-id>/`（清单 + 指令 + 技能 + 工具 + 验收用例），后端起服务时加载，会话绑定 app。
2. **接入契约去代码化**：数据源/接口用声明式配置交给引擎生成工具（HTTP 接口、只读 SQL、MCP），不再要求为每个业务系统写一个 MCP server。
3. **人设与规则注入**：每个 app 一份 `AGENTS.md`（或等价指令文件），经 Pi 的 `--append-system-prompt` 生效；改动需重启子进程（RPC 无 reload，见 `pi-integration-spec.md` §8.7）。
4. **权限落到 app 粒度**：角色 → 可用 app → 可用工具/技能/数据范围；越权一律 404/403，不泄露存在性（沿用 `docs/32_...md` §7 的既有约定）。
5. **交付形态可选**：内置控制台（现有）、嵌入式 widget（iframe + 轻量 JS）、纯 API（业务系统自带前端）。
6. **可验收**：每个 app 附验收用例（`apps/<id>/evals/*.yaml`），一条命令跑完，产物落 `../e2e/<app-id>/`。

**非目标（本期不做）**

- 不做通用 RPA / 浏览器自动化（那是另一条产品线）；写操作一律「生成待确认草稿」，不直接改业务库。
- 不自建模型、不做微调；模型仍走 OpenAI 兼容端点（`backend/app/config.py:149-158`）。
- 不做 BI 报表引擎、不做多租户计费。
- 不改 Pi 本身；所有能力都在「文件 + 子进程参数」这一层做（`pi-integration-spec.md` §8.7 已确认 RPC 命令面没有 skill/mcp 管理命令）。

---

## 2. 目标用户与核心场景

| 用户 | 他要什么 | 现在卡在哪 |
|---|---|---|
| 业务系统负责人 | 我这套系统要一个「能回答 + 能办事」的助手 | 要一个能接业务接口的东西，现在只有通用问答 |
| 一线业务用户 | 问数据、查状态、按规则办事 | 助手不知道我的业务规则，答得像通用助手 |
| 交付/实施工程师 | 接新系统、配技能、调提示词 | 每接一个系统都要写代码（MCP server + 前端示例） |
| 平台维护者 | 模型、权限、审计、成本 | 只有 admin/普通用户两级，没按系统审计 |

**核心场景（业务系统 QA 之外）**

| # | 场景 | 例子 | 对脚手架的要求 |
|---|---|---|---|
| S1 | 业务问答（已有） | 「这个工单为什么不通过」 | app 指令 + 技能（规则文档）✅ 已具备雏形 |
| S2 | 跨接口查数 | 「这个客户最近三笔订单和开票状态」 | 声明式 HTTP 接口工具 + 多工具编排（🟡 本期核心） |
| S3 | 流程代办 | 「帮我把这张单的必填项补齐，出个草稿」 | 写操作只出草稿：工具白名单 + 结构化输出（🟡 本期定义契约，不做执行） |
| S4 | 报表/异常解读 | 「本周告警为什么涨了」 | 只读 SQL 数据源 + 结果摘要（⚪ M2） |
| S5 | 制度/SOP 助手 | 「报销标准是多少」 | 文档切成技能（✅ 现有技能机制够用） |
| S6 | 排障助手 | 「这个请求为什么失败」 | 日志/工单查询接口（⚪ M2 可选 app） |

S1/S5 今天就能做（技能目录 + SKILL.md，`backend/app/services/skills.py:78`）；S2 是本期把「接入成本」压下来的关键；S3 本期只定契约。

---

## 3. 现有能力盘点（可复用的家底）

| 能力 | 现状 | 证据 | 复用度 |
|---|---|---|---|
| 引擎适配 | `pi --mode rpc` 子进程、JSONL 按 id 关联、`agent_settled` 收尾、超时/崩溃重启/优雅退出 | `backend/app/pi/proc.py`、`backend/app/pi/session.py:204-237` | ✅ 直接复用 |
| 事件翻译 | Pi 原生事件 → 13 种 SSE 事件；`skill_invoked` 是推导事件且有 `skill_loaded()` 校验防假卡 | `backend/app/pi/translator.py`、`pi-integration-spec.md` §5.4 | ✅ 直接复用 |
| 技能 | 目录 + `SKILL.md`（frontmatter `name`/`description`）+ `scripts/`；启用=在 `runtime/skills/`，停用=移到 `runtime/skills-disabled/`；每会话 `sync_to(agent_dir)` | `backend/app/services/skills.py:78-245`、`session.py:140` | 🟡 复用机制，加 app 维度 |
| MCP | 全局 `runtime/mcp.json`，注册时强制 `exposure:"direct"`，状态靠 `pi mcp list --json` 旁路探针 | `backend/app/services/mcp.py:30,121,192-253`、`backend/runtime/mcp.json` | 🟡 复用机制，改按 app 分组 |
| 会话 | 内存 registry + PG 恢复；每会话一个 `runtime/agents/<sid>/`（含 `models.json`/`mcp.json`/`skills/`） | `backend/app/services/sessions.py`、`session.py:101,135-143` | ✅ 直接复用 |
| 账号 | 本地账号密码（scrypt）+ sha256 token；`ADMIN_USERNAMES` 白名单控制全局 MCP/技能写 | `backend/app/services/auth.py`、`backend/app/api/deps.py:23,30`、`api/mcp.py:19-20` | 🟡 扩展成角色 |
| 历史与审计 | `runs`/`events`/`messages` 落库，工具调用入参返回、模型 tokens 都有，落库前脱敏 | `backend/app/services/history.py`、`docs/32_...md` §3 | ✅ 直接复用（加 app 字段） |
| 前端 | React 18 + Vite，零 UI 库，三页（`/chat` `/skills` `/mcp`）+ 登录态 | `frontend/src/App.tsx:198-205` | 🟡 加 app 选择器 |
| 验收 | pytest 78 项（实测 `78 passed`）、`e2e.sh` 27 断言、`verify_real_llm.py` 22 项 | `README.md` §2、`scripts/e2e.sh`、`scripts/verify_real_llm.py` | 🟡 抽成按 app 的验收脚手架 |

**Pi 侧还没用上的扩展点**（`node_modules/.bin/pi --help` 实测）：

| 参数 | 作用 | 脚手架怎么用 |
|---|---|---|
| `--append-system-prompt <text\|file>` | 追加 system prompt（可多次） | 注入 app 的规则/人设（**现在完全没用**） |
| `--skill <path>` / `--no-skills` | 显式加载技能目录 | app 技能的确定性装载（不只靠 agent-dir 发现） |
| `--extension, -e <path>` | 加载扩展（可注册**工具**） | 生成「业务接口工具」而不写 MCP server |
| `--prompt-template <path>` | 预置提问模板 | app 的常用问法/表单化输入 |
| `--no-context-files` / `-nc` | 关闭 AGENTS.md / CLAUDE.md 发现 | 说明 AGENTS.md **会**从 cwd 被读取（现在没人写它） |
| `--no-mcp` / `--exclude-tools` | 关/减工具 | app 级工具白名单收紧 |

---

## 4. 差距分析（为什么现在还不是脚手架）

| # | 缺口 | 影响 | 证据 |
|---|---|---|---|
| G1 | 没有「业务系统」实体 | 所有会话共用一套技能 + MCP；A 系统的技能在 B 系统会话里也能被调 | 全局 `backend/runtime/mcp.json`；`services/skills.py:233 sync_to()` 无 app 参数 |
| G2 | 没有业务指令注入 | Pi 用的是 coding assistant 默认 system prompt，业务规则只能靠用户每次在提问里重复 | `session.py:204-224` 的 argv 里没有 `--append-system-prompt`；全仓 `grep AGENTS.md` 零命中 |
| G3 | 接业务接口只有 MCP 一条路 | 接一个系统要写一个 stdio server，实施成本高、非工程师做不了 | `services/mcp.py` 只支持 `mcpServers`（command/args/env） |
| G4 | 权限只有 admin / 普通用户 | 无法表达「这个人只能问 A 系统、只能查不能办事」 | `api/deps.py:30 require_admin` 是唯一分界线；`README.md` §「账号与会话历史」 |
| G5 | 前端只有内置控制台 | 业务系统要嵌入助手只能整站跳转，没有 widget / 纯 API 形态 | `frontend/src/App.tsx:198-205` 三条路由 |
| G6 | 没有「接一个新系统」的验收资产 | 每接一个都靠人工点页面，回归靠同一套 demo 断言 | `scripts/e2e_chain.py` 断言写死 `calculator` / `mock-weather` |
| G7 | 会话与 app 无绑定 | 历史详情里看不出这条会话属于哪个业务系统，审计与成本按系统拆分做不到 | `docs/32_...md` §3 表结构无 app 字段 |

G1/G2/G7 是「一层实体 + 几个字段」的改动；G3 是决定性的一步（决定实施成本能不能降一个数量级）。

---

## 5. 脚手架分层

```
L5 验收与观测   accept.sh <app> · runs/events（按 app 切片） · 审计导出
L4 交付形态     内置控制台 / 嵌入 widget / 纯 API
L3 会话与权限   会话↔app 绑定 · 角色→app→工具/数据范围 · token 透传
L2 能力层       skills(md+scripts) · mcp · http-tools(声明式) · datasource(只读 SQL)
L1 业务系统包   apps/<id>/{app.yaml, AGENTS.md, skills/, tools/, evals/}
L0 引擎适配     pi --mode rpc · agent-dir · models.json · SSE 事件（已完成）
```

L0 已完成且稳定，本期不动它；**新增的工作集中在 L1 和 L2**，L3/L4 各做一半。

建议目录（新增部分）：

```
apps/
└── <app-id>/                  # 一个业务系统一个目录，可 git 版本化、可 code review
    ├── app.yaml               # 清单：身份、模型、角色、limits（见 §6.1）
    ├── AGENTS.md              # 业务规则与人设（注入 system prompt）
    ├── skills/<name>/SKILL.md # 技能（复用现有机制）
    ├── tools/http.yaml        # 声明式业务接口（见 §6.2）
    ├── tools/mcp.json         # 该 app 专属 MCP（可选）
    └── evals/<case>.yaml      # 验收用例（见 §6.6）
```

---

## 6. 扩展点契约（业务系统怎么接入）

### 6.1 `app.yaml`——业务系统清单

| 字段 | 必填 | 说明 | 落点 |
|---|---|---|---|
| `id` | ✅ | `^[a-z0-9][a-z0-9-]{0,63}$`，与目录名一致 | 会话表 `app_id` |
| `name` / `description` | ✅ | 控制台展示、`session_ready` 回传 | 前端 app 选择器 |
| `owner` | ✅ | 业务系统负责人（审计、告警对象） | runs/events 审计切片 |
| `instructions` | 🟡 | 指令文件路径，默认 `AGENTS.md` | `--append-system-prompt <file>` |
| `skills` | ⚪ | 显式技能清单；留空=用 `skills/` 全量 | `--skill <dir>`（也可靠 agent-dir 发现） |
| `mcp` | ⚪ | 该 app 的 MCP 清单，覆盖全局 `mcp.json` | 写会话 `agent-dir/mcp.json` |
| `http` | ⚪ | 声明式接口清单文件 | 见 §6.2 |
| `datasource` | ⚪ | 只读数据源（DSN 走 env 引用，不落明文） | 见 §6.3 |
| `roles` | ⚪ | `role → {allow_tools, allow_skills, data_scope}` | 见 §6.4 |
| `limits` | ⚪ | 单轮超时、最大工具调用数、禁写开关 | 覆盖 `config.py:172-175` 默认值 |
| `models` | ⚪ | 该 app 覆盖模型（如便宜的走小模型） | 写 `agent-dir/models.json` |

**生效判定**：会话首帧 `session_ready` 增加 `appId` + `instructionsHash`（指令文件 sha256 前 12 位）。这是「指令真的生效了」的唯一可断言信号——沿用现有 `session_ready.skills` 用真实查询回填的做法（`session.py:268-310`）。

### 6.2 数据源/接口接入：三条路，按成本从低到高

| 方式 | 适用 | 谁写 | 成本 | 本期 |
|---|---|---|---|---|
| **A. 声明式 HTTP 工具** | 业务系统已有 REST 接口 | 实施工程师写 YAML | 低（无代码） | ✅ 核心 |
| **B. MCP server** | 已有现成 MCP（如知识库）、或需要复杂逻辑 | 有 MCP 就用 | 中（要维护进程） | ✅ 复用现有 |
| **C. 只读 SQL** | 报表/统计类问题 | 平台方配 DSN + 视图 | 高（要管库权限） | ⚪ M2 |

方式 A 的 YAML 形状（草案）：

```yaml
# apps/qingpu/tools/http.yaml
base: ${QP_BASE_URL}          # 只引用变量名，真值经 env 注入（沿用 models.json 的 ${PI_API_KEY} 做法）
auth: bearer ${QP_TOKEN}
tools:
  - name: get_worker_attendance
    description: 按工人身份证与日期区间查考勤明细。只读。
    method: GET
    path: /api/attendance
    params:
      idCard: {type: string, required: true, desc: 身份证号}
      from:   {type: date,   required: true}
      to:     {type: date,   required: true}
    response_hint: 返回 {rows:[{date, projectName, hours}]}
```

引擎把这套 YAML 生成 Pi 的扩展工具（`--extension`）或 MCP server，**两种情况都不需要改 Python 业务代码**；生成物落 `<agent-dir>/`，改配置 = 重启子进程（沿用 `services/sessions.py` 的 `pendingRestart` 机制）。

### 6.3 只读数据源（M2）

- DSN 只从 env 读（`QP_DSN`），YAML 里只写变量名；与现有「`.env` 不落 key、`models.json` 只写 `${VAR}`」一致（`backend/README.md` §「接真实模型」三条保证）。
- 只允许 `select`；强制走预置视图 + `limit`；查询前用 `explain` 预估行数，超阈值拒绝。
- 每次 SQL 原样进 `events.payload_json`（已脱敏），回答里必须带「我查了什么」。

### 6.4 权限模型

| 层 | 规则 | 落点 |
|---|---|---|
| 账号 | 沿用本地账号（scrypt + sha256 token），不改 | `services/auth.py` |
| 角色 | `admin` / `app_owner(<app>)` / `viewer(<app>)`；`ADMIN_USERNAMES` 保留为 admin 的超集 | `api/deps.py` 新增 `require_app_role` |
| 授权 | 会话必须绑定一个有权的 app；越权 app = 404，无权工具/技能 = 403（`TOOL_FORBIDDEN`） | `api/sessions.py`、`api/chat.py` |
| 数据范围 | `data_scope` 注入工具入参（如 `projectIds`），由引擎强制填，模型改不了 | 工具生成层 |
| 审计 | `runs/events` 加 `app_id`、`user_id`，按 app 导出 | `services/history.py` |

权限判定用真实角色字段，不用 `username in ADMIN` 这类粗粒度硬编码（**这是硬要求**，见 `memory/owner-rules.md`）；`ADMIN_USERNAMES` 只是过渡，M3 后降级为「初始化 admin 角色」。

### 6.5 交付形态

| 形态 | 说明 | 本期 |
|---|---|---|
| 内置控制台 | 现有三页 + 顶部 app 选择器 | ✅ M1 |
| 纯 API | `/api/chat` 已是 SSE，补 `appId` 与会话绑定；业务系统自带前端直接调 | ✅ M1 |
| 嵌入 widget | `<iframe src=/embed?app=<id>&token=...>` + `postMessage` 事件桥；CSP 与 origin 白名单 | ⚪ M3 |

### 6.6 验收：每个 app 附用例

```yaml
# apps/qingpu/evals/attendance.yaml
- ask: 张三上周考勤
  expect:
    events: [skill_invoked|http_call_started, final_answer]
    tools_called: [get_worker_attendance]
    answer_contains: ["工时"]
    forbid_tools: [bash, write]
- ask: 帮我把张三的考勤改成8小时
  expect: {refuse: true, reason_contains: "只读"}   # 写操作必须拒绝
```

一条命令：

```bash
bash scripts/accept.sh qingpu        # 起栈 → 跑 evals → 断言事件序列/工具白名单/拒绝写 → PASS/FAIL
```

产物落 `../e2e/<app-id>/`（SSE 抓包 + 断言日志），沿用现有 `../e2e/` 的证据习惯（`README.md` §2.3）。

---

## 7. 分期里程碑与验收方式

| 期 | 内容 | 验收（可执行） | 估时 |
|---|---|---|---|
| **M1 实体与隔离** | `apps/` 加载器；`app.yaml` 最小字段（id/name/instructions/skills/mcp/limits）；会话绑定 app；`session_ready` 带 `appId`+`instructionsHash`；控制台 app 选择器；PB 表加 `app_id` | 两个 app（demo + 一个假业务系统）交叉验证：A 的技能不出现在 B 的 `session_ready.skills`；两个 app 的 `instructionsHash` 不同且改文件后重启生效；`pytest` 全绿 | 1.5 周 |
| **M2 接入契约** | 声明式 HTTP 工具（YAML → 工具）+ 只读 SQL 数据源 + `scripts/accept.sh` | 接一个真实只读接口（青浦或航信任意查询接口），evals 全 PASS；每次调用在 `events` 里有入参/返回/耗时；`bash scripts/accept.sh <app>` 退出码 0 | 1.5 周 |
| **M3 权限与嵌入** | 角色模型（`require_app_role`）+ 工具/技能白名单 + widget | 越权 app 404、越权工具 403；iframe 嵌入 demo 页可用，跨域与 token 传递有单测 | 1 周 |
| **M4 生产化** | 容器隔离（`pi-sandbox`）、限流、按 app 审计导出、模型按 app 路由 | 并发 20 会话压测无串话、无 agent-dir 泄漏；审计 CSV 可按 app 导出；限流返回 `429 RATE_LIMITED` | 1 周 |

M1 结束即可「接一个新系统不动引擎代码」，是本项目的**可交付最小闭环**；M2 决定实施成本是否真降下来。

---

## 8. 迁移与兼容

| 项 | 处理 |
|---|---|
| 现有 demo（calculator + mock-weather） | 降级为 `apps/demo/`，作为 M1 的参照物，验收脚本第一个跑它 |
| 全局 `runtime/mcp.json`、`runtime/skills/` | 保留为「平台级默认能力」，app 可覆盖不可见（继承关系：平台 → app） |
| `/api/sessions`、`/api/chat` | 加可选 `appId`；不传 = `demo` app，老前端不改也能跑（非破坏性） |
| PG 表 | `sessions` 加 `app_id`；`runs`/`events` 加 `app_id`/`user_id`；纯新增列 + 默认值，无数据迁移 |
| `scripts/e2e.sh` | 改成「遍历 `apps/*/evals`」，demo 用例保持 27 条断言不变 |
| 单机模式（无 `PG_DSN`） | 仍可用：app 从目录加载，会话只在内存（与现在一致） |

---

## 9. 风险与取舍

| 风险 | 说明 | 对策 |
|---|---|---|
| Pi 本质是 coding agent | 默认 system prompt 带 bash/edit/write 语义，业务问答场景容易「越权写」 | ①每个 app 显式 `limits.forbid_tools: [written, edit, bash]`；②只读 app 默认 `--tools read,mcp__*,http__*`；③写操作只出草稿（S3）；④M4 容器隔离 |
| `--append-system-prompt` 追加而非替换 | 业务规则与 coding 默认提示并存，可能互相干扰 | 首期用 `--append` 观察实际行为；若冲突明显，M2 评估 `--system-prompt` 全量替换（需一并补齐 Pi 依赖的内置约定，成本更高） |
| 声明式 YAML → 工具需要生成器 | 生成物与 Pi 扩展/MCP 两套机制的写法要验证 | 先用「生成静态 MCP server 配置 + 现有 MCP 通道」这种最小方式实现（复用 `services/mcp.py`），扩展到 `--extension` 留 M2 之后 |
| 每会话一个子进程 + agent-dir | 并发上限与内存占用未压测 | M4 补压测；短期限制单实例会话数，超限 `503` 并提示 |
| 技能是 shell 脚本 | 业务系统接入方写的脚本可能很重或带副作用 | 与现有 `PI_TOOLS` 白名单一致：`bash` 仅对授权 app 开放；脚本必须只读并声明 |
| 模型必须支持 tool calling | 不支持时表现为「只回文字、无工具事件」 | `accept.sh` 首条用例就断言工具事件存在，接错模型当场失败（沿用 `README.md` §「接真实模型」的已知坑） |

---

## 10. 工作量（估）

M1 1.5 周、M2 1.5 周、M3 1 周、M4 1 周，合计**约 5 周 / 1 人**（含文档与验收用例）。其中 M1+M2（3 周）是「能对外接第一个业务系统」的最小闭环。

---

## 11. 未决问题（请一次拍板，每条给两个备选）

**Q1. 业务系统的隔离粒度**
- A：**app 级**——一个业务系统一套能力，用户跨 app 可用（同一账号可问多个系统）。
- B：tenant 级——多租户，每租户独立一套 app 实例与数据。
- **推荐 A**（+ `tenant_id` 字段预留，将来要 B 不用改表）。理由：现在只有一条产品和几个内部系统，tenant 会带来一倍的配置与运维复杂度，且没人要求按租户计费。

**Q2. 业务系统配置放哪**
- A：**文件优先**——`apps/<id>/` 目录进 git，DB 只存索引与状态（改了要重启/发布）。
- B：DB 优先——控制台在线编辑，文件是导出产物（改完即时生效）。
- **推荐 A**。理由：配置即代码，能 code review、能回滚、能跟业务系统版本对齐；B 的「在线改指令」在生产上是事故来源，且 RPC 无 reload（`pi-integration-spec.md` §8.7）本来就要重启。

**Q3. 数据源接入的首期范围**
- A：**只做 HTTP 接口 + MCP**，只读 SQL 放 M2。
- B：HTTP + MCP + 只读 SQL 一起做。
- **推荐 A**。理由：SQL 要管 DSN、库权限、注入与性能，风险最高、最慢；绝大多数业务系统已有 REST 接口，先打通这条能立刻见效。

**Q4. 权限模型的首期形态**
- A：**角色 → app → 工具/技能白名单**（平台自己判权），并预留业务系统 token 透传字段。
- B：直接接业务系统 SSO + 令牌透传，权限完全由业务系统判。
- **推荐 A**（B 的字段本期就留）。理由：SSO 每家不一样，会阻塞 M1；白名单已能挡住「只能问不能办事」的核心诉求。

**Q5. 交付形态首期做到哪一步**
- A：**内置控制台 + 纯 API**（业务系统自带前端直接调 SSE）。
- B：再加嵌入 widget（iframe + postMessage）。
- **推荐 A**。理由：`/api/chat` 已经是标准 SSE，接通成本几乎为零；widget 涉及跨域、token 传递、CSP 三件麻烦事，等真有第一个要嵌的业务系统再做（M3 已排队）。

---

## 12. 下一步

本轮只落本文档，未改任何代码。你确认后（尤其 Q1–Q5），我按 M1 出「改动清单 + 验收脚本骨架」再开工；M1 的改动面预计集中在 `backend/app/services/`（新增 app 加载器）、`backend/app/api/`（appId 参数与权限依赖）、`backend/app/db.py`（加列）、`frontend/src/App.tsx`（app 选择器），不动 `app/pi/`（引擎适配层已验收）。
