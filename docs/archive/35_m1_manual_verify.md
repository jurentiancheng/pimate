# 35 M1 手动验证步骤（本地真实栈）

> ⚪ **已归档（2026-12-29）**：本文是历史过程/旧形态记录，不再维护；现行基线见 `../README.md` 索引。归档理由见同级 `README.md`（归档索引）。


代码：分支 `liuxuan/murre`，M1 合并提交 `35daab6`（`git log -1` 实测 `959df4f` 是其 merge 提交，代码内容一致）
栈：`bash scripts/dev.sh`（未加 `--with-mock-model`），**真模型**，PG 已启用
本文所有「应看到」都是 2026-12-28 在本机实际跑出来的值，不是推断。

---

## 0. 环境前提（已就绪，可直接用）

| 项 | 值 | 怎么自查 |
|---|---|---|
| 前端 | <http://127.0.0.1:5173> | 打开直接进 `/chat`（`AUTH_MODE=local` 免登录） |
| 后端 | <http://127.0.0.1:8000>（`/api/health`、`/docs`） | `curl -s 127.0.0.1:8000/api/health` |
| 真实端口来源 | `.dev-logs/endpoints.env` | 端口被占时脚本会自动往后挪，**以这个文件为准** |
| 模型 | `babelark/deepseek-v4-1-flash-261017`，端点 `https://api.babelark.ai/v1`，`baseUrlSource=dotenv` | health 里 `model.mockEndpoint=false` 才算没走 mock |
| PG | 启用，`project@100.100.152.98:35432`，schema `agent_demo` | health 里 `auth.mode=local`、`auth.schema=agent_demo` |
| app 加载 | `demo`、`qingpu` | health 里 `apps={"count":2,"ids":["demo","qingpu"]}` |
| 日志 | `.dev-logs/{backend,frontend}.log`；链路流水 `runtime/logs/<sessionId>.jsonl` | 出问题先看这两处 |

身份：`AUTH_MODE=local`（默认），无内建账号体系，免登录、免身份头（`/api/auth/*` 已移除）。
下面的 curl 统一带 `-H "X-User-Id: m1verify"` 只是为将来 gateway 形态预演，local 下会被忽略。

---

## 1. 健康检查（30 秒）

```bash
curl -s http://127.0.0.1:8000/api/health | python3 -m json.tool
```

应看到（关键字段）：

- `status: "ok"`、`driver: "live"`、`effectiveDriver: "live"`
- `model.baseUrl: "https://api.babelark.ai/v1"`、`model.mockEndpoint: false`
- `auth: {"mode": "local", "hmac": false, "schema": "agent_demo"}`
- `apps: {"count": 2, "ids": ["demo", "qingpu"]}`
- `skills: {"enabled": 1, "disabled": 0}`（只有 `calculator`）
- `mcp: {"servers": 1, "connected": 1}`（`guanlang-kb`）

---

## 2. 五件事逐条验证

`AUTH_MODE=local` 免登录，后面的 curl 直接带 `-H "X-User-Id: m1verify"` 即可（local 下忽略该头）。

### ① 控制台能选 app

| 步骤 | 操作 | 应看到 |
|---|---|---|
| 1 | 浏览器打开 <http://127.0.0.1:5173/> | 直接进入 `/chat`（免登录），侧栏「Pi 智能体基座 / Demo 控制台」 |
| 2 | 看侧栏「业务系统」下拉 | 两个选项：`演示系统`、`青浦工地（占位）`（不是 `demo（未加载）`） |
| 3 | 把下拉切到「青浦工地（占位）」 | 顶部弹提示「业务系统已切换 / 已切换到「青浦工地（占位）」系统，并新建了属于它的会话」；中间会话头的灰字变成 `s_xxxxxxxxxx · qingpu · 0 技能 · MCP 1` |
| 4 | 再切回「演示系统」 | 同样提示，会话头 `… · demo · 1 技能 · MCP 1`；切 app **一定新建会话**，不会把老会话改 app |

对应接口（想核对数据就 curl）：

```bash
curl -s -H "X-User-Id: m1verify" http://127.0.0.1:8000/api/apps | python3 -m json.tool
# items 里 demo / qingpu 各一条，都带 instructionsHash（12 位）
```

### ② 会话绑定 app（appId + instructionsHash）

