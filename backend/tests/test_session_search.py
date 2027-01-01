"""会话搜索（issue #15）：GET /api/sessions?q= 标题 + 消息全文，大小写不敏感。

覆盖：命中（标题/消息/大小写）、LIKE 通配符转义（% 与 _ 按字面匹配）、用户隔离、
projectId + q 组合、空 q 不过滤、越权 404 语义（bob 搜不到 alice 的会话）。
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


def _chat(client: TestClient, headers: dict[str, str], sid: str, message: str) -> None:
    with client.stream(
        "POST", "/api/chat", headers=headers, json={"sessionId": sid, "message": message}
    ) as resp:
        assert resp.status_code == 200, resp.text
        for _ in resp.iter_lines():
            pass


def _ids(items: list[dict[str, Any]]) -> set[str]:
    return {i["sessionId"] for i in items}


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
            pytest.skip("未配置 PG_DSN，跳过 PG 搜索用例")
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


def _make_session(client: TestClient, headers: dict[str, str], title: str | None = None) -> str:
    resp = client.post("/api/sessions", json={"title": title} if title else {}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["sessionId"]


def test_search_hits_title_case_insensitive(client: TestClient) -> None:
    headers = ALICE
    s1 = _make_session(client, headers, "Quarterly Budget Review")
    s2 = _make_session(client, headers, "grocery list")
    _chat(client, headers, s2, "买牛奶和面包")

    items = client.get("/api/sessions", params={"q": "budget"}, headers=headers).json()["items"]
    assert _ids(items) == {s1}
    items = client.get("/api/sessions", params={"q": "BUDGET"}, headers=headers).json()["items"]
    assert _ids(items) == {s1}


def test_search_hits_message_content(client: TestClient) -> None:
    headers = ALICE
    s_hit = _make_session(client, headers, "随便起的标题")
    _chat(client, headers, s_hit, "帮我查一下 Kubernetes 的调度策略")
    s_miss = _make_session(client, headers, "另一个会话")
    _chat(client, headers, s_miss, "今天天气怎么样")

    items = client.get("/api/sessions", params={"q": "kubernetes"}, headers=headers).json()["items"]
    assert _ids(items) == {s_hit}
    # 大小写不敏感（消息里是大写 K）
    items = client.get("/api/sessions", params={"q": "kubernetes".upper()}, headers=headers).json()["items"]
    assert _ids(items) == {s_hit}


def test_search_wildcards_are_literal(client: TestClient) -> None:
    """LIKE 通配符 % 与 _ 必须按字面匹配，不能把搜索词当模式。"""
    headers = ALICE
    s_wild = _make_session(client, headers, "100% 达成率")
    s_plain = _make_session(client, headers, "100x 达成率")
    _chat(client, headers, s_wild, "含下划线 _literal 的内容")
    _chat(client, headers, s_plain, "普通内容")

    # 搜 "100%"：只命中字面含 % 的标题，不能命中 100x
    items = client.get("/api/sessions", params={"q": "100%"}, headers=headers).json()["items"]
    assert _ids(items) == {s_wild}
    # 搜 "_"：只命中字面含下划线的消息，不能把任意单字符当通配
    items = client.get("/api/sessions", params={"q": "_literal"}, headers=headers).json()["items"]
    assert _ids(items) == {s_wild}


def test_search_is_isolated_per_user(client: TestClient) -> None:
    alice_sid = _make_session(client, ALICE, "alice 的 secret 计划")
    _chat(client, ALICE, alice_sid, "alice 的 private note")

    bob_items = client.get("/api/sessions", params={"q": "secret"}, headers=BOB).json()["items"]
    assert bob_items == []
    bob_items = client.get("/api/sessions", params={"q": "private"}, headers=BOB).json()["items"]
    assert bob_items == []
    # alice 自己能搜到
    items = client.get("/api/sessions", params={"q": "secret"}, headers=ALICE).json()["items"]
    assert _ids(items) == {alice_sid}
    # 越权与不存在同语义：bob 直接 GET alice 的会话 → 404（不是 403，不泄露存在性）
    assert client.get(f"/api/sessions/{alice_sid}", headers=BOB).status_code == 404


def test_search_combined_with_project_filter(client: TestClient) -> None:
    headers = ALICE
    p1 = client.post("/api/projects", json={"name": "项目一"}, headers=headers).json()["id"]
    p2 = client.post("/api/projects", json={"name": "项目二"}, headers=headers).json()["id"]
    s1 = _make_session(client, headers, "budget planning")
    client.post("/api/sessions", json={"title": "budget notes", "projectId": p2}, headers=headers)
    # 把 s1 挪到 p1（新建时落默认项目，这里直接改库验证组合过滤）
    db = client.app.state.db
    import asyncio

    async def _move() -> None:
        await db.execute("update sessions set project_id = %s where id = %s", (p1, s1))

    client.app.state.registry  # noqa: B018 - 仅确保 app 已建好
    # TestClient 的请求都在自己事件循环里跑；这里用独立循环执行同步协程
    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(_move())
    finally:
        loop.close()

    items = client.get(
        "/api/sessions", params={"q": "budget", "projectId": p1}, headers=headers
    ).json()["items"]
    assert _ids(items) == {s1}
    items = client.get(
        "/api/sessions", params={"q": "budget", "projectId": p2}, headers=headers
    ).json()["items"]
    assert len(items) == 1 and items[0]["sessionId"] != s1


def test_empty_query_returns_all(client: TestClient) -> None:
    headers = ALICE
    _make_session(client, headers, "会话甲")
    _make_session(client, headers, "会话乙")
    all_items = client.get("/api/sessions", headers=headers).json()["items"]
    blank_items = client.get("/api/sessions", params={"q": "   "}, headers=headers).json()["items"]
    assert _ids(all_items) == _ids(blank_items)
    assert len(all_items) >= 2


def test_search_no_match_returns_empty_list(client: TestClient) -> None:
    headers = ALICE
    _make_session(client, headers, "存在")
    items = client.get("/api/sessions", params={"q": "不存在的关键词xyz"}, headers=headers).json()["items"]
    assert items == []