"""网关身份 / HMAC / 写权限 / 来源与 Host 校验（SQLite 即可，不依赖 PG）。

覆盖 docs/36 §9 的 1–7、10。
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import time
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.mcp import McpService

FAKE_PROBE: dict[str, Any] = {
    "servers": [
        {
            "name": "mock-weather",
            "enabled": True,
            "exposure": "direct",
            "state": "connected",
            "tools": ["get_weather"],
            "transport": "fake",
        }
    ],
    "errors": [],
    "note": "fake probe",
}
SECRET = "s3cret"


@pytest.fixture(autouse=True)
def _fake_probe(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return json.loads(json.dumps(FAKE_PROBE))

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)


def _settings(tmp_path: Path, **overrides: Any) -> Settings:
    apps_dir = tmp_path / "apps"
    demo = apps_dir / "demo"
    demo.mkdir(parents=True, exist_ok=True)
    (demo / "app.yaml").write_text("id: demo\nname: 演示\ndescription: d\nowner: t\n", encoding="utf-8")
    params: dict[str, Any] = {
        "runtime_dir": tmp_path / "runtime",
        "apps_dir": apps_dir,
        "driver": "mock",
        "pi_bin": str(tmp_path / "no-such-pi"),
        "model_base_url": "",
    }
    params.update(overrides)
    cfg = Settings(**params)
    cfg.ensure_dirs()
    return cfg


def _client(settings: Settings, addr: tuple[str, int] = ("127.0.0.1", 50000)) -> TestClient:
    return TestClient(create_app(settings), client=addr)


def _h(uid: str) -> dict[str, str]:
    return {"X-User-Id": uid}


def _signed(uid: str, *, ts: int | None = None, secret: str = SECRET, sign: str | None = None) -> dict[str, str]:
    stamp = str(int(time.time()) if ts is None else ts)
    good = "v1=" + hmac.new(secret.encode(), f"{uid}\n{stamp}".encode(), hashlib.sha256).hexdigest()
    return {"X-User-Id": uid, "X-Auth-Ts": stamp, "X-Auth-Sign": sign if sign is not None else good}


# ---------------------------------------------------------------- local
def test_local_always_local_and_ignores_headers(tmp_path: Path):
    settings = _settings(tmp_path)
    with _client(settings) as c:
        # 无任何身份头可读写
        assert c.get("/api/sessions").status_code == 200
        assert c.get("/api/health").json()["auth"] == {"mode": "local", "hmac": False, "schema": None}

        # 带任意身份头也还是 local
        created = c.post("/api/sessions", json={}, headers={**_h("alice"), "Authorization": "Bearer x"})
        assert created.status_code == 201, created.text
        assert created.json()["userId"] == "local"
        sid = created.json()["sessionId"]
        row = asyncio.run(
            c.app.state.db.fetchone("select user_id from sessions where id = %s", (sid,))
        )
        assert row is not None and row["user_id"] == "local"

        # local 恒可写
        assert c.post("/api/skills", json={"name": "loc", "description": "本地。", "body": ""}).status_code == 201
        assert c.delete("/api/skills/loc").status_code == 204

        # 账号体系已移除
        assert c.get("/api/auth/me").status_code == 404
        assert c.post("/api/auth/login", json={}).status_code == 404
        assert c.post("/api/auth/register", json={}).status_code == 404

        # local 也挂 /openapi/v1（uid=local）
        r = c.get("/openapi/v1/sessions")
        assert r.status_code == 200, r.text
        assert any(i["sessionId"] == sid for i in r.json()["items"])


# ---------------------------------------------------------------- gateway
def test_gateway_requires_x_user_id(tmp_path: Path):
    settings = _settings(tmp_path, auth_mode="gateway")
    with _client(settings) as c:
        assert c.get("/api/sessions").status_code == 401
        assert c.post("/api/chat", json={"sessionId": "s_x", "message": "hi"}).status_code == 401
        assert c.get("/openapi/v1/sessions").status_code == 401
        # 旧 Bearer 路径必须死掉：带 Authorization 但没有 X-User-Id 一样 401
        assert c.get("/api/sessions", headers={"Authorization": "Bearer legacy"}).status_code == 401
        # 未配密钥时 health 明确打 hmac=false
        assert c.get("/api/health", headers=_h("alice")).json()["auth"] == {
            "mode": "gateway",
            "hmac": False,
            "schema": None,
        }


def test_gateway_rejects_bad_uid_and_creates_no_dirs(tmp_path: Path):
    settings = _settings(tmp_path, auth_mode="gateway")
    bad_values: list[Any] = ["../etc", "a/b", "", "x" * 65, ".hidden", "a\\b", "有中文".encode("utf-8")]
    with _client(settings) as c:
        for bad in bad_values:
            resp = c.get("/api/sessions", headers={"X-User-Id": bad})
            assert resp.status_code == 401, f"{bad!r} 应 401，实际 {resp.status_code}"
            assert resp.json()["error"]["code"] == "UNAUTHORIZED"
        assert not (settings.runtime_dir / "users").exists()

        # 大写归一化为小写（macOS 大小写不敏感，不能出现 Alice/alice 两个目录）
        created = c.post("/api/sessions", json={}, headers=_h("Alice"))
        assert created.status_code == 201, created.text
        assert created.json()["userId"] == "alice"
        assert (settings.runtime_dir / "users" / "alice").exists()

        # 规范化为 a_b 后通过（docs/36 §9-4）
        assert c.post("/api/sessions", json={}, headers=_h("A_b")).json()["userId"] == "a_b"


def test_gateway_hmac_signature_only_for_openapi(tmp_path: Path):
    """v1.2（P1-2）：HMAC 只作用于 /openapi/v1/*；控制台 /api/* 只认 X-User-Id（免签）。"""
    settings = _settings(tmp_path, auth_mode="gateway", gateway_hmac_secret=SECRET)
    with _client(settings) as c:
        assert c.get("/api/health", headers=_h("alice")).json()["auth"]["hmac"] is True

        # 控制台：配了密钥也不验签（P1-2 的核心）
        assert c.get("/api/sessions", headers=_h("alice")).status_code == 200
        assert c.post("/api/sessions", json={}, headers=_h("alice")).status_code == 201
        assert c.get("/api/skills", headers=_h("alice")).status_code == 200

        # 开放 API：缺签 → 401 GATEWAY_SIG_INVALID
        resp = c.get("/openapi/v1/sessions", headers=_h("alice"))
        assert resp.status_code == 401 and resp.json()["error"]["code"] == "GATEWAY_SIG_INVALID"
        # 对签 → 200
        assert c.get("/openapi/v1/sessions", headers=_signed("alice")).status_code == 200

        # 裸 hex（无 v1= 前缀）→ 401（P2-6）
        bare = _signed("alice")["X-Auth-Sign"][3:]
        resp = c.get("/openapi/v1/sessions", headers=_signed("alice", sign=bare))
        assert resp.status_code == 401 and resp.json()["error"]["code"] == "GATEWAY_SIG_INVALID"
        # 错签 / v2= 前缀 → 401
        wrong = "v1=" + "0" * 64
        assert c.get("/openapi/v1/sessions", headers=_signed("alice", sign=wrong)).status_code == 401
        assert c.get("/openapi/v1/sessions", headers=_signed("alice", sign="v2=" + bare)).status_code == 401

        # 过期 ±301s → 401
        now = int(time.time())
        for ts in (now - 301, now + 301):
            resp = c.get("/openapi/v1/sessions", headers=_signed("alice", ts=ts))
            assert resp.status_code == 401, f"ts={ts} 应 401"
            assert resp.json()["error"]["code"] == "GATEWAY_SIG_INVALID"

        # 签 bob 头写 alice → 401
        bob_headers = _signed("bob")
        bob_headers["X-User-Id"] = "alice"
        assert c.get("/openapi/v1/sessions", headers=bob_headers).status_code == 401

        # 审计：验签通过的请求 hmacOk=true
        c.get("/openapi/v1/sessions", headers=_signed("alice"))
        audit = sorted((settings.runtime_dir / "logs").glob("openapi-audit-*.jsonl"))[-1]
        records = [json.loads(line) for line in audit.read_text(encoding="utf-8").splitlines() if line]
        assert records[-1]["hmacOk"] is True
        assert any(r["hmacOk"] is False for r in records), "缺签被拒的那几条应记 hmacOk=false"


def test_gateway_without_secret_accepts_plain_header(tmp_path: Path):
    settings = _settings(tmp_path, auth_mode="gateway")
    with _client(settings) as c:
        assert c.get("/api/sessions", headers=_h("alice")).status_code == 200


def test_gateway_write_permissions(tmp_path: Path):
    settings = _settings(tmp_path, auth_mode="gateway", write_user_ids=("writer",))
    mcp_file = settings.mcp_config_path
    with _client(settings) as c:
        # 读：任何网关用户都行
        assert c.get("/api/skills", headers=_h("normie")).status_code == 200
        assert c.get("/api/mcp/servers", headers=_h("normie")).status_code == 200

        before_mcp = mcp_file.read_text(encoding="utf-8")
        skill_body = {"name": "nope", "description": "不该落盘。", "body": ""}
        assert c.post("/api/skills", json=skill_body, headers=_h("normie")).status_code == 403
        mcp_body = {"name": "nope-mcp", "command": "python3", "args": ["-c", "pass"]}
        assert c.post("/api/mcp/servers", json=mcp_body, headers=_h("normie")).status_code == 403
        # 配置未变
        assert not (settings.skills_dir / "nope").exists()
        assert mcp_file.read_text(encoding="utf-8") == before_mcp

        # 白名单可写：201 / 204
        assert c.post("/api/skills", json=skill_body, headers=_h("writer")).status_code == 201
        assert c.delete("/api/skills/nope", headers=_h("writer")).status_code == 204
        assert c.post("/api/mcp/servers", json=mcp_body, headers=_h("writer")).status_code == 201
        assert c.delete("/api/mcp/servers/nope-mcp", headers=_h("writer")).status_code == 204


def test_gateway_untrusted_source_gets_404_but_openapi_open(tmp_path: Path):
    settings = _settings(tmp_path, auth_mode="gateway")
    with _client(settings, addr=("203.0.113.5", 40000)) as c:
        # 控制台对非受信来源不存在（404，不是 403）
        assert c.get("/api/sessions", headers=_h("alice")).status_code == 404
        assert c.get("/api/health", headers=_h("alice")).status_code == 404
        # 同一来源打 /openapi/v1（带对头）→ 200
        assert c.get("/openapi/v1/sessions", headers=_h("alice")).status_code == 200


def test_host_not_allowed_returns_404(tmp_path: Path):
    settings = _settings(tmp_path)
    with _client(settings) as c:
        assert c.get("/api/health", headers={"Host": "evil.example"}).status_code == 404
        assert c.get("/openapi/v1/sessions", headers={"Host": "evil.example"}).status_code == 404
        assert c.get("/api/health", headers={"Host": "127.0.0.1:8000"}).status_code == 200


def test_invalid_auth_mode_raises():
    with pytest.raises(ValueError):
        Settings(auth_mode="xx")


def test_unfinished_runs_marked_interrupted_on_startup(tmp_path: Path):
    """P2-8：上次进程没来得及收尾的 run，启动时标 interrupted（单副本）。"""
    settings = _settings(tmp_path)
    with _client(settings) as c:
        sid = c.post("/api/sessions", json={}).json()["sessionId"]
        asyncio.run(
            c.app.state.db.execute(
                "insert into runs (id, session_id, request_id) values (%s, %s, %s)",
                ("r_pending", sid, "R-pending"),
            )
        )
    # 第二个 app（等价于重启进程）应在 lifespan 里收尾
    with _client(settings) as c:
        row = asyncio.run(
            c.app.state.db.fetchone("select ended_at, stop_reason from runs where id = %s", ("r_pending",))
        )
    assert row is not None and row["ended_at"] is not None
    assert row["stop_reason"] == "interrupted"
