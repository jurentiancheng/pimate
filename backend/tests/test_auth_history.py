"""网关身份 + 会话历史（真实 PG，独立 schema，跑完即删）。

身份走 AUTH_MODE=gateway + 网关头 X-User-Id（账号体系已移除，见 docs/specs/02_architecture.md §4）。
PG 不可用时整体 skip：本地默认读 backend/.env 的 PG_DSN，也可用 TEST_PG_DSN 覆盖。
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
from app.services.history import redact
from app.services.mcp import McpService

FAKE_PROBE: dict[str, Any] = {
    "servers": [{"name": "mock-weather", "enabled": True, "exposure": "direct", "state": "connected",
                 "tools": ["get_weather"], "transport": "fake"}],
    "errors": [],
    "note": "fake probe",
}
WRITER = "writer"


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
pytestmark = pytest.mark.skipif(not DSN, reason="未配置 PG_DSN，跳过历史用例")


@pytest.fixture()
def schema() -> str:
    name = f"agent_demo_test_{uuid.uuid4().hex[:8]}"
    yield name
    import psycopg2

    conn = psycopg2.connect(DSN, connect_timeout=8)
    try:
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute(f"drop schema if exists {name} cascade")
    finally:
        conn.close()


@pytest.fixture()
def client(schema: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    cfg = Settings(
        runtime_dir=tmp_path / "runtime",
        driver="mock",
        pi_bin=str(tmp_path / "no-such-pi"),
        model_base_url="",
        pg_dsn=DSN or "",
        pg_schema=schema,
        auth_mode="gateway",
        write_user_ids=(WRITER,),
    )
    cfg.ensure_dirs()

    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return json.loads(json.dumps(FAKE_PROBE))

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)
    # 受信来源判定看 TCP 对端：TestClient 默认 "testclient" 不是 IP，要显式给回环地址
    with TestClient(create_app(cfg), client=("127.0.0.1", 50000)) as c:
        yield c


def _h(name: str) -> dict[str, str]:
    return {"X-User-Id": name}


# ------------------------------------------------------------------ 身份
def test_gateway_requires_user_header(client: TestClient) -> None:
    assert client.get("/api/sessions").status_code == 401
    assert client.post("/api/sessions", json={}).status_code == 401
    # 旧 Bearer 路径必须死掉：带 Authorization 但没有 X-User-Id 一样 401
    assert client.get("/api/sessions", headers={"Authorization": "Bearer legacy-token"}).status_code == 401
    assert client.get("/api/auth/me").status_code == 404  # 账号端点已移除


def test_gateway_rejects_bad_user_id(client: TestClient) -> None:
    for bad in ("../etc", "a/b", "", "x" * 65, ".hidden", "有中文".encode("utf-8")):
        resp = client.get("/api/sessions", headers={"X-User-Id": bad})
        assert resp.status_code == 401, f"{bad!r} 应被拒绝，实际 {resp.status_code}"
    # 大小写归一化：Alice → alice
    created = client.post("/api/sessions", json={}, headers=_h("Alice"))
    assert created.status_code == 201, created.text
    assert created.json()["userId"] == "alice"


# ------------------------------------------------------------------ 历史
def _chat(client: TestClient, headers: dict[str, str], sid: str, message: str) -> list[tuple[str, dict[str, Any]]]:
    frames: list[tuple[str, dict[str, Any]]] = []
    with client.stream("POST", "/api/chat", headers=headers, json={"sessionId": sid, "message": message}) as resp:
        assert resp.status_code == 200, resp.text
        event = ""
        for line in resp.iter_lines():
            if line.startswith("event:"):
                event = line[6:].strip()
            elif line.startswith("data:"):
                frames.append((event, json.loads(line[5:])))
    return frames


def test_run_and_events_are_recorded(client: TestClient) -> None:
    headers = _h("carol")
    sid = client.post("/api/sessions", headers=headers, json={}).json()["sessionId"]
    frames = _chat(client, headers, sid, "北京天气怎么样")
    assert any(e == "final_answer" for e, _ in frames)

    detail = client.get(f"/api/sessions/{sid}/detail", headers=headers).json()
    assert len(detail["messages"]) == 2
    assert detail["messages"][0]["role"] == "user"
    assert detail["messages"][1]["role"] == "assistant"

    assert len(detail["runs"]) == 1
    run = detail["runs"][0]
    assert run["stopReason"] == "stop"
    types = [e["type"] for e in run["events"]]
    assert "agent_call" in types
    assert all(e["status"] in {"ok", "error", "running"} for e in run["events"])

    listed = client.get("/api/sessions", headers=headers).json()["items"]
    assert len(listed) == 1
    assert listed[0]["title"].startswith("北京天气")
    assert listed[0]["runCount"] == 1


def test_sessions_are_isolated_per_user(client: TestClient) -> None:
    alice = _h("alice2")
    sid = client.post("/api/sessions", headers=alice, json={}).json()["sessionId"]
    _chat(client, alice, sid, "你好")

    bob = _h("bob2")
    assert client.get(f"/api/sessions/{sid}/detail", headers=bob).status_code == 404
    assert client.post("/api/chat", headers=bob, json={"sessionId": sid, "message": "hi"}).status_code == 404
    assert client.delete(f"/api/sessions/{sid}", headers=bob).status_code == 404
    assert client.get("/api/sessions", headers=bob).json()["items"] == []
    # 归属检查不靠内存注册表：清掉后仍 404（库里的 user_id 过滤）
    client.app.state.registry.sessions.clear()
    assert client.get(f"/api/sessions/{sid}/detail", headers=bob).status_code == 404
    assert client.get(f"/api/sessions/{sid}/detail", headers=alice).status_code == 200


def test_detail_works_after_process_restart(client: TestClient) -> None:
    """回归：会话只在库里（进程重启/空闲回收）时，详情接口仍要能打开。"""
    headers = _h("erin")
    sid = client.post("/api/sessions", headers=headers, json={}).json()["sessionId"]
    _chat(client, headers, sid, "记住暗号 4242")

    client.app.state.registry.sessions.clear()  # 等价于重启后端

    resp = client.get(f"/api/sessions/{sid}/detail", headers=headers)
    assert resp.status_code == 200, resp.text
    assert len(resp.json()["messages"]) == 2


def test_delete_removes_history(client: TestClient) -> None:
    headers = _h("dave")
    sid = client.post("/api/sessions", headers=headers, json={}).json()["sessionId"]
    _chat(client, headers, sid, "你好")

    # P2-4：删除会话要连磁盘原文一起清（pi 会话 JSONL / RPC 日志 / agent-dir）
    runtime = client.app.state.settings.user_runtime("dave")
    (runtime.pi_sessions_dir / f"20261228T000000_{sid}.jsonl").write_text("{}\n", encoding="utf-8")
    (runtime.logs_dir / f"{sid}.jsonl").write_text("{}\n", encoding="utf-8")
    agent_dir = runtime.agents_dir / sid
    assert agent_dir.is_dir(), "会话建好后应有 agent-dir"

    assert client.delete(f"/api/sessions/{sid}", headers=headers).status_code == 204
    assert client.get(f"/api/sessions/{sid}/detail", headers=headers).status_code == 404
    assert not list(runtime.pi_sessions_dir.glob(f"*_{sid}.jsonl"))
    assert not (runtime.logs_dir / f"{sid}.jsonl").exists()
    assert not agent_dir.exists()


# ------------------------------------------------------------------ 全局配置权限
def test_write_requires_write_user(client: TestClient) -> None:
    assert client.get("/api/skills").status_code == 401
    assert client.post("/api/skills", json={}).status_code == 401

    # 读：任何网关用户都行
    assert client.get("/api/skills", headers=_h("alice")).status_code == 200
    assert client.get("/api/mcp/servers", headers=_h("alice")).status_code == 200

    body = {"name": "probe-mcp", "command": "python3", "args": ["-c", "pass"]}
    assert client.post("/api/mcp/servers", json=body, headers=_h("normie")).status_code == 403
    assert client.patch("/api/mcp/servers/mock-weather", json={"description": "x"},
                        headers=_h("normie")).status_code == 403
    assert client.post("/api/mcp/servers/mock-weather/reconnect", headers=_h("normie")).status_code == 403

    created = client.post("/api/mcp/servers", json=body, headers=_h(WRITER))
    assert created.status_code == 201, created.text
    assert client.delete("/api/mcp/servers/probe-mcp", headers=_h(WRITER)).status_code == 204


def test_mcp_list_masks_env_and_headers(client: TestClient) -> None:
    headers = _h(WRITER)
    body = {
        "name": "kb-gw",
        "url": "http://127.0.0.1:3009/mcp",
        "headers": {"x-internal-key": "secret-value"},
    }
    assert client.post("/api/mcp/servers", json=body, headers=headers).status_code == 201

    items = client.get("/api/mcp/servers", headers=headers).json()["items"]
    kb = next(i for i in items if i["name"] == "kb-gw")
    assert kb["headers"] == {"x-internal-key": "***"}
    # 真实配置不能被占位符覆盖：PATCH 只改描述后，凭据应仍是原值
    client.patch("/api/mcp/servers/kb-gw", json={"description": "x"}, headers=headers)
    raw = client.app.state.mcp_svc.load_config()["mcpServers"]["kb-gw"]
    assert raw["headers"]["x-internal-key"] == "secret-value"


# ------------------------------------------------------------------ 录制契约
def test_skill_event_is_recorded(client: TestClient) -> None:
    import asyncio

    from app.services.history import RunRecorder

    headers = _h("erin")
    sid = client.post("/api/sessions", headers=headers, json={}).json()["sessionId"]
    db = client.app.state.db

    async def record() -> None:
        rec = RunRecorder(db, session_id=sid, user_id="u", message="hi", request_id="r1",
                          model_provider="p", model_id="m")
        await rec.observe("run_started", {"runId": "run_skill_probe"})
        await rec.observe("skill_invoked", {"skill": {"name": "calculator", "description": "算术"},
                                            "via": "command"})

    asyncio.run(record())
    detail = client.get(f"/api/sessions/{sid}/detail", headers=headers).json()
    skill_events = [e for r in detail["runs"] for e in r["events"] if e["type"] == "skill"]
    assert len(skill_events) == 1
    assert skill_events[0]["name"] == "calculator"
    assert skill_events[0]["payload"]["description"] == "算术"


def test_messages_are_redacted(client: TestClient) -> None:
    import asyncio

    from app.services.history import RunRecorder

    headers = _h("frank")
    sid = client.post("/api/sessions", headers=headers, json={}).json()["sessionId"]
    secret = "sk-" + "live-" + "0123456789abcdef0123456789abcdef"

    async def record() -> None:
        rec = RunRecorder(client.app.state.db, session_id=sid, user_id="u",
                          message=f"记住 {secret}", request_id="r1", model_provider="p", model_id="m")
        await rec.observe("run_started", {"runId": "run_redact_probe"})

    asyncio.run(record())
    detail = client.get(f"/api/sessions/{sid}/detail", headers=headers).json()
    assert secret not in detail["messages"][0]["content"]


def test_messages_endpoint_returns_history_after_restart(client: TestClient) -> None:
    headers = _h("gina")
    sid = client.post("/api/sessions", headers=headers, json={}).json()["sessionId"]
    _chat(client, headers, sid, "你好")

    client.app.state.registry.sessions.clear()  # 等价于重启后端

    messages = client.get(f"/api/sessions/{sid}/messages", headers=headers).json()["messages"]
    assert len(messages) == 2
    assert messages[0]["role"] == "user"


def test_rename_persists_in_database(client: TestClient) -> None:
    """重命名（issue #12）落库：清掉内存注册表后，列表 / 详情仍读到新标题。"""
    headers = _h("henry")
    sid = client.post("/api/sessions", headers=headers, json={"title": "原标题"}).json()["sessionId"]

    resp = client.patch(f"/api/sessions/{sid}", json={"title": "新标题"}, headers=headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["title"] == "新标题"

    client.app.state.registry.sessions.clear()  # 等价于重启后端
    listed = client.get("/api/sessions", headers=headers).json()["items"]
    assert next(i for i in listed if i["sessionId"] == sid)["title"] == "新标题"
    # 越权改名 404，且原标题不被篡改
    other = _h("irene")
    assert client.patch(f"/api/sessions/{sid}", json={"title": "x"}, headers=other).status_code == 404
    detail = client.get(f"/api/sessions/{sid}/detail", headers=headers).json()
    assert detail["title"] == "新标题"


def test_connection_pool_not_exhausted(client: TestClient) -> None:
    """回归：_run_sync 曾在 try 里 return，导致连接永不还池（8 次请求后全挂）。"""
    for _ in range(12):
        resp = client.get("/api/sessions", headers=_h("poolprobe"))
        assert resp.status_code == 200, resp.text


# ------------------------------------------------------------------ 脱敏
def test_redact_masks_secrets() -> None:
    raw = {
        "env": "PI_API_KEY=«redacted:sk-…»",
        "dsn": "postgresql://postgres:***@10.0.0.1:5432/project",
        "auth": "Bearer abcdefghijklmnop1234",
    }
    out = redact(raw)
    text = json.dumps(out, ensure_ascii=False)
    assert "«redacted:sk-…»" not in text
    assert "abcdefghijklmnop1234" not in text
