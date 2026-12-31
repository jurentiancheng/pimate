"""会话导出 Markdown 的端点契约（issue #13）。

导出不新增端点：前端用 GET /api/sessions/{sid}（标题）+ GET /api/sessions/{sid}/messages
拼 Markdown。这里守住两个前提：消息按 seq 升序、归属校验（越权与不存在同 404）。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.mcp import McpService


@pytest.fixture(autouse=True)
def _fake_probe(monkeypatch: pytest.MonkeyPatch) -> None:
    import json

    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return json.loads(
            json.dumps({"servers": [], "errors": [], "note": "fake probe"})
        )

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)


def _client(tmp_path: Path, **overrides: Any) -> TestClient:
    params: dict[str, Any] = {
        "runtime_dir": tmp_path / "runtime",
        "driver": "mock",
        "pi_bin": str(tmp_path / "no-such-pi"),
        "model_base_url": "",
    }
    params.update(overrides)
    cfg = Settings(**params)
    cfg.ensure_dirs()
    return TestClient(create_app(cfg), client=("127.0.0.1", 50000))


def _chat(client: TestClient, sid: str, message: str, headers: dict[str, str] | None = None) -> None:
    with client.stream(
        "POST",
        "/api/chat",
        json={"sessionId": sid, "message": message, "requestId": "r_export"},
        headers=headers,
    ) as resp:
        assert resp.status_code == 200, resp.read()
        for _ in resp.iter_lines():
            pass


def test_export_source_messages_sorted(client):
    sid = client.post("/api/sessions", json={"title": "导出测试"}).json()["sessionId"]
    _chat(client, sid, "你好")

    resp = client.get(f"/api/sessions/{sid}/messages")
    assert resp.status_code == 200, resp.text
    messages = resp.json()["messages"]
    assert len(messages) == 2
    seqs = [m["seq"] for m in messages]
    assert seqs == sorted(seqs), "导出源必须按 seq 升序（前端按此顺序输出）"
    assert messages[0]["role"] == "user"
    assert messages[1]["role"] == "assistant"
    assert messages[1]["content"]


def test_export_source_isolated_per_user(tmp_path):
    """gateway 模式下身份才生效：别人的会话 404（不泄露存在性）。"""
    with _client(tmp_path, auth_mode="gateway") as client:
        headers = {"X-User-Id": "alice"}
        sid = client.post("/api/sessions", json={}, headers=headers).json()["sessionId"]
        _chat(client, sid, "你好", headers=headers)

        resp = client.get(
            f"/api/sessions/{sid}/messages", headers={"X-User-Id": "bob"}
        )
        assert resp.status_code == 404
        assert resp.json()["error"]["code"] == "SESSION_NOT_FOUND"
        # 自己的会话仍可导出
        assert client.get(f"/api/sessions/{sid}/messages", headers=headers).status_code == 200


def test_empty_session_export_source_ok(client):
    sid = client.post("/api/sessions", json={"title": "空会话"}).json()["sessionId"]
    resp = client.get(f"/api/sessions/{sid}/messages")
    assert resp.status_code == 200, resp.text
    assert resp.json()["messages"] == [], "空会话导出源为空列表，前端生成仅含标题头的文件"