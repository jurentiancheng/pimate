"""存储契约：同一套断言跑 SQLite（必跑）与 PostgreSQL（有 DSN 时跑）。

对应 docs/specs/02_architecture.md §5.4：两库表列集合一致、时间为 datetime、payload 为 dict、upsert 幂等、级联删除、重开库数据仍在。
"""
from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest

from app.db import Database
from app.db_sqlite import SqliteDatabase

EXPECTED_COLUMNS: dict[str, set[str]] = {
    "projects": {"id", "user_id", "name", "description", "created_at", "updated_at", "archived_at", "source_dir"},
    "sessions": {
        "id", "user_id", "title", "project_id", "app_id", "tenant_id",
        "created_at", "updated_at", "message_count", "pinned_at",
    },
    "messages": {"id", "session_id", "seq", "role", "content", "created_at"},
    "runs": {
        "id", "session_id", "request_id", "started_at", "ended_at", "stop_reason", "model_provider",
        "model_id", "input_tokens", "output_tokens", "duration_ms", "error_code", "error_message",
    },
    "events": {"id", "run_id", "seq", "type", "name", "status", "duration_ms", "payload", "created_at"},
}


def _dsn() -> str | None:
    import os

    dsn = os.environ.get("TEST_PG_DSN")
    if dsn:
        return dsn
    env_file = Path(__file__).resolve().parents[1] / ".env"
    if not env_file.exists():
        return None
    for line in env_file.read_text(encoding="utf-8").splitlines():
        if line.startswith("PG_DSN="):
            return line.split("=", 1)[1].strip() or None
    return None


DSN = _dsn()


def run(coro: Any) -> Any:
    return asyncio.run(coro)


@pytest.fixture(params=["sqlite", "pg"])
def store(request: pytest.FixtureRequest, tmp_path: Path):
    """返回 (db, reopen)：reopen() 在同一目标上新建实例（模拟进程重启）。"""
    if request.param == "sqlite":
        path = tmp_path / "murre.db"

        def make() -> SqliteDatabase:
            db = SqliteDatabase(path)
            run(db.init())
            return db

        db = make()
        yield db, make
        db.close()
        return

    if not DSN:
        pytest.skip("未配置 PG_DSN，跳过 PG 契约用例")
    schema = f"agent_demo_test_{uuid.uuid4().hex[:8]}"

    def make_pg() -> Database:
        db = Database(DSN or "", schema)
        run(db.init())
        return db

    db = make_pg()
    try:
        yield db, make_pg
    finally:
        db.close()
        import psycopg2

        conn = psycopg2.connect(DSN, connect_timeout=8)
        try:
            conn.autocommit = True
            with conn.cursor() as cur:
                cur.execute(f"drop schema if exists {schema} cascade")
        finally:
            conn.close()


def _columns(db: Any, table: str) -> set[str]:
    if isinstance(db, SqliteDatabase):
        rows = run(db.fetchall(f"pragma table_info({table})"))
        return {r["name"] for r in rows}
    rows = run(
        db.fetchall(
            "select column_name from information_schema.columns"
            " where table_schema = current_schema() and table_name = %s",
            (table,),
        )
    )
    return {r["column_name"] for r in rows}


def _seed(db: Any) -> None:
    run(db.execute(
        "insert into projects (id, user_id, name, description) values (%s, %s, %s, %s)"
        " on conflict (id) do nothing",
        ("p_contract0001", "u1", "契约项目", ""),
    ))
    run(db.execute(
        "insert into sessions (id, user_id, title, project_id)"
        " values (%s, %s, %s, %s) on conflict (id) do nothing",
        ("s1", "u1", "契约", "p_contract0001"),
    ))
    run(db.execute(
        "insert into messages (session_id, seq, role, content) values (%s, %s, 'user', %s)"
        " on conflict (session_id, seq) do nothing",
        ("s1", 1, "hi"),
    ))
    run(db.execute(
        "insert into runs (id, session_id, request_id, model_provider, model_id)"
        " values (%s, %s, %s, %s, %s) on conflict (id) do nothing",
        ("r1", "s1", "req1", "p", "m"),
    ))
    run(db.fetchone(
        "insert into events (run_id, seq, type, payload) values (%s, %s, %s, %s::jsonb)"
        " on conflict (run_id, seq) do nothing returning id",
        ("r1", 1, "agent_call", json.dumps({"a": 1})),
    ))


def test_columns_match_contract(store):
    db, _ = store
    for table, expected in EXPECTED_COLUMNS.items():
        assert _columns(db, table) == expected, f"{table} 列集合漂移"


def test_time_and_payload_types(store):
    db, _ = store
    _seed(db)
    row = run(db.fetchone("select created_at, updated_at from sessions where id = %s", ("s1",)))
    assert isinstance(row["created_at"], datetime) and isinstance(row["updated_at"], datetime)

    event = run(db.fetchone("select payload, created_at from events where run_id = %s", ("r1",)))
    assert event["payload"] == {"a": 1}
    assert isinstance(event["created_at"], datetime)

    # now() 方言：update 可用，读回仍是 datetime
    run(db.execute("update sessions set updated_at = now() where id = %s", ("s1",)))
    updated = run(db.fetchone("select updated_at from sessions where id = %s", ("s1",)))
    assert isinstance(updated["updated_at"], datetime)


def test_upsert_is_idempotent(store):
    db, _ = store
    _seed(db)
    _seed(db)  # 第二次：on conflict do nothing 全不报错、不增行
    counts = run(db.fetchone(
        "select (select count(*) from projects) as p, (select count(*) from sessions) as s,"
        " (select count(*) from messages) as m,"
        " (select count(*) from runs) as r, (select count(*) from events) as e"
    ))
    assert counts == {"p": 1, "s": 1, "m": 1, "r": 1, "e": 1}
    # 重复 (run_id, seq) 的 returning 不再返回行
    dup = run(db.fetchone(
        "insert into events (run_id, seq, type, payload) values (%s, %s, %s, %s::jsonb)"
        " on conflict (run_id, seq) do nothing returning id",
        ("r1", 1, "dup", json.dumps({})),
    ))
    assert dup is None


def test_cascade_delete(store):
    db, _ = store
    _seed(db)
    run(db.execute("delete from sessions where id = %s and user_id = %s", ("s1", "u1")))
    counts = run(db.fetchone(
        "select (select count(*) from messages) as m, (select count(*) from runs) as r,"
        " (select count(*) from events) as e"
    ))
    assert counts == {"m": 0, "r": 0, "e": 0}


def test_reopen_keeps_data(store):
    db, reopen = store
    _seed(db)
    db.close()
    again = reopen()
    try:
        row = run(again.fetchone("select title from sessions where id = %s", ("s1",)))
        assert row is not None and row["title"] == "契约"
        events = run(again.fetchall("select payload from events where run_id = %s", ("r1",)))
        assert [e["payload"] for e in events] == [{"a": 1}]
    finally:
        again.close()


def test_project_delete_cascades_sessions(store):
    """项目删除 → FK 级联删掉 session/messages/runs/events（docs/requirements/01_product_framework.md A2 的数据面）。"""
    db, _ = store
    _seed(db)
    run(db.execute("delete from projects where id = %s and user_id = %s", ("p_contract0001", "u1")))
    counts = run(db.fetchone(
        "select (select count(*) from sessions) as s, (select count(*) from messages) as m,"
        " (select count(*) from runs) as r, (select count(*) from events) as e"
    ))
    assert counts == {"s": 0, "m": 0, "r": 0, "e": 0}
