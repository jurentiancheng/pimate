"""apps/<id>/app.yaml 加载器测试：加载、校验、hash、skills 两种空值语义。"""
from __future__ import annotations

from pathlib import Path

import pytest

from app.config import Settings
from app.errors import ApiError
from app.services.apps import AppService


def _app(root: Path, app_id: str, manifest: str, agents: str | None = "你是助手。\n") -> Path:
    d = root / app_id
    d.mkdir(parents=True)
    (d / "app.yaml").write_text(manifest, encoding="utf-8")
    if agents is not None:
        (d / "AGENTS.md").write_text(agents, encoding="utf-8")
    return d


def _svc(tmp_path: Path) -> AppService:
    cfg = Settings(apps_dir=tmp_path / "apps", runtime_dir=tmp_path / "runtime")
    cfg.ensure_dirs()
    return AppService(cfg)


def test_load_valid_app(tmp_path: Path):
    svc = _svc(tmp_path)
    _app(svc.settings.apps_dir, "demo", "id: demo\nname: 演示\ndescription: 演示系统\nowner: liuxuan\n")
    apps = svc.load()
    assert list(apps) == ["demo"]
    spec = svc.get("demo")
    assert spec.name == "演示"
    assert spec.instructions_path == svc.settings.apps_dir / "demo" / "AGENTS.md"
    assert spec.instructions_hash and len(spec.instructions_hash) == 12
    assert spec.skills is None  # 缺省 = 继承平台


def test_invalid_config_is_skipped(tmp_path: Path):
    svc = _svc(tmp_path)
    _app(svc.settings.apps_dir, "ok", "id: ok\nname: n\ndescription: d\nowner: o\n")
    # id 与目录名不一致
    _app(svc.settings.apps_dir, "wrong-dir", "id: other\nname: n\ndescription: d\nowner: o\n")
    # 缺必填字段
    _app(svc.settings.apps_dir, "nofields", "id: nofields\nname: n\n")
    apps = svc.load()
    assert sorted(apps) == ["ok"]


def test_id_regex_rejected(tmp_path: Path):
    svc = _svc(tmp_path)
    d = svc.settings.apps_dir / "Bad_Id"
    d.mkdir(parents=True)
    (d / "app.yaml").write_text("id: Bad_Id\nname: n\ndescription: d\nowner: o\n", encoding="utf-8")
    assert svc.load() == {}


def test_instructions_hash_changes_with_content(tmp_path: Path):
    svc = _svc(tmp_path)
    d = _app(svc.settings.apps_dir, "demo", "id: demo\nname: n\ndescription: d\nowner: o\n")
    first = svc.load()["demo"].instructions_hash
    (d / "AGENTS.md").write_text("你是助手。\n规则二。\n", encoding="utf-8")
    second = svc.load()["demo"].instructions_hash
    assert first != second


def test_missing_instructions_file(tmp_path: Path):
    svc = _svc(tmp_path)
    _app(svc.settings.apps_dir, "noagents", "id: noagents\nname: n\ndescription: d\nowner: o\n", agents=None)
    spec = svc.load()["noagents"]
    assert spec.instructions_path is None and spec.instructions_hash is None


def test_skills_empty_vs_missing(tmp_path: Path):
    svc = _svc(tmp_path)
    _app(svc.settings.apps_dir, "no-skills", "id: no-skills\nname: n\ndescription: d\nowner: o\nskills: []\n")
    _app(svc.settings.apps_dir, "inherit", "id: inherit\nname: n\ndescription: d\nowner: o\n")
    apps = svc.load()
    assert apps["no-skills"].skills == []
    assert apps["inherit"].skills is None


def test_get_unknown_raises_404(tmp_path: Path):
    svc = _svc(tmp_path)
    with pytest.raises(ApiError) as exc:
        svc.get("nope")
    assert exc.value.code == "APP_NOT_FOUND" and exc.value.status == 404


def test_list_public_shape(tmp_path: Path):
    svc = _svc(tmp_path)
    d = _app(svc.settings.apps_dir, "demo", "id: demo\nname: n\ndescription: d\nowner: o\nmcp: tools/mcp.json\n")
    (d / "tools").mkdir()
    (d / "tools" / "mcp.json").write_text('{"mcpServers": {"kb": {"url": "http://x"}}}', encoding="utf-8")
    svc.load()
    item = svc.list_public()[0]
    assert item == {
        "id": "demo",
        "name": "n",
        "description": "d",
        "owner": "o",
        "instructionsHash": item["instructionsHash"],
        "skills": None,
        "mcp": ["kb"],
    }


def test_api_apps_and_session_binding(client, settings: Settings):
    apps = client.get("/api/apps").json()["items"]
    assert [i["id"] for i in apps] == ["demo"]
    assert len(apps[0]["instructionsHash"]) == 12

    created = client.post("/api/sessions", json={"title": "绑定 app"}).json()
    assert created["appId"] == "demo"  # 不传 appId → 默认 app
    assert created["instructionsHash"] == apps[0]["instructionsHash"]

    explicit = client.post("/api/sessions", json={"appId": "demo"}).json()
    assert explicit["appId"] == "demo"

    missing = client.post("/api/sessions", json={"appId": "nope"})
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "APP_NOT_FOUND"

    health = client.get("/api/health").json()
    assert health["apps"]["count"] >= 1 and "demo" in health["apps"]["ids"]
