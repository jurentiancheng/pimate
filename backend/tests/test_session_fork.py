"""POST /api/sessions/{sid}/fork：从历史消息分支新会话（issue #28）。

覆盖验收标准：分支消息数量与顺序、项目归属一致、user_id 隔离（bob fork alice 的会话 →
404）、运行中会话只复制已落库消息、upToSeq 非法 → 400、原会话不受影响。
SQLite（必跑）与 PG（有 DSN 时跑）同一套断言。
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


def _messages(client: TestClient, headers: dict[str, str], sid: str) -> list[tuple[int, str, str]]:
    resp = client.get(f"/api/sessions/{sid}/messages", headers=headers)
    assert resp.status_code == 200
    return [(m["seq"], m["role"], m["content"]) for m in resp.json()["messages"]]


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
            pytest.skip("未配置 PG_DSN，跳过 PG fork 用例")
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


def test_fork_copies_messages_in_order_same_project(client: TestClient) -> None:
    """分支点之前（含）的消息按原 seq/role/content 复制；新会话与原会话同项目；原会话不变。"""
    project = client.post("/api/projects", json={"name": "fork-proj"}, headers=ALICE).json()
    pid = project["id"]
    sid = _make_session(client, ALICE, "调研", pid)
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(
        db,
        sid,
        [("user", "问题一"), ("assistant", "回答一"), ("user", "问题二")],
    )

    # fork 到第 2 条（含）：只复制 seq<=2 的消息
    resp = client.post(f"/api/sessions/{sid}/fork", json={"upToSeq": 2}, headers=ALICE)
    assert resp.status_code == 201, resp.text
    body = resp.json()
    forked = body["sessionId"]
    assert forked != sid
    assert body["projectId"] == pid
    assert body["title"] == "调研 · 分支"
    assert body["messageCount"] == 2

    # 新会话消息：seq/role/content 与原文一致、顺序不变
    assert _messages(client, ALICE, forked) == [
        (1, "user", "问题一"),
        (2, "assistant", "回答一"),
    ]
    # 原会话不受影响：3 条都在
    assert len(_messages(client, ALICE, sid)) == 3
    # 列表里两个会话同项目、标题各自正确
    items = {i["sessionId"]: i for i in client.get("/api/sessions", params={"projectId": pid}, headers=ALICE).json()["items"]}
    assert items[sid]["title"] == "调研"
    assert items[forked]["title"] == "调研 · 分支"
    assert items[forked]["projectId"] == pid


def test_fork_title_default_and_truncation(client: TestClient) -> None:
    """源标题空/「新会话」时用「新会话 · 分支」；拼接结果超 60 字符时截断。"""
    project = client.post("/api/projects", json={"name": "fork-title"}, headers=ALICE).json()
    pid = project["id"]
    db = client.app.state.db  # type: ignore[attr-defined]

    # 空标题 → 新会话 · 分支
    sid = _make_session(client, ALICE, "", pid)
    _seed_messages(db, sid, [("user", "q")])
    resp = client.post(f"/api/sessions/{sid}/fork", json={"upToSeq": 1}, headers=ALICE)
    assert resp.status_code == 201
    assert resp.json()["title"] == "新会话 · 分支"

    # 长标题（58 字符）→ 拼「 · 分支」（5 字符）后 63 字符，截断至 60：前 58 + " ·"
    long_title = "长" * 58
    sid2 = _make_session(client, ALICE, long_title, pid)
    _seed_messages(db, sid2, [("user", "q")])
    resp2 = client.post(f"/api/sessions/{sid2}/fork", json={"upToSeq": 1}, headers=ALICE)
    assert resp2.status_code == 201
    assert resp2.json()["title"] == "长" * 58 + " ·"
    assert len(resp2.json()["title"]) == 60


def test_fork_up_to_seq_validation(client: TestClient) -> None:
    """upToSeq 为 0 / 负数 / 超过最大 seq → 400 BAD_REQUEST；边界值合法。"""
    project = client.post("/api/projects", json={"name": "fork-validate"}, headers=ALICE).json()
    pid = project["id"]
    sid = _make_session(client, ALICE, "校验", pid)
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", "q1"), ("assistant", "a1"), ("user", "q2")])

    for bad in (0, -1, 4, 99):
        resp = client.post(f"/api/sessions/{sid}/fork", json={"upToSeq": bad}, headers=ALICE)
        assert resp.status_code == 400, (bad, resp.text)
        assert resp.json()["error"]["code"] == "BAD_REQUEST"

    # 边界：upToSeq=3（最大 seq）合法，复制全部 3 条
    ok = client.post(f"/api/sessions/{sid}/fork", json={"upToSeq": 3}, headers=ALICE)
    assert ok.status_code == 201
    assert ok.json()["messageCount"] == 3


def test_fork_not_found_and_user_isolation(client: TestClient) -> None:
    """越权与不存在同 404 SESSION_NOT_FOUND：bob fork alice 的会话、fork 不存在的会话。"""
    project = client.post("/api/projects", json={"name": "fork-iso"}, headers=ALICE).json()
    pid = project["id"]
    sid = _make_session(client, ALICE, "私有", pid)
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", "q")])

    # bob fork alice 的会话 → 404（越权与不存在同码）
    resp = client.post(f"/api/sessions/{sid}/fork", json={"upToSeq": 1}, headers=BOB)
    assert resp.status_code == 404, resp.text
    assert resp.json()["error"]["code"] == "SESSION_NOT_FOUND"
    # 不存在的会话同样 404
    resp2 = client.post("/api/sessions/s_nope/fork", json={"upToSeq": 1}, headers=ALICE)
    assert resp2.status_code == 404
    assert resp2.json()["error"]["code"] == "SESSION_NOT_FOUND"
    # bob 的项目列表里没有 alice 的项目（带他人 projectId 查会话 → 404，见 projects.get 归属校验）
    resp3 = client.get("/api/sessions", params={"projectId": pid}, headers=BOB)
    assert resp3.status_code == 404
    # 不带 projectId 时 bob 的列表里没有 alice 的会话
    bob_items = client.get("/api/sessions", headers=BOB).json()["items"]
    assert all(i["sessionId"] != sid for i in bob_items)


def test_fork_running_session_only_copies_persisted(client: TestClient) -> None:
    """运行中的会话可 fork：只取已落库消息（内存中未落库的不复制）。"""
    project = client.post("/api/projects", json={"name": "fork-running"}, headers=ALICE).json()
    pid = project["id"]
    sid = _make_session(client, ALICE, "运行中", pid)
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", "q1"), ("assistant", "a1")])

    resp = client.post(f"/api/sessions/{sid}/fork", json={"upToSeq": 2}, headers=ALICE)
    assert resp.status_code == 201
    assert resp.json()["messageCount"] == 2
    assert len(_messages(client, ALICE, resp.json()["sessionId"])) == 2


def test_fork_copy_to_another_project(client: TestClient) -> None:
    """issue #39：传 projectId = 复制到另一项目——副本沿用源标题（无「 · 分支」后缀）、
    归属目标项目；源会话的消息数与归属项目不变。"""
    src = client.post("/api/projects", json={"name": "src-proj"}, headers=ALICE).json()
    dst = client.post("/api/projects", json={"name": "dst-proj"}, headers=ALICE).json()
    sid = _make_session(client, ALICE, "技术讨论", src["id"])
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(
        db,
        sid,
        [("user", "问题一"), ("assistant", "回答一"), ("user", "问题二")],
    )

    # 全量复制：upToSeq = 最大 seq（3 条全带上）
    resp = client.post(
        f"/api/sessions/{sid}/fork",
        json={"upToSeq": 3, "projectId": dst["id"]},
        headers=ALICE,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    copied = body["sessionId"]
    assert copied != sid
    assert body["projectId"] == dst["id"]
    assert body["title"] == "技术讨论"  # 不加「 · 分支」后缀
    assert body["messageCount"] == 3

    # 副本消息与原会话一致（seq/role/content 原样、顺序不变）
    assert _messages(client, ALICE, copied) == [
        (1, "user", "问题一"),
        (2, "assistant", "回答一"),
        (3, "user", "问题二"),
    ]
    # 源会话不受影响：3 条都在、仍归属源项目
    assert len(_messages(client, ALICE, sid)) == 3
    src_items = {
        i["sessionId"]: i for i in client.get("/api/sessions", params={"projectId": src["id"]}, headers=ALICE).json()["items"]
    }
    assert src_items[sid]["projectId"] == src["id"]
    assert src_items[sid]["messageCount"] == 3
    # 副本出现在目标项目分组
    dst_items = {
        i["sessionId"]: i for i in client.get("/api/sessions", params={"projectId": dst["id"]}, headers=ALICE).json()["items"]
    }
    assert copied in dst_items
    assert dst_items[copied]["title"] == "技术讨论"
    assert dst_items[copied]["projectId"] == dst["id"]


def test_fork_copy_title_rules(client: TestClient) -> None:
    """issue #39：复制语义标题规则——沿用源标题；空/占位名用「新会话」；超 60 字符截断；都不加后缀。"""
    src = client.post("/api/projects", json={"name": "copy-title-src"}, headers=ALICE).json()
    dst = client.post("/api/projects", json={"name": "copy-title-dst"}, headers=ALICE).json()
    db = client.app.state.db  # type: ignore[attr-defined]

    # 空标题 → 新会话（不加后缀）
    sid = _make_session(client, ALICE, "", src["id"])
    _seed_messages(db, sid, [("user", "q")])
    resp = client.post(f"/api/sessions/{sid}/fork", json={"upToSeq": 1, "projectId": dst["id"]}, headers=ALICE)
    assert resp.status_code == 201
    assert resp.json()["title"] == "新会话"

    # 占位名「未命名会话」→ 新会话
    sid2 = _make_session(client, ALICE, "未命名会话", src["id"])
    _seed_messages(db, sid2, [("user", "q")])
    resp2 = client.post(f"/api/sessions/{sid2}/fork", json={"upToSeq": 1, "projectId": dst["id"]}, headers=ALICE)
    assert resp2.status_code == 201
    assert resp2.json()["title"] == "新会话"

    # 长标题（70 字符）→ 截断至 60（与重命名同限）
    long_title = "长" * 70
    sid3 = _make_session(client, ALICE, long_title, src["id"])
    _seed_messages(db, sid3, [("user", "q")])
    resp3 = client.post(f"/api/sessions/{sid3}/fork", json={"upToSeq": 1, "projectId": dst["id"]}, headers=ALICE)
    assert resp3.status_code == 201
    assert resp3.json()["title"] == "长" * 60
    assert len(resp3.json()["title"]) == 60


