---
title: Desktop 会话历史/详情存储选型评估：JSONL vs SQLite
status: ✅ 结论：保留 SQLite 作产品层历史事实源（S0–S4 不改）；JSONL 仍保留在引擎侧与其擅长的两处
date: 2026-12-28
branch: liuxuan/murre
related: ../02_architecture.md §5、§12；32_user-and-history_requirements.md
scope: 只评估，不改代码
---

# Desktop 会话历史/详情存储选型评估

> ⚪ **已归档（2026-12-29）**：本文是历史过程/旧形态记录，不再维护；现行基线见 `../README.md` 索引。归档理由见同级 `README.md`（归档索引）。


## 0. 结论（先给）

**选 SQLite 作 Desktop 的会话历史/详情事实源，不改 S0–S4。** 但这不是「二选一」，而是把三类数据按归属分开放（现状已经就是这样）：

| 数据 | 存放 | 谁写 | 谁读 | 状态 |
|---|---|---|---|---|
| 会话/消息/轮次/工具与模型事件（产品层历史 + 详情时间轴 + `/openapi/v1` 查询面） | SQLite 单文件 `<ws>/db/app.db` | `RunRecorder`（`services/history.py:52-289`） | `history.py:293-410` 的查询函数，经 `api/sessions.py:30-119`、`api/openapi.py:143-162` 暴露 | ✅ 已实现并验收 |
| pi 引擎自己的会话上下文（模型续聊用，含 thinking / toolResult / system） | `users/<uid>/pi-sessions/<ts>_<sid>.jsonl` | pi 子进程（`pi/session.py:227-232`） | **只有 pi 读**，本平台不解析 | ✅ 保留，不动 |
| 原始 RPC 帧日志、开放 API 访问审计 | `<sid>.jsonl`、`openapi-audit-YYYYMMDD.jsonl` | `pi/proc.py`（`pi/session.py:251-254`）、`api/openapi.py:92-107` | 人 / 排障 / 合规 grep | ✅ 保留 JSONL（append-only 本来就该是 JSONL，../02_architecture.md Q13） |

一句话理由：**历史数据的价值在可查询与可聚合（三张表 join、按 user 过滤、按 updated_at 排序、级联删除、幂等查 `runs`），这是 SQLite 的强项；而 JSONL 的强项（不锁定 schema、人人可读、崩溃后逐行可救）恰好只对「引擎上下文」和「追加型审计日志」有价值。**

## 1. 现状基线（均已核实）

