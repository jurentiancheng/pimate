"""项目 / 文档 / 文件（docs/requirements/01_product_framework.md §3.7、§4 P0 A2/A4/A5）：隔离、路径校验、文档读写、canWrite。"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.mcp import McpService

FAKE_PROBE: dict[str, Any] = {"servers": [], "errors": [], "note": "fake"}

ALICE = {"X-User-Id": "alice"}
BOB = {"X-User-Id": "bob"}
WRITER = "writer"


@pytest.fixture()
def gw(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """gateway 形态：两个用户 + 一个写权限用户（canWrite 用）。"""

    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return json.loads(json.dumps(FAKE_PROBE))

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)
    cfg = Settings(
        runtime_dir=tmp_path / "runtime",
        driver="mock",
        pi_bin=str(tmp_path / "no-such-pi"),
        model_base_url="",
        auth_mode="gateway",
        write_user_ids=(WRITER,),
    )
    cfg.ensure_dirs()
    with TestClient(create_app(cfg), client=("127.0.0.1", 50000)) as c:
        yield c, cfg


def _project(client: TestClient, headers: dict[str, str], name: str = "项目") -> dict[str, Any]:
    resp = client.post("/api/projects", json={"name": name, "description": "说明"}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


# ---------------------------------------------------------------- 项目 CRUD
def test_project_crud_and_agmsg(gw) -> None:
    c, cfg = gw
    project = _project(c, ALICE, "报销制度")
    assert project["name"] == "报销制度"
    assert project["description"] == "说明"
    assert project["createdAt"] and project["updatedAt"]

    pid = project["id"]
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    assert (root / "AGENTS.md").is_file()
    assert (root / "docs").is_dir()
    assert "报销制度" in (root / "AGENTS.md").read_text(encoding="utf-8")

    listed = c.get("/api/projects", headers=ALICE).json()["items"]
    assert [p["id"] for p in listed] == [pid]
    assert c.get(f"/api/projects/{pid}", headers=ALICE).json()["name"] == "报销制度"

    # 改说明 → AGENTS.md 跟着重写
    patched = c.patch(f"/api/projects/{pid}", json={"description": "新说明"}, headers=ALICE)
    assert patched.status_code == 200
    assert "新说明" in (root / "AGENTS.md").read_text(encoding="utf-8")
    assert patched.json()["name"] == "报销制度"

    assert c.delete(f"/api/projects/{pid}", headers=ALICE).status_code == 204
    assert c.get(f"/api/projects/{pid}", headers=ALICE).status_code == 404
    assert not root.exists()


def test_project_name_validation(gw) -> None:
    c, _ = gw
    assert c.post("/api/projects", json={"name": "   "}, headers=ALICE).status_code == 400
    assert c.post("/api/projects", json={"name": "x" * 61}, headers=ALICE).status_code == 400


# ---------------------------------------------------------------- 隔离
def test_project_isolation_between_users(gw) -> None:
    """A2：bob 用 alice 的 pid/sid 直调接口 → 404（不是空列表、不是 403）。"""
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    sid = c.post("/api/sessions", json={"projectId": pid}, headers=ALICE).json()["sessionId"]

    for path in (f"/api/projects/{pid}", f"/api/projects/{pid}/files", f"/api/projects/{pid}/docs"):
        resp = c.get(path, headers=BOB)
        assert resp.status_code == 404, f"{path} 应 404，实际 {resp.status_code}"
        assert resp.json()["error"]["code"] == "PROJECT_NOT_FOUND"
    assert c.get(f"/api/projects/{pid}/file?path=AGENTS.md", headers=BOB).status_code == 404
    assert c.patch(f"/api/projects/{pid}", json={"name": "改"}, headers=BOB).status_code == 404
    assert c.delete(f"/api/projects/{pid}", headers=BOB).status_code == 404
    assert c.post("/api/sessions", json={"projectId": pid}, headers=BOB).status_code == 404
    assert c.get(f"/api/sessions?projectId={pid}", headers=BOB).status_code == 404

    # 会话本身也跨用户 404
    assert c.get(f"/api/sessions/{sid}", headers=BOB).status_code == 404
    assert c.get(f"/api/sessions/{sid}/detail", headers=BOB).status_code == 404
    assert c.get("/api/projects", headers=BOB).json()["items"] == []


def test_sessions_filtered_by_project(gw) -> None:
    c, _ = gw
    p1 = _project(c, ALICE, "p1")["id"]
    p2 = _project(c, ALICE, "p2")["id"]
    s1 = c.post("/api/sessions", json={"projectId": p1}, headers=ALICE).json()["sessionId"]
    s2 = c.post("/api/sessions", json={"projectId": p2}, headers=ALICE).json()["sessionId"]

    items = c.get(f"/api/sessions?projectId={p1}", headers=ALICE).json()["items"]
    assert [i["sessionId"] for i in items] == [s1]
    assert all(i["projectId"] == p1 for i in items)
    assert [i["sessionId"] for i in c.get(f"/api/sessions?projectId={p2}", headers=ALICE).json()["items"]] == [s2]


def test_session_without_project_falls_back_to_default(gw) -> None:
    """不传 projectId 的老调用 → 默认项目「未归类」（docs/requirements/01_product_framework.md §3.8）。"""
    c, cfg = gw
    created = c.post("/api/sessions", json={}, headers=ALICE)
    assert created.status_code == 201, created.text
    pid = created.json()["projectId"]
    assert pid.startswith("p_")
    projects = c.get("/api/projects", headers=ALICE).json()["items"]
    assert any(p["id"] == pid and p["name"] == "未归类" for p in projects)
    # 第二次仍落同一个默认项目（不重复建）
    again = c.post("/api/sessions", json={}, headers=ALICE).json()
    assert again["projectId"] == pid


# ---------------------------------------------------------------- 会话重命名（issue #12）
def test_session_rename_updates_title(gw) -> None:
    """PATCH /api/sessions/{sid}：改标题 → 200 返回新标题；列表 / 详情 / 内存会话同步；不重启会话。"""
    c, _ = gw
    sid = c.post("/api/sessions", json={"title": "旧标题"}, headers=ALICE).json()["sessionId"]
    before = c.app.state.registry.sessions[sid]

    resp = c.patch(f"/api/sessions/{sid}", json={"title": "  新标题  "}, headers=ALICE)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["sessionId"] == sid
    assert body["title"] == "新标题"  # trim 后生效
    # 内存会话同步（不重启：restarts 不变）
    restarts_before = before.restarts
    assert before.title == "新标题"
    assert before.restarts == restarts_before
    # 列表与详情都读到新标题
    listed = c.get("/api/sessions", headers=ALICE).json()["items"]
    assert next(i for i in listed if i["sessionId"] == sid)["title"] == "新标题"
    assert c.get(f"/api/sessions/{sid}", headers=ALICE).json()["title"] == "新标题"


def test_session_rename_validation(gw) -> None:
    """空 / 纯空白 / 超长（>60）→ 400 BAD_REQUEST；只传 pinned 或空 body 幂等（issue #24）。"""
    c, _ = gw
    sid = c.post("/api/sessions", json={}, headers=ALICE).json()["sessionId"]
    for bad in ("", "   ", "x" * 61):
        resp = c.patch(f"/api/sessions/{sid}", json={"title": bad}, headers=ALICE)
        assert resp.status_code == 400, f"{bad!r} → {resp.status_code} {resp.text}"
        assert resp.json()["error"]["code"] == "BAD_REQUEST"
    # 恰好 60 字符合法
    ok = c.patch(f"/api/sessions/{sid}", json={"title": "x" * 60}, headers=ALICE)
    assert ok.status_code == 200 and len(ok.json()["title"]) == 60
    # 只传 pinned（title 可选，issue #24）→ 200 且标题不变
    only_pin = c.patch(f"/api/sessions/{sid}", json={"pinned": True}, headers=ALICE)
    assert only_pin.status_code == 200, only_pin.text
    assert only_pin.json()["title"] == "x" * 60
    # 空 body → 幂等返回当前状态（issue #24）
    empty = c.patch(f"/api/sessions/{sid}", json={}, headers=ALICE)
    assert empty.status_code == 200, empty.text
    assert empty.json()["title"] == "x" * 60