def test_fork_copy_same_project_conflict(client: TestClient) -> None:
    """issue #39：目标项目与源项目相同 → 409 BAD_REQUEST（消息说明「目标项目与源会话相同」）。"""
    pid = client.post("/api/projects", json={"name": "same-proj"}, headers=ALICE).json()["id"]
    sid = _make_session(client, ALICE, "同项目", pid)
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", "q")])

    resp = client.post(f"/api/sessions/{sid}/fork", json={"upToSeq": 1, "projectId": pid}, headers=ALICE)
    assert resp.status_code == 409, resp.text
    err = resp.json()["error"]
    assert err["code"] == "BAD_REQUEST"
    assert "相同" in err["message"]
    # 冲突时不产生新会话
    items = client.get("/api/sessions", params={"projectId": pid}, headers=ALICE).json()["items"]
    assert [i["sessionId"] for i in items] == [sid]


def test_fork_copy_project_not_found_and_isolation(client: TestClient) -> None:
    """issue #39：目标项目不存在或属于他人 → 404 PROJECT_NOT_FOUND（不泄露存在性）。"""
    src = client.post("/api/projects", json={"name": "copy-iso-src"}, headers=ALICE).json()
    sid = _make_session(client, ALICE, "隔离", src["id"])
    db = client.app.state.db  # type: ignore[attr-defined]
    _seed_messages(db, sid, [("user", "q")])

    # bob 的项目（alice 不可见）→ 404 PROJECT_NOT_FOUND
    bob_proj = client.post("/api/projects", json={"name": "bob-proj"}, headers=BOB).json()
    resp = client.post(
        f"/api/sessions/{sid}/fork", json={"upToSeq": 1, "projectId": bob_proj["id"]}, headers=ALICE
    )
    assert resp.status_code == 404, resp.text
    assert resp.json()["error"]["code"] == "PROJECT_NOT_FOUND"

    # 不存在的项目 id → 同样 404 PROJECT_NOT_FOUND（同码不泄露）
    resp2 = client.post(
        f"/api/sessions/{sid}/fork", json={"upToSeq": 1, "projectId": "p_000000000000"}, headers=ALICE
    )
    assert resp2.status_code == 404
    assert resp2.json()["error"]["code"] == "PROJECT_NOT_FOUND"

    # 非法格式的项目 id → 同样 404（不进 SQL，按不存在处理）
    resp3 = client.post(f"/api/sessions/{sid}/fork", json={"upToSeq": 1, "projectId": "not-a-pid"}, headers=ALICE)
    assert resp3.status_code == 404
    assert resp3.json()["error"]["code"] == "PROJECT_NOT_FOUND"

    # 冲突/404 都不该产生新会话：源项目会话数仍为 1
    items = client.get("/api/sessions", params={"projectId": src["id"]}, headers=ALICE).json()["items"]
    assert [i["sessionId"] for i in items] == [sid]


def test_fork_no_db_mode_returns_500(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """无库模式（无 SQLite/PG）→ 501 INTERNAL_ERROR，与 reset/导出一致。"""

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
    # 不建库：把 db 置 None（与无库部署同形）
    cfg.ensure_dirs()
    app = create_app(cfg)
    app.state.db = None
    with TestClient(app, client=("127.0.0.1", 50000)) as c:
        sid = c.post("/api/sessions", json={"title": "x"}, headers=ALICE).json()["sessionId"]
        resp = c.post(f"/api/sessions/{sid}/fork", json={"upToSeq": 1}, headers=ALICE)
        assert resp.status_code == 500
        assert resp.json()["error"]["code"] == "INTERNAL_ERROR"