"""会话历史落库：把 SSE 帧录成 runs / events / messages，并提供查询。

分工：
- `RunRecorder` 挂在 /api/chat 的 SSE 生成器上，逐帧观察，**绝不抛错打断对话**。
- 查询函数给 /api/sessions 用：会话列表、会话详情（轮次 + 工具/模型调用）、单轮事件。
"""
from __future__ import annotations

import json
import re
import secrets
import time
from typing import Any

from ..db import Database
from ..db_sqlite import SqliteDatabase
from ..errors import ApiError

MAX_PAYLOAD_BYTES = 64 * 1024

# 会话列表的「最后一条消息预览」（issue #22）：纯文本截断上限
PREVIEW_MAX_CHARS = 80

# 会话详情消息分页（issue #34）：默认页大小（聊天页首屏）与单页上限
DETAIL_DEFAULT_PAGE_SIZE = 50
DETAIL_MAX_PAGE_SIZE = 200

# Markdown → 纯文本：预览不渲染 Markdown（避免格式噪音与注入），只留可读文本
_RE_CODE_FENCE = re.compile(r"```.*?```", re.DOTALL)  # 围栏代码块整块剥掉
_RE_INLINE_CODE = re.compile(r"`[^`\n]*`")  # 行内代码保留内容、去反引号
_RE_IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")  # 图片语法剥掉
_RE_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")  # 链接保留文字、去 URL
_RE_BOLD = re.compile(r"\*\*([^*]+)\*\*")  # **加粗** 保留文字
_RE_ITALIC = re.compile(r"(?<!\*)\*([^*\n]+)\*(?!\*)")  # *斜体* 保留文字
_RE_STRIKE = re.compile(r"~~([^~]+)~~")  # ~~删除线~~ 保留文字
_RE_HEADING = re.compile(r"^\s{0,3}#{1,6}\s*", re.MULTILINE)  # 标题井号
_RE_QUOTE = re.compile(r"^\s{0,3}>\s?", re.MULTILINE)  # 引用尖括号
_RE_LIST_MARKER = re.compile(r"^(\s*)(?:[-*+]|\d+[.)])\s+", re.MULTILINE)  # 列表符号
_RE_TABLE_SEP = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$", re.MULTILINE)  # 表格分隔行整行剥掉
_RE_TABLE_PIPES = re.compile(r"^\s*\|.*\|\s*$", re.MULTILINE)  # 表格行压成单元格文本
_RE_WS = re.compile(r"\s+")


def preview_text(content: str | None, limit: int = PREVIEW_MAX_CHARS) -> str | None:
    """把消息内容压成单行纯文本预览：剥 Markdown 记号、折叠空白，截断至 limit（超出加 …）。

    无内容（None / 空 / 全是记号）返回 None——调用方（list_sessions）据此输出 null。
    """
    if not content:
        return None
    text = content
    text = _RE_CODE_FENCE.sub(" ", text)
    text = _RE_INLINE_CODE.sub(lambda m: m.group(0)[1:-1], text)
    text = _RE_IMAGE.sub(" ", text)
    text = _RE_LINK.sub(lambda m: m.group(1), text)
    text = _RE_BOLD.sub(lambda m: m.group(1), text)
    text = _RE_ITALIC.sub(lambda m: m.group(1), text)
    text = _RE_STRIKE.sub(lambda m: m.group(1), text)
    text = _RE_HEADING.sub("", text)
    text = _RE_QUOTE.sub("", text)
    text = _RE_LIST_MARKER.sub(r"\1", text)
    text = _RE_TABLE_SEP.sub(" ", text)
    text = _RE_TABLE_PIPES.sub(lambda m: " ".join(c.strip() for c in m.group(0).strip().strip("|").split("|")), text)
    text = _RE_WS.sub(" ", text).strip()
    if not text:
        return None
    return text if len(text) <= limit else text[:limit] + "…"