def test_session_rename_isolation(gw) -> None:
    """越权重命名他人会话 → 404 SESSION_NOT_FOUND（与不存在同码），且对方标题不变。"""
    c, _ = gw
    sid = c.post("/api/sessions", json={"title": "alice 的会话"}, headers=ALICE).json()["sessionId"]
    resp = c.patch(f"/api/sessions/{sid}", json={"title": "bob 改的"}, headers=BOB)
    assert resp.status_code == 404, resp.text
    assert resp.json()["error"]["code"] == "SESSION_NOT_FOUND"
    assert c.get(f"/api/sessions/{sid}", headers=ALICE).json()["title"] == "alice 的会话"
    # 不存在的会话同样 404
    assert c.patch("/api/sessions/s_nope", json={"title": "x"}, headers=ALICE).status_code == 404


def test_session_rename_survives_restart(gw) -> None:
    """清掉内存注册表（等价进程重启）后改名仍持久：列表 / 详情从库恢复新标题。"""
    c, _ = gw
    sid = c.post("/api/sessions", json={"title": "原标题"}, headers=ALICE).json()["sessionId"]
    assert c.patch(f"/api/sessions/{sid}", json={"title": "改名后"}, headers=ALICE).status_code == 200
    c.app.state.registry.sessions.clear()
    listed = c.get("/api/sessions", headers=ALICE).json()["items"]
    assert next(i for i in listed if i["sessionId"] == sid)["title"] == "改名后"
    assert c.get(f"/api/sessions/{sid}", headers=ALICE).json()["title"] == "改名后"


