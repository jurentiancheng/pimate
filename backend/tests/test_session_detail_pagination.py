"""GET /api/sessions/{sid}/detail 消息分页（issue #34）。

覆盖验收标准：默认全量（向后兼容）、limit 截断、beforeSeq 向前翻页、
limit/beforeSeq 非法值 400 BAD_REQUEST、用户隔离（bob 拿不到 alice 的会话）、
无库模式内存会话分页可用。SQLite（必跑）与 PG（有 DSN 时跑）同一套断言。
"""
from __future__ import annotations

import json
import os
import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.mcp import McpService

FAKE_PROBE: dict[str, Any] = {"servers": [], "errors": [], "note": "fake"}


def _dsn() -> str | None:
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


def _make_session(client: TestClient, headers: dict[str, str], title: str, project_id: str) -> str:
    resp = client.post("/api/sessions", json={"title": title, "projectId": project_id}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["sessionId"]


def _seed_messages(db: Any, sid: str, messages: list[tuple[str, str]]) -> None:
    """绕过模型直接写 messages 表（与 chat 落库同构：seq 从 1 递增、同步 message_count）。"""
    import asyncio

    async def _run() -> None:
        for i, (role, content) in enumerate(messages, start=1):
            await db.execute(
                "insert into messages (session_id, seq, role, content) values (%s, %s, %s, %s)",
                (sid, i, role, content),
            )
        await db.execute(
            "update sessions set message_count = %s where id = %s", (len(messages), sid)
        )

    asyncio.run(_run())


@pytest.fixture(params=["sqlite", "pg"])
def client(request: pytest.FixtureRequest, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return json.loads(json.dumps(FAKE_PROBE))

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)

    if request.param == "sqlite":
        cfg = Settings(
            runtime_dir=tmp_path / "runtime",
            driver="mock",
            pi_bin=str(tmp_path / "no-such-pi"),
            model_base_url="",
            auth_mode="gateway",
        )
    else:
        if not DSN:
            pytest.skip("未配置 PG_DSN，跳过 PG 分页用例")
        schema = f"agent_demo_test_{uuid.uuid4().hex[:8]}"
        cfg = Settings(
            runtime_dir=tmp_path / "runtime",
            driver="mock",
            pi_bin=str(tmp_path / "no-such-pi"),
            model_base_url="",
            pg_dsn=DSN or "",
            pg_schema=schema,
            auth_mode="gateway",
        )
        # 跑完即删 schema
        import atexit

        def _cleanup() -> None:
            import psycopg2

            conn = psycopg2.connect(DSN, connect_timeout=8)
            try:
                conn.autocommit = True
                with conn.cursor() as cur:
                    cur.execute(f"drop schema if exists {schema} cascade")
            finally:
                conn.close()

        atexit.register(_cleanup)
    cfg.ensure_dirs()
    with TestClient(create_app(cfg), client=("127.0.0.1", 50000)) as c:
        yield c


ALICE = {"X-User-Id": "alice"}
BOB = {"X-User-Id": "bob"}


def _seqs(detail: dict[str, Any]) -> list[int]:
    return [m["seq"] for m in detail["messages"]]


def test_detail_default_returns_all_messages(client: TestClient) -> None:
    """不传参数 = 全量返回（与现状一致，向后兼容）；无 page 字段。"""
    project = client.post("/api/projects", json={"name": "page-all"}, headers=ALICE).json()
    sid = _make_session(client, ALICE, "全量", project["id"])
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", f"q{i}") for i in range(1, 6)])

    detail = client.get(f"/api/sessions/{sid}/detail", headers=ALICE).json()
    assert _seqs(detail) == [1, 2, 3, 4, 5]
    assert "page" not in detail
    assert detail["title"] == "全量"


def test_detail_limit_returns_latest_n(client: TestClient) -> None:
    """limit=2 返回 seq 最大的 2 条（升序）；page.total 为全部消息数。"""
    project = client.post("/api/projects", json={"name": "page-limit"}, headers=ALICE).json()
    sid = _make_session(client, ALICE, "分页", project["id"])
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", f"q{i}") for i in range(1, 6)])

    detail = client.get(f"/api/sessions/{sid}/detail", params={"limit": 2}, headers=ALICE).json()
    assert _seqs(detail) == [4, 5]
    assert detail["page"] == {"hasMore": False, "total": 5}

    # limit 大于总数：返回全部，hasMore=False
    all_detail = client.get(f"/api/sessions/{sid}/detail", params={"limit": 99}, headers=ALICE).json()
    assert _seqs(all_detail) == [1, 2, 3, 4, 5]
    assert all_detail["page"] == {"hasMore": False, "total": 5}


def test_detail_before_seq_pages_backwards(client: TestClient) -> None:
    """beforeSeq 返回 seq < beforeSeq 的最近 N 条（升序）；hasMore 指示前面还有更早消息。"""
    project = client.post("/api/projects", json={"name": "page-before"}, headers=ALICE).json()
    sid = _make_session(client, ALICE, "向前翻", project["id"])
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", f"q{i}") for i in range(1, 11)])  # seq 1..10

    # 首页：最近 4 条 = seq 7..10，前面还有 1..6 → hasMore=False（未传 beforeSeq 时无法判断更早）
    first = client.get(
        f"/api/sessions/{sid}/detail", params={"limit": 4}, headers=ALICE
    ).json()
    assert _seqs(first) == [7, 8, 9, 10]
    assert first["page"] == {"hasMore": False, "total": 10}

    # 第二页：beforeSeq=7 → seq < 7 的最近 4 条 = 3..6，前面还有 1..2 → hasMore=True
    second = client.get(
        f"/api/sessions/{sid}/detail",
        params={"limit": 4, "beforeSeq": 7},
        headers=ALICE,
    ).json()
    assert _seqs(second) == [3, 4, 5, 6]
    assert second["page"] == {"hasMore": True, "total": 10}

    # 第三页：beforeSeq=3 → seq < 3 的最近 4 条 = 1..2（不足一页），前面无更早 → hasMore=False
    third = client.get(
        f"/api/sessions/{sid}/detail",
        params={"limit": 4, "beforeSeq": 3},
        headers=ALICE,
    ).json()
    assert _seqs(third) == [1, 2]
    assert third["page"] == {"hasMore": False, "total": 10}

    # beforeSeq=1：没有更早消息 → 空页
    empty = client.get(
        f"/api/sessions/{sid}/detail",
        params={"limit": 4, "beforeSeq": 1},
        headers=ALICE,
    ).json()
    assert _seqs(empty) == []
    assert empty["page"] == {"hasMore": False, "total": 10}


def test_detail_invalid_params_400(client: TestClient) -> None:
    """limit ≤ 0 / 超上限、beforeSeq < 1 → 400 BAD_REQUEST。"""
    project = client.post("/api/projects", json={"name": "page-invalid"}, headers=ALICE).json()
    sid = _make_session(client, ALICE, "校验", project["id"])
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", "q1")])

    for params in ({"limit": 0}, {"limit": -1}, {"limit": 201}, {"beforeSeq": 0}, {"beforeSeq": -5}):
        resp = client.get(f"/api/sessions/{sid}/detail", params=params, headers=ALICE)
        assert resp.status_code == 400, (params, resp.text)
        assert resp.json()["error"]["code"] == "BAD_REQUEST"

    # 合法边界：limit=1、limit=200（上限）、beforeSeq=1
    assert client.get(f"/api/sessions/{sid}/detail", params={"limit": 1}, headers=ALICE).status_code == 200
    assert (
        client.get(f"/api/sessions/{sid}/detail", params={"limit": 200}, headers=ALICE).status_code == 200
    )
    assert (
        client.get(f"/api/sessions/{sid}/detail", params={"beforeSeq": 1}, headers=ALICE).status_code == 200
    )


def test_detail_pagination_user_isolation(client: TestClient) -> None:
    """bob 拿不到 alice 的会话（分页参数不影响归属校验）：越权与不存在同 404。"""
    project = client.post("/api/projects", json={"name": "page-iso"}, headers=ALICE).json()
    sid = _make_session(client, ALICE, "私有", project["id"])
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", "q1"), ("assistant", "a1")])

    resp = client.get(
        f"/api/sessions/{sid}/detail", params={"limit": 1}, headers=BOB
    )
    assert resp.status_code == 404, resp.text
    assert resp.json()["error"]["code"] == "SESSION_NOT_FOUND"

    resp2 = client.get(
        "/api/sessions/s_nope/detail", params={"limit": 1, "beforeSeq": 5}, headers=ALICE
    )
    assert resp2.status_code == 404
    assert resp2.json()["error"]["code"] == "SESSION_NOT_FOUND"


def test_detail_pagination_runs_events_unaffected(client: TestClient) -> None:
    """分页只裁 messages；runs/events 仍全量返回（时间轴不随页裁剪）。"""
    project = client.post("/api/projects", json={"name": "page-runs"}, headers=ALICE).json()
    sid = _make_session(client, ALICE, "runs", project["id"])
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", "q1"), ("assistant", "a1"), ("user", "q2")])
    # 手工造一条 run + 事件（与 RunRecorder 落库同构），验证分页不影响它们
    import asyncio

    async def _seed_run() -> None:
        await db.execute(
            "insert into runs (id, session_id, request_id, model_provider, model_id)"
            " values (%s, %s, %s, %s, %s)",
            ("run_page_test", sid, "req_1", "mock", "mock-model"),
        )
        await db.execute(
            "insert into events (run_id, seq, type, name, status, duration_ms, payload)"
            " values (%s, %s, %s, %s, %s, %s, %s::jsonb)",
            ("run_page_test", 1, "skill", "demo", "ok", 5, "{}"),
        )

    asyncio.run(_seed_run())

    detail = client.get(f"/api/sessions/{sid}/detail", params={"limit": 1}, headers=ALICE).json()
    assert _seqs(detail) == [3]
    assert len(detail["runs"]) == 1
    assert detail["runs"][0]["runId"] == "run_page_test"
    assert len(detail["runs"][0]["events"]) == 1


def test_detail_pagination_no_db_mode(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """无库模式（db=None）：内存会话分页可用，形状与库模式一致（messages + page）。"""

    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return json.loads(json.dumps(FAKE_PROBE))

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)
    cfg = Settings(
        runtime_dir=tmp_path / "runtime",
        driver="mock",
        pi_bin=str(tmp_path / "no-such-pi"),
        model_base_url="",
        auth_mode="gateway",
    )
    cfg.ensure_dirs()
    app = create_app(cfg)
    app.state.db = None  # 与无库部署同形
    with TestClient(app, client=("127.0.0.1", 50000)) as c:
        sid = c.post("/api/sessions", json={"title": "x"}, headers=ALICE).json()["sessionId"]
        # 直接往内存会话塞消息（无库模式没有 messages 表）
        session = app.state.registry.sessions[sid]
        for i in range(1, 6):
            session.messages.append({"role": "user" if i % 2 else "assistant", "text": f"m{i}", "at": "t"})

        # 默认全量
        full = c.get(f"/api/sessions/{sid}/detail", headers=ALICE).json()
        assert _seqs(full) == [1, 2, 3, 4, 5]
        assert "page" not in full

        # limit=2 → 最后 2 条
        paged = c.get(f"/api/sessions/{sid}/detail", params={"limit": 2}, headers=ALICE).json()
        assert _seqs(paged) == [4, 5]
        assert paged["page"]["total"] == 5

        # beforeSeq=4 → seq < 4 的最后 2 条 = 2..3
        back = c.get(f"/api/sessions/{sid}/detail", params={"limit": 2, "beforeSeq": 4}, headers=ALICE).json()
        assert _seqs(back) == [2, 3]
        assert back["page"] == {"hasMore": True, "total": 5}