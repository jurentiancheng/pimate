"""SQLite 存储：与 Database 同三方法（execute / fetchall / fetchone），方言翻译集中在这里。

- stdlib sqlite3 + anyio.to_thread；单连接 + Lock + WAL（docs/specs/02_architecture.md §5.1）。
- 方言：`%s` → `?`；注册返回 ISO 字符串的 now()；去 `::jsonb` cast；读回时时间列转 datetime、payload 转 dict
  （保证 services/history.py 的 `.isoformat()` 与 payload 透传不改）。
- isolation_level=None（autocommit）：与 PG 侧 autocommit 语义一致，kill -9 后已提交数据仍在。
"""
from __future__ import annotations

import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import anyio

Fetch = Literal["all", "one", "none"]

# 列集合与 PG DDL 一一对应（契约测试断言两边一致）；PG 的 bigserial/timestamptz/jsonb 在这里分别是
# integer primary key autoincrement / text ISO8601 / text
_TS_DEFAULT = "default (strftime('%Y-%m-%dT%H:%M:%f','now') || '+00:00')"
DDL = f"""
-- 项目（docs/requirements/01_product_framework.md §3.7）：应用层一等实体；会话必须挂项目
create table if not exists projects (
    id             text primary key,
    user_id        text not null,
    name           text not null,
    description    text not null default '',
    created_at     text not null {_TS_DEFAULT},
    updated_at     text not null {_TS_DEFAULT},
    archived_at    text,
    -- 迭代 11：绑定的本地项目目录（绝对路径）；NULL = 根在托管目录
    source_dir     text
);
create index if not exists idx_projects_user on projects(user_id, updated_at desc);

create table if not exists sessions (
    id             text primary key,
    user_id        text not null,
    title          text not null default '新会话',
    project_id     text not null references projects(id) on delete cascade,
    -- app_id / tenant_id：业务系统维度已移除（docs/requirements/01_product_framework.md §3.4），列保留不写，M2 再 drop
    app_id         text not null default 'demo',
    tenant_id      text,
    created_at     text not null {_TS_DEFAULT},
    updated_at     text not null {_TS_DEFAULT},
    message_count  int not null default 0,
    -- 会话置顶（issue #24）：置顶时间；NULL = 未置顶
    pinned_at      text
);

create table if not exists messages (
    id          integer primary key autoincrement,
    session_id  text not null references sessions(id) on delete cascade,
    seq         int not null,
    role        text not null,
    content     text not null,
    created_at  text not null {_TS_DEFAULT},
    unique (session_id, seq)
);

create table if not exists runs (
    id              text primary key,
    session_id      text not null references sessions(id) on delete cascade,
    request_id      text,
    started_at      text not null {_TS_DEFAULT},
    ended_at        text,
    stop_reason     text,
    model_provider  text,
    model_id        text,
    input_tokens    int not null default 0,
    output_tokens   int not null default 0,
    duration_ms     int,
    error_code      text,
    error_message   text
);
create index if not exists idx_runs_session on runs(session_id, started_at);

create table if not exists events (
    id           integer primary key autoincrement,
    run_id       text not null references runs(id) on delete cascade,
    seq          int not null,
    type         text not null,
    name         text,
    status       text,
    duration_ms  int,
    payload      text,
    created_at   text not null {_TS_DEFAULT},
    unique (run_id, seq)
);
create index if not exists idx_events_run on events(run_id, seq);
create index if not exists idx_sessions_user on sessions(user_id, project_id, updated_at desc);
"""

TIME_COLUMNS = {"created_at", "updated_at", "started_at", "ended_at", "archived_at", "pinned_at"}


def _now_iso() -> str:
    # 与 DDL 默认值同格式（毫秒 + +00:00），保证按字符串排序即按时间排序
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _translate(sql: str) -> str:
    return sql.replace("%s", "?").replace("::jsonb", "")