def test_delete_project_removes_sessions(gw) -> None:
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    sid = c.post("/api/sessions", json={"projectId": pid}, headers=ALICE).json()["sessionId"]
    assert c.delete(f"/api/projects/{pid}", headers=ALICE).status_code == 204
    assert c.get(f"/api/sessions/{sid}", headers=ALICE).status_code == 404


# ---------------------------------------------------------------- 项目归档（issue #21）
def test_project_archive_and_restore(gw) -> None:
    """归档：从列表消失 + archivedAt 有值 + 目录/会话保留；取消归档：重新出现、archivedAt 置 null。"""
    c, cfg = gw
    pid = _project(c, ALICE, "要归档的项目")["id"]
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    sid = c.post("/api/sessions", json={"projectId": pid}, headers=ALICE).json()["sessionId"]

    archived = c.patch(f"/api/projects/{pid}", json={"archived": True}, headers=ALICE)
    assert archived.status_code == 200, archived.text
    body = archived.json()
    assert body["archivedAt"], "归档后 archivedAt 应有值"
    # 归档项目从列表消失、单查 404（与不存在同码）
    assert all(p["id"] != pid for p in c.get("/api/projects", headers=ALICE).json()["items"])
    assert c.get(f"/api/projects/{pid}", headers=ALICE).status_code == 404
    # 归档不删数据：目录与其下会话都还在
    assert (root / "AGENTS.md").is_file()
    assert c.get(f"/api/sessions/{sid}", headers=ALICE).status_code == 200

    # 取消归档：重新出现在列表，archivedAt 置 null
    restored = c.patch(f"/api/projects/{pid}", json={"archived": False}, headers=ALICE)
    assert restored.status_code == 200, restored.text
    assert restored.json()["archivedAt"] is None
    items = c.get("/api/projects", headers=ALICE).json()["items"]
    assert any(p["id"] == pid and p["archivedAt"] is None for p in items)
    assert c.get(f"/api/projects/{pid}", headers=ALICE).status_code == 200


def test_project_archive_isolation_and_default_rejected(gw) -> None:
    """越权归档/取消归档同 404；默认项目「未归类」不允许归档（400，兜底路径依赖它）。"""
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    # bob 不能归档 alice 的项目
    resp = c.patch(f"/api/projects/{pid}", json={"archived": True}, headers=BOB)
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "PROJECT_NOT_FOUND"
    # 归档自己的项目后 bob 也不能取消归档（恢复路径同样隔离）
    assert c.patch(f"/api/projects/{pid}", json={"archived": True}, headers=ALICE).status_code == 200
    assert c.patch(f"/api/projects/{pid}", json={"archived": False}, headers=BOB).status_code == 404

    # 默认项目「未归类」拒绝归档（ensure_default 兜底依赖它）
    default_pid = c.post("/api/sessions", json={}, headers=ALICE).json()["projectId"]
    resp = c.patch(f"/api/projects/{default_pid}", json={"archived": True}, headers=ALICE)
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "BAD_REQUEST"
    # 默认项目仍在列表里
    assert any(p["id"] == default_pid for p in c.get("/api/projects", headers=ALICE).json()["items"])


