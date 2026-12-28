"""开放 API /openapi/v1 测试（SQLite，docs/36 §6 / §9-10）。

覆盖：gateway 无头 401、local 可达、建会话 201、SSE session_ready..done、同 requestId 409、
DELETE 204、/skills 不暴露 404、413 / 429、审计 JSONL 带 requestId、apps/mcp-servers/probe。
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def parse_sse(lines: list[str]) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    name: str | None = None
    data: list[str] = []
    for line in lines:
        if line == "":
            if data:
                events.append((name or "message", json.loads("\n".join(data))))
            name, data = None, []
            continue
        if line.startswith(":"):
            continue
        if line.startswith("event: "):
            name = line[len("event: ") :].strip()
        elif line.startswith("data: "):
            data.append(line[len("data: ") :])
    if data:
        events.append((name or "message", json.loads("\n".join(data))))
    return events


def openapi_chat(client: TestClient, sid: str, message: str, request_id: str | None = None):
    body: dict[str, Any] = {"sessionId": sid, "message": message}
    if request_id:
        body["requestId"] = request_id
    with client.stream("POST", "/openapi/v1/chat", json=body) as resp:
        assert resp.status_code == 200, resp.read()
        assert resp.headers["content-type"].startswith("text/event-stream")
        return parse_sse(list(resp.iter_lines()))


def _audit_lines(settings: Settings) -> list[dict[str, Any]]:
    files = sorted((settings.runtime_dir / "logs").glob("openapi-audit-*.jsonl"))
    assert files, "审计文件不存在"
    return [json.loads(line) for line in files[-1].read_text(encoding="utf-8").splitlines() if line]


# ---------------------------------------------------------------- 身份
def test_gateway_openapi_requires_identity(tmp_path: Path, monkeypatch):
    from app.services.mcp import McpService

    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return {"servers": [], "errors": [], "note": "fake"}

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)
    apps_dir = tmp_path / "apps"
    (apps_dir / "demo").mkdir(parents=True)
    (apps_dir / "demo" / "app.yaml").write_text("id: demo\nname: d\ndescription: d\nowner: o\n", encoding="utf-8")
    cfg = Settings(
        runtime_dir=tmp_path / "runtime",
        apps_dir=apps_dir,
        driver="mock",
        pi_bin=str(tmp_path / "no-such-pi"),
        model_base_url="",
        auth_mode="gateway",
    )
    cfg.ensure_dirs()
    with TestClient(create_app(cfg), client=("127.0.0.1", 50000)) as c:
        assert c.get("/openapi/v1/sessions").status_code == 401
        assert c.post("/openapi/v1/sessions", json={}).status_code == 401
        assert c.post("/openapi/v1/chat", json={"sessionId": "s_x", "message": "hi"}).status_code == 401
        # 带 X-User-Id 即通
        assert c.get("/openapi/v1/sessions", headers={"X-User-Id": "alice"}).status_code == 200


# ---------------------------------------------------------------- local 全链路
def test_local_openapi_session_and_chat(client: TestClient, settings: Settings):
    # local 下 /openapi/v1 可达（uid=local）
    created = client.post("/openapi/v1/sessions", json={"title": "开放 API"})
    assert created.status_code == 201, created.text
    sid = created.json()["sessionId"]
    assert created.json()["userId"] == "local"

    events = openapi_chat(client, sid, "北京天气怎么样？", request_id="req-open-1")
    names = [n for n, _d in events]
    assert names[0] == "session_ready" and names[-1] == "done"
    assert "final_answer" in names
    assert any(n == "mcp_call_finished" for n in names)

    # 审计：SSE 一条记录带 requestId / runId / status 200
    audit = _audit_lines(settings)
    chat_records = [r for r in audit if r["path"] == "/openapi/v1/chat"]
    assert chat_records, audit
    rec = chat_records[-1]
    assert rec["requestId"] == "req-open-1"
    assert rec["userId"] == "local"
    assert rec["status"] == 200
    assert rec["runId"] == dict(events)["run_started"]["runId"]
    assert set(rec) == {
        "ts", "requestId", "userId", "appId", "method", "path", "status", "runId", "hmacOk", "latencyMs", "ip",
    }

    # 同 (sessionId, requestId) 再打 → 409 DUPLICATE_REQUEST
    dup = client.post("/openapi/v1/chat", json={"sessionId": sid, "message": "hi", "requestId": "req-open-1"})
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "DUPLICATE_REQUEST"

    # 列表 / 详情 / 消息
    assert any(i["sessionId"] == sid for i in client.get("/openapi/v1/sessions").json()["items"])
    assert client.get(f"/openapi/v1/sessions/{sid}").status_code == 200
    messages = client.get(f"/openapi/v1/sessions/{sid}/messages").json()["messages"]
    assert [m["role"] for m in messages] == ["user", "assistant"]

    # DELETE 204 → 再取 404
    assert client.delete(f"/openapi/v1/sessions/{sid}").status_code == 204
    assert client.get(f"/openapi/v1/sessions/{sid}").status_code == 404


def test_openapi_does_not_expose_skills(client: TestClient):
    assert client.get("/openapi/v1/skills").status_code == 404
    assert client.post("/openapi/v1/skills", json={}).status_code == 404


def test_openapi_apps_and_mcp(client: TestClient):
    apps = client.get("/openapi/v1/apps").json()["items"]
    assert any(a["id"] == "demo" for a in apps)
    assert client.get("/openapi/v1/apps/demo").status_code == 200
    assert client.get("/openapi/v1/apps/nope").status_code == 404

    # 挂一个全局 MCP server 再查 app 的 mcp-servers + 单条强制探针
    assert client.post(
        "/api/mcp/servers", json={"name": "probe-srv", "url": "http://127.0.0.1:3009/mcp"}
    ).status_code == 201
    body = client.get("/openapi/v1/apps/demo/mcp-servers").json()
    assert "items" in body and "errors" in body
    item = next(i for i in body["items"] if i["name"] == "probe-srv")
    assert set(item) == {"name", "transport", "url", "state", "exposure", "tools", "error"}
    assert "headers" not in item and "env" not in item  # 凭据不对外

    probed = client.post("/openapi/v1/apps/demo/mcp-servers/probe-srv/probe")
    assert probed.status_code == 200, probed.text
    assert probed.json()["item"]["name"] == "probe-srv"
    assert client.post("/openapi/v1/apps/demo/mcp-servers/nope/probe").status_code == 404


# ---------------------------------------------------------------- 413 / 429
def test_openapi_message_too_large_413(client: TestClient):
    sid = client.post("/openapi/v1/sessions", json={}).json()["sessionId"]
    resp = client.post("/openapi/v1/chat", json={"sessionId": sid, "message": "x" * (16 * 1024 + 1)})
    assert resp.status_code == 413
    assert resp.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"


def test_openapi_body_too_large_413(client: TestClient):
    resp = client.post("/openapi/v1/sessions", content=b"{" + b" " * (64 * 1024 + 10) + b"}",
                       headers={"Content-Type": "application/json"})
    assert resp.status_code == 413
    assert resp.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"


def test_openapi_rate_limited_429(client: TestClient):
    for _ in range(60):
        assert client.get("/openapi/v1/sessions").status_code == 200
    resp = client.get("/openapi/v1/sessions")
    assert resp.status_code == 429
    assert resp.json()["error"]["code"] == "RATE_LIMITED"


def test_cors_allows_desktop_bundle_origin(client: TestClient):
    # desktop/main.js 用 app://bundle 托管前端（docs/36 §3.3）
    assert "app://bundle" in Settings().cors_origins
    assert "app://murre" in Settings().cors_origins
    resp = client.get("/api/health", headers={"Origin": "app://bundle"})
    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "app://bundle"


def test_openapi_app_limits_429(tmp_path: Path, monkeypatch):
    """app 级 rpm 阈值叠加在全局限流上（docs/36 §6.3）：超限 429 RATE_LIMITED。"""
    from app.services.mcp import McpService

    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return {"servers": [], "errors": [], "note": "fake"}

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)
    apps_dir = tmp_path / "apps"
    for aid, extra in (("demo", ""), ("limited", "limits:\n  rpm: 2\n")):
        d = apps_dir / aid
        d.mkdir(parents=True)
        (d / "app.yaml").write_text(
            f"id: {aid}\nname: {aid}\ndescription: d\nowner: o\n{extra}", encoding="utf-8"
        )
    cfg = Settings(
        runtime_dir=tmp_path / "runtime",
        apps_dir=apps_dir,
        driver="mock",
        pi_bin=str(tmp_path / "no-such-pi"),
        model_base_url="",
    )
    cfg.ensure_dirs()
    with TestClient(create_app(cfg)) as c:
        for _ in range(2):
            assert c.post("/openapi/v1/sessions", json={"appId": "limited"}).status_code == 201
        resp = c.post("/openapi/v1/sessions", json={"appId": "limited"})
        assert resp.status_code == 429
        assert resp.json()["error"]["code"] == "RATE_LIMITED"
        # 其他 app 不受该 app 阈值影响
        assert c.post("/openapi/v1/sessions", json={"appId": "demo"}).status_code == 201


def test_openapi_yaml_mcp_declaration_not_500(client: TestClient, settings: Settings):
    """P2-3：app 声明 .yaml 的 mcp 文件时，/openapi/v1 读法要与 services/apps.py 一致（YAML）。"""
    app_dir = settings.apps_dir / "yamlmcp"
    app_dir.mkdir(parents=True)
    (app_dir / "app.yaml").write_text(
        "id: yamlmcp\nname: yaml 系统\ndescription: d\nowner: o\nmcp: mcp.yaml\n", encoding="utf-8"
    )
    (app_dir / "mcp.yaml").write_text(
        "mcpServers:\n  y-srv:\n    url: http://127.0.0.1:3009/mcp\n", encoding="utf-8"
    )
    client.app.state.apps.load()  # 模拟后端启动加载 apps/

    resp = client.get("/openapi/v1/apps/yamlmcp/mcp-servers")
    assert resp.status_code == 200, resp.text
    assert any(i["name"] == "y-srv" for i in resp.json()["items"]), resp.text


def test_openapi_idempotency_is_per_user(tmp_path: Path, monkeypatch):
    """P2-1：幂等查重带归属——bob 拿 alice 的 sessionId+requestId 是 404，不是 409。"""
    from app.services.mcp import McpService

    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return {"servers": [], "errors": [], "note": "fake"}

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)
    apps_dir = tmp_path / "apps"
    (apps_dir / "demo").mkdir(parents=True)
    (apps_dir / "demo" / "app.yaml").write_text("id: demo\nname: d\ndescription: d\nowner: o\n", encoding="utf-8")
    cfg = Settings(
        runtime_dir=tmp_path / "runtime",
        apps_dir=apps_dir,
        driver="mock",
        pi_bin=str(tmp_path / "no-such-pi"),
        model_base_url="",
        auth_mode="gateway",
    )
    cfg.ensure_dirs()
    alice = {"X-User-Id": "alice"}
    bob = {"X-User-Id": "bob"}
    with TestClient(create_app(cfg), client=("127.0.0.1", 50000)) as c:
        sid = c.post("/api/sessions", json={}, headers=alice).json()["sessionId"]
        with c.stream(
            "POST", "/openapi/v1/chat", headers=alice,
            json={"sessionId": sid, "message": "hi", "requestId": "R-idem"},
        ) as resp:
            assert resp.status_code == 200, resp.read()
            list(resp.iter_lines())

        dup = c.post("/openapi/v1/chat", headers=bob, json={"sessionId": sid, "message": "hi", "requestId": "R-idem"})
        assert dup.status_code == 404, dup.text
        assert dup.json()["error"]["code"] == "SESSION_NOT_FOUND"

        again = c.post("/openapi/v1/chat", headers=alice, json={"sessionId": sid, "message": "hi", "requestId": "R-idem"})
        assert again.status_code == 409
        assert again.json()["error"]["code"] == "DUPLICATE_REQUEST"