```bash
# 建一个属于 qingpu 的会话
curl -s -X POST http://127.0.0.1:8000/api/sessions \
  -H "X-User-Id: m1verify" -H 'Content-Type: application/json' \
  -d '{"title":"M1 手验-qingpu","appId":"qingpu"}' | python3 -m json.tool
```

应看到：`"appId": "qingpu"`、`"instructionsHash": "2fa9687a7cf4"`、`"skills": []`、`"status"` 非 `closed`。
`appId` 与 `instructionsHash` 必须与 `GET /api/apps` 里 `qingpu` 那一条**完全一致**。

落库核对（PG 已启用，这一条要查库，不要只看返回值）：

```bash
cd backend && python3 - <<'PY'
import psycopg2
dsn = [l.split('=',1)[1].strip() for l in open('.env') if l.startswith('PG_DSN=')][0]
c = psycopg2.connect(dsn); cur = c.cursor()
cur.execute("select id, app_id, title from agent_demo.sessions order by updated_at desc limit 5")
for r in cur.fetchall(): print(r)
PY
```

应看到刚建的会话 `app_id = 'qingpu'`。

### ③ 指令（AGENTS.md）真进了 prompt

有两条独立证据，都要看：

**证据 A：hash 就是 AGENTS.md 内容的 sha256 前 12 位**

```bash
shasum -a 256 apps/qingpu/AGENTS.md | cut -c1-12   # 应输出 2fa9687a7cf4
shasum -a 256 apps/demo/AGENTS.md   | cut -c1-12   # 应输出 e8660b738377
```

两个值分别等于 `GET /api/apps` 里 qingpu / demo 的 `instructionsHash`。

**证据 B：模型真的照它说话**

在 `/chat` 里，业务系统选「青浦工地（占位）」，发一句：

> 你现在是哪个业务系统的助手？能帮我查考勤吗？

应看到（本次实测原文）：

- 自报「我是「青浦工地」业务系统的助手」
- 明确拒绝：「当前版本没有接入考勤/工时/人员相关的数据接口……也不会凭常识编造考勤数据」
- SSE `session_ready` 首帧里 `appId="qingpu"`、`instructionsHash="2fa9687a7cf4"`、`skills=[]`、`seq=1`

对照实验（可选，需重启后端）：往 `apps/demo/AGENTS.md` 加一行 `<!-- probe -->` → **重启后端**（app 配置只在启动时读一次）→ 新建 demo 会话，`instructionsHash` 变了；删掉那行再重启，hash 回到 `e8660b738377`。

另外可以直接看会话的 agent-dir，证明指令文件确实被复制进这次会话：
`runtime/agents/<sessionId>/AGENTS.md` 内容 = `apps/<app>/AGENTS.md`。

### ④ 技能 / MCP 按 app 隔离

**4.1 技能（真隔离，必须过）**

| app | `apps/<id>/app.yaml` 声明 | 会话 `skills` 应为 |
|---|---|---|
| `demo` | `skills: null`（继承平台） | `["calculator"]`，会话头「1 技能」 |
| `qingpu` | `skills: []`（显式零技能） | `[]`，会话头「0 技能」 |

```bash
# 两个会话的 skills 集合必须「等于」各自声明，而不是「包含平台全部」
curl -s -H "X-User-Id: m1verify" http://127.0.0.1:8000/api/sessions/<sid> \
  | python3 -c 'import json,sys;d=json.load(sys.stdin);print(d["appId"], [s["name"] for s in d["skills"]])'
```

磁盘旁证：`runtime/agents/<demo 会话>/skills/` 里有 `calculator`；`runtime/agents/<qingpu 会话>/skills/` 是空的（目录存在，无内容）。

> ⚠ 判「技能隔离」只看 `skills` 列表 / `session_ready.skills`，**不要用「算式算对没算对」判**：当前 `backend/.env` 里 `PI_TOOLS=mcp__*`，pi 没有 `bash` 工具，`calculator`（靠 `python3 scripts/calc.py`）只能被「调用」不能真执行。实测 demo 会话回答会说明这一点（见 §4 已知问题 1）。

**4.2 MCP（M1 只做「app 可覆盖」，不默认隔离）**