def test_project_archive_keeps_docs_and_files(gw) -> None:
    """归档只改可见性：项目内文档/文件不动（恢复后还在）。"""
    c, cfg = gw
    pid = _project(c, ALICE)["id"]
    assert c.post(f"/api/projects/{pid}/docs", json={"name": "note"}, headers=ALICE).status_code == 201
    assert c.patch(f"/api/projects/{pid}", json={"archived": True}, headers=ALICE).status_code == 200
    docs_dir = cfg.runtime_dir / "users" / "alice" / "projects" / pid / "docs"
    assert (docs_dir / "note.md").is_file()
    assert c.patch(f"/api/projects/{pid}", json={"archived": False}, headers=ALICE).status_code == 200
    doc = c.get(f"/api/projects/{pid}/docs/note", headers=ALICE)
    assert doc.status_code == 200


# ---------------------------------------------------------------- 路径校验
def test_file_path_traversal_rejected(gw) -> None:
    """A5：`../`、绝对路径 → 400 PATH_INVALID；正常文件树只含本项目。"""
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    for bad in ("../etc/passwd", "docs/../../secret.md", "/etc/passwd", "C:\\windows\\x.md"):
        resp = c.get(f"/api/projects/{pid}/file", params={"path": bad}, headers=ALICE)
        assert resp.status_code == 400, f"{bad} 应 400，实际 {resp.status_code} {resp.text[:120]}"
        assert resp.json()["error"]["code"] == "PATH_INVALID"
    # 写接口同样拦
    resp = c.put(f"/api/projects/{pid}/file", params={"path": "../evil.md"}, json={"content": "x"}, headers=ALICE)
    assert resp.status_code == 400


def test_file_symlink_escape_403(gw) -> None:
    """解析后越界（符号链接）→ 403 PATH_FORBIDDEN。"""
    c, cfg = gw
    pid = _project(c, ALICE)["id"]
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    outside = cfg.runtime_dir / "outside-secret.md"
    outside.write_text("secret\n", encoding="utf-8")
    (root / "link.md").symlink_to(outside)
    resp = c.get(f"/api/projects/{pid}/file", params={"path": "link.md"}, headers=ALICE)
    assert resp.status_code == 403, resp.text
    assert resp.json()["error"]["code"] == "PATH_FORBIDDEN"


# ---------------------------------------------------------------- 文件
def test_file_tree_and_read(gw) -> None:
    c, cfg = gw
    pid = _project(c, ALICE)["id"]
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    (root / "docs" / "a.md").write_text("# A\n", encoding="utf-8")
    (root / "src").mkdir()
    (root / "src" / "main.py").write_text("print(1)\n", encoding="utf-8")
    (root / ".hidden").write_text("x\n", encoding="utf-8")

    tree = c.get(f"/api/projects/{pid}/files", headers=ALICE).json()["items"]
    names = {n["name"] for n in tree}
    assert ".hidden" not in names
    docs = next(n for n in tree if n["name"] == "docs")
    assert docs["kind"] == "dir" and docs["path"] == "docs"
    assert [ch["name"] for ch in docs["children"]] == ["a.md"]
    assert {"AGENTS.md", "src"} <= names

    md = c.get(f"/api/projects/{pid}/file", params={"path": "docs/a.md"}, headers=ALICE).json()
    assert md == {"path": "docs/a.md", "name": "a.md", "size": 4, "isText": True, "content": "# A\n"}

    py = c.get(f"/api/projects/{pid}/file", params={"path": "src/main.py"}, headers=ALICE).json()
    assert py["isText"] is True and py["content"] == "print(1)\n"

    assert c.get(f"/api/projects/{pid}/file", params={"path": "nope.md"}, headers=ALICE).status_code == 404


