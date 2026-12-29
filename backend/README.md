# 后端（FastAPI + pi RPC）

Murre 后端：**pi 走 RPC 模式**（`pi --mode rpc` 子进程 + JSONL），上层提供控制台 `/api/*`、开放 `/openapi/v1/*`（SSE 问答）与实例级技能 / MCP 管理。

| 项 | 值 |
|---|---|
| 运行时 | Python 3.11+（本机 3.13.2 实测） |
| 依赖 | fastapi / uvicorn / pydantic / PyYAML / psycopg2（`requirements.txt`） |
| Pi | `@earendil-works/pi-coding-agent` 1.8.0（`../node_modules/.bin/pi`） |
| 契约 | [`../docs/specs/03_data_and_api_contract.md`](../docs/specs/03_data_and_api_contract.md)（表 / 端点 / SSE / 错误码） |
| 环境变量 | [`../docs/specs/06_deploy_and_ops.md`](../docs/specs/06_deploy_and_ops.md) §5 |

## 目录

```
backend/
├── app/
│   ├── main.py            # create_app(settings)：装配 + 中间件（Host / 受信来源 / 审计）+ 空闲回收
│   ├── server.py          # sidecar 入口：只绑 127.0.0.1、随机端口、MURRE_READY 握手、stdin EOF 自杀
│   ├── config.py          # Settings.from_env + user_runtime(uid)（用户级路径唯一生成点）
│   ├── db.py / db_sqlite.py  # PostgreSQL / SQLite 两实现（execute/fetchall/fetchone；迁移）
│   ├── errors.py          # 统一错误体 + 错误码表（03 §5）
│   ├── schemas.py         # 请求体 schema
│   ├── api/               # deps(身份/签名) · health · projects · sessions · chat(SSE) · skills · mcp · openapi
│   ├── pi/                # proc(PiProcess) · translator(事件映射) · session(AgentSession + mock 驱动)
│   └── services/          # projects · sessions(注册表/恢复/清理) · history(RunRecorder+查询) · skills · mcp
├── builtin_skills/calculator/   # 内置技能（首启播种进 runtime/skills）
├── tools/                 # accept_chain · openapi_accept · gateway_accept · pg_archive_userids · mock_model_server · probe_live
├── scripts/               # mock_model.sh · curl_smoke.sh · check_sse.py（开发期冒烟）
└── tests/                 # pytest（sqlite + PG 双参数）
```

## 启动

```bash
# 推荐：仓库根
bash scripts/dev.sh                              # local
AUTH_MODE=gateway WRITE_USER_IDS=alice,bob PI_TRUSTED_NETS=127.0.0.1/32 bash scripts/dev.sh

# 等价手起
cd backend
python3 -m uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
python3 -m app.server --port 0                   # sidecar（打印 MURRE_READY {"port":N}）
```

真实模型看 `backend/.env`（`PI_DRIVER`、`PI_MODEL_*`、`PI_API_KEY`）；`models.json` 只写 `${PI_API_KEY}`，key 只经子进程 env 注入；模型必须支持 tool calling。`GET /api/health` 的 `model.baseUrlSource` 能区分端点来自 `env` 还是 `dotenv`。

## 测试

```bash
cd backend && python3 -m pytest          # 全量（sqlite + PG 双参数）
```

端到端与形态验收在仓库根：`scripts/e2e.sh`、`scripts/accept.sh`、`scripts/openapi_accept.sh`、`scripts/gateway_accept.sh`、`scripts/verify_real_llm.py`（清单与期望见 `docs/specs/07_acceptance_and_testing.md`）。

## 开发踩坑（实测，改动前先看）

| # | 坑 | 结论 |
|---|---|---|
| 1 | `--tools` 会过滤 MCP 工具 | 必须带 `mcp__*`（默认 `PI_TOOLS=mcp__*`）；P0 不给本地 read/bash/edit/write |
| 2 | `exposure` 默认 `codemode` 模型找不到工具 | 注册时强制 `direct`，PATCH 才可改 |
| 3 | 工具全名归一化 | `guanlang-kb` → `mcp__guanlang_kb__kb_search`；反解用 `details.{server,tool}` |
| 4 | RPC 无 reload | 改技能/MCP 后空闲会话就地重启、busy 会话 `pendingRestart` 到本轮 `done` 后重启 |
| 5 | `prompt success:true` 只是已受理 | 一轮结束唯一信号是 `agent_settled` |
| 6 | 无 key → `prompt` 立即失败 | 映射 `MODEL_UNAVAILABLE`；`PI_DRIVER=auto` 只有 mock 端点或 `PI_ALLOW_DEGRADE=1` 才降级 |
| 7 | 停用技能仍手输 `/skill:x` | 不发 `skill_invoked`（`skill_loaded()` 校验），只写诊断日志 |
| 8 | 事件序列/组装 | `EventTranslator`（pi 原生 → 03 §4 事件）；`RunEmitter` 补 `seq`/`runId` |