| 事实 | 位置 |
|---|---|
| 产品层历史是 4 张表：`sessions / messages / runs / events`，两级外键级联（`messages→sessions`、`runs→sessions`、`events→runs`），3 个索引 | `backend/app/db_sqlite.py:24-77` |
| 存储协议只有三方法 `execute/fetchall/fetchone`，SQL 留在 services；SQLite 与 PG 只换方言不动查询 | `../02_architecture.md` §5.1（L157-163）、`db_sqlite.py:87-99` |
| 两个库列集合一致有契约测试守着（sqlite 必跑、PG 有 DSN 时跑） | `backend/tests/test_store_contract.py:1-28,55-` |
| 录制按 SSE 帧逐条落库：`run_started` 建 run + 落 user 消息、`skill_invoked`/`mcp_call_*`/`assistant`/`final_answer`/`run_error` 各一行 event、`done` 收尾；**录制异常一律吞掉不打断对话** | `services/history.py:130-289`（吞错点 `130-135`），挂载口径见 `../02_architecture.md` §1（L25） |
| 落库前统一脱敏（sk-*/Bearer/JWT/DSN 口令），payload 超 64KB 截断 | `history.py:17-49`、写入点 `103`、`249` |
| 重启用库里恢复会话（`load_session`），pi 上下文靠 `--session-id/--session-dir` | `services/sessions.py:88-116`、`pi/session.py:227-234` |
| `runs.request_id` 被用来做 `/openapi/v1/chat` 幂等判 409 | `api/openapi.py:170-177`、`../02_architecture.md` §6.3 |
| 验收脚本 A8 直读 sqlite 文件核库（不看接口），已支持 `--store sqlite` | `backend/tools/accept_chain.py:129-152,195,306-317` |
| Desktop 每工作区一份库：`<userData>/workspaces/<ws>/{db/app.db,runtime}`，`MURRE_DB` 注入 sidecar | `desktop/sidecar.js:27-40`、`../02_architecture.md` §5.2（L167-170） |
| 参考实现 pi-web 不用库、pi JSONL 即事实源；../02_architecture.md 已明确**不换**这条路 | `../02_architecture.md` §12（L345） |
| 磁盘上三份数据实测：`pi-sessions/*.jsonl` 628K / `logs/*.jsonl` 11M（本机历史累积） | 本机 `runtime/`，2026-12-28 |
| 真实 pi 会话文件是 **树形结构**（`session`/`model_change`/`thinking_level_change`/`message`，含 `id/parentId`；`message.role` 有 `system/user/assistant/toolResult`，`content` 是分类型数组，含 thinking 原文） | 实测 `runtime/pi-sessions/2026-12-13T14-59-29-975Z_s_BD9D8649C9.jsonl`：75 条 message（assistant 30 / toolResult 23 / user 19 / system 3） |
| 删除会话当前只删库行 + `agent_dir`，**不删** `pi-sessions/*_<sid>.jsonl` 与 `logs/<sid>.jsonl` | `services/sessions.py:122-135`、`pi/session.py:283-286`、全仓无 `pi_sessions_dir`/`logs_dir` 任何 `unlink/rmtree` |

## 2. 对比表（要求覆盖的 9 个维度）