def _normalize(row: dict[str, Any]) -> dict[str, Any]:
    for key in TIME_COLUMNS:
        value = row.get(key)
        if isinstance(value, str):
            row[key] = datetime.fromisoformat(value)
    payload = row.get("payload")
    if isinstance(payload, str):
        row["payload"] = json.loads(payload)
    return row


class SqliteDatabase:
    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)
        self._conn: sqlite3.Connection | None = None
        # 所有访问都在 anyio 工作线程里，锁用 threading.Lock 才跨线程有效
        self._lock = threading.Lock()

    # ------------------------------------------------------------------ 生命周期
    def _init_sync(self) -> None:
        if self._conn is not None:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.path), check_same_thread=False, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("pragma journal_mode=wal")
        conn.execute("pragma foreign_keys=on")
        conn.execute("pragma busy_timeout=5000")
        conn.create_function("now", 0, _now_iso)
        conn.executescript(DDL)
        self._migrate(conn)
        conn.execute("pragma user_version=2")
        self._conn = conn

    @staticmethod
    def _migrate(conn: sqlite3.Connection) -> None:
        """老库补 project_id 并回填默认项目（docs/requirements/01_product_framework.md §3.7）；SQLite 不支持给已有列加 NOT NULL，
        老库该列保持可空，写入侧一律给值（新库 DDL 是 NOT NULL）。"""
        import hashlib

        columns = {row["name"] for row in conn.execute("pragma table_info(sessions)")}
        if "project_id" not in columns:
            conn.execute("alter table sessions add column project_id text")
        missing = conn.execute(
            "select distinct user_id from sessions where project_id is null and user_id is not null"
        ).fetchall()
        for (uid,) in missing:
            pid = "p_" + hashlib.sha256(f"{uid}:default".encode()).hexdigest()[:12]
            conn.execute(
                "insert into projects (id, user_id, name, description) values (?, ?, ?, '')"
                " on conflict (id) do nothing",
                (pid, uid, "未归类"),
            )
            conn.execute(
                "update sessions set project_id = ? where user_id = ? and project_id is null", (pid, uid)
            )
        # 老库补列：source_dir（迭代 11，docs/specs/11_app_sidebar.md §5.1）
        project_cols = {row["name"] for row in conn.execute("pragma table_info(projects)")}
        if "source_dir" not in project_cols:
            conn.execute("alter table projects add column source_dir text")
        # 老库补列：sessions.pinned_at（issue #24 会话置顶）
        session_cols = {row["name"] for row in conn.execute("pragma table_info(sessions)")}
        if "pinned_at" not in session_cols:
            conn.execute("alter table sessions add column pinned_at text")
        # 老索引定义含 app_id：同名索引不会被 if not exists 重建，这里显式重建
        conn.execute("drop index if exists idx_sessions_user")
        conn.execute(
            "create index if not exists idx_sessions_user on sessions(user_id, project_id, updated_at desc)"
        )

    async def init(self) -> None:
        await anyio.to_thread.run_sync(self._init_sync)

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    # ---------------------------------------------------------------- 同步底层
    def _run_sync(self, sql: str, params: tuple[Any, ...], fetch: Fetch) -> Any:
        with self._lock:
            if self._conn is None:
                raise RuntimeError("数据库未初始化")
            cur = self._conn.execute(_translate(sql), params)
            if fetch == "all":
                return [_normalize(dict(r)) for r in cur.fetchall()]
            if fetch == "one":
                row = cur.fetchone()
                return _normalize(dict(row)) if row else None
            return cur.rowcount

    async def execute(self, sql: str, params: tuple[Any, ...] = ()) -> int:
        return await anyio.to_thread.run_sync(lambda: self._run_sync(sql, params, "none"))

    async def fetchall(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        return await anyio.to_thread.run_sync(lambda: self._run_sync(sql, params, "all"))

    async def fetchone(self, sql: str, params: tuple[Any, ...] = ()) -> dict[str, Any] | None:
        return await anyio.to_thread.run_sync(lambda: self._run_sync(sql, params, "one"))
