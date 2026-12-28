"""app 级能力隔离：技能/MCP/指令各自的会话副本互不串味。"""
from __future__ import annotations

import asyncio
import json
import shutil
from pathlib import Path

from app.config import Settings
from app.pi.session import AgentSession
from app.services.apps import AppService
from app.services.mcp import McpService
from app.services.sessions import SessionRegistry
from app.services.skills import SkillService


def _skill(root: Path, name: str) -> None:
    d = root / name
    d.mkdir(parents=True)
    (d / "SKILL.md").write_text(f"---\nname: {name}\ndescription: {name} 技能\n---\n\n正文\n", encoding="utf-8")


def _settings(tmp_path: Path) -> Settings:
    cfg = Settings(runtime_dir=tmp_path / "runtime", apps_dir=tmp_path / "apps", driver="mock", model_base_url="")
    cfg.ensure_dirs()
    return cfg


def test_skills_sync_respects_app_list(tmp_path: Path):
    cfg = _settings(tmp_path)
    _skill(cfg.skills_dir, "calc")
    _skill(cfg.skills_dir, "weather")
    svc = SkillService(cfg)

    a = tmp_path / "agent-a"
    b = tmp_path / "agent-b"
    assert svc.sync_to(a, names=["calc"]) == ["calc"]
    assert svc.sync_to(b, names=[]) == []
    assert sorted(p.name for p in (a / "skills").iterdir()) == ["calc"]
    assert list((b / "skills").iterdir()) == []
    # 缺省 = 平台全量
    assert svc.sync_to(tmp_path / "agent-c") == ["calc", "weather"]


def test_skills_sync_skips_unknown_name(tmp_path: Path):
    cfg = _settings(tmp_path)
    _skill(cfg.skills_dir, "calc")
    svc = SkillService(cfg)
    assert svc.sync_to(tmp_path / "agent", names=["calc", "typo"]) == ["calc"]


def test_mcp_sync_app_overrides_global(tmp_path: Path):
    cfg = _settings(tmp_path)
    mcp_svc = McpService(cfg)
    mcp_svc.save_config({"mcpServers": {"global-kb": {"url": "http://global"}}})

    app_dir = cfg.apps_dir / "demo"
    (app_dir / "tools").mkdir(parents=True)
    (app_dir / "app.yaml").write_text(
        "id: demo\nname: n\ndescription: d\nowner: o\nmcp: tools/mcp.json\n", encoding="utf-8"
    )
    (app_dir / "tools" / "mcp.json").write_text(
        json.dumps({"mcpServers": {"demo-only": {"url": "http://demo"}}}), encoding="utf-8"
    )
    spec = AppService(cfg).load()["demo"]

    with_app = tmp_path / "with-app"
    mcp_svc.sync_to(with_app, app=spec)
    assert json.loads((with_app / "mcp.json").read_text())["mcpServers"].keys() == {"demo-only"}

    without_app = tmp_path / "with-global"
    mcp_svc.sync_to(without_app)
    assert json.loads((without_app / "mcp.json").read_text())["mcpServers"].keys() == {"global-kb"}

    shutil.rmtree(app_dir, ignore_errors=True)


def _app_with(tmp_path: Path, app_id: str, manifest_extra: str = "", agents: str | None = "你是助手。\n"):
    cfg = _settings(tmp_path)
    app_dir = cfg.apps_dir / app_id
    app_dir.mkdir(parents=True)
    (app_dir / "app.yaml").write_text(
        f"id: {app_id}\nname: n\ndescription: d\nowner: o\n{manifest_extra}", encoding="utf-8"
    )
    if agents is not None:
        (app_dir / "AGENTS.md").write_text(agents, encoding="utf-8")
    return cfg, AppService(cfg).load()[app_id]


def test_session_argv_appends_instructions_only_when_present(tmp_path: Path):
    cfg, spec = _app_with(tmp_path, "demo")
    cfg.pi_bin = str(tmp_path / "no-such-pi")
    sess = AgentSession("s_ARGV1", cfg, SkillService(cfg), McpService(cfg), driver="mock", app=spec)

    assert "--append-system-prompt" not in sess._argv()  # 还没落 AGENTS.md
    asyncio.run(sess.start())
    argv = sess._argv()
    idx = argv.index("--append-system-prompt")
    assert argv[idx + 1] == str(sess.agent_dir / "AGENTS.md")
    # 技能只认 app 清单：--no-skills 关掉宿主机级发现
    assert argv[argv.index("--skill") + 1] == str(sess.agent_dir / "skills")
    assert "--no-skills" in argv
    assert (sess.agent_dir / "AGENTS.md").read_text(encoding="utf-8") == "你是助手。\n"