def test_file_write_only_md(gw) -> None:
    c, cfg = gw
    pid = _project(c, ALICE)["id"]
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    (root / "docs" / "a.md").write_text("old\n", encoding="utf-8")
    ok = c.put(f"/api/projects/{pid}/file", params={"path": "docs/a.md"}, json={"content": "new\n"}, headers=ALICE)
    assert ok.status_code == 200 and ok.json()["size"] == 4
    assert (root / "docs" / "a.md").read_text(encoding="utf-8") == "new\n"

    (root / "src.py").write_text("x\n", encoding="utf-8")
    denied = c.put(f"/api/projects/{pid}/file", params={"path": "src.py"}, json={"content": "y"}, headers=ALICE)
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "FILE_NOT_WRITABLE"


# ---------------------------------------------------------------- 文件上传（issue #16）
def test_upload_file_success(gw) -> None:
    """正常上传：201 + 落盘 + 文件树可见 + 可预览。"""
    c, cfg = gw
    pid = _project(c, ALICE)["id"]
    resp = c.post(
        f"/api/projects/{pid}/files/upload",
        files={"file": ("report.txt", b"hello upload\n", "text/plain")},
        headers=ALICE,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body == {"path": "report.txt", "name": "report.txt", "size": 13}
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    assert (root / "report.txt").read_bytes() == b"hello upload\n"
    tree = c.get(f"/api/projects/{pid}/files", headers=ALICE).json()["items"]
    assert any(n["name"] == "report.txt" for n in tree)
    preview = c.get(f"/api/projects/{pid}/file", params={"path": "report.txt"}, headers=ALICE).json()
    assert preview["isText"] is True and preview["content"] == "hello upload\n"


def test_upload_file_into_subdir(gw) -> None:
    """path 指定子目录：目录自动创建，文件落在子目录里。"""
    c, cfg = gw
    pid = _project(c, ALICE)["id"]
    resp = c.post(
        f"/api/projects/{pid}/files/upload",
        files={"file": ("data.csv", b"a,b\n1,2\n", "text/csv")},
        data={"path": "uploads/2026"},
        headers=ALICE,
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["path"] == "uploads/2026/data.csv"
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    assert (root / "uploads" / "2026" / "data.csv").read_bytes() == b"a,b\n1,2\n"


def test_upload_file_too_large_413(gw) -> None:
    """超过 2MB 上限 → 413 PAYLOAD_TOO_LARGE。"""
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    big = b"x" * (2 * 1024 * 1024 + 1)
    resp = c.post(
        f"/api/projects/{pid}/files/upload",
        files={"file": ("big.bin", big, "application/octet-stream")},
        headers=ALICE,
    )
    assert resp.status_code == 413, resp.text
    assert resp.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"


def test_upload_file_path_traversal_400(gw) -> None:
    """path 参数带 `..` / 绝对路径 → 400 PATH_INVALID（目录校验复用 resolve）。"""
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    for bad in ("../evil", "/etc", "docs/../../x"):
        resp = c.post(
            f"/api/projects/{pid}/files/upload",
            files={"file": ("x.txt", b"x", "text/plain")},
            data={"path": bad},
            headers=ALICE,
        )
        assert resp.status_code == 400, f"{bad!r} 应 400，实际 {resp.status_code}"
        assert resp.json()["error"]["code"] == "PATH_INVALID"


def test_upload_file_cross_user_404(gw) -> None:
    """bob 用 alice 的 pid 上传 → 404（与不存在同码）。"""
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    resp = c.post(
        f"/api/projects/{pid}/files/upload",
        files={"file": ("x.txt", b"x", "text/plain")},
        headers=BOB,
    )
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "PROJECT_NOT_FOUND"


def test_upload_file_empty_400(gw) -> None:
    """空文件 → 400 BAD_REQUEST。"""
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    resp = c.post(
        f"/api/projects/{pid}/files/upload",
        files={"file": ("empty.txt", b"", "text/plain")},
        headers=ALICE,
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "BAD_REQUEST"


def test_upload_file_duplicate_name_no_overwrite(gw) -> None:
    """重名不覆盖：第二次上传同名文件 → a-1.txt，原文件不变。"""
    c, cfg = gw
    pid = _project(c, ALICE)["id"]
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    c.post(f"/api/projects/{pid}/files/upload", files={"file": ("a.txt", b"first", "text/plain")}, headers=ALICE)
    resp = c.post(
        f"/api/projects/{pid}/files/upload",
        files={"file": ("a.txt", b"second", "text/plain")},
        headers=ALICE,
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["name"] == "a-1.txt"
    assert (root / "a.txt").read_bytes() == b"first"
    assert (root / "a-1.txt").read_bytes() == b"second"


def test_upload_file_name_sanitized(gw) -> None:
    """文件名带路径分隔符/控制字符 → 清理后落盘，不逃逸。"""
    c, cfg = gw
    pid = _project(c, ALICE)["id"]
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    resp = c.post(
        f"/api/projects/{pid}/files/upload",
        files={"file": ("../../etc\\x\x00bad name.txt", b"ok", "text/plain")},
        headers=ALICE,
    )
    assert resp.status_code == 201, resp.text
    path = resp.json()["path"]
    assert "/" not in path
    assert (root / resp.json()["name"]).read_bytes() == b"ok"


# ---------------------------------------------------------------- 文档
def test_docs_crud(gw) -> None:
    c, cfg = gw
    pid = _project(c, ALICE)["id"]
    created = c.post(f"/api/projects/{pid}/docs", json={"name": "方案", "content": "# 初稿\n"}, headers=ALICE)
    assert created.status_code == 201, created.text
    assert created.json() == {"name": "方案.md"}  # 自动补 .md

    docs = c.get(f"/api/projects/{pid}/docs", headers=ALICE).json()["items"]
    assert docs == [{"name": "方案.md"}]
    read = c.get(f"/api/projects/{pid}/docs/方案.md", headers=ALICE)
    assert read.status_code == 200 and read.json()["content"] == "# 初稿\n"

    put = c.put(f"/api/projects/{pid}/docs/方案.md", json={"content": "# 二稿\n"}, headers=ALICE)
    assert put.status_code == 200
    assert c.get(f"/api/projects/{pid}/docs/方案.md", headers=ALICE).json()["content"] == "# 二稿\n"
    # 落盘路径（A4）
    root = cfg.runtime_dir / "users" / "alice" / "projects" / pid
    assert (root / "docs" / "方案.md").read_text(encoding="utf-8") == "# 二稿\n"

    assert c.delete(f"/api/projects/{pid}/docs/方案.md", headers=ALICE).status_code == 204
    assert c.get(f"/api/projects/{pid}/docs/方案.md", headers=ALICE).status_code == 404
    assert c.get(f"/api/projects/{pid}/docs", headers=ALICE).json()["items"] == []


def test_docs_name_validation(gw) -> None:
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    assert c.post(f"/api/projects/{pid}/docs", json={"name": "方案"}, headers=ALICE).status_code == 201
    # 重名 → 409
    dup = c.post(f"/api/projects/{pid}/docs", json={"name": "方案.md"}, headers=ALICE)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "DOC_EXISTS"
    for bad in ("../evil", "a/b", ".hidden", ""):
        resp = c.post(f"/api/projects/{pid}/docs", json={"name": bad}, headers=ALICE)
        assert resp.status_code == 400, f"{bad!r} 应 400，实际 {resp.status_code}"
        assert resp.json()["error"]["code"] == "DOC_NAME_INVALID"
    assert c.get(f"/api/projects/{pid}/docs/nope.md", headers=ALICE).status_code == 404


# ---------------------------------------------------------------- canWrite
def test_health_can_write(gw) -> None:
    c, _ = gw
    assert c.get("/api/health", headers=ALICE).json()["auth"]["canWrite"] is False
    assert c.get("/api/health", headers={**ALICE, "X-User-Id": WRITER}).json()["auth"]["canWrite"] is True


def test_health_identity_optional_in_gateway(gw) -> None:
    """health 是存活探针：不带身份 200 + canWrite=false（带了才按 uid 判写权限）。"""
    c, _ = gw
    resp = c.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["auth"]["canWrite"] is False


# ---------------------------------------------------------------- 文档与文件跨用户
def test_docs_isolated_between_users(gw) -> None:
    c, _ = gw
    pid = _project(c, ALICE)["id"]
    c.post(f"/api/projects/{pid}/docs", json={"name": "私密", "content": "x"}, headers=ALICE)
    assert c.get(f"/api/projects/{pid}/docs/私密.md", headers=BOB).status_code == 404
    assert c.put(
        f"/api/projects/{pid}/docs/私密.md", json={"content": "y"}, headers=BOB
    ).status_code == 404
    assert c.delete(f"/api/projects/{pid}/docs/私密.md", headers=BOB).status_code == 404


# ---------------------------------------------------------------- 迭代 11：sourceDir（docs/specs/11_app_sidebar.md）
@pytest.fixture()
def local(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """local 形态：sourceDir 只在 local 允许。"""

    async def fake_run_mcp_list(self: McpService, agent_dir: Path) -> dict[str, Any]:
        return json.loads(json.dumps(FAKE_PROBE))

    monkeypatch.setattr(McpService, "_run_mcp_list", fake_run_mcp_list)
    cfg = Settings(
        runtime_dir=tmp_path / "runtime",
        driver="mock",
        pi_bin=str(tmp_path / "no-such-pi"),
        model_base_url="",
        auth_mode="local",
    )
    cfg.ensure_dirs()
    with TestClient(create_app(cfg), client=("127.0.0.1", 50000)) as c:
        yield c, cfg


def test_source_dir_bind_root_and_delete_keeps_user_dir(local, tmp_path: Path) -> None:
    c, cfg = local
    target = tmp_path / "ws-demo"
    target.mkdir()
    (target / "hello.md").write_text("hi")
    resp = c.post("/api/projects", json={"name": "ws-demo", "sourceDir": str(target)})
    assert resp.status_code == 201, resp.text
    project = resp.json()
    assert project["sourceDir"] == str(target)
    pid = project["id"]
    assert {p["id"]: p for p in c.get("/api/projects").json()["items"]}[pid]["sourceDir"] == str(target)
    assert c.get(f"/api/projects/{pid}").json()["sourceDir"] == str(target)
    # AGENTS.md 落托管目录，不写用户目录、不建 <sourceDir>/docs（A11-1）
    managed = cfg.runtime_dir / "users" / "local" / "projects" / pid
    assert (managed / "AGENTS.md").is_file()
    assert not (target / "AGENTS.md").exists()
    assert not (target / "docs").exists()
    # 文件树根 = 用户目录；文档真写时落到 <sourceDir>/docs
    assert [n["name"] for n in c.get(f"/api/projects/{pid}/files").json()["items"]] == ["hello.md"]
    assert c.post(f"/api/projects/{pid}/docs", json={"name": "方案"}).status_code == 201
    assert (target / "docs" / "方案.md").is_file()
    # 旧调用（不带 sourceDir）行为不变
    plain = c.post("/api/projects", json={"name": "普通"}).json()
    assert plain["sourceDir"] is None
    assert (cfg.runtime_dir / "users" / "local" / "projects" / plain["id"] / "AGENTS.md").is_file()
    # 删除绑定项目：只删库行 + 托管目录，用户目录原样
    assert c.delete(f"/api/projects/{pid}").status_code == 204
    assert (target / "hello.md").is_file() and (target / "docs" / "方案.md").is_file()
    assert not managed.exists()
    assert all(p["id"] != pid for p in c.get("/api/projects").json()["items"])


def test_source_dir_validation_and_gateway_rejects(local, gw, tmp_path: Path) -> None:
    c, cfg = local
    target = tmp_path / "ws-demo"
    target.mkdir()
    (target / "file.md").write_text("x")
    assert c.post("/api/projects", json={"name": "a", "sourceDir": str(target)}).status_code == 201
    for bad in (
        str(target),  # 已绑定
        "/",  # 文件系统根
        "../x",  # 相对
        "",  # 空
        str(tmp_path / "nope"),  # 不存在
        str(target / "file.md"),  # 文件不是目录
        str(cfg.runtime_dir),  # 应用数据目录
        str(cfg.runtime_dir / "users" / "local"),  # 应用数据目录子目录
        str(Path.home()),  # 家目录本身
    ):
        r = c.post("/api/projects", json={"name": "b", "sourceDir": bad})
        assert r.status_code == 400, f"{bad!r} → {r.status_code} {r.text}"
        assert r.json()["error"]["code"] == "PROJECT_DIR_INVALID"
    g, _ = gw
    free = tmp_path / "ws-gw"
    free.mkdir()
    r = g.post("/api/projects", json={"name": "b", "sourceDir": str(free)}, headers=ALICE)
    assert r.status_code == 400 and r.json()["error"]["code"] == "PROJECT_DIR_INVALID"