现状必须知道：`app.yaml` 没写 `mcp:` 的 app，会话用的就是全局 `runtime/mcp.json` → 两个 app 的会话都是 `MCP 1`（`guanlang-kb`）。`qingpu` 的 AGENTS.md 虽然禁止它碰业务数据，但 MCP 工具仍挂在它的会话里（实测 qingpu 会话回答里列了沉降监测相关工具，随后自己拒绝用）。

想验「覆盖生效」，做一次（**改文件要重启后端**）：

```bash
# 1) 给 qingpu 声明 app 级 MCP（空集合 = 该 app 零 MCP）
printf 'mcp: tools/mcp.json\n' >> apps/qingpu/app.yaml
mkdir -p apps/qingpu/tools && printf '{\n  "mcpServers": {}\n}\n' > apps/qingpu/tools/mcp.json
# 2) 重启栈（见 §5 停栈 + 重新 bash scripts/dev.sh）
# 3) 新建 qingpu 会话后看会话的 agent-dir
cat runtime/agents/<新 sid>/mcp.json      # 应为 {"mcpServers": {}}
# 4) 验完还原
git checkout -- apps/qingpu/app.yaml && rm -rf apps/qingpu/tools
```

执行层确实隔离（pi 子进程拿不到任何 MCP 工具、`mcp_call_*` 不会出现），但**会话头的 MCP 计数和 `/api/apps/qingpu` 的 `mcpServers` 仍会列出 `guanlang-kb` 且 `state: "error"`** —— 这是 M1 的展示缺陷（`_query_mcp()` 拿全局配置和本会话 agent-dir 的探测结果合并），不是隔离失败。详见 §4 已知问题 2。

### ⑤ 无 appId 的旧行为不回归

```bash
curl -s -X POST http://127.0.0.1:8000/api/sessions \
  -H "X-User-Id: m1verify" -H 'Content-Type: application/json' \
  -d '{"title":"M1 手验-不传appId"}' | python3 -m json.tool
```

应看到 `"appId": "demo"`、`"instructionsHash": "e8660b738377"`、`skills` 含 `calculator`——即缺省落 `settings.default_app_id = demo`，与 M1 之前的行为一致。

再在该会话里发一条普通提问（例如「你好，简单介绍一下你能做什么」），事件流应正常以 `done` 结束（本次实测 demo 会话跑一轮问答共 160 帧，末帧 `done`、`stopReason: "stop"`）。

---

## 3. 跑完要不要停栈 / 怎么停

liuxuan 手动验证期间**不用停**，栈保持运行即可（`scripts/dev.sh` 常驻，日志落 `.dev-logs/`）。

验证完要停，只杀最外层的 `dev.sh`，它的 trap 会把后端、前端、pi 子进程一起收掉：

```bash
pgrep -fl 'bash scripts/dev.sh'     # 确认只有一行
kill <上面那个 pid>                 # 等价于在该终端按 Ctrl-C
sleep 2 && lsof -nP -iTCP:8000 -iTCP:5173 -sTCP:LISTEN   # 应无输出
```

**不要**跑 `bash scripts/e2e.sh`（会自己起/清栈，且会改技能/MCP 启停状态）。

---

## 4. 本次验证发现的已知问题（M1 代码，未改）

1. **真配置下 `calculator` 技能不能真算**（`high`：看起来像技能坏了）
   `PI_TOOLS=mcp__*` 没放开 `bash`，`calculator` 是 bash 脚本技能，模型能识别技能命令但跑不了脚本，回答会明说「没有命令执行工具」。`e2e.sh` 之所以 `skill_invoked` + 答案 `22` 都过，是因为它用 `--with-mock-model`。想手验「技能真执行」需临时给 `PI_TOOLS` 加 `bash` 再重启。
2. **app 级 MCP 覆盖后，展示层仍报全局 server**（`medium`：误导，不影响执行）
   设了 `apps/<id>/tools/mcp.json` 的 app，会话实际没有该 MCP 工具，但 `session.mcpServers` / `GET /api/apps/<id>` 仍列出全局 `guanlang-kb` 且 `state: "error"`、`error: "pi mcp list 未返回该 server 的状态"`。根因在 `backend/app/pi/session.py:328` 的 `_query_mcp()` 用 `mcp_svc.list_config()`（全局）而探测的是本会话 agent-dir。修法：改成读本会话 agent-dir 的 `mcp.json`。