| 维度 | SQLite（4 表，方案 A） | JSONL 文件（方案 B：pi-sessions 或自有 jsonl 当事实源） |
|---|---|---|
| **查询与分页** | ✅ 现成的 SQL：列表带聚合（`sum(input_tokens)`、`count(runs)`）+ `order by updated_at desc limit`（`history.py:293-306`）；详情 3 条 SQL 组装（`history.py:347-410`）；两个索引直接支撑；以后加游标分页/全文检索（FTS5）是加一条 SQL | ⚠️ 列表要扫目录、逐文件全量解析再聚合（聚合字段 `message_count`/`run_count`/tokens 只能读完才算）；分页只能倒序扫文件（文件名带创建时间）；跨 3 类实体（会话/轮次/事件）的关系查询要在内存里 join；对应 `history.py:293-410` 约 120 行 SQL 全要改成手写解析聚合 |
| **写入与并发** | ✅ 实测每语句 0.199ms（2000 条 events 共 0.398s，含 `anyio.to_thread` + 单连接锁 + autocommit）；单进程单用户下锁竞争忽略不计；每轮对话约 2-5 次写 | ✅ 天然更低竞争（每会话一文件，一写者），但需要自己解决的：追加后 fsync 时机、进程被杀留下半行、并发读文件正在写的问题 |
| **与 pi 自身 JSONL 的关系** | ✅ **互不干扰**：pi 写它的上下文文件，平台写自己的 4 张表，只以 `session_id` 关联（`pi/session.py:229-231`）。pi 格式升级不影响平台（`session.version=3` 是 pi 内部格式） | ⚠️ 直接读 pi 文件即把平台历史绑在 pi 内部格式上：树形 `id/parentId`、`content` 分类型数组、thinking 原文、toolResult 与 assistant 混排。且 pi 文件**不脱敏**（`../02_architecture.md` R5），而平台的 `messages.content` 是脱敏后的（`history.py:103,249`）；文件名 `<ts>_<sid>.jsonl` 前缀是时间戳（代码注释也写明「文件名不可预知」，`pi/session.py:228`），sid→文件只能 glob |
| **审计与重放** | ✅ 结构化可查：`runs` 有 request_id/duration/token/stop_reason/error，`events` 有 type/name/status/payload（`../02_architecture.md` §6.3 审计走 `runs.request_id join sessions.app_id`；幂等查 `runs`，`openapi.py:170-177`） | ⚠️ pi 文件里没有 `request_id`、`app_id`、`tenant_id`、`request_id/session_id` 幂等依据；`mcp_call_started/finished` 的「先 running 后 update」状态机（`history.py:155-196`）在 append-only 里要靠两条记录回放还原；JSONL 若当历史源则 `/openapi/v1/chat` 的 409 幂等无处落 |
| **崩溃恢复** | ✅ WAL + `isolation_level=None`（autocommit），每语句即事务，kill -9 后已提交数据仍在（`db_sqlite.py:6,114-118`，../02_architecture.md 验收判据 8）；未收尾的 run 只是 `ended_at` 空 | ✅ 也行（逐行追加，最差损失最后一行），但**半行 JSON 需要写截断修复逻辑**，且「run 没收尾」同样要靠命中规则判定，不比 SQLite 省事；另外 mock/degraded 模式根本没起 pi（`pi/session.py:86,161,415,503`），pi-sessions 里没有任何文件 |
| **备份与可移植** | ⚠️ 单文件可搬（正是 Desktop 要的），但 **WAL 未 checkpoint 时直接拷 `app.db` 会丢数据**：实测 300 条 events 后只拷主文件读到 242 条（WAL 4.1MB）；正常关闭连接后 WAL 消失、拷贝读到 300/300 → 需要在退出时 `wal_checkpoint(TRUNCATE)` 或备份走 `VACUUM INTO`（**待补，见 §4 第 1 条**） | ✅ 最省心的备份：目录整个拷走即可，跨版本可读、可 grep、可 diff；单会话粒度备份/分享天然 |
| **体积与清理** | ⚠️ 删行不缩文件：实测 2000 events 的会话级联删（6.72ms，级联正确）后文件仍是 1260KiB，需 `VACUUM` 或后续切 `auto_vacuum=INCREMENTAL`；payload 已在落库前 64KB 截断（`history.py:17,43-49`） | ✅ 单会话删 = 删一个文件，立即释放；缺点是**清理责任分散**（库行删了文件还在，现状已经这样：`sessions.py:122-135` 不动文件） |
| **Desktop 与 gateway/PG 的复用** | ✅ **一份 SQL 两形态**：`history.py` 零改动（../02_architecture.md §5.1），契约测试断言列集合一致，`accept_chain --store sqlite|pg` 双份核库，`/openapi/v1` 直接复用同一批 service | ⚠️ 形态分叉：Desktop 用 JSONL、gateway 用 PG → `history.py` 要做第二套读实现，所有查询/聚合/归属校验写两遍，前端与 openapi 要保证两种后端返回同形，验收要跑两套；与决策 1「两形态同 core、不分叉」冲突 |
| **改动量** | ✅ 0（已实现，S1–S4 已验收：契约测试、A1–A8、e2e 27/27） | ⚠️ 要返工：`services/history.py` 全量重写（录制器 + 4 个查询）、`api/sessions.py:30-119`、`api/openapi.py:143-177`、`services/sessions.py:88-116`（恢复路径改从文件读）、`tools/accept_chain.py:129-152`（A8 核库方式）、`tests/test_auth_history.py`、`tests/test_store_contract.py`、`../02_architecture.md` §5/§9/§10 多处，以及 pi 格式变动后的长期维护 |

**实测口径**（本机单次脚本，非长稳压测；脚本一次性放 `~/.hermes/cache/scratch`，未入库）：2000 条 events（每条约 500B payload）写入 0.398s；200 会话列表查询 8.65ms；2000 events 详情查询 9.03ms；级联删除 6.72ms。

## 3. 为什么不选「SQLite 只做索引、JSONL 做事实源」（方案 C）