def test_session_without_instructions_has_no_append(tmp_path: Path):
    cfg, spec = _app_with(tmp_path, "plain", agents=None)
    cfg.pi_bin = str(tmp_path / "no-such-pi")
    sess = AgentSession("s_ARGV2", cfg, SkillService(cfg), McpService(cfg), driver="mock", app=spec)
    asyncio.run(sess.start())
    assert "--append-system-prompt" not in sess._argv()


def test_session_public_exposes_app_id_and_hash(tmp_path: Path):
    cfg, spec = _app_with(tmp_path, "demo")
    cfg.pi_bin = str(tmp_path / "no-such-pi")
    sess = AgentSession("s_PUB1", cfg, SkillService(cfg), McpService(cfg), driver="mock", app=spec)
    asyncio.run(sess.start())
    public = sess.to_public(detail=True)
    assert public["appId"] == "demo"
    assert public["instructionsHash"] == spec.instructions_hash
    assert len(public["instructionsHash"]) == 12


def test_two_apps_do_not_share_skills(tmp_path: Path):
    cfg, spec_a = _app_with(tmp_path, "app-a", "skills: [calc]\n")
    _skill(cfg.skills_dir, "calc")
    _skill(cfg.skills_dir, "weather")
    app_b = cfg.apps_dir / "app-b"
    app_b.mkdir(parents=True)
    (app_b / "app.yaml").write_text(
        "id: app-b\nname: n\ndescription: d\nowner: o\nskills: []\n", encoding="utf-8"
    )
    spec_b = AppService(cfg).load()["app-b"]
    cfg.pi_bin = str(tmp_path / "no-such-pi")

    sa = AgentSession("s_ISO_A", cfg, SkillService(cfg), McpService(cfg), driver="mock", app=spec_a)
    sb = AgentSession("s_ISO_B", cfg, SkillService(cfg), McpService(cfg), driver="mock", app=spec_b)
    asyncio.run(sa.start())
    asyncio.run(sb.start())

    assert [s["name"] for s in sa.skills] == ["calc"]
    assert sb.skills == []


class _FakeDb:
    """只回答 load_session 那一条 select：验证恢复时 app_id 从库里来。"""

    def __init__(self, app_id: str | None) -> None:
        self.app_id = app_id

    async def fetchone(self, sql: str, params: tuple = ()):  # noqa: ANN001
        from datetime import datetime

        now = datetime.now().astimezone()
        return {
            "id": params[0],
            "title": "恢复的会话",
            "app_id": self.app_id,
            "created_at": now,
            "updated_at": now,
            "message_count": 0,
        }


def _registry_with_two_apps(tmp_path: Path):
    cfg = _settings(tmp_path)
    for app_id in ("demo", "qingpu"):
        d = cfg.apps_dir / app_id
        d.mkdir(parents=True)
        (d / "app.yaml").write_text(f"id: {app_id}\nname: n\ndescription: d\nowner: o\n", encoding="utf-8")
    cfg.pi_bin = str(tmp_path / "no-such-pi")
    apps_svc = AppService(cfg)
    apps_svc.load()
    return cfg, apps_svc


def test_resume_restores_app_id_from_db(tmp_path: Path):
    cfg, apps_svc = _registry_with_two_apps(tmp_path)
    reg = SessionRegistry(cfg, SkillService(cfg), McpService(cfg), _FakeDb("qingpu"), apps_svc)
    sess = asyncio.run(reg.get_for_user("s_RESTORE1", "u_test"))
    assert sess.app_id == "qingpu"
    assert sess.resumed is True


def test_resume_falls_back_to_default_app_when_null(tmp_path: Path):
    cfg, apps_svc = _registry_with_two_apps(tmp_path)
    reg = SessionRegistry(cfg, SkillService(cfg), McpService(cfg), _FakeDb(None), apps_svc)
    sess = asyncio.run(reg.get_for_user("s_RESTORE2", "u_test"))
    assert sess.app_id == "demo"  # 空 app_id 不许退化成「无 app」（能力全开）


def test_user_runtime_dirs_are_private(tmp_path: Path):
    """用户级目录 0700、文件 0600（docs/36 §4.4 / §9-9）。"""
    import stat

    cfg = _settings(tmp_path)
    cfg.pi_bin = str(tmp_path / "no-such-pi")
    rt = cfg.user_runtime("alice")
    for d in (rt.root, rt.agents_dir, rt.pi_sessions_dir, rt.logs_dir):
        assert stat.S_IMODE(d.stat().st_mode) == 0o700, d
    sess = AgentSession("s_PERM1", cfg, SkillService(cfg), McpService(cfg), driver="mock", user_id="alice")
    asyncio.run(sess.start())
    assert stat.S_IMODE(sess.agent_dir.stat().st_mode) == 0o700
    assert stat.S_IMODE((sess.agent_dir / "mcp.json").stat().st_mode) == 0o600