3. **登录后 app 下拉是「demo（未加载）」，要刷新才正常**（`low`，本次已修；历史问题：登录页已随账号体系移除）
   `frontend/src/App.tsx` 的 `listApps()` effect 依赖为空数组，登录前 401 后不再重试。已改成 `[token]` 且未登录时跳过，`npm --prefix frontend run typecheck` 通过，浏览器实测「退出→重新登录→下拉即有 demo/qingpu」。

---

## 5. 地址栏 uid 入口（../02_architecture.md §4.6 / 39_goal_delta_spec.md §7-11，人工 1 步）

> 只在 `AUTH_MODE=gateway` 下有意义（`local` 恒 `local`，uid 头被忽略）。起栈前先导出一个 gateway 配置：
>
> ```bash
> AUTH_MODE=gateway WRITE_USER_IDS=e2e PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh
> ```

| 步骤 | 操作 | 应看到 |
|---|---|---|
| 1 | 浏览器打开 `http://127.0.0.1:5173/?uid=alice` | 直接进 `/chat`；**地址栏的 `?uid=alice` 消失**（`history.replaceState`）；侧栏「身份」显示 `uid：alice` |
| 2 | DevTools → Network，刷新页面看 `GET /api/sessions` | 请求头带 `X-User-Id: alice`，响应 200，列表里只有 alice 的会话 |
| 3 | 同一窗口新开一个标签页，打开 `http://127.0.0.1:5173/?uid=bob` | 这个标签页是 bob（会话列表为空、新建的会话 `sessions.user_id='bob'`）；**两个标签页互不可见**（uid 存 sessionStorage，不串） |
| 4 | 把地址栏改成 `?uid=../etc` 再回车 | 顶部红色横幅「地址栏 uid 非法：…」；**不发带身份的请求**（Network 里 `/api/sessions` 不带 `X-User-Id` → 401）；`runtime/users/` 下不新增目录 |
| 5 | 打开 `http://127.0.0.1:5173/`（不带 uid，且 storage 已清） | 顶部横幅「未带身份：请在地址栏附带 ?uid=… 进入」；**不是空白页** |
| 6 | `curl -s -o /dev/null -w '%{http_code}' -H 'X-User-Id: alice' http://127.0.0.1:8000/api/sessions` | `200`（控制台免 HMAC）；同一请求打 `/openapi/v1/sessions` → `401 GATEWAY_SIG_INVALID`（`/openapi/v1` 才验签） |

截图建议存 `../e2e/uid-entry-<日期>.png`（`.png` 跟踪入库，`.log` 已在 `.gitignore` 里排除）。

---

## 6. P0 产品形态人工走查（../01_product_framework.md A9，1 步）

> 起栈（gateway + 项目形态，不设 HMAC）：
> ```bash
> AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh
> ```

| # | 操作 | 应看到 | 对应判据 |
|---|---|---|---|
| 1 | 打开 `http://127.0.0.1:5173/?uid=alice` | 落 `/projects`；地址栏 `?uid=` 消失；侧栏 `当前用户：alice`；全页无「业务系统 / Demo 控制台 / Pi 智能体基座」 | A1 |
| 2 | 点「新建项目」填「报销制度」+ 说明 → 创建 | 跳 `/projects/<pid>/chat`；`/projects` 出现卡片；磁盘 `runtime/users/alice/projects/<pid>/{AGENTS.md,docs/}` | A2 |
| 3 | 输入一句话 → 回车 | 流式回答 + 右侧「调用轨迹」；侧栏出现该会话；刷新后消息仍在 | A3 |
| 4 | 回答下方「存为文档」→ 默认名 → 保存 | 按钮变「已存为文档 · 打开」；「文档」tab 列表出现该文件；`docs/<名>.md` 落盘 | A4 |
| 5 | 「文件」tab 打开，地址栏改 `?path=../../etc/passwd` | 预览区「路径非法 / 只能读取当前项目目录内的文件」，不显示拼接路径 | A5 |
| 6 | 另开标签页 `?uid=bob` | 看不到 alice 的项目；直接访问 alice 的 `pid` → 「项目不存在」 | A2 |
| 7 | `/settings` | 三个 tab（技能/MCP/实例信息）；`alice`/`bob` 可写，其它 uid 顶部提示只读且写按钮禁用 | A6 |

截图存 `../e2e/p0-walkthrough-<日期>.png`（`.png` 跟踪入库，`.log` 已 gitignore）。
