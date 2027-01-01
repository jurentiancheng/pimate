"""PostgreSQL 访问层：psycopg2 线程池 + 表结构初始化。

- 全部表在独立 schema（默认 agent_demo）下，不碰 public。
- 同步驱动，统一丢到 anyio 线程池执行，避免阻塞事件循环。
- 短事务：每次调用取一条连接、提交、归还。
"""
from __future__ import annotations

from typing import Any, Literal

import anyio
import psycopg2
import psycopg2.extras
import psycopg2.pool

DDL = """
-- 项目（docs/requirements/01_product_framework.md §3.7）：应用层一等实体；会话必须挂项目
create table if not exists projects (
    id             text primary key,
    user_id        text not null,
    name           text not null,
    description    text not null default '',
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),
    archived_at    timestamptz,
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
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),
    message_count  int not null default 0,
    -- 会话置顶（issue #24）：置顶时间；NULL = 未置顶
    pinned_at      timestamptz
);
-- 索引建在 _init_sync 里：老库要先补 app_id 列，DDL 里直接建会因缺列失败
-- users / tokens 已随账号体系移除（docs/specs/02_architecture.md Q6）：_init_sync 会 drop 老库里的这两张表

create table if not exists messages (
    id          bigserial primary key,
    session_id  text not null references sessions(id) on delete cascade,
    seq         int not null,
    role        text not null,
    content     text not null,
    created_at  timestamptz not null default now(),
    unique (session_id, seq)
);

create table if not exists runs (
    id              text primary key,
    session_id      text not null references sessions(id) on delete cascade,
    request_id      text,
    started_at      timestamptz not null default now(),
    ended_at        timestamptz,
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
    id           bigserial primary key,
    run_id       text not null references runs(id) on delete cascade,
    seq          int not null,
    type         text not null,
    name         text,
    status       text,
    duration_ms  int,
    payload      jsonb,
    created_at   timestamptz not null default now(),
    unique (run_id, seq)
);
create index if not exists idx_events_run on events(run_id, seq);
"""

Fetch = Literal["all", "one", "none"]


class Database:
    def __init__(self, dsn: str, schema: str = "agent_demo") -> None:
        self.dsn = dsn
        self.schema = schema
        self._pool: psycopg2.pool.ThreadedConnectionPool | None = None

    # ------------------------------------------------------------------ 生命周期
    def _init_sync(self) -> None:
        conn = psycopg2.connect(self.dsn, connect_timeout=8)
        try:
            conn.autocommit = True
            with conn.cursor() as cur:
                cur.execute(f"create schema if not exists {self.schema}")
                cur.execute(f"set search_path to {self.schema}")
                cur.execute(DDL)
                # 账号体系已移除（docs/specs/02_architecture.md Q6）：先摘外键，再按依赖顺序 drop 两张表；老会话的 user_id 原样保留
                cur.execute("alter table sessions drop constraint if exists sessions_user_id_fkey")
                cur.execute("drop table if exists tokens")
                cur.execute("drop table if exists users")
                # 老库补列：create table if not exists 不会给已存在的表加列
                cur.execute(
                    "select 1 from information_schema.columns"
                    " where table_schema = current_schema() and table_name = 'sessions' and column_name = 'app_id'"
                )
                if cur.fetchone() is None:
                    cur.execute("alter table sessions add column if not exists app_id text not null default 'demo'")
                    cur.execute("alter table sessions add column if not exists tenant_id text")
                # projects 迁移（docs/requirements/01_product_framework.md §3.7）：先补可空列，回填默认项目，再加 NOT NULL + 外键
                # 迭代 11：source_dir（docs/specs/11_app_sidebar.md §5.1）
                cur.execute("alter table projects add column if not exists source_dir text")
                cur.execute(
                    "select 1 from information_schema.columns"
                    " where table_schema = current_schema() and table_name = 'sessions' and column_name = 'project_id'"
                )
                if cur.fetchone() is None:
                    cur.execute("alter table sessions add column if not exists project_id text")
                # 老库补列：sessions.pinned_at（issue #24 会话置顶）
                cur.execute("alter table sessions add column if not exists pinned_at timestamptz")
                self._backfill_default_projects(cur)
                cur.execute("alter table sessions alter column project_id set not null")
                cur.execute(
                    "select 1 from pg_constraint where conname = 'sessions_project_id_fkey'"
                )
                if cur.fetchone() is None:
                    cur.execute(
                        "alter table sessions add constraint sessions_project_id_fkey"
                        " foreign key (project_id) references projects(id) on delete cascade"
                    )
                cur.execute("drop index if exists idx_sessions_user")
                cur.execute(
                    "create index if not exists idx_sessions_user"
                    " on sessions(user_id, project_id, updated_at desc)"
                )
        finally:
            conn.close()
        self._pool = psycopg2.pool.ThreadedConnectionPool(
            1,
            8,
            self.dsn,
            connect_timeout=8,
            options=f"-c search_path={self.schema},public",
        )

    @staticmethod
    def _backfill_default_projects(cur: Any) -> None:
        """给没有 project_id 的老会话补默认项目「未归类」（幂等：id 由 uid 派生）。"""
        import hashlib

        cur.execute(
            "select distinct user_id from sessions where project_id is null and user_id is not null"
        )
        for (uid,) in cur.fetchall():
            pid = "p_" + hashlib.sha256(f"{uid}:default".encode()).hexdigest()[:12]
            cur.execute(
                "insert into projects (id, user_id, name, description) values (%s, %s, %s, '')"
                " on conflict (id) do nothing",
                (pid, uid, "未归类"),
            )
            cur.execute("update sessions set project_id = %s where user_id = %s and project_id is null", (pid, uid))

    async def init(self) -> None:
        await anyio.to_thread.run_sync(self._init_sync)

    def close(self) -> None:
        if self._pool is not None:
            self._pool.closeall()
            self._pool = None

    # ---------------------------------------------------------------- 同步底层
    def _run_sync(self, sql: str, params: tuple[Any, ...], fetch: Fetch) -> Any:
        if self._pool is None:
            raise RuntimeError("数据库未初始化")
        conn = self._pool.getconn()
        try:
            conn.autocommit = True
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                cur.execute(sql, params)
                if fetch == "all":
                    result: Any = [dict(r) for r in cur.fetchall()]
                elif fetch == "one":
                    row = cur.fetchone()
                    result = dict(row) if row else None
                else:
                    result = cur.rowcount
        except Exception:
            # 连接可能已损坏（PG 重启 / 网络抖动）：不能原样放回池里，否则后续查询一直失败
            self._pool.putconn(conn, close=True)
            raise
        # 注意：不能在 try 里 return——那样 else 不执行，连接永远不还池（会耗尽 8 个连接）
        self._pool.putconn(conn)
        return result

    async def execute(self, sql: str, params: tuple[Any, ...] = ()) -> int:
        return await anyio.to_thread.run_sync(lambda: self._run_sync(sql, params, "none"))

    async def fetchall(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        return await anyio.to_thread.run_sync(lambda: self._run_sync(sql, params, "all"))

    async def fetchone(self, sql: str, params: tuple[Any, ...] = ()) -> dict[str, Any] | None:
        return await anyio.to_thread.run_sync(lambda: self._run_sync(sql, params, "one"))
