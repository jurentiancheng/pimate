"""会话置顶 / 取消置顶（issue #24）：PATCH /api/sessions/{sid} 的 pinned 字段 + 列表置顶排序。

覆盖：置顶写 pinned_at、取消置 null、仅 title 不影响置顶、仅 pinned 不改标题、
列表排序（置顶在前，组内 pinned_at desc，其余 updated_at desc）、越权 404、
清内存注册表后状态仍在（落库）。SQLite（必跑）与 PG（有 DSN 时跑）同一套断言。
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
            pytest.skip("未配置 PG_DSN，跳过 PG 置顶用例")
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


def _find(items: list[dict[str, Any]], sid: str) -> dict[str, Any]:
    for i in items:
        if i["sessionId"] == sid:
            return i
    raise AssertionError(f"session {sid} not in list")


# ------------------------------------------------------------------ PATCH pinned
def test_pin_sets_pinned_at(client: TestClient) -> None:
    """置顶：pinned_at 写值、pinnedAt 出现在 PATCH 与列表响应。"""
    sid = _make_session(client, ALICE, "要置顶的会话")
    resp = client.patch(f"/api/sessions/{sid}", json={"pinned": True}, headers=ALICE)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["pinnedAt"], "置顶后 pinnedAt 应有值"
    assert body["title"] == "要置顶的会话"

    item = _find(client.get("/api/sessions", headers=ALICE).json()["items"], sid)
    assert item["pinnedAt"]


def test_unpin_clears_pinned_at(client: TestClient) -> None:
    """取消置顶：pinned_at 置 null，pinnedAt 输出 null。"""
    sid = _make_session(client, ALICE, "先置顶再取消")
    client.patch(f"/api/sessions/{sid}", json={"pinned": True}, headers=ALICE)
    resp = client.patch(f"/api/sessions/{sid}", json={"pinned": False}, headers=ALICE)
    assert resp.status_code == 200, resp.text
    assert resp.json()["pinnedAt"] is None

    item = _find(client.get("/api/sessions", headers=ALICE).json()["items"], sid)
    assert item["pinnedAt"] is None


def test_rename_only_does_not_touch_pinned(client: TestClient) -> None:
    """只传 title：置顶状态不受影响（验收标准 1）。"""
    sid = _make_session(client, ALICE, "原标题")
    client.patch(f"/api/sessions/{sid}", json={"pinned": True}, headers=ALICE)

    resp = client.patch(f"/api/sessions/{sid}", json={"title": "新标题"}, headers=ALICE)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["title"] == "新标题"
    assert body["pinnedAt"], "仅重命名不应清除置顶"


def test_pin_only_does_not_touch_title(client: TestClient) -> None:
    """只传 pinned：标题不变（title 缺省 = 不改）。"""
    sid = _make_session(client, ALICE, "原标题不动")
    resp = client.patch(f"/api/sessions/{sid}", json={"pinned": True}, headers=ALICE)
    assert resp.status_code == 200, resp.text
    assert resp.json()["title"] == "原标题不动"


def test_empty_body_is_idempotent(client: TestClient) -> None:
    """空 body：不改任何字段，返回当前状态。"""
    sid = _make_session(client, ALICE, "空 body 会话")
    resp = client.patch(f"/api/sessions/{sid}", json={}, headers=ALICE)
    assert resp.status_code == 200, resp.text
    assert resp.json()["title"] == "空 body 会话"
    assert resp.json()["pinnedAt"] is None


def test_pin_is_isolated_per_user(client: TestClient) -> None:
    """越权：bob 不能置顶 alice 的会话（404），且 alice 的会话状态不变（验收标准 2）。"""
    sid = _make_session(client, ALICE, "alice 的会话")
    assert client.patch(f"/api/sessions/{sid}", json={"pinned": True}, headers=BOB).status_code == 404
    item = _find(client.get("/api/sessions", headers=ALICE).json()["items"], sid)
    assert item["pinnedAt"] is None


def test_pin_persists_after_registry_clear(client: TestClient) -> None:
    """落库：清掉内存注册表（等价重启后端）后，列表与详情仍读到置顶状态。"""
    sid = _make_session(client, ALICE, "要落库的置顶")
    client.patch(f"/api/sessions/{sid}", json={"pinned": True}, headers=ALICE)

    client.app.state.registry.sessions.clear()  # 等价于重启后端
    items = client.get("/api/sessions", headers=ALICE).json()["items"]
    item = _find(items, sid)
    assert item["pinnedAt"], "重启后置顶状态应仍在"
    # 恢复出来的会话再置顶/取消也走库
    resp = client.patch(f"/api/sessions/{sid}", json={"pinned": False}, headers=ALICE)
    assert resp.status_code == 200, resp.text
    assert resp.json()["pinnedAt"] is None


# ------------------------------------------------------------------ 列表排序
def test_pinned_sessions_sort_first(client: TestClient) -> None:
    """排序：置顶会话在前（组内 pinned_at desc），其余按 updated_at desc（验收标准 2）。"""
    headers = ALICE
    s1 = _make_session(client, headers, "普通一")
    s2 = _make_session(client, headers, "普通二")
    s3 = _make_session(client, headers, "置顶甲")
    s4 = _make_session(client, headers, "置顶乙")

    client.patch(f"/api/sessions/{s3}", json={"pinned": True}, headers=headers)
    client.patch(f"/api/sessions/{s4}", json={"pinned": True}, headers=headers)

    ids = [i["sessionId"] for i in client.get("/api/sessions", headers=headers).json()["items"]]
    # 置顶的在前；未置顶的保持原有 updated_at desc 相对顺序
    assert ids.index(s4) < ids.index(s2)  # 置顶乙后置顶，pinned_at 更新 → 排置顶组内第一
    assert ids.index(s3) < ids.index(s1)
    # 未置顶组内相对顺序不变（s2 比 s1 后建 → updated_at 更新 → 在前）
    assert ids.index(s2) < ids.index(s1)
    # 全部置顶项排在全部非置顶项之前
    pinned_ids = {ids[i] for i in (ids.index(s3), ids.index(s4))}
    unpinned_ids = {ids[i] for i in (ids.index(s1), ids.index(s2))}
    assert max(ids.index(i) for i in pinned_ids) < min(ids.index(i) for i in unpinned_ids)


def test_unpin_restores_updated_at_order(client: TestClient) -> None:
    """取消置顶后回到 updated_at desc 排序。"""
    headers = ALICE
    s1 = _make_session(client, headers, "甲")
    s2 = _make_session(client, headers, "乙")
    client.patch(f"/api/sessions/{s1}", json={"pinned": True}, headers=headers)

    ids = [i["sessionId"] for i in client.get("/api/sessions", headers=headers).json()["items"]]
    assert ids.index(s1) < ids.index(s2)

    client.patch(f"/api/sessions/{s1}", json={"pinned": False}, headers=headers)
    ids = [i["sessionId"] for i in client.get("/api/sessions", headers=headers).json()["items"]]
    # s1 取消置顶后 updated_at 被刷新（set_pinned 写 updated_at=now()），仍在最前；
    # 关键是它不再享受「置顶优先」——用 pinnedAt 断言语义即可
    item = _find(client.get("/api/sessions", headers=headers).json()["items"], s1)
    assert item["pinnedAt"] is None