# 落库前统一脱敏：key、token、数据库口令都不能进历史
_REDACTIONS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"sk-[A-Za-z0-9_-]{6,}"), "sk-***"),
    (re.compile(r"(PI_API_KEY\s*[=:]\s*)\S+"), r"\1***"),
    (re.compile(r"((?:postgres(?:ql)?|mysql|redis)://[^:\s/]+:)[^@\s]+(@)"), r"\1***\2"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._-]{12,}"), r"\1***"),
    (re.compile(r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"), "***"),
]


def redact(value: Any) -> Any:
    """递归脱敏字符串，其余类型原样返回。"""
    if isinstance(value, str):
        out = value
        for pattern, repl in _REDACTIONS:
            out = pattern.sub(repl, out)
        return out
    if isinstance(value, list):
        return [redact(v) for v in value]
    if isinstance(value, dict):
        return {k: redact(v) for k, v in value.items()}
    return value


def _payload(data: Any) -> str:
    text = json.dumps(redact(data), ensure_ascii=False, default=str)
    if len(text.encode("utf-8")) > MAX_PAYLOAD_BYTES:
        return json.dumps(
            {"truncated": True, "preview": text[: MAX_PAYLOAD_BYTES // 2]}, ensure_ascii=False
        )
    return text


class RunRecorder:
    """一轮问答的录制器。run_id 来自 run_started 帧，所以按需惰性建行。"""

    def __init__(
        self,
        db: Database,
        *,
        session_id: str,
        user_id: str,
        message: str,
        request_id: str | None,
        model_provider: str,
        model_id: str,
    ) -> None:
        self.db = db
        self.session_id = session_id
        self.user_id = user_id
        self.message = message
        self.request_id = request_id
        self.model_provider = model_provider
        self.model_id = model_id
        self.run_id: str | None = None
        self.seq = 0
        self.started = time.monotonic()
        self.error_code: str | None = None
        self.error_message: str | None = None
        self.usage: dict[str, Any] = {}
        self._user_seq: int | None = None
        self._call_rows: dict[str, tuple[int | None, Any]] = {}
        self.run_started_monotonic: float | None = None

    # ------------------------------------------------------------------ 内部
    async def _ensure_run(self) -> None:
        if self.run_id is None:
            return
        await self.db.execute(
            """insert into runs (id, session_id, request_id, model_provider, model_id)
               values (%s, %s, %s, %s, %s) on conflict (id) do nothing""",
            (self.run_id, self.session_id, self.request_id, self.model_provider, self.model_id),
        )

    async def _ensure_user_message(self) -> None:
        if self._user_seq is not None:
            return
        row = await self.db.fetchone(
            "select coalesce(max(seq), 0) as seq, count(*) as n from messages where session_id = %s",
            (self.session_id,),
        )
        seq = int((row or {}).get("seq") or 0) + 1
        await self.db.execute(
            "insert into messages (session_id, seq, role, content) values (%s, %s, 'user', %s)",
            (self.session_id, seq, redact(self.message)),
        )
        self._user_seq = seq
        if int((row or {}).get("n") or 0) == 0:
            first_line = (self.message.strip().splitlines() or [""])[0][:30]
            title = first_line or "新会话"
            await self.db.execute(
                "update sessions set title = %s, updated_at = now() where id = %s and title = '新会话'",
                (title, self.session_id),
            )

    async def _add_event(
        self, etype: str, name: str | None, status: str | None, duration_ms: int | None, data: Any
    ) -> int | None:
        if self.run_id is None:
            return None
        await self._ensure_run()
        self.seq += 1
        row = await self.db.fetchone(
            """insert into events (run_id, seq, type, name, status, duration_ms, payload)
               values (%s, %s, %s, %s, %s, %s, %s::jsonb)
               on conflict (run_id, seq) do nothing returning id""",
            (self.run_id, self.seq, etype, name, status, duration_ms, _payload(data)),
        )
        return int(row["id"]) if row else None

    # ------------------------------------------------------------------ 观察
    async def observe(self, event: str, data: dict[str, Any]) -> None:
        """逐帧调用；任何异常都吞掉并只打印，避免影响用户对话。"""
        try:
            await self._observe(event, data)
        except Exception as exc:  # noqa: BLE001 - 录制失败不能打断 SSE
            print(f"[history] 录制失败 event={event}: {exc}", flush=True)

    async def _observe(self, event: str, data: dict[str, Any]) -> None:
        if event == "run_started":
            self.run_id = str(data.get("runId") or "") or None
            self.run_started_monotonic = time.monotonic()
            await self._ensure_run()
            await self._ensure_user_message()
            return
        if event == "skill_invoked":
            skill = data.get("skill")
            if isinstance(skill, dict):
                name, description = skill.get("name"), skill.get("description")
            else:
                name, description = skill or data.get("name"), data.get("description")
            await self._add_event(
                "skill", str(name or "未知技能"), "ok", None,
                {"via": data.get("via"), "description": description},
            )
            return
        if event == "mcp_call_started":
            row_id = await self._add_event(
                "mcp_call",
                f"{data.get('server')}.{data.get('tool')}",
                "running",
                None,
                {"callId": data.get("callId"), "args": data.get("args")},
            )
            if data.get("callId"):
                self._call_rows[str(data["callId"])] = (row_id, data.get("args"))
            return
        if event == "mcp_call_finished":
            call_id = str(data.get("callId") or "")
            row_id, started_args = self._call_rows.pop(call_id, (None, None))
            payload = {
                "callId": call_id,
                "server": data.get("server"),
                "tool": data.get("tool"),
                "args": started_args,
                "output": data.get("outputText") or data.get("result"),
                "truncated": data.get("truncated"),
            }
            if row_id is not None:
                await self.db.execute(
                    """update events set status = %s, duration_ms = %s, payload = %s::jsonb
                        where id = %s""",
                    (
                        "error" if data.get("isError") else "ok",
                        data.get("durationMs"),
                        _payload(payload),
                        row_id,
                    ),
                )
            else:
                await self._add_event(
                    "mcp_call",
                    f"{data.get('server')}.{data.get('tool')}",
                    "error" if data.get("isError") else "ok",
                    data.get("durationMs"),
                    payload,
                )
            return
        if event == "assistant":
            extra = data.get("usage") or {}
            if extra.get("input") or extra.get("output"):
                self.usage = extra
            await self._add_event(
                "agent_call",
                (data.get("model") or {}).get("id") if isinstance(data.get("model"), dict) else None,
                "ok",
                data.get("durationMs"),
                {
                    "usage": extra,
                    "stopReason": data.get("stopReason"),
                    "responseId": data.get("responseId"),
                    "textPreview": (data.get("text") or "")[:400],
                },
            )
            return
        if event == "run_error":
            self.error_code = str(data.get("code") or "RUN_ERROR")
            self.error_message = str(redact(str(data.get("message") or "")))
            await self._add_event("error", self.error_code, "error", None, data)
            return
        if event == "final_answer":
            extra = data.get("usage") or {}
            if extra:
                self.usage = extra
            agent_ms = (
                int((time.monotonic() - self.run_started_monotonic) * 1000)
                if self.run_started_monotonic
                else None
            )
            await self._add_event(
                "agent_call",
                self.model_provider,
                "ok",
                agent_ms,
                {
                    "model": {"provider": self.model_provider, "id": self.model_id},
                    "usage": extra,
                    "stopReason": data.get("stopReason"),
                    "messageId": data.get("messageId"),
                    "truncated": data.get("truncated"),
                },
            )
            text = str(data.get("text") or "")
            row = await self.db.fetchone(
                "select coalesce(max(seq), 0) as seq from messages where session_id = %s",
                (self.session_id,),
            )
            seq = int((row or {}).get("seq") or 0) + 1
            await self.db.execute(
                "insert into messages (session_id, seq, role, content) values (%s, %s, 'assistant', %s)",
                (self.session_id, seq, redact(text)),
            )
            await self.db.execute(
                "update sessions set message_count = %s, updated_at = now() where id = %s",
                (seq, self.session_id),
            )
            return
        if event == "done":
            await self._finish(str(data.get("stopReason") or "stop"))
            return

    async def finish_if_open(self, stop_reason: str = "aborted") -> None:
        """断连/异常收尾：run 还没结束就补一个结束时间，避免详情里永远 running。"""
        if self.run_id is None:
            return
        try:
            row = await self.db.fetchone("select ended_at from runs where id = %s", (self.run_id,))
            if row is not None and row.get("ended_at") is None:
                await self._finish(stop_reason)
        except Exception as exc:  # noqa: BLE001
            print(f"[history] 收尾失败: {exc}", flush=True)

    async def _finish(self, stop_reason: str) -> None:
        if self.run_id is None:
            return
        duration_ms = int((time.monotonic() - self.started) * 1000)
        await self.db.execute(
            """update runs set ended_at = now(), stop_reason = %s, duration_ms = %s,
                      input_tokens = %s, output_tokens = %s, error_code = %s, error_message = %s
                where id = %s""",
            (
                stop_reason,
                duration_ms,
                int(self.usage.get("input") or 0),
                int(self.usage.get("output") or 0),
                self.error_code,
                self.error_message,
                self.run_id,
            ),
        )
        await self.db.execute("update sessions set updated_at = now() where id = %s", (self.session_id,))


# ---------------------------------------------------------------------- 查询
def _like_pattern(value: str) -> str:
    """把用户输入变成 LIKE 模式：转义通配符 % 与 _，防止搜索词被当成模式（参数化仍由 %s 占位符保证）。"""
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


async def list_sessions(
    db: Database,
    user_id: str,
    limit: int = 50,
    project_id: str | None = None,
    q: str | None = None,
) -> list[dict[str, Any]]:
    where = "where s.user_id = %s"
    params: list[Any] = [user_id]
    if project_id:
        where += " and s.project_id = %s"
        params.append(project_id)
    if q:
        # 标题 + 消息全文命中即返回该会话（多词不做 AND 分词，issue #15 明确非目标）；
        # 通配符已在 _like_pattern 里转义，值走参数占位符，不拼进 SQL 文本。
        # 大小写不敏感：PG 用 ILIKE；SQLite 无 ILIKE，用 LOWER 两边转小写等价实现
        # （db 是 SqliteDatabase 时走 LOWER 分支——两库 SQL 共用一个 f-string，这里按实例类型分流）。
        pattern = _like_pattern(q)
        if isinstance(db, SqliteDatabase):
            where += (
                " and (lower(s.title) like lower(%s) escape '\\' or exists ("
                " select 1 from messages m where m.session_id = s.id and lower(m.content) like lower(%s) escape '\\'))"
            )
        else:
            where += (
                " and (s.title ilike %s or exists ("
                " select 1 from messages m where m.session_id = s.id and m.content ilike %s))"
            )
        params.extend([pattern, pattern])
    params.append(limit)
    # 最后一条消息预览（issue #22）：相关子查询在聚合外按 session_id 取 seq 最大的消息内容，
    # 与主查询同一条 SQL（无 N+1）；messages 有 (session_id, seq) 唯一约束，seq 最大即最新。
    # PG 与 SQLite 都支持这种相关标量子查询，无需方言分流。
    rows = await db.fetchall(
        f"""select s.id, s.title, s.project_id, s.created_at, s.updated_at, s.message_count,
                  s.pinned_at,
                  coalesce(sum(r.input_tokens), 0) as input_tokens,
                  coalesce(sum(r.output_tokens), 0) as output_tokens,
                  count(r.id) as run_count,
                  (select m.content from messages m where m.session_id = s.id
                    order by m.seq desc limit 1) as last_message_content
             from sessions s left join runs r on r.session_id = s.id
            {where}
            group by s.id
            -- 置顶优先（issue #24）：置顶会话在前，组内按 pinned_at desc；其余按 updated_at desc。
            -- 空 pinned_at 在 PG（NULLS LAST 默认）与 SQLite（NULL 最小，desc 排最后）语义一致
            order by (s.pinned_at is null) asc, s.pinned_at desc, s.updated_at desc
            limit %s""",
        tuple(params),
    )
    return [_session_row(r) for r in rows]


def _session_row(r: dict[str, Any]) -> dict[str, Any]:
    pinned_at = r.get("pinned_at")
    return {
        "sessionId": r["id"],
        "title": r["title"],
        "projectId": r.get("project_id"),
        "createdAt": r["created_at"].isoformat(),
        "updatedAt": r["updated_at"].isoformat(),
        "messageCount": int(r["message_count"] or 0),
        "runCount": int(r["run_count"] or 0),
        "tokens": {"input": int(r["input_tokens"] or 0), "output": int(r["output_tokens"] or 0)},
        # issue #22：无消息的会话（子查询无行 → None）与空内容会话都输出 null，前端不渲染
        "lastMessagePreview": preview_text(r.get("last_message_content")),
        # issue #24：置顶时间（ISO）；null/缺省 = 未置顶
        "pinnedAt": pinned_at.isoformat() if pinned_at else None,
    }


async def load_session(db: Database, user_id: str, session_id: str) -> dict[str, Any]:
    """取会话并校验归属；不存在与不属于当前用户统一 404。"""
    row = await db.fetchone(
        "select id, title, project_id, created_at, updated_at, message_count, pinned_at"
        " from sessions where id = %s and user_id = %s",
        (session_id, user_id),
    )
    if not row:
        raise ApiError("SESSION_NOT_FOUND", f"会话不存在：{session_id}")
    return row


async def fork_session(
    db: Database,
    user_id: str,
    session_id: str,
    up_to_seq: int,
    *,
    target_project_id: str | None = None,
) -> dict[str, Any]:
    """从历史消息分支新会话（issue #28）：复制 seq <= up_to_seq 的消息到新会话。

    - 归属校验复用 load_session（越权/不存在同 404）；新会话与原会话同用户。
    - `target_project_id`（issue #39，可选）：传入时把消息复制到**另一项目**——
      目标项目必须属于当前用户（由路由层 projects.get 校验，越权/不存在同 404
      PROJECT_NOT_FOUND，不泄露存在性）；与源项目相同 → 409 BAD_REQUEST（消息说明
      「目标项目与源会话相同」；BAD_REQUEST 默认 400，这里显式覆盖为 409）；副本沿用源标题
      （空/占位名用「新会话」，截断至 60），**不加「 · 分支」后缀**。
    - 不传 `target_project_id` = 同项目分支（现状语义）：新会话与原会话同项目，
      标题为「源标题 · 分支」。
    - 只复制 messages 表消息（已脱敏文本），不复制 pi 运行时文件（pi-sessions/*.jsonl）——
      新会话首条消息时 pi 以新 --session-id 重建上下文，模型不继承旧上下文是预期行为。
    - 运行中的会话可 fork：只取已落库消息（流式未完成的不在 messages 表）。
    - 单条 INSERT…SELECT 在库内完成复制（seq/role/content 原样），避免逐条往返；
      复制以本条 SQL 执行时刻的库快照为准（fork 过程中源会话继续写入不受影响）。
    - up_to_seq ≤0 或超出现有最大 seq → 400 BAD_REQUEST。
    """
    source = await load_session(db, user_id, session_id)

    # 目标项目（issue #39）：归属校验由调用方完成（路由层 projects.get 越权/不存在同 404），
    # 这里只拒绝与源项目相同（复制语义要求换项目；同项目用不传 projectId 的分支即可）。
    # 冲突用 409（与 SESSION_BUSY/DUPLICATE_REQUEST 同码段），BAD_REQUEST 默认 400 需显式覆盖
    target_pid: Any = source["project_id"]
    if target_project_id:
        if target_project_id == source["project_id"]:
            raise ApiError("BAD_REQUEST", "目标项目与源会话相同", status=409)
        target_pid = target_project_id

    # 标题：源标题空/占位名时用「新会话」，总长截断至 60（与 PATCH 重命名同限）。
    # 复制语义（传了 projectId）不加「 · 分支」后缀；分支语义（现状）才加。
    base = (source.get("title") or "").strip()
    if not base or base in {"新会话", "未命名会话"}:
        base = "新会话"
    title = base if target_project_id else f"{base} · 分支"
    title = title[:60]

    max_row = await db.fetchone(
        "select coalesce(max(seq), 0) as seq from messages where session_id = %s",
        (session_id,),
    )
    max_seq = int((max_row or {}).get("seq") or 0)
    if up_to_seq <= 0 or up_to_seq > max_seq:
        raise ApiError("BAD_REQUEST", f"分支点必须是 1 到 {max_seq or 0} 之间的消息序号")

    new_sid = "s_" + secrets.token_hex(8).upper()[:10]  # 与 pi.session.new_session_id 同格式
    await db.execute(
        "insert into sessions (id, user_id, title, project_id, message_count)"
        " values (%s, %s, %s, %s, %s)",
        (new_sid, user_id, title, target_pid, up_to_seq),
    )
    await db.execute(
        """insert into messages (session_id, seq, role, content)
           select %s, seq, role, content from messages
            where session_id = %s and seq <= %s""",
        (new_sid, session_id, up_to_seq),
    )
    row = await db.fetchone(
        "select id, title, project_id, created_at, updated_at, message_count"
        " from sessions where id = %s",
        (new_sid,),
    )
    return row or {"id": new_sid, "title": title, "project_id": target_pid, "message_count": up_to_seq}


async def session_messages(db: Database, user_id: str, session_id: str) -> list[dict[str, Any]]:
    """只读消息列表：不碰注册表，避免一个 GET 顺手拉起 pi 进程。"""
    await load_session(db, user_id, session_id)
    rows = await db.fetchall(
        "select seq, role, content, created_at from messages where session_id = %s order by seq",
        (session_id,),
    )
    return [
        {"seq": r["seq"], "role": r["role"], "content": r["content"], "at": r["created_at"].isoformat()}
        for r in rows
    ]


async def session_detail(
    db: Database,
    user_id: str,
    session_id: str,
    *,
    limit: int | None = None,
    before_seq: int | None = None,
) -> dict[str, Any]:
    """会话详情（issue #34 起支持消息分页，默认全量、向后兼容）。

    - `limit`：最多返回多少条消息（不传 = 全量）；`before_seq`：只取 `seq < before_seq` 的消息。
    - 返回按 seq 升序；`before_seq` 生效时先按 seq 倒序取 `limit` 条再翻转，避免大 OFFSET。
    - `runs`/`events` 始终全量返回（时间轴体量小，且前端要展示每轮调用记录）。
    - 分页响应附带 `page` 元信息：`hasMore`（前面还有更早消息）、`total`（全部消息数）。
    """
    session = await load_session(db, user_id, session_id)
    where = "where session_id = %s"
    params: list[Any] = [session_id]
    if before_seq is not None:
        where += " and seq < %s"
        params.append(before_seq)
    if limit is None:
        order = "order by seq"
    else:
        # 倒序取最近 N 条再翻转成升序：避免「跳过前面全部」的大 OFFSET
        order = "order by seq desc"
    total_row = await db.fetchone(
        "select count(*) as n from messages where session_id = %s", (session_id,)
    )
    total = int((total_row or {}).get("n") or 0)
    if limit is None:
        rows = await db.fetchall(
            f"select seq, role, content, created_at from messages {where} {order}",
            tuple(params),
        )
    else:
        rows = await db.fetchall(
            f"select seq, role, content, created_at from messages {where} {order} limit %s",
            (*params, limit),
        )
        rows = list(reversed(rows))
    runs = await db.fetchall(
        """select id, request_id, started_at, ended_at, stop_reason, model_provider, model_id,
                  input_tokens, output_tokens, duration_ms, error_code, error_message
             from runs where session_id = %s order by started_at""",
        (session_id,),
    )
    events = await db.fetchall(
        """select e.run_id, e.seq, e.type, e.name, e.status, e.duration_ms, e.payload, e.created_at
             from events e join runs r on r.id = e.run_id
            where r.session_id = %s order by e.run_id, e.seq""",
        (session_id,),
    )
    by_run: dict[str, list[dict[str, Any]]] = {}
    for e in events:
        by_run.setdefault(e["run_id"], []).append(
            {
                "seq": e["seq"],
                "type": e["type"],
                "name": e["name"],
                "status": e["status"],
                "durationMs": e["duration_ms"],
                "payload": e["payload"],
                "at": e["created_at"].isoformat(),
            }
        )
    messages_out = [
        {
            "seq": m["seq"],
            "role": m["role"],
            "content": m["content"],
            "at": m["created_at"].isoformat(),
        }
        for m in rows
    ]
    # 分页元信息（issue #34）：hasMore = 本页第一条之前还有更早消息（seq < 本页最小 seq）。
    # 只依赖返回行与 before_seq 推导，与 count 查询是否带 before_seq 过滤无关（两库一致）。
    page: dict[str, Any] | None = None
    if limit is not None:
        min_seq = messages_out[0]["seq"] if messages_out else None
        page = {
            "hasMore": bool(before_seq) and min_seq is not None and min_seq > 1,
            "total": total,
        }
    result: dict[str, Any] = {
        "sessionId": session["id"],
        "title": session["title"],
        "projectId": session.get("project_id"),
        "createdAt": session["created_at"].isoformat(),
        "updatedAt": session["updated_at"].isoformat(),
        "messages": messages_out,
        "runs": [
            {
                "runId": r["id"],
                "requestId": r["request_id"],
                "startedAt": r["started_at"].isoformat(),
                "endedAt": r["ended_at"].isoformat() if r["ended_at"] else None,
                "stopReason": r["stop_reason"],
                "model": {"provider": r["model_provider"], "id": r["model_id"]},
                "usage": {"input": r["input_tokens"], "output": r["output_tokens"]},
                "durationMs": r["duration_ms"],
                "error": (
                    {"code": r["error_code"], "message": r["error_message"]} if r["error_code"] else None
                ),
                "events": by_run.get(r["id"], []),
            }
            for r in runs
        ],
    }
    if page is not None:
        result["page"] = page
    return result