双写一致性要自己兜：JSONL 是源、库是索引 → 索引丢了要能重建，索引与文件不一致要能检测修复；而当前平台**没有**这个需求（没有「文件即数据、删除即删文件」的产品诉求）。为省一个 SQLite 依赖而引入一套重建逻辑，净增代码而不是净减。**不做。**

## 4. 对现有 S0–S4 SQLite 实现的态度：**不改**

- 结论：**保留现状，不返工**。理由见 §2「Desktop 与 gateway/PG 的复用」「改动量」两行：SQLite 实现是双形态同 core 的承重点，改 JSONL 等于把 ../02_architecture.md 的决策 1、§5.1 一起推翻，换不到任何已提出产品需求上的能力。
- 受影响文件：**无**（本次评估不改代码）。
- 迁移方案：**不需要**（SQLite 首版 `user_version=1`，`db_sqlite.py:121`；PG 沿用增量补列）。
- 对 gateway/PG 与 accept 脚本的影响：**无**。契约测试不动，`accept_chain --store sqlite` 照用（`accept_chain.py:129-152`）。

**顺带发现 3 个应在后续补齐的小项（都不是选型问题，是现状缺口，本评估不实施）：**

| # | 缺口 | 证据 | 建议 |
|---|---|---|---|
| 1 | ⚠️ 备份口径缺失：运行中直接拷 `app.db` 会丢最近写入（实测 242/300） | `db_sqlite.py:114-122` 开了 WAL，无 checkpoint 钩子 | 退出/sidecar 停止时 `pragma wal_checkpoint(TRUNCATE)`；文档写明「备份请用退出后拷贝或 `VACUUM INTO`」 |
| 2 | ⚠️ 删除会话不删磁盘原文：库行删了，`users/<uid>/pi-sessions/*_<sid>.jsonl` 和 `logs/<sid>.jsonl` 仍在（含未脱敏原文，与 `../02_architecture.md` R5 磁盘明文边界口径冲突） | `sessions.py:122-135`、`pi/session.py:283-286`、全仓无对应清理 | `delete()` 收尾时按 `<ts>_<sid>.jsonl` glob + `<sid>.jsonl` 删除；顺手覆盖「重置会话」是否要清 pi 文件 |
| 3 | 🟡 无分页：列表写死 `limit 50`（`history.py:293`），详情一次拉全会话全部 messages/runs/events（`history.py:347-364`） | 实测 2000 events 详情 9ms，本机规模还够 | 留到 M2 一起做游标分页；不要现在加 |

## 5. 若将来需要换/补的信号（什么时候重新评估）

- 出现「单会话几十万事件」或需要跨会话全文检索 → 仍是 SQLite 侧解决（FTS5 / 归档表），不是换 JSONL。
- 出现「会话要能被外部工具（jq/grep/其他程序）直接消费」→ 加 `GET /sessions/{id}/export` 导出 JSONL，**从库导出**，而不是把库换成文件。
- 出现「多副本 / 多进程同时写同一份历史」→ 换 PG（已支持），不是换 JSONL。

## 6. 风险与未验证

| # | 项 | 说明 |
|---|---|---|
| 1 | 实测为单机单次脚本 | 数字（0.199ms/语句、9ms 详情）只能作量级参考，不是长稳压测；未测并发多会话同时录制时的锁等待 |
| 2 | WAL 增长 | 实测每条 insert 都会写 WAL 帧，300 条语句 WAL 已 4.1MB（触及默认 checkpoint 阈值附近）；未测长跑 conversations 下 WAL 峰值与 checkpoint 阻塞读的窗口 |
| 3 | 未核前端消费面 | 只评估存储，未核对前端是否依赖 `session_detail` 全量返回或 `messageCount` 语义；不影响本结论 |
| 4 | pi 会话文件格式 | 只看了一份真实文件（v3）与 pi 注释；若将来 pi 提高 fidelity（如自带 requestId/审计字段）不改变结论——平台仍需脱敏与聚合 |
