"""模型供应商：校验 / 打码 / 默认解析 / env 回退 / 热生效（docs/specs/09_model_providers.md）。

不连真实厂商：连通性测试用假的 httpx.AsyncClient。
"""
from __future__ import annotations

import json
import stat
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services import providers as providers_mod
from app.services.mcp import McpService

REAL_KEY = "sk-test-abcdef123456"
BODY: dict[str, Any] = {
    "id": "mock-llm",
    "name": "本地 Mock",
    "api": "openai-completions",
    "baseUrl": "http://127.0.0.1:8899/v1/",
    "apiKey": REAL_KEY,
    "models": [{"id": "mock-model", "name": "Mock"}],
}


@pytest.fixture(autouse=True)
def _fake_probe(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return {"servers": [], "errors": [], "note": "fake probe"}

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)


def _settings(tmp_path: Path, **overrides: Any) -> Settings:
    params: dict[str, Any] = {
        "runtime_dir": tmp_path / "runtime",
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


def _file(settings: Settings) -> dict[str, Any]:
    return json.loads(settings.providers_path.read_text(encoding="utf-8"))


# --------------------------------------------------------------- 预设与列表
def test_empty_list_has_presets_and_no_default(client: TestClient):
    body = client.get("/api/model-providers").json()
    assert body["items"] == []
    assert body["defaultProviderId"] is None and body["defaultModelId"] is None
    presets = body["presets"]
    assert [p["preset"] for p in presets] == ["deepseek", "qwen", "minimax-cn", "minimax"]
    assert all({"preset", "name", "api", "baseUrl", "models"} == set(p) for p in presets)
    assert presets[0]["baseUrl"] == "https://api.deepseek.com"
    assert presets[2]["api"] == "anthropic-messages"
    assert client.get("/api/model-providers/presets").json()["items"] == presets


# ------------------------------------------------------------------- 创建
def test_create_masks_key_and_keeps_file_0600(client: TestClient, settings: Settings):
    resp = client.post("/api/model-providers", json=BODY)
    assert resp.status_code == 201, resp.text
    item = resp.json()
    assert item["id"] == "mock-llm"
    assert item["apiKey"] == "***"  # 出参只给打码值
    assert item["isDefault"] is False
    assert item["baseUrl"] == "http://127.0.0.1:8899/v1"  # 尾斜杠已规范化
    assert REAL_KEY not in resp.text

    raw = _file(settings)["providers"][0]
    assert raw["apiKey"] == REAL_KEY  # 真值只在这台机器的文件里
    mode = stat.S_IMODE(settings.providers_path.stat().st_mode)
    assert mode == 0o600, oct(mode)


def test_create_generates_slug_and_rejects_duplicate(client: TestClient):
    body = {**BODY, "name": "My Provider", "id": None}
    assert client.post("/api/model-providers", json=body).json()["id"] == "my-provider"
    dup = client.post("/api/model-providers", json=body)
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "PROVIDER_EXISTS"


@pytest.mark.parametrize(
    "patch",
    [
        {"api": "bogus"},
        {"baseUrl": "ftp://x"},
        {"models": []},
        {"id": "Bad_ID"},
        {"name": ""},
        {"models": [{"id": "a"}, {"id": "a"}]},
    ],
)
def test_create_invalid_is_400(client: TestClient, patch: dict[str, Any]):
    resp = client.post("/api/model-providers", json={**BODY, **patch})
    assert resp.status_code == 400, resp.text
    assert resp.json()["error"]["code"] == "PROVIDER_INVALID"


def test_get_detail_masks_key_and_404(client: TestClient):
    client.post("/api/model-providers", json=BODY)
    detail = client.get("/api/model-providers/mock-llm")
    assert detail.status_code == 200
    assert detail.json()["apiKey"] == "***"
    assert REAL_KEY not in detail.text
    missing = client.get("/api/model-providers/nope")
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "PROVIDER_NOT_FOUND"


# ------------------------------------------------------------------- 编辑
def test_patch_with_mask_keeps_secret(client: TestClient, settings: Settings):
    client.post("/api/model-providers", json=BODY)
    resp = client.patch("/api/model-providers/mock-llm", json={"name": "改名", "apiKey": "***"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["name"] == "改名"
    assert resp.json()["apiKey"] == "***"
    assert _file(settings)["providers"][0]["apiKey"] == REAL_KEY  # `***` 不覆盖原值

    client.patch("/api/model-providers/mock-llm", json={"apiKey": "sk-new-999999999"})
    assert _file(settings)["providers"][0]["apiKey"] == "sk-new-999999999"
    assert "sk-new" not in client.get("/api/model-providers/mock-llm").text


def test_patch_disable_default_clears_default(client: TestClient):
    client.post("/api/model-providers", json=BODY)
    client.post("/api/model-providers/mock-llm/default", json={})
    assert client.get("/api/model-providers").json()["defaultProviderId"] == "mock-llm"
    client.patch("/api/model-providers/mock-llm", json={"enabled": False})
    body = client.get("/api/model-providers").json()
    assert body["defaultProviderId"] is None and body["defaultModelId"] is None


# --------------------------------------------------------- 默认 + 解析 + 热生效
def test_set_default_drives_health_and_models_json(client: TestClient, settings: Settings):
    client.post("/api/model-providers", json=BODY)
    resp = client.post("/api/model-providers/mock-llm/default", json={"modelId": "mock-model"})
    assert resp.json() == {"defaultProviderId": "mock-llm", "defaultModelId": "mock-model"}

    model = client.get("/api/health").json()["model"]
    assert model["providerId"] == "mock-llm"
    assert model["provider"] == "mock-llm"
    assert model["id"] == "mock-model"
    assert model["source"] == "provider"
    assert model["baseUrl"] == "http://127.0.0.1:8899/v1"

    sid = client.post("/api/sessions", json={"title": "t"}).json()["sessionId"]
    written = json.loads(
        (settings.runtime_dir / "users" / "local" / "agents" / sid / "models.json").read_text(encoding="utf-8")
    )
    provider = written["providers"]["mock-llm"]
    assert provider["baseUrl"] == "http://127.0.0.1:8899/v1"
    assert provider["api"] == "openai-completions"
    assert provider["apiKey"] == "${PI_API_KEY}"  # 明文 Key 永不进 models.json
    assert provider["models"][0]["id"] == "mock-model"
    assert _file(settings)["defaultProviderId"] == "mock-llm"


def test_set_default_rejects_foreign_model(client: TestClient):
    client.post("/api/model-providers", json=BODY)
    resp = client.post("/api/model-providers/mock-llm/default", json={"modelId": "other-model"})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "PROVIDER_INVALID"


def test_delete_default_clears_and_404(client: TestClient, settings: Settings):
    client.post("/api/model-providers", json=BODY)
    client.post("/api/model-providers/mock-llm/default", json={})
    assert client.delete("/api/model-providers/mock-llm").status_code == 204
    body = client.get("/api/model-providers").json()
    assert body["items"] == [] and body["defaultProviderId"] is None
    assert client.delete("/api/model-providers/mock-llm").status_code == 404


def test_default_switch_restarts_idle_session(client: TestClient, settings: Settings):
    """I13：已开空闲会话按 pendingRestart 机制重启并换成新默认（这里断言解析结果变了）。"""
    client.post("/api/model-providers", json=BODY)
    client.post("/api/model-providers/mock-llm/default", json={})
    sid = client.post("/api/sessions", json={"title": "t"}).json()["sessionId"]
    session = client.app.state.registry.sessions[sid]
    assert session.resolved is not None and session.resolved.provider_id == "mock-llm"

    client.post(
        "/api/model-providers",
        json={**BODY, "id": "mock-llm-2", "name": "第二个", "models": [{"id": "m2"}]},
    )
    client.post("/api/model-providers/mock-llm-2/default", json={})
    assert session.resolved is not None
    assert (session.resolved.provider_id, session.resolved.model_id) == ("mock-llm-2", "m2")
    assert session.restarts >= 1


# ---------------------------------------------------------------- env 回退
def test_env_fallback_when_no_providers_file(tmp_path: Path):
    settings = _settings(
        tmp_path,
        model_provider="babelark",
        model_id="deepseek-v4-1-flash-261017",
        model_base_url="https://api.babelark.ai/v1",
        api_key_value="sk-env-1234567",
    )
    with _client(settings) as c:
        model = c.get("/api/health").json()["model"]
    assert model["source"] == "env"
    assert model["providerId"] == "babelark"
    assert model["id"] == "deepseek-v4-1-flash-261017"
    assert model["realModelConfigured"] is True


def test_provider_default_wins_over_env(tmp_path: Path):
    settings = _settings(
        tmp_path,
        model_provider="babelark",
        model_id="env-model",
        model_base_url="https://api.babelark.ai/v1",
    )
    with _client(settings) as c:
        c.post("/api/model-providers", json=BODY)
        c.post("/api/model-providers/mock-llm/default", json={})
        model = c.get("/api/health").json()["model"]
    assert (model["providerId"], model["id"], model["source"]) == ("mock-llm", "mock-model", "provider")


# ---------------------------------------------------------------- 连通性测试
class _Resp:
    def __init__(self, status: int, text: str = "") -> None:
        self.status_code = status
        self.text = text
        self.reason_phrase = ""


class _FakeHttp:
    """替身 httpx.AsyncClient：记下请求，按预设返回或抛错。"""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, resp: _Resp | Exception) -> None:
        self.seen: dict[str, Any] = {}
        holder = self

        class _C:
            def __init__(self, *a: Any, **kw: Any) -> None:
                holder.timeout = kw.get("timeout")

            async def __aenter__(self) -> "_C":
                return self

            async def __aexit__(self, *exc: Any) -> bool:
                return False

            async def post(self, url: str, json: Any = None, headers: Any = None) -> _Resp:
                holder.seen = {"url": url, "json": json, "headers": headers}
                if isinstance(resp, Exception):
                    raise resp
                return resp

        monkeypatch.setattr(providers_mod.httpx, "AsyncClient", _C)


def test_connectivity_ok_returns_latency(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    client.post("/api/model-providers", json=BODY)
    fake = _FakeHttp(monkeypatch, _Resp(200, '{"id":"x"}'))
    body = client.post("/api/model-providers/mock-llm/test").json()
    assert body["ok"] is True and body["httpStatus"] == 200
    assert isinstance(body["latencyMs"], int) and body["latencyMs"] >= 0
    assert body.get("errorMessage") is None
    assert fake.seen["url"] == "http://127.0.0.1:8899/v1/chat/completions"
    assert fake.seen["json"]["max_tokens"] == 1
    assert fake.timeout == providers_mod.TEST_TIMEOUT_SEC


def test_connectivity_401_is_body_not_500(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    client.post("/api/model-providers", json=BODY)
    _FakeHttp(monkeypatch, _Resp(401, f"Incorrect API key provided: {REAL_KEY}"))
    resp = client.post("/api/model-providers/mock-llm/test")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is False and body["httpStatus"] == 401
    assert REAL_KEY not in resp.text  # 上游回显的 Key 已脱敏
    assert "sk-***" in body["errorMessage"]


def test_connectivity_timeout_and_anthropic_endpoint(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    client.post("/api/model-providers", json={**BODY, "api": "anthropic-messages"})
    fake = _FakeHttp(monkeypatch, httpx.ConnectTimeout("boom"))
    body = client.post("/api/model-providers/mock-llm/test").json()
    assert body["ok"] is False and body["errorMessage"] == "超过 8s 未响应"
    assert fake.seen["url"] == "http://127.0.0.1:8899/v1/v1/messages"
    assert fake.seen["headers"]["x-api-key"] == REAL_KEY
    assert body["latencyMs"] >= 0


# ---------------------------------------------------------------- 写权限
def test_gateway_write_permissions(tmp_path: Path):
    settings = _settings(tmp_path, auth_mode="gateway", write_user_ids=("alice",))
    with _client(settings) as c:
        created = c.post("/api/model-providers", json=BODY, headers={"X-User-Id": "alice"})
        assert created.status_code == 201, created.text

        assert c.get("/api/model-providers", headers={"X-User-Id": "bob"}).status_code == 200
        for method, path, kw in (
            ("post", "/api/model-providers", {"json": BODY}),
            ("patch", "/api/model-providers/mock-llm", {"json": {"name": "x"}}),
            ("delete", "/api/model-providers/mock-llm", {}),
            ("post", "/api/model-providers/mock-llm/default", {"json": {}}),
            ("post", "/api/model-providers/mock-llm/test", {}),
        ):
            resp = getattr(c, method)(path, headers={"X-User-Id": "bob"}, **kw)
            assert resp.status_code == 403, (method, path, resp.text)
            assert resp.json()["error"]["code"] == "FORBIDDEN"

        for method, path, kw in (
            ("get", "/api/model-providers", {}),
            ("post", "/api/model-providers", {"json": BODY}),
            ("patch", "/api/model-providers/mock-llm", {"json": {"name": "x"}}),
            ("delete", "/api/model-providers/mock-llm", {}),
        ):
            resp = getattr(c, method)(path, **kw)
            assert resp.status_code == 401, (method, path, resp.text)
            assert resp.json()["error"]["code"] == "UNAUTHORIZED"
